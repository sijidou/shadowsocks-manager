const log4js = require('log4js');
const logger = log4js.getLogger('system');

const dns = require('dns');
const net = require('net');
const tls = require('tls');
const fs = require('fs');
const crypto = require('crypto');
const netUtils = appRequire('init/netUtils');
const managerProtocol = appRequire('init/managerProtocol');
const config = appRequire('services/config').all();
let host;
let port;
let password;
try {
  const parsed = netUtils.parseHostPort(config.manager.address);
  host = parsed.host;
  port = parsed.port;
  password = config.manager.password;
} catch (err) {
  // manager address may be supplied dynamically via send options
}

const MAX_RESPONSE_BYTES = managerProtocol.MAX_RESPONSE_BYTES;
const defaultClockSkewMs = ((config.manager && config.manager.maxClockSkewSec) || 300) * 1000;

const packV1 = (data, pwd) => {
  const message = JSON.stringify(data);
  const now = Date.now();
  const timeBuffer = Buffer.from(('000000000000' + now.toString(16)).slice(-12), 'hex');
  const dataBuffer = Buffer.from(message);
  const length = dataBuffer.length + 4 + 6;
  const lengthBuffer = Buffer.from(('0000' + length.toString(16)).slice(-4), 'hex');
  const code = crypto.createHash('md5').update(now + message + pwd).digest('hex').substr(0, 8);
  const codeBuffer = Buffer.from(code, 'hex');
  return Buffer.concat([lengthBuffer, timeBuffer, dataBuffer, codeBuffer]);
};

const checkDataV1 = receive => {
  const buffer = receive.data;
  if (buffer.length < 4) {
    return null;
  }
  const length = buffer.readUInt32BE(0);
  if (length > MAX_RESPONSE_BYTES) {
    throw new Error('Invalid response length');
  }
  if (buffer.length >= length + 4) {
    const data = buffer.subarray(4, length + 4);
    receive.data = buffer.subarray(length + 4);
    return JSON.parse(data.toString());
  }
  return null;
};

