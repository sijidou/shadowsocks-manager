const manager = appRequire('services/manager');
const serverManager = appRequire('plugins/flowSaver/server');
const account = appRequire('plugins/account/index');
const flow = appRequire('plugins/flowSaver/flow');
const user = appRequire('plugins/user/index');
const knex = appRequire('init/knex').knex;
const alipay = appRequire('plugins/alipay/index');
const paypal = appRequire('plugins/paypal/index');
const email = appRequire('plugins/email/index');
const config = appRequire('services/config').all();
const isAlipayUse = config.plugins.alipay && config.plugins.alipay.use;
const isPaypalUse = config.plugins.paypal && config.plugins.paypal.use;
const axios = require('axios');
const netUtils = appRequire('init/netUtils');
const macAccount = appRequire('plugins/macAccount/index');
const refOrder = appRequire('plugins/webgui_ref/order');
const refUser = appRequire('plugins/webgui_ref/user');
const flowPack = appRequire('plugins/webgui_order/flowPack');
const accountFlow = appRequire('plugins/account/accountFlow');

exports.getAccount = (req, res) => {
  const group = req.adminInfo.id === 1 ? -1 : req.adminInfo.group;
  account.getAccount({ group }).then(success => {
    success.forEach(account => {
      account.data = JSON.parse(account.data);
      if(account.type >= 2 && account.type <= 5) {
        const time = {
          '2': 7 * 24 * 3600000,
          '3': 30 * 24 * 3600000,
          '4': 24 * 3600000,
          '5': 3600000,
        };
        account.data.expire = account.data.create + account.data.limit * time[account.type];
        account.data.from = account.data.create;
        account.data.to = account.data.create + time[account.type];
        while(account.data.to <= Date.now()) {
          account.data.from = account.data.to;
          account.data.to = account.data.from + time[account.type];
        }
      }
    });
    success.sort((a, b) => {
      return a.port >= b.port ? 1 : -1;
    });
    res.send(success);
  }).catch(err => {
    console.log(err);
    res.status(403).end();
  });
};

exports.getOnlineAccount = (req, res) => {
  const serverId = req.query.serverId ? +req.query.serverId : 0;
  account.getOnlineAccount(serverId).then(success => {
    res.send(success);
  }).catch(err => {
    console.log(err);
    res.status(403).end();
  });
};

exports.getAccountByPort = async (req, res) => {
  try {
    const port = +req.params.port;
    const group = req.adminInfo.id === 1 ? -1 : req.adminInfo.group;
    const accountInfo = await account.getAccount({ port, group }).then(s => s[0]);
    if(!accountInfo) { return Promise.reject('account not found'); }
    if(accountInfo.data) {
      accountInfo.data = JSON.parse(accountInfo.data);
    }
    res.send(accountInfo);
  } catch(err) {
    console.log(err);
    res.status(403).end();
  }
};

