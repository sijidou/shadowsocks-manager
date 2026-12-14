const log4js = require('log4js');
const logger = log4js.getLogger('account');
const cluster = require('cluster');
const process = require('process');
const redis = appRequire('init/redis').redis;
const knex = appRequire('init/knex').knex;
const cron = appRequire('init/cron');
const flow = appRequire('plugins/flowSaver/flow');
const manager = appRequire('services/manager');
const config = appRequire('services/config').all();
const webguiTag = appRequire('plugins/webgui_tag');
const { createHash, randomInt: cryptoRandomInt } = require('crypto');
const ciphers = appRequire('init/ciphers');
const wgUtils = appRequire('init/wgUtils');
let acConfig = {};
if(config.plugins.account_checker && config.plugins.account_checker.use) {
  acConfig = config.plugins.account_checker;
}
const speed = acConfig.speed || 5;
const sleepTime = 100;
const accountFlow = appRequire('plugins/account/accountFlow');
const accountPlugin = appRequire('plugins/account');
const isTelegram = config.plugins.webgui_telegram && config.plugins.webgui_telegram.use;
let telegram;
if(isTelegram) {
  telegram = appRequire('plugins/webgui_telegram/admin');
}

const sleep = time => new Promise(resolve => setTimeout(resolve, time));

const randomInt = max => {
  if (!max || max <= 1) { return 1; }
  return cryptoRandomInt(1, Math.floor(max) + 1);
};

const modifyAccountFlow = async (serverId, accountId, nextCheckTime) => {
  await knex('account_flow').update({
    checkTime: Date.now(),
    nextCheckTime,
  }).where({ serverId, accountId });
};

const portList = {};
const updatePorts = async server => {
  if(!portList[server.id] || Date.now() - portList[server.id].update >= 35 * 1000) {
    const list = await manager.send({ command: 'list' }, {
      host: server.host,
      port: server.port,
      password: server.password,
      hostMode: server.hostMode,
    });
    const map = new Map();
    const ports = [];
    list.forEach(m => {
      ports.push(m.port);
      map.set(+m.port, m);
    });
    portList[server.id] = {
      ports,
      map,
      update: Date.now(),
    };
  }
  return portList[server.id];
};

const isPortExists = async (server, account) => {
  const info = await updatePorts(server);
  return info.ports.includes(server.shift + account.port);
};

const isAccountActive = (server, account) => {
  return !!account.active;
};

const hasServer = (server, account) => {
  if(!account.server) { return true; }
  const serverList = JSON.parse(account.server);
  if(serverList.indexOf(server.id) >= 0) { return true; }
  modifyAccountFlow(server.id, account.id, Date.now() + randomInt(7 * 24 * 3600 * 1000));
  return false;
};

const isExpired = (server, account) => {
  if(account.type >= 2 && account.type <= 5) {
    let timePeriod = 0;
    if(account.type === 2) { timePeriod = 7 * 86400 * 1000; }
    if(account.type === 3) { timePeriod = 30 * 86400 * 1000; }
    if(account.type === 4) { timePeriod = 1 * 86400 * 1000; }
    if(account.type === 5) { timePeriod = 3600 * 1000; }
    const data = JSON.parse(account.data);
    const expireTime = data.create + data.limit * timePeriod;
    account.expireTime = expireTime;
    let nextCheckTime = data.create;
    while(nextCheckTime <= Date.now()) {
      nextCheckTime += timePeriod;
    }
    if(expireTime <= Date.now() || data.create >= Date.now()) {
      if(account.active && account.autoRemove && expireTime + account.autoRemoveDelay < Date.now()) {
        accountPlugin.delAccount(account.id);
      } else if(account.active && account.autoRemove && expireTime + account.autoRemoveDelay >= Date.now()) {
        modifyAccountFlow(server.id, account.id, expireTime + account.autoRemoveDelay);
      } else if(account.active && !account.autoRemove) {
        modifyAccountFlow(server.id, account.id, Date.now() + randomInt(7 * 24 * 3600 * 1000));
      }
      return true;
    } else {
      modifyAccountFlow(server.id, account.id, nextCheckTime);
      return false;
    }
  } else {
    modifyAccountFlow(server.id, account.id, Date.now() + 24 * 3600 * 1000);
    return false;
  }
};

