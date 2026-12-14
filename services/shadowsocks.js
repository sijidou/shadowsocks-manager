const log4js = require('log4js');
const logger = log4js.getLogger('system');
const later = require('@breejs/later');
later.date.localTime();
const dgram = require('dgram');
const netUtils = appRequire('init/netUtils');
const version = appRequire('package').version;
const { execFile } = require('child_process');
const https = require('https');
const net = require('net');
const crypto = require('crypto');

let clientIp = [];

const config = appRequire('services/config').all();
const parsedSs = netUtils.parseHostPort(config.shadowsocks.address);
const parsedMgr = netUtils.parseHostPort(config.manager.address);
const host = parsedSs.host;
const port = parsedSs.port;
const mPort = parsedMgr.port;

const client = dgram.createSocket(netUtils.isIPv6(host) ? 'udp6' : 'udp4');

const knex = appRequire('init/knex').knex;

let shadowsocksType = 'libev';
let isNewPython = false;
let lastFlow;

const activePortConfig = new Map();

const buildAddPayload = (targetPort, pwd, method = null) => {
  const payload = {
    server_port: +targetPort,
    password: String(pwd),
  };
  if (method) {
    payload.method = String(method);
  }
  return `add: ${JSON.stringify(payload)}`;
};

const sendMessage = message => {
  client.send(message, port, host);
  return Promise.resolve('ok');
};

const sendPing = () => {
  sendMessage('ping');
  sendMessage('list');
};

let existPort = [];
let existPortUpdatedAt = Date.now();
const setExistPort = flow => {
  existPort = [];
  if(Array.isArray(flow)) {
    existPort = flow.map(f => +f.server_port);
  } else {
    for(const f in flow) {
      existPort.push(+f);
    }
  }
  existPortUpdatedAt = Date.now();
};

const parseIpLines = (stdout, targetPort) => {
  const result = [];
  const portSuffix = `:${targetPort}`;
  for (const line of String(stdout || '').split('\n')) {
    if (!line || !line.includes('ESTAB')) { continue; }
    const cols = line.trim().split(/\s+/);
    const estabIdx = cols.indexOf('ESTAB');
    if (estabIdx < 0) { continue; }
    const localAddr = cols[estabIdx + 3] || '';
    const peerAddr = cols[estabIdx + 4] || '';
    if (!localAddr.endsWith(portSuffix)) { continue; }
    let peerIp = peerAddr;
    if (peerAddr.startsWith('[')) {
      const idx = peerAddr.lastIndexOf(']');
      if (idx > 0) { peerIp = peerAddr.slice(1, idx); }
    } else {
      const lastColon = peerAddr.lastIndexOf(':');
      if (lastColon > 0) { peerIp = peerAddr.slice(0, lastColon); }
    }
    if (peerIp.startsWith('::ffff:')) {
      peerIp = peerIp.slice(7);
    }
    if (!peerIp || peerIp === '127.0.0.1' || peerIp === '::1') { continue; }
    if (net.isIP(peerIp) && !result.includes(peerIp)) {
      result.push(peerIp);
    }
  }
  return result;
};

const getIp = targetPort => {
  const numericPort = Number(targetPort);
  if (!Number.isInteger(numericPort) || numericPort < 1 || numericPort > 65535) {
    return Promise.resolve([]);
  }
  if (process.platform === 'win32') {
    const script = `netstat -an | sls -Pattern ':${ numericPort } ' | sls -Pattern 'ESTABLISHED' | %{$_.Line.Split(' ',[System.StringSplitOptions]::RemoveEmptyEntries)[2]} | %{$_.Split(':')[0]} | sls -Pattern '127\\.0\\.0\\.1' -NotMatch | unique | %{$_.Line}`;
    return new Promise(resolve => {
      execFile('powershell', ['-NoProfile', '-Command', script], (err, stdout) => {
        if (err) { return resolve([]); }
        const result = [];
        String(stdout || '').split('\n').map(s => s.trim()).filter(Boolean).forEach(ip => {
          if (!result.includes(ip)) { result.push(ip); }
        });
        resolve(result);
      });
    });
  }
  return new Promise(resolve => {
    execFile('ss', ['-an', '-t'], (err, stdout) => {
      if (err) { return resolve([]); }
      resolve(parseIpLines(stdout, numericPort));
    });
  });
};