exports.getOneAccount = async (req, res) => {
  try {
    const accountId = +req.params.accountId;
    const group = req.adminInfo.id === 1 ? -1 : req.adminInfo.group;
    const accountInfo = await account.getAccount({ id: accountId, group }).then(s => s[0]);
    if(!accountInfo) {
      return Promise.reject('account not found');
    }
    accountInfo.data = JSON.parse(accountInfo.data);
    accountInfo.server = accountInfo.server ? JSON.parse(accountInfo.server) : accountInfo.server;
    if(accountInfo.type >= 2 && accountInfo.type <= 5) {
      const time = {
        '2': 7 * 24 * 3600000,
        '3': 30 * 24 * 3600000,
        '4': 24 * 3600000,
        '5': 3600000,
      };
      accountInfo.data.expire = accountInfo.data.create + accountInfo.data.limit * time[accountInfo.type];
      accountInfo.data.from = accountInfo.data.create;
      accountInfo.data.to = accountInfo.data.create + time[accountInfo.type];
      while(accountInfo.data.to <= Date.now()) {
        accountInfo.data.from = accountInfo.data.to;
        accountInfo.data.to = accountInfo.data.from + time[accountInfo.type];
      }
      accountInfo.data.flowPack = await flowPack.getFlowPack(accountId, accountInfo.data.from, accountInfo.data.to);
    }
    accountInfo.publicKey = '';
    accountInfo.privateKey = '';
    if(accountInfo.key) {
      if(accountInfo.key.includes(':')) {
        accountInfo.publicKey = accountInfo.key.split(':')[0];
        accountInfo.privateKey = accountInfo.key.split(':')[1];
      } else {
        accountInfo.publicKey = accountInfo.key;
      }
    }
    await accountFlow.edit(accountInfo.id);

    const onlines = await account.getOnlineAccount();
    const serversWithoutWireGuard = await knex('server').select(['id']).where({ type: 'Shadowsocks' }).then(s => s.map(m => m.id));
    accountInfo.idle = serversWithoutWireGuard.filter(server => {
      if(accountInfo.server) {
        return accountInfo.server.includes(server);
      }
      return true;
    }).sort((a, b) => {
      return (onlines[a] || 0) - (onlines[b] || 0);
    })[0];
    return res.send(accountInfo);
  } catch(err) {
    console.log(err);
    res.status(403).end();
  }
};

exports.addAccount = async (req, res) => {
  try {
    req.checkBody('port', 'Invalid port').isInt({min: 1, max: 65535});
    req.checkBody('password', 'Invalid password').notEmpty();
    req.checkBody('time', 'Invalid time').notEmpty();
    const result = await req.getValidationResult();
    if(!result.isEmpty()) {
      result.throw();
    }
    const type = +req.body.type;
    const orderId = +req.body.orderId;
    const port = +req.body.port;
    const password = req.body.password;
    const method = req.body.method || null;
    const time = req.body.time;
    const limit = +req.body.limit;
    const flowSize = +req.body.flow;
    const autoRemove = +req.body.autoRemove || 0;
    const autoRemoveDelay = +req.body.autoRemoveDelay || 0;
    const multiServerFlow = +req.body.multiServerFlow || 0;
    const server = req.body.server ? JSON.stringify(req.body.server) : null;
    const targetUserId = req.body.user || null;
    if(req.adminInfo.id !== 1 && targetUserId) {
      const targetUser = await user.getOne(targetUserId).catch(() => null);
      if(!targetUser || targetUser.group !== req.adminInfo.group) {
        return res.status(403).end();
      }
    }
    const accountId = await account.addAccount(type, {
      port, password, method, time, limit, flow: flowSize, autoRemove, autoRemoveDelay, server, multiServerFlow, orderId,
      user: targetUserId,
    });
    res.send({ id: accountId });
  } catch(err) {
    console.log(err);
    res.status(403).end();
  }
};

exports.deleteAccount = async (req, res) => {
  try {
    const accountId = +req.params.accountId;
    if(req.adminInfo.id !== 1) {
      const existing = await account.getAccount({ id: accountId, group: req.adminInfo.group });
      if(!existing.length) {
        return res.status(403).end();
      }
    }
    await account.delAccount(accountId);
    res.send('success');
  } catch(err) {
    console.log(err);
    res.status(403).end();
  }
};

exports.changeAccountPort = async (req, res) => {
  try {
    req.checkBody('port', 'Invalid port').isInt({min: 1, max: 65535});
    const result = await req.getValidationResult();
    if(!result.isEmpty()) {
      result.throw();
    }
    const accountId = +req.params.accountId;
    if(req.adminInfo.id !== 1) {
      const existing = await account.getAccount({ id: accountId, group: req.adminInfo.group });
      if(!existing.length) {
        return res.status(403).end();
      }
    }
    const port = +req.body.port;
    await account.changePort(accountId, port);
    res.send('success');
  } catch(err) {
    console.log(err);
    res.status(403).end();
  }
};