const sendMessage = (data, options) => {
  const targetHost = (options && options.host) ? netUtils.stripBrackets(options.host) : host;
  const targetPort = (options && options.port) || port;
  const targetPassword = (options && options.password) || password;
  const tlsCfg = (options && options.tls) || (config.manager && config.manager.tls);
  const protocolMode = (options && options.protocol) || (config.manager && config.manager.protocol) || 'v2';
  const maxClockSkewMs = (options && options.maxClockSkewMs) || defaultClockSkewMs;

  const connectOpts = {
    host: targetHost,
    port: targetPort,
  };
  if (options && options.family) {
    connectOpts.family = options.family;
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    let client;

    const finish = (err, val) => {
      if (settled) { return; }
      settled = true;
      if (err) {
        if (client) { client.destroy(); }
        reject(err);
      } else {
        if (client) { client.end(); }
        resolve(val);
      }
    };

    const clientHello = protocolMode === 'v1' ? null : managerProtocol.buildClientHello();
    const state = {
      stage: protocolMode === 'v1' ? 'LEGACY_V1' : 'AWAIT_SERVER_HELLO',
      data: Buffer.alloc(0),
      session: null,
      reqId: null,
      processing: false,
    };

    const onConnect = () => {
      if (protocolMode === 'v1') {
        client.write(packV1(data, targetPassword));
      } else {
        client.write(clientHello.packet);
      }
    };

    if (tlsCfg && tlsCfg.use !== false && (tlsCfg.enable || tlsCfg.ca || tlsCfg.rejectUnauthorized !== undefined)) {
      const tlsOpts = {
        ...connectOpts,
        minVersion: tlsCfg.minVersion || 'TLSv1.2',
        rejectUnauthorized: tlsCfg.rejectUnauthorized !== undefined ? tlsCfg.rejectUnauthorized : true,
      };
      if (tlsCfg.ca) {
        tlsOpts.ca = fs.existsSync(tlsCfg.ca) ? fs.readFileSync(tlsCfg.ca) : tlsCfg.ca;
      }
      client = tls.connect(tlsOpts, onConnect);
    } else {
      client = net.connect(connectOpts, onConnect);
    }

    client.setTimeout((options && options.timeoutMs) || 15 * 1000);

    const processManagerData = async () => {
      if (state.processing) {
        return;
      }
      state.processing = true;
      try {
        while (!settled) {
          if (state.stage === 'AWAIT_SERVER_HELLO') {
            if (state.data.length < managerProtocol.SERVER_HELLO_LEN) {
              break;
            }
            const shBuf = state.data.subarray(0, managerProtocol.SERVER_HELLO_LEN);
            state.data = state.data.subarray(managerProtocol.SERVER_HELLO_LEN);
            const sh = managerProtocol.parseServerHello(shBuf);
            if (!Number.isFinite(sh.sTime) || Math.abs(Date.now() - sh.sTime) > maxClockSkewMs) {
              throw new Error(`ssmgr[s] handshake clock skew exceeded [${ targetHost }:${ targetPort }]`);
            }
            const psk = await managerProtocol.derivePsk(targetPassword);
            const sharedSecret = managerProtocol.computeSharedSecret(clientHello.cPriv, sh.sPub);
            const session = managerProtocol.deriveSessionKeys({
              psk,
              sharedSecret,
              cNonce: clientHello.cNonce,
              cPub: clientHello.cPub,
              sNonce: sh.sNonce,
              sPub: sh.sPub,
              sTimeBuf: sh.sTimeBuf,
            });
            if (!crypto.timingSafeEqual(sh.serverMac, session.serverMac)) {
              throw new Error(`ssmgr[s] authentication failed [${ targetHost }:${ targetPort }]`);
            }
            if (settled) {
              break;
            }
            const reqId = crypto.randomBytes(16).toString('hex');
            const c2sAad = Buffer.concat([Buffer.from('c2s:'), session.transcriptHash]);
            const encReqFrame = managerProtocol.encryptFrame(
              session.kC2S,
              {
                ts: Date.now(),
                id: reqId,
                body: data,
              },
              c2sAad
            );
            state.session = session;
            state.reqId = reqId;
            state.stage = 'AWAIT_RESPONSE';
            client.write(Buffer.concat([session.clientMac, encReqFrame]));
            continue;
          }

          if (state.stage === 'AWAIT_RESPONSE') {
            if (state.data.length < 4) {
              break;
            }
            const respLen = state.data.readUInt32BE(0);
            if (respLen < 28 || respLen > MAX_RESPONSE_BYTES) {
              throw new Error('Invalid encrypted response length');
            }
            if (state.data.length < 4 + respLen) {
              break;
            }
            const respBody = state.data.subarray(4, 4 + respLen);
            state.data = state.data.subarray(4 + respLen);
            const s2cAad = Buffer.concat([
              Buffer.from('s2c:'),
              state.session.transcriptHash,
              Buffer.from(state.reqId, 'utf8'),
            ]);
            const message = managerProtocol.decryptFrame(state.session.kS2C, respBody, s2cAad);
            if (!message || message.reqId !== state.reqId) {
              throw new Error('Response request ID mismatch');
            }
            if (!Number.isFinite(message.ts) || Math.abs(Date.now() - message.ts) > maxClockSkewMs) {
              throw new Error('Response timestamp outside allowed window');
            }
            if (message.code === 0) {
              finish(null, message.data);
            } else {
              logger.error(message);
              finish(new Error(`ssmgr[s] return an error code [${ targetHost }:${ targetPort }]: ${ message.code }`));
            }
            break;
          }

          if (state.stage === 'LEGACY_V1') {
            const message = checkDataV1(state);
            if (!message) {
              break;
            }
            if (message.code === 0) {
              finish(null, message.data);
            } else {
              logger.error(message);
              finish(new Error(`ssmgr[s] return an error code [${ targetHost }:${ targetPort }]`));
            }
            break;
          }
        }
      } catch (err) {
        logger.error(err);
        finish(err);
      } finally {
        state.processing = false;
      }
    };

    client.on('data', chunk => {
      state.data = Buffer.concat([state.data, chunk]);
      if (state.data.length > MAX_RESPONSE_BYTES + 1024) {
        finish(new Error('Response frame exceeded maximum size'));
        return;
      }
      processManagerData();
    });

    client.on('close', () => {
      if (!settled) {
        settled = true;
        reject(new Error(`ssmgr[s] connection close [${ targetHost }:${ targetPort }]`));
      }
    });

    client.on('error', err => {
      logger.error(err);
      if (!settled) {
        settled = true;
        reject(new Error(`connect to ssmgr[s] fail [${ targetHost }:${ targetPort }]`));
      }
    });

    client.on('timeout', () => {
      logger.error('timeout');
      if (!settled) {
        settled = true;
        reject(new Error(`connect to ssmgr[s] timeout [${ targetHost }:${ targetPort }]`));
      }
      client.destroy();
    });
  });
};