const isBaned = async (server, account) => {
  const accountFlowInfo = await knex('account_flow').where({
    serverId: server.id,
    accountId: account.id,
    status: 'ban',
  }).then(s => s[0]);
  if(!accountFlowInfo) { return false; }
  if(!accountFlowInfo.autobanTime || Date.now() > accountFlowInfo.autobanTime) {
    await knex('account_flow').update({ status: 'checked' }).where({ id: accountFlowInfo.id });
    return false;
  }
  await knex('account_flow').update({ nextCheckTime: accountFlowInfo.autobanTime }).where({ id: accountFlowInfo.id });
  return true;
};

const isOverFlow = async (server, account) => {
  let realFlow = 0;
  const writeFlow = async (serverId, accountId, flowVal) => {
    const exists = await knex('account_flow').where({ serverId, accountId }).then(s => s[0]);
    if(exists) {
      await knex('account_flow').update({
        flow: flowVal,
        checkTime: Date.now(),
        checkFlowTime: Date.now(),
      }).where({ id: exists.id });
    }
  };
  const writeFlowForOtherServer = async (serverId, accountId) => {
    await knex('account_flow').update({
      checkFlowTime: Date.now(),
    }).where({
      accountId
    })
    .whereNotIn('serverId', [ serverId ])
    .where('flow', '>', 0);
  };
  const checkFlowForOtherServer = async (serverId, accountId) => {
    await knex('account_flow').update({
      nextCheckTime: Date.now(),
    }).where({
      accountId
    }).whereNotIn('serverId', [ serverId ]);
  };
  if((account.type >= 2 && account.type <= 5) || (account.type === 1 && account.data)) {
    let timePeriod = 0;
    if(account.type === 2) { timePeriod = 7 * 86400 * 1000; }
    if(account.type === 3) { timePeriod = 30 * 86400 * 1000; }
    if(account.type === 4) { timePeriod = 1 * 86400 * 1000; }
    if(account.type === 5) { timePeriod = 3600 * 1000; }
    const data = JSON.parse(account.data);
    if(data.flow <= 0) { return false; }
    let startTime = data.create;
    if (account.type === 1) {
      startTime = Date.now() - 24 * 60 * 60 * 1000 * 365 * 3;
    } else {
      while(startTime + timePeriod <= Date.now()) {
        startTime += timePeriod;
      }
    }
    const endTime = Date.now();

    const isMultiServerFlow = !!account.multiServerFlow;

    let servers = [];
    if(isMultiServerFlow) {
      servers = await knex('server').where({});
    } else {
      servers = await knex('server').where({ id: server.id });
    }

    const flows = await flow.getFlowFromSplitTimeWithScale(servers.map(m => m.id), account.id, startTime, endTime);
    const serverObj = {};
    servers.forEach(srv => {
      serverObj[srv.id] = srv;
    });
    flows.forEach(flo => {
      flo.forEach(f => {
        if(serverObj[f.id]) {
          const val = Number(f.sumFlow) || 0;
          if(!serverObj[f.id].flow) {
            serverObj[f.id].flow = val;
          } else {
            serverObj[f.id].flow += val;
          }
        }
      });
    });
    let sumFlow = 0;
    for(const s in serverObj) {
      const flowVal = Number(serverObj[s].flow) || 0;
      if(+s === server.id) { realFlow = flowVal; }
      sumFlow += Math.ceil(flowVal * serverObj[s].scale);
    }

    const flowPacks = await knex('webgui_flow_pack').where({ accountId: account.id }).whereBetween('createTime', [startTime, endTime]);
    const flowWithFlowPacks = flowPacks.reduce((a, b) => {
      return { flow: a.flow + b.flow };
    }, { flow: data.flow }).flow;
    await writeFlow(server.id, account.id, realFlow);
    if(account.multiServerFlow && sumFlow < flowWithFlowPacks) {
      await writeFlowForOtherServer(server.id, account.id);
    }
    if(account.multiServerFlow && sumFlow >= flowWithFlowPacks) {
      await checkFlowForOtherServer(server.id, account.id);
    }
    return sumFlow >= flowWithFlowPacks;
  } else {
    await writeFlow(server.id, account.id, 0);
    return false;
  }
};