exports.changeAccountData = async (req, res) => {
  try {
    const accountId = +req.params.accountId;
    if(req.adminInfo.id !== 1) {
      const existing = await account.getAccount({ id: accountId, group: req.adminInfo.group });
      if(!existing.length) {
        return res.status(403).end();
      }
    }
    await account.editAccount(accountId, {
      type: req.body.type,
      orderId: req.body.orderId,
      port: req.body.port,
      password: req.body.password,
      method: req.body.method,
      time: req.body.time,
      limit: +req.body.limit,
      flow: +req.body.flow,
      autoRemove: +req.body.autoRemove,
      autoRemoveDelay: +req.body.autoRemoveDelay,
      multiServerFlow: +req.body.multiServerFlow,
      server: req.body.server,
      active: 1,
    });
    if(req.body.cleanFlow) {
      flow.cleanAccountFlow(accountId);
    }
    res.send('success');
  } catch(err) {
    console.log(err);
    res.status(403).end();
  }
};

exports.changeAccountTime = (req, res) => {
  const accountId = req.params.accountId;
  const time = req.body.time;
  const check = req.body.check;
  account.editAccountTime(accountId, time, check).then(success => {
    res.send('success');
  }).catch(err => {
    console.log(err);
    res.status(403).end();
  });
};

exports.getRecentSignUpUsers = (req, res) => {
  const group = req.adminInfo.id === 1 ? -1 : req.adminInfo.group;
  const number = req.query.number ? +req.query.number : 5;
  user.getRecentSignUp(number, group).then(success => {
    return res.send(success);
  }).catch(err => {
    console.log(err);
    res.status(403).end();
  });
};

exports.getRecentLoginUsers = (req, res) => {
  const group = req.adminInfo.id === 1 ? -1 : req.adminInfo.group;
  const number = req.query.number ? +req.query.number : 5;
  user.getRecentLogin(number, group).then(success => {
    return res.send(success);
  }).catch(err => {
    console.log(err);
    res.status(403).end();
  });
};

exports.getRecentOrders = (req, res) => {
  if(!isAlipayUse) {
    return res.send([]);
  }
  const group = req.adminInfo.id === 1 ? -1 : req.adminInfo.group;
  alipay.orderListAndPaging({
    pageSize: 5,
    group,
  }).then(success => {
    return res.send(success.orders);
  }).catch(err => {
    console.log(err);
    res.status(403).end();
  });
};

exports.getPaypalRecentOrders = (req, res) => {
  if(!isPaypalUse) {
    return res.send([]);
  }
  const group = req.adminInfo.id === 1 ? -1 : req.adminInfo.group;
  paypal.orderListAndPaging({
    pageSize: 5,
    group,
  }).then(success => {
    return res.send(success.orders);
  }).catch(err => {
    console.log(err);
    res.status(403).end();
  });
};

const isPublicIp = rawIp => {
  const ip = netUtils.stripBrackets(rawIp);
  const ipVersion = netUtils.isIP(ip);
  if(!ipVersion) { return false; }
  if(ipVersion === 4) {
    const parts = ip.split('.').map(Number);
    const [a, b] = parts;
    if(a === 0 || a === 10 || a === 127) { return false; }
    if(a === 100 && b >= 64 && b <= 127) { return false; }
    if(a === 169 && b === 254) { return false; }
    if(a === 172 && b >= 16 && b <= 31) { return false; }
    if(a === 192 && b === 0) { return false; }
    if(a === 192 && b === 168) { return false; }
    if(a === 198 && (b === 18 || b === 19)) { return false; }
    if(a >= 224) { return false; }
    return true;
  }
  const lower = ip.toLowerCase();
  if(lower === '::' || lower === '::1') { return false; }
  if(lower.startsWith('fe80:') || lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('ff')) {
    return false;
  }
  if(lower.startsWith('::ffff:')) {
    return isPublicIp(lower.slice(7));
  }
  return true;
};

const ensureAdminCanAccessUser = async (req, userId) => {
  if(req.adminInfo.id === 1) { return true; }
  const targetUser = await user.getOne(+userId).catch(() => null);
  return !!(targetUser && targetUser.group === req.adminInfo.group);
};