const restart = {};
const compareWithLastFlow = async (flow, prevFlow, onStalePort = null) => {
  if (shadowsocksType === 'python') {
    const out = {};
    for (const p in flow) {
      const v = Number(flow[p]) || 0;
      if (v > 0) { out[p] = v; }
    }
    return out;
  }
  if (!prevFlow) {
    return {};
  }
  const realFlow = {};
  for (const f in flow) {
    const curr = Number(flow[f]) || 0;
    const prev = prevFlow[f] !== undefined ? (Number(prevFlow[f]) || 0) : undefined;
    if (prev !== undefined) {
      if (curr >= prev) {
        const delta = curr - prev;
        if (delta > 0) {
          realFlow[f] = delta;
        }
        if (delta === 0 && curr > 5 * 1000 * 1000 * 1000) {
          restart[f] = (restart[f] || 0) + 1;
          if (restart[f] >= 30) {
            delete restart[f];
            if (onStalePort) {
              await onStalePort(+f);
            }
          }
        } else {
          delete restart[f];
        }
      } else {
        delete restart[f];
        if (curr > 0) {
          realFlow[f] = curr;
        }
      }
    } else if (curr > 0) {
      realFlow[f] = curr;
    }
  }
  return realFlow;
};

let portsForLibev = [];
const connect = () => {
  client.on('message', async msg => {
    const msgStr = msg.toString();
    const trimmed = msgStr.trim();
    if(trimmed.substr(0, 4) === 'pong') {
      shadowsocksType = 'python';
    } else if(trimmed.startsWith('[')) {
      if(trimmed.startsWith('[{')) {
        isNewPython = true;
      } else if (msgStr.startsWith('[\n\t') || trimmed === '[]') {
        shadowsocksType = 'libev';
      }
      portsForLibev = JSON.parse(trimmed);
      setExistPort(portsForLibev);
    } else if(msgStr.substr(0, 5) === 'stat:') {
      const flow = JSON.parse(msgStr.substr(5));
      !isNewPython && setExistPort(flow);
      const realFlow = await compareWithLastFlow(flow, lastFlow, async stalePort => {
        const account = await knex('account').where({ port: stalePort }).first();
        if (account) {
          await sendMessage(`remove: ${JSON.stringify({ server_port: account.port })}`);
          await sendMessage(buildAddPayload(account.port, account.password, account.method));
          activePortConfig.set(+account.port, { password: account.password, method: account.method || null });
        }
      });

      const getConnectedIp = targetPort => {
        setTimeout(() => {
          getIp(+targetPort).then(ips => {
            ips.forEach(ip => {
              clientIp.push({ port: +targetPort, time: Date.now(), ip });
            });
          });
        }, crypto.randomInt(0, 3 * 60 * 1000 + 1));
      };
      if((new Date()).getMinutes() % 3 === 0) {
        for(const rf in realFlow) {
          if(realFlow[rf]) {
            getConnectedIp(rf);
          }
        }
      }

      logger.info(`Receive flow from shadowsocks: (${ shadowsocksType })\n${JSON.stringify(realFlow, null, 2)}`);
      lastFlow = flow;
      const now = Date.now();
      const insertFlow = Object.keys(realFlow).map(m => {
        return {
          port: +m,
          flow: +realFlow[m],
          time: now,
        };
      }).filter(f => f.flow > 0);
      const accounts = await knex('account').select();
      if(shadowsocksType === 'python' && !isNewPython) {
        insertFlow.forEach(fe => {
          const account = accounts.find(f => fe.port === f.port);
          if(!account) {
            sendMessage(`remove: ${JSON.stringify({ server_port: fe.port })}`);
          }
        });
      } else {
        for (const f of portsForLibev) {
          const account = accounts.find(a => a.port === +f.server_port);
          if(!account) {
            await sendMessage(`remove: ${JSON.stringify({ server_port: f.server_port })}`);
            activePortConfig.delete(+f.server_port);
          } else {
            const tracked = activePortConfig.get(+account.port);
            const methodMismatch = tracked && (tracked.method || '') !== (account.method || '');
            if (account.password !== f.password || methodMismatch) {
              await sendMessage(`remove: ${JSON.stringify({ server_port: f.server_port })}`);
              await sendMessage(buildAddPayload(account.port, account.password, account.method));
              activePortConfig.set(+account.port, { password: account.password, method: account.method || null });
              if (lastFlow) { lastFlow[account.port] = 0; }
            }
          }
        }
      }
      if(insertFlow.length > 0) {
        for(let i = 0; i < Math.ceil(insertFlow.length / 50); i++) {
          await knex('flow').insert(insertFlow.slice(i * 50, i * 50 + 50));
        }
      }
    }
  });

  client.on('error', err => {
    logger.error(`client error: `, err);
  });

  client.on('close', () => {
    logger.error(`client close`);
  });
};