const getIps = async (address, hostMode = 'auto') => {
  const mode = netUtils.normalizeHostMode(hostMode);
  const cleanHost = netUtils.stripBrackets(address);
  if (!cleanHost) {
    return [];
  }
  if (netUtils.isIP(cleanHost)) {
    return [cleanHost];
  }
  if (mode === 'domain') {
    return [cleanHost];
  }
  if (mode === 'ipv6') {
    try {
      const ips6 = await dns.promises.resolve6(cleanHost);
      if (ips6 && ips6.length) {
        return [ips6[0]];
      }
    } catch {}
    try {
      const res = await dns.promises.lookup(cleanHost, { family: 6 });
      return res && res.address ? [res.address] : [];
    } catch {
      return [];
    }
  }
  try {
    const ips4 = await dns.promises.resolve4(cleanHost);
    if (ips4 && ips4.length) {
      return ips4.slice().sort();
    }
  } catch {}
  try {
    const ips6 = await dns.promises.resolve6(cleanHost);
    if (ips6 && ips6.length) {
      return ips6.slice().sort();
    }
  } catch {}
  try {
    const res = await dns.promises.lookup(cleanHost);
    return res && res.address ? [res.address] : [];
  } catch {
    return [];
  }
};

const send = async (data, options) => {
  const parsed = options && options.host
    ? netUtils.parseHostPort(options.host, options.port || port)
    : { host, port };
  const targetHost = parsed.host || host;
  const targetPort = (options && options.port) || parsed.port || port;
  const targetPassword = (options && options.password) || password;
  const hostMode = netUtils.normalizeHostMode((options && options.hostMode) || (netUtils.isIPv6(targetHost) ? 'ipv6' : 'auto'));
  const tlsOpt = options && options.tls;
  const protocolOpt = options && options.protocol;

  const ips = await getIps(targetHost, hostMode);
  if (ips.length === 0) {
    return Promise.reject(`${ targetHost } invalid ip`);
  } else if (ips.length === 1) {
    return sendMessage(data, {
      host: ips[0],
      port: targetPort,
      password: targetPassword,
      family: hostMode === 'ipv6' && !netUtils.isIP(ips[0]) ? 6 : undefined,
      tls: tlsOpt,
      protocol: protocolOpt,
    });
  } else {
    const results = await Promise.all(ips.map(ip => {
      return sendMessage(data, {
        host: ip,
        port: targetPort,
        password: targetPassword,
        tls: tlsOpt,
        protocol: protocolOpt,
      }).catch(() => {
        return null;
      });
    }));
    if (data.command === 'version') {
      let successMark = true;
      const versions = [];
      const ret = { version: '', isGfw: false };
      results.forEach(result => {
        if (result) {
          versions.push(result.version);
          if (result.isGfw) { ret.isGfw = true; }
        } else {
          successMark = false;
        }
      });
      if (versions.length === 1) {
        ret.version = versions[0];
      } else {
        const diff = versions.some((ele, index, arr) => index > 0 && ele !== arr[index - 1]);
        if (diff) {
          ret.version = versions.join(',');
        } else {
          ret.version = versions[0] + ' x ' + versions.length;
        }
      }
      ret.number = versions.length;
      return successMark ? ret : Promise.reject();
    } else if (data.command === 'flow') {
      let successMark = false;
      const flows = {};
      results.forEach(result => {
        if (result) {
          successMark = true;
          result.forEach(f => {
            if (!flows[f.port]) {
              flows[f.port] = Number(f.sumFlow) || 0;
            } else {
              flows[f.port] += Number(f.sumFlow) || 0;
            }
          });
        }
      });
      const ret = Object.keys(flows).map(m => {
        return { port: +m, sumFlow: flows[m] };
      });
      return successMark ? ret : Promise.reject();
    } else if (data.command === 'list') {
      let successMark = false;
      const ports = {};
      results.forEach(result => {
        if (result) {
          successMark = true;
          result.forEach(f => {
            if (!ports[f.port]) {
              ports[f.port] = { password: f.password, method: f.method, number: 1 };
            } else {
              ports[f.port].number += 1;
            }
          });
        }
      });
      const validResultsCount = results.filter(f => f).length;
      const ret = Object.keys(ports).filter(f => {
        return ports[f].number >= validResultsCount;
      }).map(m => {
        return { port: +m, password: ports[m].password, method: ports[m].method };
      });
      return successMark ? ret : Promise.reject();
    } else {
      const validResults = results.filter(Boolean);
      if (!validResults.length) {
        return Promise.reject(new Error(`all targets failed [${ targetHost }:${ targetPort }]`));
      }
      const random = crypto.randomInt(0, validResults.length);
      return validResults[random];
    }
  }
};

exports.send = send;
exports.getIps = getIps;