const ensureAdminCanAccessAccount = async (req, accountId) => {
  if(req.adminInfo.id === 1) { return true; }
  const existing = await account.getAccount({ id: +accountId, group: req.adminInfo.group });
  return existing.length > 0;
};

exports.deleteUser = async (req, res) => {
  try {
    const userId = +req.params.userId;
    if(req.adminInfo.id !== 1) {
      const targetUser = await user.getOne(userId).catch(() => null);
      if(!targetUser || targetUser.group !== req.adminInfo.group || targetUser.type === 'admin') {
        return res.status(403).end();
      }
    }
    await user.delete(userId);
    return res.send('success');
  } catch(err) {
    console.log(err);
    res.status(403).end();
  }
};

exports.getUserAccount = (req, res) => {
  if(req.adminInfo.id !== 1) {
    return res.send([]);
  }
  account.getAccount().then(success => {
    success = success.filter(f => {
      return !f.userId;
    });
    res.send(success);
  }).catch(err => {
    console.log(err);
    res.status(403).end();
  });
};

exports.setUserAccount = async (req, res) => {
  try {
    const userId = +req.params.userId;
    const accountId = +req.params.accountId;
    if(!(await ensureAdminCanAccessUser(req, userId)) || !(await ensureAdminCanAccessAccount(req, accountId))) {
      return res.status(403).end();
    }
    const success = await account.editAccount(accountId, { userId });
    res.send(success);
  } catch(err) {
    console.log(err);
    res.status(403).end();
  }
};

exports.deleteUserAccount = async (req, res) => {
  try {
    const userId = +req.params.userId;
    const accountId = +req.params.accountId;
    if(!(await ensureAdminCanAccessUser(req, userId)) || !(await ensureAdminCanAccessAccount(req, accountId))) {
      return res.status(403).end();
    }
    const macAccounts = await macAccount.getAccountByAccountId(accountId);
    if(macAccounts.length) {
      return res.status(403).end();
    }
    const success = await account.editAccount(accountId, { userId: null });
    res.send(success);
  } catch(err) {
    console.log(err);
    res.status(403).end();
  }
};

exports.getUserOrders = async (req, res) => {
  if(!isAlipayUse) {
    return res.send([]);
  }
  try {
    const userId = +req.params.userId;
    if(!(await ensureAdminCanAccessUser(req, userId))) {
      return res.status(403).end();
    }
    const success = await alipay.orderList({ userId });
    res.send(success);
  } catch(err) {
    console.log(err);
    res.status(403).end();
  }
};

exports.getUserRefOrders = async (req, res) => {
  try {
    const userId = +req.params.userId;
    if(!(await ensureAdminCanAccessUser(req, userId))) {
      return res.status(403).end();
    }
    const success = await refOrder.getUserOrders(userId);
    res.send(success);
  } catch(err) {
    console.log(err);
    res.status(403).end();
  }
};

exports.getPaypalUserOrders = async (req, res) => {
  if(!isPaypalUse) {
    return res.send([]);
  }
  try {
    const userId = +req.params.userId;
    if(!(await ensureAdminCanAccessUser(req, userId))) {
      return res.status(403).end();
    }
    const success = await paypal.orderList({ userId });
    res.send(success);
  } catch(err) {
    console.log(err);
    res.status(403).end();
  }
};

exports.getOrders = (req, res) => {
  if(!isAlipayUse) {
    return res.send({
      maxPage: 0,
      page: 1,
      pageSize: 0,
      total: 0,
      orders: [],
    });
  }
  const options = {};
  if(req.adminInfo.id === 1) {
    options.group = +req.query.group;
  } else {
    options.group = req.adminInfo.group;
  }
  options.page = +req.query.page || 1;
  options.pageSize = +req.query.pageSize || 20;
  options.search = req.query.search || '';
  options.sort = req.query.sort || 'alipay.createTime_desc';
  options.start = req.query.start;
  options.end = req.query.end;

  options.filter = ( Array.isArray(req.query.filter) ? req.query.filter : [req.query.filter] ) || [];
  alipay.orderListAndPaging(options)
  .then(success => {
    res.send(success);
  }).catch(err => {
    console.log(err);
    res.status(403).end();
  });
};