const deletePort = async (server, account) => {
  const portNumber = server.shift + account.port;
  await manager.send({
    command: 'del',
    port: portNumber,
  }, {
    host: server.host,
    port: server.port,
    password: server.password,
    hostMode: server.hostMode,
  }).catch(() => {});
};

const generateAccountKey = async account => {
  const { publicKey, privateKey } = wgUtils.generateKeyPair();
  await knex('account_plugin').update({
    key: `${publicKey}:${privateKey}`,
  }).where({ id: account.id });
  return publicKey;
};

const addPort = async (server, account) => {
  if(server.type === 'WireGuard') {
    let publicKey = account.key;
    if(!publicKey) {
      publicKey = await generateAccountKey(account);
    }
    if(publicKey.includes(':')) {
      publicKey = publicKey.split(':')[0];
    }
    const portNumber = server.shift + account.port;
    await manager.send({
      command: 'add',
      port: portNumber,
      password: publicKey,
    }, {
      host: server.host,
      port: server.port,
      password: server.password,
      hostMode: server.hostMode,
    }).catch(() => {});
  } else if(server.type === 'Trojan') {
    const portNumber = account.port;
    const pwd = createHash('sha224')
      .update(`${portNumber}:${account.password}`, 'utf8')
      .digest('hex');
    await manager.send({
      command: 'add',
      port: portNumber,
      password: pwd,
    }, {
      host: server.host,
      port: server.port,
      password: server.password,
      hostMode: server.hostMode,
    }).catch(() => {});
  } else if(server.type === 'Shadowsocks') {
    const portNumber = server.shift + account.port;
    const resolved = ciphers.resolveEffectiveMethod(account, server);
    await manager.send({
      command: 'add',
      port: portNumber,
      password: account.password,
      method: resolved.method,
    }, {
      host: server.host,
      port: server.port,
      password: server.password,
      hostMode: server.hostMode,
    }).catch(() => {});
  }
};

const syncPort = async (server, account) => {
  if (server.type !== 'Shadowsocks') { return; }
  const portNumber = server.shift + account.port;
  const resolved = ciphers.resolveEffectiveMethod(account, server);
  await manager.send({
    command: 'pwd',
    port: portNumber,
    password: account.password,
    method: resolved.method,
  }, {
    host: server.host,
    port: server.port,
    password: server.password,
    hostMode: server.hostMode,
  }).catch(() => {});
};

const deleteExtraPorts = async serverInfo => {
  try {
    const currentPorts = await manager.send({ command: 'list' }, {
      host: serverInfo.host,
      port: serverInfo.port,
      password: serverInfo.password,
      hostMode: serverInfo.hostMode,
    });
    const accounts = await knex('account_plugin').where({});
    const accountObj = {};
    accounts.forEach(account => {
      accountObj[account.port] = account;
    });
    for(const p of currentPorts) {
      if(accountObj[p.port - serverInfo.shift]) { continue; }
      await sleep(sleepTime);
      await deletePort(serverInfo, { port: p.port - serverInfo.shift });
    }
  } catch(err) {
    logger.error(err);
  }
};

