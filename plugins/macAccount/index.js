const knex = appRequire('init/knex').knex;
const serverPlugin = appRequire('plugins/flowSaver/server');
const accountPlugin = appRequire('plugins/account/index');
const flow = appRequire('plugins/flowSaver/flow');
const config = appRequire('services/config').all();
const redis = appRequire('init/redis').redis;
const ciphers = appRequire('init/ciphers');
const netUtils = appRequire('init/netUtils');
const webguiTag = appRequire('plugins/webgui_tag');

const formatMacAddress = mac => String(mac || '').replace(/-/g, '').replace(/:/g, '').toLowerCase();

const MAX_LOGIN_LOG_IPS = 4096;
const loginLog = new Map();
const scanLoginLog = ip => {
  const now = Date.now();
  for (const [key, entry] of loginLog.entries()) {
    if (now - entry.time >= 10 * 60 * 1000) {
      loginLog.delete(key);
    }
  }
  const entry = loginLog.get(ip);
  if (!entry || entry.mac.length <= 10) {
    return false;
  }
  return true;
};
const loginFail = (mac, ip) => {
  let entry = loginLog.get(ip);
  if (!entry) {
    if (loginLog.size >= MAX_LOGIN_LOG_IPS) {
      const oldestKey = loginLog.keys().next().value;
      loginLog.delete(oldestKey);
    }
    entry = { mac: [ mac ], time: Date.now() };
    loginLog.set(ip, entry);
  } else if (entry.mac.indexOf(mac) < 0) {
    entry.mac.push(mac);
    entry.time = Date.now();
  }
};

const getIp = server => netUtils.resolveClientAddress(server, true);

const newAccount = (mac, userId, serverId, accountId) => {
  return knex('mac_account').insert({
    mac, userId, serverId, accountId,
  });
};

const getAccount = async (userId, group) => {
  const where = {};
  where['mac_account.userId'] = userId;
  if(group >= 0) {
    where['user.group'] = group;
  }
  const macAccounts = await knex('mac_account').select([
    'mac_account.id as id',
    'mac_account.userId as userId',
    'mac_account.mac as mac',
    'mac_account.accountId as accountId',
    'mac_account.serverId as serverId',
  ]).where(where).leftJoin('user', 'user.id', 'mac_account.userId');
  const accounts = await knex('account_plugin').where({ userId });
  await Promise.all(macAccounts.map(async macAccount => {
    const isExists = accounts.filter(f => f.id === macAccount.accountId)[0];
    if(!isExists && accounts.length) {
      await knex('mac_account').update({
        accountId: accounts[0].id
      }).where({
        id: macAccount.id
      });
      macAccount.accountId = accounts[0].id;
    }
  }));
  return macAccounts;
};

const getNoticeForUser = async (mac, ip) => {
  if(scanLoginLog(ip)) {
    return Promise.reject('ip is in black list');
  }
  const cleanMac = formatMacAddress(mac);
  const macAccount = await knex('mac_account').where({ mac: cleanMac }).then(success => success[0]);
  if(!macAccount) {
    loginFail(cleanMac, ip);
    return Promise.reject('mac account not found');
  }
  const userId = macAccount.userId;
  const noticesWithoutGroup = await knex('notice').where({ group: 0 });
  const noticesWithGroup = await knex('notice').select([
    'notice.id as id',
    'notice.title as title',
    'notice.content as content',
    'notice.time as time',
    'notice.group as group',
    'notice.autopop as autopop',
  ])
  .innerJoin('notice_group', 'notice.id', 'notice_group.noticeId')
  .innerJoin('user', 'user.group', 'notice_group.groupId')
  .where('notice.group', '>', 0)
  .where({ 'user.id': userId })
  .groupBy([
    'notice.id',
    'notice.title',
    'notice.content',
    'notice.time',
    'notice.group',
    'notice.autopop',
  ]);
  const notices = [...noticesWithoutGroup, ...noticesWithGroup ].sort((a, b) => b.time - a.time);
  return notices;
};