exports.getCsvOrders = async (req, res) => {
  const options = {};
  if(req.adminInfo.id === 1) {
    options.group = +req.query.group;
  } else {
    options.group = req.adminInfo.group;
  }
  options.search = req.query.search || '';
  options.sort = req.query.sort || 'alipay.createTime_desc';
  options.start = req.query.start;
  options.end = req.query.end;

  options.filter = ( Array.isArray(req.query.filter) ? req.query.filter : [req.query.filter] ) || [];
  alipay.getCsvOrder(options)
  .then(success => {
    res.setHeader('Content-disposition', 'attachment; filename=download.csv');
    res.setHeader('Content-type', 'text/csv');
    res.send(success.map(m => {
      return `${ m.orderId }, ${ m.amount }, ${ m.username }`;
    }).join('\r\n'));
  }).catch(err => {
    console.log(err);
    res.status(403).end();
  });
};

exports.getRefOrders = (req, res) => {
  const options = {};
  if(req.adminInfo.id === 1) {
    options.group = +req.query.group;
  } else {
    options.group = req.adminInfo.group;
  }
  options.page = +req.query.page || 1;
  options.pageSize = +req.query.pageSize || 20;
  options.search = req.query.search || '';
  options.sort = req.query.sort || 'webgui_ref_time.createTime_desc';
  options.start = req.query.start;
  options.end = req.query.end;

  options.filter = req.query.filter || '';
  refOrder.orderListAndPaging(options)
  .then(success => {
    res.send(success);
  }).catch(err => {
    console.log(err);
    res.status(403).end();
  });
};

exports.getPaypalOrders = (req, res) => {
  if(!isPaypalUse) {
    return res.send({
      maxPage: 0,
      page: 1,
      pageSize: 0,
      total: 0,
      orders: [],
    });
  }
  const options = {};
  if(req.adminInfo.id === 1) {
    options.group = +req.query.group;
  } else {
    options.group = req.adminInfo.group;
  }
  options.page = +req.query.page || 1;
  options.pageSize = +req.query.pageSize || 20;
  options.search = req.query.search || '';
  options.sort = req.query.sort || 'paypal.createTime_desc';
  options.start = req.query.start;
  options.end = req.query.end;

  options.filter = req.query.filter || '';
  paypal.orderListAndPaging(options)
  .then(success => {
    res.send(success);
  }).catch(err => {
    console.log(err);
    res.status(403).end();
  });
};

exports.getPaypalCsvOrders = async (req, res) => {
  res.send('PP');
};

exports.getUserPortLastConnect = async (req, res) => {
  try {
    const accountId = +req.params.accountId;
    if(!(await ensureAdminCanAccessAccount(req, accountId))) {
      return res.status(403).end();
    }
    const success = await flow.getUserPortLastConnect(accountId);
    return res.send(success);
  } catch(err) {
    console.log(err);
    res.status(403).end();
  }
};

exports.sendUserEmail = async (req, res) => {
  try {
    const userId = +req.params.userId;
    const title = req.body.title;
    const content = req.body.content;
    req.checkBody('title', 'Invalid title').notEmpty();
    req.checkBody('content', 'Invalid content').notEmpty();
    const result = await req.getValidationResult();
    if(!result.isEmpty()) {
      result.throw();
    }
    if(!(await ensureAdminCanAccessUser(req, userId))) {
      return res.status(403).end();
    }
    const emailAddress = await user.getOne(userId).then(u => u.email);
    const success = await email.sendMail(emailAddress, title, content, {
      type: 'user',
    });
    return res.send(success);
  } catch(err) {
    console.log(err);
    res.status(403).end();
  }
};