const checkAccount = async (serverId, accountId) => {
  try {
    const serverInfo = await knex('server').where({ id: serverId }).then(s => s[0]);
    if(!serverInfo) {
      await knex('account_flow').delete().where({ serverId });
      return;
    }
    const accountInfo = await knex('account_plugin').where({ id: accountId }).then(s => s[0]);
    if(!accountInfo) {
      await knex('account_flow').delete().where({ serverId, accountId });
      return;
    }

    const tags = await webguiTag.getTags('server', serverId);
    if(tags.includes('#_pause') || tags.includes('#pause')) {
      return;
    }

    const portInfo = await updatePorts(serverInfo);
    const targetPort = serverInfo.shift + accountInfo.port;
    const exists = portInfo.ports.includes(targetPort);

    if(!isAccountActive(serverInfo, accountInfo)) {
      exists && await deletePort(serverInfo, accountInfo);
      return;
    }

    if(!hasServer(serverInfo, accountInfo)) {
      exists && await deletePort(serverInfo, accountInfo);
      return;
    }

    if(isExpired(serverInfo, accountInfo)) {
      exists && await deletePort(serverInfo, accountInfo);
      return;
    }

    if(await isBaned(serverInfo, accountInfo)) {
      exists && await deletePort(serverInfo, accountInfo);
      return;
    }

    if(await isOverFlow(serverInfo, accountInfo)) {
      exists && await deletePort(serverInfo, accountInfo);
      return;
    }

    if (!exists) {
      await addPort(serverInfo, accountInfo);
    } else if (serverInfo.type === 'Shadowsocks') {
      const remotePort = portInfo.map.get(targetPort);
      const resolved = ciphers.resolveEffectiveMethod(accountInfo, serverInfo);
      if (remotePort && (remotePort.password !== accountInfo.password || (remotePort.method && remotePort.method !== resolved.method))) {
        await syncPort(serverInfo, accountInfo);
        remotePort.password = accountInfo.password;
        remotePort.method = resolved.method;
      }
    }
  } catch(err) {
    logger.error(err);
  }
};

let time = 120;
cron.loop(
  async() => {
    const start = Date.now();
    try {
      await sleep(sleepTime);
      const servers = await knex('server').where({});
      const totalAccounts = await knex('account_plugin').select([ 'id' ]);
      for(const server of servers) {
        await sleep(1000);
        await deleteExtraPorts(server);
      }
      await sleep(sleepTime);
      if(servers.length * totalAccounts.length > 1000) {
        const ids = await knex('account_flow')
        .select(['id'])
        .orderBy('id', 'ASC')
        .limit(Math.ceil(servers.length * totalAccounts.length / 1000));
        await knex('account_flow').delete()
        .whereIn('id', ids.map(m => m.id));
      }

      const accounts = await knex('account_plugin').select([
        'account_plugin.id as id',
      ])
      .count('account_flow.serverId as count')
      .leftOuterJoin('account_flow', 'account_flow.accountId', 'account_plugin.id')
      .groupBy('account_plugin.id')
      .having('count', '<', servers.length);

      for(const account of accounts) {
        await sleep(sleepTime);
        await accountFlow.add(account.id);
      }
      const end = Date.now();
      if(end - start <= time * 1000) {
        await sleep(time * 1000 - (end - start));
      }
      if(time <= 600) { time += 10; }
    } catch(err) {
      logger.error(err);
      const end = Date.now();
      if(end - start <= time * 1000) {
        await sleep(time * 1000 - (end - start));
      }
    }
  },
  'AccountCheckerDeleteExtraPorts',
  360,
);

cron.minute(async () => {
  await knex('account_flow').delete()
  .where('nextCheckTime', '<', Date.now() - 3 * 60 * 60 * 1000)
  .orderBy('nextCheckTime', 'asc');
}, 'DeleteInvalidAccountFlow', 30);