const startUp = async () => {
  client.send(Buffer.from('ping'), port, host);
  if(config.runShadowsocks === 'python') {
    sendMessage('remove: {"server_port": 65535}');
  }
  const accounts = await knex('account').select(['port', 'password', 'method']);
  for(const account of accounts) {
    await sendMessage(buildAddPayload(account.port, account.password, account.method));
    activePortConfig.set(+account.port, { password: account.password, method: account.method || null });
  }
};

const resend = async () => {
  if(Date.now() - existPortUpdatedAt >= 180 * 1000) {
    existPort = [];
  }
  const accounts = await knex('account').select(['port', 'password', 'method']);
  for(const account of accounts) {
    if(!existPort.includes(account.port)) {
      await sendMessage(buildAddPayload(account.port, account.password, account.method));
      activePortConfig.set(+account.port, { password: account.password, method: account.method || null });
    }
  }
};

let isGfw = 0;
let getGfwStatusTime = null;
const getGfwStatus = () => {
  if(getGfwStatusTime && isGfw === 0 && Date.now() - getGfwStatusTime < 600 * 1000) { return; }
  getGfwStatusTime = Date.now();
  let site = 'https://baidu.com';
  if(config.isGfwUrl) {
    site = String(config.isGfwUrl);
  }
  let targetUrl;
  try {
    targetUrl = new URL(site.includes('://') ? site : `https://${ site }`);
  } catch {
    return;
  }
  const req = https.request({
    hostname: netUtils.stripBrackets(targetUrl.hostname),
    port: +targetUrl.port || 443,
    path: (targetUrl.pathname || '/') + (targetUrl.search || ''),
    method: 'GET',
    minVersion: 'TLSv1.2',
    timeout: 8000 + isGfw * 2000,
  }, res => {
    if(res.statusCode >= 200 && res.statusCode < 400) {
      isGfw = 0;
    }
    res.setEncoding('utf8');
    res.on('data', () => {});
    res.on('end', () => {});
  });
  req.on('timeout', () => {
    req.destroy();
    isGfw += 1;
  });
  req.on('error', () => {
    isGfw += 1;
  });
  req.end();
};

if (!global.__SSMGR_TEST_NO_AUTOSTART__) {
  client.bind(mPort);
  connect();
  startUp();
  later.setInterval(() => {
    resend();
    sendPing();
    getGfwStatus();
    knex('flow').whereBetween('time', [0, Date.now() - 7 * 24 * 3600 * 1000]).delete().catch(() => {});
  }, later.parse.text('every 1 mins'));
}

const checkPortRange = (targetPort) => {
  if(!config.shadowsocks.portRange) { return true; }
  const portRange = config.shadowsocks.portRange.split(',');
  let isInRange = false;
  portRange.forEach(f => {
    if(f.includes('-')) {
      const range = f.trim().split('-');
      if(targetPort >= +range[0] && targetPort <= +range[1]) {
        isInRange = true;
      }
    } else if (targetPort === +f) {
      isInRange = true;
    }
  });
  return isInRange;
};