const getAccountForUser = async (mac, ip, opt) => {
  const noPassword = opt.noPassword;
  const noFlow = opt.noFlow;
  let type = opt.type;
  if(type !== 'WireGuard') { type = 'Shadowsocks'; }
  if(scanLoginLog(ip)) {
    return Promise.reject('ip is in black list');
  }
  const cleanMac = formatMacAddress(mac);
  const macAccount = await knex('mac_account').where({ mac: cleanMac }).then(success => success[0]);
  if(!macAccount) {
    loginFail(cleanMac, ip);
    return Promise.reject('mac account not found');
  }
  await getAccount(macAccount.userId);
  const refreshedMac = await knex('mac_account').where({ id: macAccount.id }).first() || macAccount;
  const myServerId = refreshedMac.serverId;
  const myAccountId = refreshedMac.accountId;
  const account = await knex('account_plugin').select([
    'account_plugin.id as accountId',
    'account_plugin.port',
    'account_plugin.password',
    'account_plugin.method',
    'account_plugin.multiServerFlow as multiServerFlow',
    'account_plugin.key',
  ]).where({ id: myAccountId }).first();
  const accountData = (await accountPlugin.getAccount({ id: myAccountId }))[0];
  if(!account || !accountData) {
    return Promise.reject('account not found');
  }
  accountData.data = accountData.data ? JSON.parse(accountData.data) : {};
  let startTime = 0;
  let endTime;
  let expire = 0;
  if(accountData.type >= 2 && accountData.type <= 5) {
    let timePeriod = 0;
    if(accountData.type === 2) { timePeriod = 7 * 86400 * 1000; }
    if(accountData.type === 3) { timePeriod = 30 * 86400 * 1000; }
    if(accountData.type === 4) { timePeriod = 1 * 86400 * 1000; }
    if(accountData.type === 5) { timePeriod = 3600 * 1000; }
    startTime = accountData.data.create;
    if (timePeriod > 0 && Date.now() >= startTime + timePeriod) {
      const elapsed = Math.floor((Date.now() - startTime) / timePeriod);
      startTime += elapsed * timePeriod;
    }
    endTime = startTime + timePeriod;
    expire = accountData.data.create + accountData.data.limit * timePeriod;
  }
  const isMultiServerFlow = account.multiServerFlow;
  const servers = (await serverPlugin.list({ status: false })).filter(srv => srv.type === type);
  if(!servers.length) {
    return Promise.reject('server not found');
  }
  let server = servers.filter(s => {
    return s.id === myServerId;
  })[0];
  if(!server) {
    server = servers[0];
  }
  const address = await getIp(server);
  const validServers = JSON.parse(accountData.server);
  const serverList = servers.filter(f => {
    if(!validServers) {
      return true;
    } else {
      return validServers.indexOf(f.id) >= 0;
    }
  }).map(f => {
    let serverInfo;
    const resolved = ciphers.resolveEffectiveMethod(accountData, f);
    return getIp(f).then(success => {
      serverInfo = {
        id: f.id,
        name: f.name,
        address: success,
        port: account.port + f.shift,
        method: resolved.method,
        comment: f.comment,
        endpointPort: f.wgPort,
        publicKey: f.key,
        gateway: f.net,
      };
      return serverInfo;
    }).then(success => {
      if(startTime && !noFlow) {
        return flow.getServerPortFlowWithScale(success.id, account.accountId, [startTime, endTime], isMultiServerFlow).then(s => s[0]);
      } else {
        return -1;
      }
    }).then(success => {
      serverInfo.currentFlow = success;
      if(startTime) {
        serverInfo.flow = accountData.data.flow * (isMultiServerFlow ? 1 : f.scale);
      } else {
        serverInfo.flow = -1;
      }
      serverInfo.expire = expire || null;
      return knex('account_flow').select(['status']).where({
        serverId: f.id,
        accountId: account.accountId,
      }).then(s => {
        if(!s.length) { return 'checked'; }
        return s[0].status;
      });
    }).then(success => {
      serverInfo.status = success;
      if(f.type === 'Shadowsocks') {
        if(!noPassword) {
          serverInfo.base64 = netUtils.buildSsUrl(resolved.method, account.password, serverInfo.address, serverInfo.port, serverInfo.name);
        }
      } else {
        let privateKey = account.key || '';
        if(privateKey.includes(':')) {
          privateKey = privateKey.split(':')[1];
        }
        const a = account.port % 254;
        const b = (account.port - a) / 254;
        const wgAddress = `${ f.net.split('.')[0] }.${ f.net.split('.')[1] }.${ b }.${ a + 1 }`;
        serverInfo.endpointHost = serverInfo.address;
        serverInfo.address = wgAddress;
        const wgHostFormatted = netUtils.formatHostForUrl(serverInfo.endpointHost);
        serverInfo.base64 = `wg://${ wgHostFormatted }:${ f.wgPort }?prikey=${ privateKey }&pubkey=${ f.key }&gateway=${ f.net }&address=${ wgAddress }#${ encodeURIComponent(serverInfo.name) }`;
      }
      return serverInfo;
    });
  });
  const serverReturn = await Promise.all(serverList);
  const defaultResolved = ciphers.resolveEffectiveMethod(accountData, server);
  const data = {
    default: {
      site: (config.plugins.macAccount ? config.plugins.macAccount.site : null) || config.plugins.webgui.site,
      id: server.id,
      name: server.name,
      address,
      port: account.port + server.shift,
      password: account.password,
      method: defaultResolved.method,
      comment: server.comment,
      currentFlow: startTime ? await flow.getServerPortFlowWithScale(server.id, account.accountId, [startTime, endTime], isMultiServerFlow).then(s => s[0]) : -1,
    },
    servers: serverReturn,
  };
  if(accountData.key) {
    data.default.privateKey = accountData.key.includes(':') ? accountData.key.split(':')[1] : accountData.key;
  }
  if(noPassword) {
    delete data.default.password;
  }
  if(!serverReturn.filter(f => f.name === server.name)[0] && serverReturn.length) {
    data.default.name = serverReturn[0].name;
    data.default.address = serverReturn[0].address;
  }
  return data;
};

const editAccount = (id, mac, serverId, accountId) => {
  return knex('mac_account').update({
    mac, serverId, accountId,
  }).where({ id });
};