cron.minute(async () => {
  const servers = await knex('server').select();
  for(const server of servers) {
    const tags = await webguiTag.getTags('server', server.id);
    const checkServerStatus = async (srv, retry = 0) => {
      try {
        const result = await manager.send({ command: 'version' }, {
          host: srv.host,
          port: srv.port,
          password: srv.password,
          hostMode: srv.hostMode,
        });
        if(result.isGfw && !tags.includes('#_hide') && tags.includes('#autohide')) {
          await webguiTag.addTags('server', srv.id, ['#_hide']);
          isTelegram && telegram.push(`服务器[${ srv.id }][${ srv.name }]已离线`);
        } else if (tags.includes('#_hide')) {
          await webguiTag.delTags('server', srv.id, ['#_hide']);
          isTelegram && telegram.push(`服务器[${ srv.id }][${ srv.name }]已重新上线`);
        }
        if(result.isGfw && !tags.includes('#_pause') && tags.includes('#autopause')) {
          await webguiTag.addTags('server', srv.id, ['#_pause']);
        } else if (tags.includes('#_pause')) {
          await webguiTag.delTags('server', srv.id, ['#_pause']);
        }
      } catch(err) {
        if(retry < 3) {
          logger.error('server', srv.id, srv.name, 'retry', retry, err);
          await sleep(10 * 1000);
          await checkServerStatus(srv, retry + 1);
          return;
        }
        if(!tags.includes('#_hide') && tags.includes('#autohide')) {
          await webguiTag.addTags('server', srv.id, ['#_hide']);
          isTelegram && telegram.push(`服务器[${ srv.id }][${ srv.name }]已离线`);
        }
        if(!tags.includes('#_pause') && tags.includes('#autopause')) {
          await webguiTag.addTags('server', srv.id, ['#_pause']);
        }
      }
    };
    checkServerStatus(server);
  }
}, 'CheckServerStatus', 3);

