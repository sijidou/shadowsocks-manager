const knex = appRequire('init/knex').knex;
const manager = appRequire('services/manager');
const ciphers = appRequire('init/ciphers');
const { createHash } = require('crypto');

const add = async accountId => {
  const servers = await knex('server').select();
  const accountInfo = await knex('account_plugin').where({ id: accountId }).then(s => s[0]);
  const addAccountFlow = async (server, accountId) => {
    const accountFlowInfo = await knex('account_flow').where({ serverId: server.id, accountId }).then(s => s[0]);
    if(accountFlowInfo) { return; }
    await knex('account_flow').insert({
      serverId: server.id,
      accountId,
      port: accountInfo.port + server.shift,
      nextCheckTime: Date.now(),
    });
  };
  await Promise.all(servers.map(server => {
    return addAccountFlow(server, accountId);
  }));
  return;
};

const del = async accountId => {
  await knex('account_flow').delete().where({ accountId });
  return;
};

const pwd = async (accountId, password) => {
  const servers = await knex('server').select();
  let accountServers = servers;
  const accountInfo = await knex('account_plugin').where({ id: accountId }).then(s => s[0]);
  if (!accountInfo) { return; }
  if(accountInfo.server) {
    accountServers = servers.filter(f => {
      return JSON.parse(accountInfo.server).indexOf(f.id) >= 0;
    });
  }
  await Promise.all(accountServers.map(server => {
    if(server.type === 'WireGuard') {
      let publicKey = accountInfo.key;
      if(!publicKey) {
        return Promise.resolve();
      }
      if(publicKey.includes(':')) {
        publicKey = publicKey.split(':')[0];
      }
      return manager.send({
        command: 'pwd',
        port: accountInfo.port + server.shift,
        password: publicKey,
      }, {
        host: server.host,
        port: server.port,
        password: server.password,
        hostMode: server.hostMode,
      }).catch(() => {});
    } else if(server.type === 'Trojan') {
      const hashPwd = createHash('sha224')
        .update(`${accountInfo.port}:${password}`, 'utf8')
        .digest('hex');
      return manager.send({
        command: 'add',
        port: accountInfo.port,
        password: hashPwd,
      }, {
        host: server.host,
        port: server.port,
        password: server.password,
        hostMode: server.hostMode,
      }).catch(() => {});
    } else if(server.type === 'Shadowsocks'){
      const resolved = ciphers.resolveEffectiveMethod(
        { ...accountInfo, password },
        server
      );
      return manager.send({
        command: 'pwd',
        port: accountInfo.port + server.shift,
        password,
        method: resolved.method,
      }, {
        host: server.host,
        port: server.port,
        password: server.password,
        hostMode: server.hostMode,
      }).catch(() => {});
    }
    return Promise.resolve();
  }));
};

const edit = async accountId => {
  const servers = await knex('server').select();
  const accountInfo = await knex('account_plugin').where({ id: accountId }).then(s => s[0]);
  if (!accountInfo) { return; }
  await Promise.all(servers.map(server => {
    return knex('account_flow').update({
      port: accountInfo.port + server.shift,
      nextCheckTime: Date.now(),
    }).where({
      serverId: server.id,
      accountId,
    });
  }));
  return;
};

const server = async serverId => {
  const srv = await knex('server').where({ id: serverId }).then(s => s[0]);
  if (!srv) { return; }
  const accounts = await knex('account_plugin').where({});
  for(const account of accounts) {
    const exists = await knex('account_flow').where({
      serverId,
      accountId: account.id
    }).then(s => s[0]);
    if(!exists) {
      await knex('account_flow').insert({
        serverId: srv.id,
        accountId: account.id,
        port: account.port + srv.shift,
        nextCheckTime: Date.now(),
      });
    } else {
      await knex('account_flow').update({
        port: account.port + srv.shift,
        nextCheckTime: Date.now(),
      }).where({
        serverId: srv.id,
        accountId: account.id,
      });
    }
  }
};

const updateFlow = async (serverId, accountId, flow) => {
  const numericFlow = Number(flow) || 0;
  if (!accountId || numericFlow <= 0) { return; }
  await knex('account_flow').where({
    serverId,
    accountId,
  }).update({
    flow: knex.raw('COALESCE(flow, 0) + ?', [numericFlow]),
    updateTime: Date.now(),
  });
};

exports.add = add;
exports.del = del;
exports.pwd = pwd;
exports.edit = edit;
exports.addServer = server;
exports.editServer = server;
exports.updateFlow = updateFlow;