exports.getAccountIp = async (req, res) => {
  try {
    const accountId = +req.params.accountId;
    const serverId = +req.params.serverId;
    if(!(await ensureAdminCanAccessAccount(req, accountId))) {
      return res.status(403).end();
    }
    const serverInfo = await knex('server').select().where({ id: serverId }).first();
    if(!serverInfo) {
      return Promise.reject('server not found');
    }
    const accountInfo = await account.getAccount({ id: accountId }).then(s => s[0]);
    if(!accountInfo) {
      return Promise.reject('account not found');
    }
    const ip = await manager.send({
      command: 'ip',
      port: accountInfo.port + serverInfo.shift,
    }, {
      host: serverInfo.host,
      port: serverInfo.port,
      password: serverInfo.password,
      hostMode: serverInfo.hostMode,
    });
    return res.send({ ip });
  } catch(err) {
    console.log(err);
    res.status(403).end();
  }
};

exports.getAccountIpFromAllServer = async (req, res) => {
  try {
    const accountId = +req.params.accountId;
    if(!(await ensureAdminCanAccessAccount(req, accountId))) {
      return res.status(403).end();
    }
    const accountInfo = await account.getAccount({ id: accountId }).then(s => s[0]);
    if(!accountInfo) {
      return Promise.reject('account not found');
    }
    const servers = await knex('server').select().where({});
    const ips = await Promise.all(servers.map(server => {
      return manager.send({
        command: 'ip',
        port: accountInfo.port + server.shift,
      }, {
        host: server.host,
        port: server.port,
        password: server.password,
        hostMode: server.hostMode,
      }).catch(() => []);
    }));
    const result = [];
    ips.forEach(ip => {
      (ip || []).forEach(i => {
        if(result.indexOf(i) < 0) { result.push(i); }
      });
    });
    return res.send({ ip: result });
  } catch(err) {
    console.log(err);
    res.status(403).end();
  }
};

exports.getAccountIpInfo = async (req, res) => {
  const rawIp = req.params.ip;
  const cleanIp = netUtils.stripBrackets(rawIp);
  if(!isPublicIp(cleanIp)) {
    return res.send(['', '']);
  }
  const encodedIp = encodeURIComponent(cleanIp);
  try {
    const { data } = await axios.get(`https://ipwho.is/${ encodedIp }`, { timeout: 5000 });
    if(data && data.success) {
      const region = [data.country || '', data.region || '', data.city || '']
        .filter((v, i, arr) => v && arr.indexOf(v) === i)
        .join(' ');
      const isp = (data.connection && (data.connection.isp || data.connection.org)) || '';
      return res.send([region, isp]);
    }
  } catch(err) {}
  try {
    const { data } = await axios.get(`https://ipapi.co/${ encodedIp }/json/`, { timeout: 5000 });
    if(data && !data.error) {
      const region = [data.country_name || '', data.region || '', data.city || '']
        .filter((v, i, arr) => v && arr.indexOf(v) === i)
        .join(' ');
      const isp = data.org || '';
      return res.send([region, isp]);
    }
  } catch(err) {}
  return res.send(['', '']);
};

exports.getAllMacAccount = (req, res) => {
  const group = req.adminInfo.id === 1 ? -1 : req.adminInfo.group;
  macAccount.getAllAccount(group).then(success => {
    return res.send(success);
  }).catch(err => {
    console.log(err);
    res.status(403).end();
  });
};

exports.resetAccountFlow = (req, res) => {
  const accountId = +req.params.accountId;
  flow.cleanAccountFlow(accountId).then(() => {
    return res.send('success');
  }).catch(err => {
    console.log(err);
    res.status(403).end();
  });
};