(async () => {
  const serverNumber = await knex('server').select(['id']).then(s => s.length);
  const accountNumber = await knex('account_plugin').select(['id']).then(s => s.length);
  if(serverNumber * accountNumber > 300) {
    while(true) {
      try {
        const accountLeft = await redis.lpop('CheckAccount:Queue');
        const accountRight = await redis.rpop('CheckAccount:Queue');
        const queueLength = await redis.llen('CheckAccount:Queue');
        if(!accountLeft || queueLength < 10) {
          const mark = await redis.setnx('CheckAccount:Mark', 1);
          if(mark) {
            redis.expire('CheckAccount:Mark', 5);
            let accounts = [];
            try {
              const datas = await knex('account_flow').select()
              .where('nextCheckTime', '<', Date.now())
              .orderBy('nextCheckTime', 'desc')
              // .limit(200)
              .offset(0);
              accounts = [...accounts, ...datas];
            } catch(err) {
              logger.error(err);
            }
            try {
              const datas = await knex('account_flow').select()
              .where('updateTime', '>', Date.now() - 8 * 60 * 1000)
              .where('checkFlowTime', '<', Date.now() - 10 * 60 * 1000)
              .whereNotIn('id', accounts.map(account => account.id))
              .orderBy('updateTime', 'desc')
              .limit(50)
              .offset(0);
              accounts = [...accounts, ...datas];
            } catch(err) { logger.error(err); }
            try {
              datas = await knex('account_flow').select()
              .whereNotIn('id', accounts.map(account => account.id))
              .orderByRaw('rand()').limit(accounts.length < 30 ? 35 - accounts.length : 5);
              accounts = [...accounts, ...datas];
            } catch(err) { }
            try {
              datas = await knex('account_flow').select()
              .whereNotIn('id', accounts.map(account => account.id))
              .orderByRaw('random()').limit(accounts.length < 30 ? 35 - accounts.length : 5);
              accounts = [...accounts, ...datas];
            } catch(err) { }
            if(accounts.length) {
              logger.info(`Add [${ accounts.length }] elements to queue`);
              await redis.lpush('CheckAccount:Queue', accounts.map(m => `${ m.serverId }:${ m.accountId }`));
            }
            redis.del('CheckAccount:Mark');
            await sleep(5000);
          };
        }
        if(accountLeft) {
          const serverId = +accountLeft.split(':')[0];
          const accountId = +accountLeft.split(':')[1];
          const start = Date.now();
          await checkAccount(serverId, accountId).catch(err => {});
          if(Date.now() - start < (1000 / speed)) {
            await sleep(1000 / speed - (Date.now() - start));
          }
        }
        if(accountRight) {
          const serverId = +accountRight.split(':')[0];
          const accountId = +accountRight.split(':')[1];
          const start = Date.now();
          await checkAccount(serverId, accountId).catch(err => {});
          if(Date.now() - start < (1000 / speed)) {
            await sleep(1000 / speed - (Date.now() - start));
          }
        }
      }
      catch(err) {
        logger.error(err);
        await sleep(5000);
      }
    }
  } else {
    while(true) {
      await sleep(randomInt(2000));
      const start = Date.now();
      let accounts = [];
      const redis = appRequire('init/redis').redis;
      const keys = await redis.keys('CheckAccount:*');
      const ids = keys.length === 0 ? [] : (await redis.mget(keys)).map(m => JSON.parse(m)).reduce((a, b) => {
        return b ? [...a, ...b] : a;
      }, []);
      try {
        const datas = await knex('account_flow').select()
        .where('nextCheckTime', '<', Date.now())
        .whereNotIn('id', ids)
        .orderBy('nextCheckTime', 'asc')
        .limit(400)
        .offset(0);
        accounts = [...accounts, ...datas];
      } catch(err) { logger.error(err); }
      try {
        const datas = await knex('account_flow').select()
        .whereNotIn('id', ids)
        .whereNotIn('id', accounts.map(account => account.id))
        .where('updateTime', '>', Date.now() - 8 * 60 * 1000)
        .where('checkFlowTime', '<', Date.now() - 10 * 60 * 1000)
        .orderBy('updateTime', 'desc')
        .limit(400)
        .offset(0);
        accounts = [...accounts, ...datas];
      } catch(err) { logger.error(err); }
      try {
        datas = await knex('account_flow').select()
        .whereNotIn('id', ids)
        .whereNotIn('id', accounts.map(account => account.id))
        .orderByRaw('rand()').limit(accounts.length < 30 ? 35 - accounts.length : 5);
        accounts = [...accounts, ...datas];
      } catch(err) { }
      try {
        datas = await knex('account_flow').select()
        .whereNotIn('id', ids)
        .whereNotIn('id', accounts.map(account => account.id))
        .orderByRaw('random()').limit(accounts.length < 30 ? 35 - accounts.length : 5);
        accounts = [...accounts, ...datas];
      } catch(err) { }

      try {
        if(accounts.length <= 120) {
          for(const account of accounts) {
            const start = Date.now();
            await checkAccount(account.serverId, account.accountId).catch(err => {});
            const time = 60 * 1000 / accounts.length - (Date.now() - start);
            await sleep((time <= 0 || time > sleepTime) ? sleepTime : time);
          }
        } else {
          await Promise.all(accounts.map((account, index) => {
            return sleep(index * (60 + Math.ceil(accounts.length % 10)) * 1000 / accounts.length).then(() => {
              return checkAccount(account.serverId, account.accountId).catch(err => {});
            });
          }));
        }
        if(accounts.length) {
          await redis.set(`CheckAccount:${ process.uptime() }:${ cluster.worker ? cluster.worker.id : 0 }`, JSON.stringify(accounts.map(account => account.id)), 'EX', 45);
          logger.info(`check ${ accounts.length } accounts, ${ Date.now() - start } ms`);
          if(accounts.length < 30) {
            await sleep((30 - accounts.length) * 1000);
          }
        } else {
          logger.info('no need to check');
          await sleep(30 * 1000);
        }
      } catch (err) {
        const end = Date.now();
        if(end - start <= 60 * 1000) {
          await sleep(60 * 1000 - (end - start));
        }
      }
    }
  }
})();