const addAccount = async (targetPort, pwd, method = null) => {
  try {
    if(!checkPortRange(targetPort)) {
      return Promise.reject('error');
    }
    const effectiveMethod = method || null;
    await sendMessage(buildAddPayload(targetPort, pwd, effectiveMethod));
    const existing = await knex('account').where({ port: targetPort }).first();
    if (existing) {
      await knex('account').where({ port: targetPort }).update({ password: pwd, method: effectiveMethod });
    } else {
      await knex('account').insert({ port: targetPort, password: pwd, method: effectiveMethod });
    }
    activePortConfig.set(+targetPort, { password: pwd, method: effectiveMethod });
    if (lastFlow) { lastFlow[targetPort] = 0; }
    return { port: targetPort, password: pwd, method: effectiveMethod };
  } catch(err) {
    return Promise.reject('error');
  }
};

const removeAccount = async (targetPort) => {
  try {
    const deleteAccount = await knex('account').where({
      port: targetPort,
    }).delete();
    if(deleteAccount <= 0) {
      return Promise.reject('error');
    }
    activePortConfig.delete(+targetPort);
    if (lastFlow) { delete lastFlow[targetPort]; }
    await sendMessage(`remove: ${JSON.stringify({ server_port: +targetPort })}`);
    return { port: targetPort };
  } catch(err) {
    return Promise.reject('error');
  }
};

const changePassword = async (targetPort, pwd, method = undefined) => {
  try {
    const existing = await knex('account').where({ port: targetPort }).first();
    if (!existing) {
      return Promise.reject('error');
    }
    const nextMethod = method !== undefined ? (method || null) : existing.method;
    const updateAccount = await knex('account').where({ port: targetPort }).update({
      password: pwd,
      method: nextMethod,
    });
    if(updateAccount <= 0) {
      return Promise.reject('error');
    }
    if (lastFlow) { lastFlow[targetPort] = 0; }
    await sendMessage(`remove: ${JSON.stringify({ server_port: +targetPort })}`);
    await sendMessage(buildAddPayload(targetPort, pwd, nextMethod));
    activePortConfig.set(+targetPort, { password: pwd, method: nextMethod });
    return { port: targetPort, password: pwd, method: nextMethod };
  } catch(err) {
    return Promise.reject('error');
  }
};

const listAccount = async () => {
  try {
    const accounts = await knex('account').select(['port', 'password', 'method']);
    return accounts;
  } catch(err) {
    return Promise.reject('error');
  }
};

const getFlow = async (options = {}) => {
  try {
    const startTime = options.startTime || 0;
    const endTime = options.endTime || Date.now();

    const accounts = await knex('account').select(['port']);
    const flows = await knex('flow').select(['port'])
      .sum('flow as sumFlow')
      .groupBy('port')
      .whereBetween('time', [startTime, endTime]);

    const flowByPort = new Map();
    flows.forEach(f => {
      flowByPort.set(+f.port, Number(f.sumFlow) || 0);
    });
    const seenPorts = new Set();
    const result = accounts.map(m => {
      seenPorts.add(+m.port);
      return {
        port: m.port,
        sumFlow: flowByPort.get(+m.port) || 0,
      };
    });
    for (const [fPort, fSum] of flowByPort.entries()) {
      if (!seenPorts.has(fPort) && fSum > 0) {
        result.push({
          port: fPort,
          sumFlow: fSum,
        });
      }
    }
    if(options.clear) {
      await knex('flow').whereBetween('time', [startTime, endTime]).delete();
    }
    return result;
  } catch(err) {
    logger.error(err);
    return Promise.reject('error');
  }
};

const getVersion = () => {
  return {
    version,
    isGfw: !!(isGfw > 5),
  };
};

const getClientIp = targetPort => {
  clientIp = clientIp.filter(f => {
    return Date.now() - f.time <= 15 * 60 * 1000;
  });
  const result = [];
  clientIp.filter(f => {
    return Date.now() - f.time <= 15 * 60 * 1000 && f.port === targetPort;
  }).map(m => {
    return m.ip;
  }).forEach(f => {
    if(result.indexOf(f) < 0) { result.push(f); }
  });
  return result;
};

exports.addAccount = addAccount;
exports.removeAccount = removeAccount;
exports.changePassword = changePassword;
exports.listAccount = listAccount;
exports.getFlow = getFlow;
exports.getVersion = getVersion;
exports.getClientIp = getClientIp;
exports.compareWithLastFlow = compareWithLastFlow;
exports.buildAddPayload = buildAddPayload;
exports.parseIpLines = parseIpLines;