const deleteAccount = id => {
  return knex('mac_account').delete().where({ id }).then();
};

const login = async (mac, ip) => {
  // if(scanLoginLog(ip)) {
  //   return Promise.reject('ip is in black list');
  // }
  const failNumber = await redis.scard(`Temp:MacLoginFail:${ ip }`);
  if(+failNumber >= 10) {
    return Promise.reject('mac login out of limit');
  }
  const account = await knex('mac_account').where({
    mac: formatMacAddress(mac)
  }).then(success => success[0]);
  if(!account) {
    // loginFail(mac, ip);
    await redis.sadd(`Temp:MacLoginFail:${ ip }`, mac);
    await redis.expire(`Temp:MacLoginFail:${ ip }`, 120);
    return Promise.reject('mac account not found');
  } else {
    return account;
  }
};

const getAccountByAccountId = accountId => {
  return knex('mac_account').where({
    accountId
  });
};

const getAllAccount = async group => {
  const where = {};
  if(group >= 0) {
    where['user.group'] = group;
  }
  const accounts = await knex('mac_account').select([
    'mac_account.id as id',
    'mac_account.mac as mac',
    'mac_account.userId as userId',
    'mac_account.accountId as accountId',
    'mac_account.serverId as serverId',
    'account_plugin.port as port',
  ]).leftJoin('account_plugin', 'mac_account.accountId', 'account_plugin.id')
  .leftJoin('user', 'user.id', 'mac_account.userId')
  .where(where);
  return accounts;
};

const getAccountByUserId = userId => {
  return knex('mac_account').where({
    userId
  });
};

const removeInvalidMacAccount = async () => {
  const accounts = await knex('mac_account').select([
    'mac_account.id as id',
    'mac_account.mac as mac',
    'mac_account.userId as userId',
    'mac_account.accountId as accountId',
    'mac_account.serverId as serverId',
    'user.username as username',
  ]).leftJoin('user', 'mac_account.userId', 'user.id')
  .where({});
  accounts.filter(f => {
    return f.username === null;
  }).forEach(account => {
    knex('mac_account').where({ id: account.id }).del().then();
  });
};
removeInvalidMacAccount();

const isMacAddress = mac => /^[0-9a-f]{12}$/.test(mac);

const userAddMacAccount = async (userId, mac) => {
  const macAddress = formatMacAddress(mac);
  if(!isMacAddress(macAddress)) { return Promise.reject(); }
  const currentMacAccount = await knex('mac_account').where({ userId });
  const insertData = {
    mac: macAddress,
    userId,
  };
  if(currentMacAccount.length) { return Promise.reject(); }
  const userAccount = await knex('account_plugin').where({ userId });
  if(userAccount.length) {
    insertData.accountId = userAccount[0].id;
  }
  await knex('mac_account').insert(insertData);
  return;
};

const getMacAccountForSubscribe = async (mac, ip) => {
  if(scanLoginLog(ip)) {
    return Promise.reject('ip is in black list');
  }
  const cleanMac = formatMacAddress(mac);
  const macAccount = await knex('mac_account').where({ mac: cleanMac }).then(success => success[0]);
  if(!macAccount) {
    loginFail(cleanMac, ip);
    return Promise.reject('mac account not found');
  }
  await getAccount(macAccount.userId);
  const refreshedMac = await knex('mac_account').where({ id: macAccount.id }).first() || macAccount;
  const account = await knex('account_plugin').where({
    id: refreshedMac.accountId
  }).then(s => s[0]);
  if(!account) {
    loginFail(cleanMac, ip);
    return Promise.reject('can not find account');
  }
  if(account.data) {
    account.data = JSON.parse(account.data);
  } else {
    account.data = {};
  }
  if(account.server) {
    account.server = JSON.parse(account.server);
  }
  const servers = await serverPlugin.list({ status: false });
  const visibleServers = [];
  for (const server of servers) {
    if (account.server && account.server.indexOf(server.id) < 0) {
      continue;
    }
    const tags = await webguiTag.getTags('server', server.id);
    if (tags.includes('#hide') || tags.includes('#_hide')) {
      continue;
    }
    visibleServers.push(server);
  }
  return { server: visibleServers, account };
};

const getOneMacAccount = id => {
  return knex('mac_account')
    .leftJoin('user', 'mac_account.userId', 'user.id')
    .select('mac_account.*', 'user.group as userGroup')
    .where({ 'mac_account.id': id })
    .first();
};

exports.editAccount = editAccount;
exports.newAccount = newAccount;
exports.getAccount = getAccount;
exports.getOneMacAccount = getOneMacAccount;
exports.deleteAccount = deleteAccount;
exports.getAccountForUser = getAccountForUser;
exports.getNoticeForUser = getNoticeForUser;
exports.login = login;
exports.getAccountByAccountId = getAccountByAccountId;
exports.getAllAccount = getAllAccount;
exports.getAccountByUserId = getAccountByUserId;

exports.userAddMacAccount = userAddMacAccount;
exports.getMacAccountForSubscribe = getMacAccountForSubscribe;