exports.newPortForAddAccount = async (req, res) => {
  const crypto = require('crypto');
  try {
    let newPort;
    const port = await knex('webguiSetting').select().where({
      key: 'account',
    }).then(success => {
      if(!success.length) { return Promise.reject('settings not found'); }
      success[0].value = JSON.parse(success[0].value);
      return success[0].value.port;
    });
    if(port.random) {
      const getRandomPort = () => crypto.randomInt(+port.start, +port.end + 1);
      let retry = 0;
      let myPort = getRandomPort();
      const checkIfPortExists = port => {
        let myPort = port;
        return knex('account_plugin').select()
        .where({ port }).then(success => {
          if(success.length && retry <= 30) {
            retry++;
            myPort = getRandomPort();
            return checkIfPortExists(myPort);
          } else if (success.length && retry > 30) {
            return Promise.reject('Can not get a random port');
          } else {
            return myPort;
          }
        });
      };
      newPort = await checkIfPortExists(myPort);
    } else {
      newPort = await knex('account_plugin').select()
      .whereBetween('port', [port.start, port.end])
      .orderBy('port', 'ASC').then(success => {
        const portArray = success.map(m => m.port);
        let myPort;
        for(let p = port.start; p <= port.end; p++) {
          if(portArray.indexOf(p) < 0) {
            myPort = p; break;
          }
        }
        if(myPort) {
          return myPort;
        } else {
          return Promise.reject('no port');
        }
      });
    }
    res.send({ port: newPort });
  } catch(err) {
    console.log(err);
    res.status(403).end();
  }
};

exports.getRefUserById = async (req, res) => {
  try {
    const userId = +req.params.userId;
    if(!(await ensureAdminCanAccessUser(req, userId))) {
      return res.status(403).end();
    }
    const success = await refUser.getRefUser(userId);
    res.send(success);
  } catch(err) {
    console.log(err);
    res.status(403).end();
  }
};

exports.getRefCodeById = async (req, res) => {
  try {
    const userId = +req.params.userId;
    if(!(await ensureAdminCanAccessUser(req, userId))) {
      return res.status(403).end();
    }
    const success = await refUser.getRefCode(userId);
    res.send(success);
  } catch(err) {
    console.log(err);
    res.status(403).end();
  }
};

exports.addRefCodeForUser = async (req, res) => {
  try {
    const userId = +req.params.userId;
    if(!(await ensureAdminCanAccessUser(req, userId))) {
      return res.status(403).end();
    }
    const number = req.body.number;
    const max = req.body.max;
    for(let i = 0; i < number; i++) {
      await refUser.addRefCode(userId, max);
    }
    res.send('success');
  } catch(err) {
    console.log(err);
    res.status(403).end();
  }
};

exports.deleteRefCode = async (req, res) => {
  try {
    const code = req.params.code;
    await refUser.deleteRefCode(code);
    res.send('success');
  } catch(err) {
    console.log(err);
    res.status(403).end();
  }
};

exports.deleteRefUser = async (req, res) => {
  try {
    const sourceUserId = +req.params.sourceUserId;
    const refUserId = +req.params.refUserId;
    if(!(await ensureAdminCanAccessUser(req, sourceUserId))) {
      return res.status(403).end();
    }
    await refUser.deleteRefUser(sourceUserId, refUserId);
    res.send('success');
  } catch(err) {
    console.log(err);
    res.status(403).end();
  }
};

exports.alipayRefund = async (req, res) => {
  try {
    const orderId = req.body.orderId;
    const amount = req.body.amount;
    const result = await alipay.refund(orderId, amount);
    res.send(result);
  } catch(err) {
    console.log(err);
    res.status(403).end();
  }
};

exports.getAccountAndPaging = async (req, res) => {
  try {
    const page = +req.body.page || 1;
    const pageSize = +req.body.pageSize || 20;
    const sort = req.body.sort;
    const search = req.body.search || '';
    const filter = req.body.filter || {};
    const group = req.adminInfo.id === 1 ? (filter.group >= 0 ? +filter.group : -1) : req.adminInfo.group;
    const accounts = await account.getAccountAndPaging({
      page,
      pageSize,
      search,
      sort,
      filter,
      group,
    });
    return res.send(accounts);
  } catch(err) {
    console.log(err);
    res.status(403).end();
  }
};
