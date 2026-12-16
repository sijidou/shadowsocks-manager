const user = appRequire('plugins/user/index');
const account = appRequire('plugins/account/index');
const accountPlugin = account;
const flow = appRequire('plugins/flowSaver/flow');
const moment = require('moment');
const knex = appRequire('init/knex').knex;
const emailPlugin = appRequire('plugins/email/index');
const orderPlugin = appRequire('plugins/webgui_order');
const groupPlugin = appRequire('plugins/group');
const config = appRequire('services/config').all();
const giftcard = appRequire('plugins/giftcard');
const log4js = require('log4js');
const logger = log4js.getLogger('webgui');
const ref = appRequire('plugins/webgui_ref/index');
const refUser = appRequire('plugins/webgui_ref/user');
const refOrder = appRequire('plugins/webgui_ref/order');
const crypto = require('crypto');
const flowPack = appRequire('plugins/webgui_order/flowPack');
const alipayPlugin = appRequire('plugins/alipay/index');
const macAccountPlugin = appRequire('plugins/macAccount/index');
const accountFlow = appRequire('plugins/account/accountFlow');
const webguiTag = appRequire('plugins/webgui_tag');
const alipay = appRequire('plugins/alipay/index');
const webguiFreeAccount = appRequire('plugins/webgui_free_account/index');
const ciphers = appRequire('init/ciphers');
const netUtils = appRequire('init/netUtils');

exports.getAccount = async (req, res) => {
  try {
    const userId = req.session.user;
    const accounts = await account.getAccount({ userId, orderById: true });
    const showAccountOrderName = await knex('webguiSetting').select().where({
      key: 'account',
    }).then(success => {
      if(!success.length) { return false; }
      const result = JSON.parse(success[0].value);
      return !!result.showAccountOrderName;
    });
    const onlines = await accountPlugin.getOnlineAccount();
    const allServers = await knex('server').select(['id', 'type', 'method']);
    const tagsByServerId = {};
    await Promise.all(allServers.map(async s => {
      tagsByServerId[s.id] = await webguiTag.getTags('server', s.id);
    }));
    const shadowsocksServers = allServers.filter(s => s.type === 'Shadowsocks').map(s => ({ ...s, tags: tagsByServerId[s.id] || [] }));
    const wireguardServers = allServers.filter(s => s.type === 'WireGuard').map(s => ({ ...s, tags: tagsByServerId[s.id] || [] }));
    const trojanServers = allServers.filter(s => s.type === 'Trojan').map(s => ({ ...s, tags: tagsByServerId[s.id] || [] }));
    for(const acc of accounts) {
      acc.data = JSON.parse(acc.data);
      if (acc.type >= 2 && acc.type <= 5) {
        const time = {
          '2': 7 * 24 * 3600000,
          '3': 30 * 24 * 3600000,
          '4': 24 * 3600000,
          '5': 3600000,
        };
        acc.data.expire = acc.data.create + acc.data.limit * time[acc.type];
        acc.data.from = acc.data.create;
        acc.data.to = acc.data.create + time[acc.type];
        while (acc.data.to <= Date.now()) {
          acc.data.from = acc.data.to;
          acc.data.to = acc.data.from + time[acc.type];
        }
        acc.data.flowPack = await flowPack.getFlowPack(acc.id, acc.data.from, acc.data.to);
      }
      acc.server = acc.server ? JSON.parse(acc.server) : acc.server;
      acc.publicKey = '';
      acc.privateKey = '';
      if(acc.key) {
        if(acc.key.includes(':')) {
          acc.publicKey = acc.key.split(':')[0];
          acc.privateKey = acc.key.split(':')[1];
        } else {
          acc.publicKey = acc.key;
        }
      }
      await accountFlow.edit(acc.id);

      const allowedSsServers = shadowsocksServers.filter(s => !acc.server || acc.server.includes(s.id));
      const checkSs = allowedSsServers.length ? allowedSsServers : shadowsocksServers;
      if(checkSs.length) {
        const statuses = checkSs.map(s => ciphers.resolveEffectiveMethod(acc, s, ciphers.DEFAULT_FALLBACK_METHOD));
        acc.effectiveMethod = statuses[0].method;
        acc.needsUpgrade = statuses.some(st => st.needsUpgrade);
        acc.isFallback = statuses.some(st => st.isFallback);
      } else {
        const st = ciphers.resolveEffectiveMethod(acc, null, ciphers.DEFAULT_FALLBACK_METHOD);
        acc.effectiveMethod = st.method;
        acc.needsUpgrade = st.needsUpgrade;
        acc.isFallback = st.isFallback;
      }

      const getIdleServer = servers => {
        return servers.filter(server => {
          if(server.tags.includes('#hide') || server.tags.includes('#_hide')) {
            return false;
          }
          if(acc.server) {
            return acc.server.includes(server.id);
          }
          return true;
        }).sort((a, b) => {
          return (onlines[a.id] || 0) - (onlines[b.id] || 0);
        })[0];
      };
      if(getIdleServer(shadowsocksServers)) {
        acc.idle = getIdleServer(shadowsocksServers).id;
      } else if(getIdleServer(wireguardServers)) {
        acc.idle = getIdleServer(wireguardServers).id;
      } else if(getIdleServer(trojanServers)) {
        acc.idle = getIdleServer(trojanServers).id;
      }
      if(!showAccountOrderName) {
        delete acc.orderName;
      }
    }
    res.send(accounts);
  } catch (err) {
    console.log(err);
    res.status(403).end();
  }
};

exports.getAccountUsage = async (req, res) => {
  try {
    const userId = req.session.user;
    const accounts = await account.getAccount({ userId });
    webguiFreeAccount.setAccount(userId).catch(() => {});
    const day = [
      moment().startOf('day').valueOf(),
      moment().add(1, 'day').startOf('day').valueOf(),
    ];
    const week = [
      moment().startOf('week').valueOf(),
      moment().add(1, 'week').startOf('week').valueOf(),
    ];
    const month = [
      moment().startOf('month').valueOf(),
      moment().add(1, 'month').startOf('month').valueOf(),
    ];
    const dayFlow = await Promise.all(accounts.map(m => {
      return flow.getServerPortFlowWithScale(null, m.id, day, true).then(s => s[0]);
    })).then(s => s.reduce((a, b) => a + b, 0));
    const weekFlow = await Promise.all(accounts.map(m => {
      return flow.getServerPortFlowWithScale(null, m.id, week, true).then(s => s[0]);
    })).then(s => s.reduce((a, b) => a + b, 0));
    const monthFlow = await Promise.all(accounts.map(m => {
      return flow.getServerPortFlowWithScale(null, m.id, month, true).then(s => s[0]);
    })).then(s => s.reduce((a, b) => a + b, 0));
    res.send([dayFlow, weekFlow, monthFlow]);
  } catch (err) {
    console.log(err);
    res.status(403).end();
  }
};

exports.getOneAccount = async (req, res) => {
  try {
    const userId = req.session.user;
    const accountId = +req.params.accountId;
    const accountInfo = await account.getAccount({ id: accountId, userId }).then(s => s[0]);
    if(!accountInfo) { return Promise.reject('account not found'); }
    if (accountInfo.type >= 2 && accountInfo.type <= 5) {
      accountInfo.data = JSON.parse(accountInfo.data);
      const time = {
        '2': 7 * 24 * 3600000,
        '3': 30 * 24 * 3600000,
        '4': 24 * 3600000,
        '5': 3600000,
      };
      accountInfo.data.expire = accountInfo.data.create + accountInfo.data.limit * time[accountInfo.type];
      accountInfo.data.from = accountInfo.data.create;
      accountInfo.data.to = accountInfo.data.create + time[accountInfo.type];
      while (accountInfo.data.to <= Date.now()) {
        accountInfo.data.from = accountInfo.data.to;
        accountInfo.data.to = accountInfo.data.from + time[accountInfo.type];
      }
      accountInfo.server = accountInfo.server ? JSON.parse(accountInfo.server) : accountInfo.server;
      accountInfo.data.flowPack = await flowPack.getFlowPack(accountId, accountInfo.data.from, accountInfo.data.to);
    }
    res.send(accountInfo);
  } catch(err) {
    console.log(err);
    res.status(403).end();
  }
};

exports.getServers = async (req, res) => {
  try {
    const userId = req.session.user;
    let servers = await knex('server').select([
      'id', 'type', 'host', 'hostMode', 'clientHost', 'name', 'method',
      'scale', 'comment', 'shift', 'key', 'net', 'wgPort', 'tjPort', 'pluginOptions',
    ]).orderBy('name');
    servers = servers.map(server => ({
      ...server,
      host: netUtils.pickClientHost(server),
    }));
    let accounts = await account.getAccount({
      userId,
    });
    accounts = accounts.map(f => {
      f.server = f.server ? JSON.parse(f.server) : f.server;
      return f;
    });
    if (!accounts.length) {
      return res.send([]);
    }
    const isAll = accounts.some(acc => {
      if (!acc.server) { return true; }
      return false;
    });
    const showAllServer = await knex('webguiSetting').select().where({
      key: 'account',
    }).then(success => {
      if(!success.length) { return Promise.reject('settings not found'); }
      const result = JSON.parse(success[0].value);
      return result.showAllServer;
    });
    if (!isAll && !showAllServer) {
      const accountArray = [];
      accounts.forEach(acc => {
        (acc.server || []).forEach(s => {
          if (!accountArray.includes(s)) {
            accountArray.push(s);
          }
        });
      });
      servers = servers.filter(f => accountArray.includes(f.id));
    }
    const serverTags = {};
    await Promise.all(servers.map(async server => {
      const tags = await webguiTag.getTags('server', server.id);
      if(tags.length) {
        serverTags[server.id] = tags;
      }
    }));
    res.send(servers.filter(server => {
      if(serverTags[server.id] && (serverTags[server.id].includes('#hide') || serverTags[server.id].includes('#_hide'))) {
        return false;
      }
      return true;
    }));
  } catch(err) {
    console.log(err);
    res.status(403).end();
  }
};

exports.getServerPortFlow = (req, res) => {
  const serverId = +req.params.serverId;
  const accountId = +req.params.accountId;
  const userId = req.session.user;
  let accountInfo = null;
  knex('account_plugin').select().where({
    id: accountId,
    userId,
  }).then(success => {
    if (!success.length) {
      return Promise.reject('account not found');
    }
    accountInfo = success[0];
    accountInfo.data = JSON.parse(accountInfo.data);
    const time = {
      '2': 7 * 24 * 3600000,
      '3': 30 * 24 * 3600000,
      '4': 24 * 3600000,
      '5': 3600000,
    };
    if (accountInfo.type >= 2 && accountInfo.type <= 5) {
      const timeArray = [accountInfo.data.create, accountInfo.data.create + time[accountInfo.type]];
      if (accountInfo.data.create <= Date.now()) {
        let i = 0;
        while (accountInfo.data.create + i * time[accountInfo.type] <= Date.now()) {
          timeArray[0] = accountInfo.data.create + i * time[accountInfo.type];
          timeArray[1] = accountInfo.data.create + (i + 1) * time[accountInfo.type];
          i++;
        }
      }
      return flow.getServerPortFlowWithScale(serverId, accountId, timeArray, accountInfo.multiServerFlow);
    } else if(accountInfo.type === 1) {
      return flow.getServerPortFlowWithScale(serverId, accountId, [Date.now() - 24 * 60 * 60 * 1000 * 365 * 3, Date.now()], accountInfo.multiServerFlow);
    } else {
      return [0];
    }
  }).then(success => {
    res.send(success);
  }).catch(err => {
    console.log(err);
    res.status(403).end();
  });
};

exports.getServerPortLastConnect = async (req, res) => {
  try {
    const serverId = +req.params.serverId;
    const accountId = +req.params.accountId;
    const userId = req.session.user;
    const own = await knex('account_plugin').where({ id: accountId, userId }).first();
    if (!own) {
      return res.status(403).end();
    }
    const success = await flow.getlastConnectTime(serverId, accountId);
    res.send(success);
  } catch (err) {
    console.log(err);
    res.status(403).end();
  }
};

exports.changeShadowsocksPassword = async (req, res) => {
  try {
    const accountId = +req.params.accountId;
    const userId = req.session.user;
    const password = req.body.password;
    const method = req.body.method;
    if (!password || typeof password !== 'string' || password.length > 128) {
      return res.status(400).end();
    }
    const own = await account.getAccount({ userId, id: accountId });
    if (!own.length) {
      return res.status(403).end();
    }
    await account.changePassword(accountId, password, method);
    res.send('success');
  } catch (err) {
    console.log(err);
    res.status(400).send(typeof err === 'string' ? err : 'error');
  }
};

exports.upgradeAccountEncryption = async (req, res) => {
  try {
    const accountId = +req.params.accountId;
    const userId = req.session.user;
    const own = await account.getAccount({ userId, id: accountId });
    if (!own.length) {
      return res.status(403).end();
    }
    const result = await account.upgradeAccountEncryption(accountId, {
      method: req.body.method,
      password: req.body.password,
      mode: req.body.mode,
      regenerate: !!req.body.regenerate,
    });
    res.send(result);
  } catch (err) {
    console.log(err);
    res.status(400).send(typeof err === 'string' ? err : 'upgrade failed');
  }
};

exports.upgradeAllAccountsEncryption = async (req, res) => {
  try {
    const userId = req.session.user;
    const accounts = await account.getAccount({ userId });
    const upgraded = [];
    for (const acc of accounts) {
      const result = await account.upgradeAccountEncryption(acc.id, {
        method: req.body.method,
        mode: req.body.mode,
        regenerate: !!req.body.regenerate,
      });
      upgraded.push(result);
    }
    res.send({ upgraded });
  } catch (err) {
    console.log(err);
    res.status(400).send(typeof err === 'string' ? err : 'upgrade failed');
  }
};

exports.createOrder = async (req, res) => {
  try {
    const userId = req.session.user;
    const accountId = req.body.accountId ? +req.body.accountId : null;
    const orderId = req.body.orderId;
    if (accountId) {
      const own = await knex('account_plugin').where({ id: accountId, userId }).first();
      if (!own) {
        return res.status(403).end();
      }
    }
    const alipayOrder = await alipay.createOrder(userId, accountId, orderId);
    return res.send(alipayOrder);
  } catch(err) {
    console.log(err);
    res.status(403).end();
  }
};

exports.checkOrder = (req, res) => {
  const orderId = req.body.orderId;
  alipay.checkOrder(orderId).then(success => {
    return res.send({ status: success });
  }).catch(() => {
    res.status(403).end();
  });
};

exports.alipayCallback = (req, res) => {
  const signStatus = alipay.verifyCallback(req.body);
  if (signStatus === false) {
    return res.send('error');
  }
  return res.send('success');
};

exports.getPrice = async (req, res) => {
  try {
    const accountId = +req.query.accountId;
    let accountInfo;
    let changeOrderTypeId = 0;
    let orderInfo;
    const isExpired = account => {
      if(!account) { return true; }
      const accountData = JSON.parse(account.data);
      const time = {
        '2': 7 * 24 * 3600000,
        '3': 30 * 24 * 3600000,
        '4': 24 * 3600000,
        '5': 3600000,
      };
      const expire = accountData.create + time[account.type] * accountData.limit;
      return expire <= Date.now();
    };
    if(accountId) {
      accountInfo = await knex('account_plugin').where({ id: accountId, userId: req.session.user }).then(s => s[0]);
      if(!accountInfo) {
        return res.status(403).end();
      }
      orderInfo = await orderPlugin.getOneOrderByAccountId(accountId);
      if(orderInfo && !orderInfo.changeOrderType) {
        changeOrderTypeId = orderInfo.id;
      }
    }
    const groupId = req.userInfo.group;
    let orders = await orderPlugin.getOrders();
    const groupSetting = await groupPlugin.getOneGroup(groupId);
    if(groupSetting.order) {
      orders = orders.filter(f => {
        return JSON.parse(groupSetting.order).indexOf(f.id) >= 0;
      });
    }
    if(orderInfo) {
      orders = orders.filter(f => {
        if(!f.baseId) { return true; }
        if(f.baseId === orderInfo.id && !isExpired(accountInfo)) { return true; }
        return false;
      });
    } else {
      orders = orders.filter(f => !f.baseId);
    }
    let currentOrder = [];
    if(changeOrderTypeId && !isExpired(accountInfo)) {
      currentOrder = orders.filter(f => {
        return (f.id === changeOrderTypeId || f.baseId === changeOrderTypeId);
      });
    }
    return res.send(currentOrder.length ? currentOrder : orders);
  } catch(err) {
    console.log(err);
    res.status(403).end();
  }
};

exports.getNotice = async (req, res) => {
  try {
    const userId = req.session.user;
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
    return res.send(notices);
  } catch (err) {
    console.log(err);
    res.status(403).end();
  }
};

exports.getAlipayStatus = (req, res) => {
  return res.send({
    status: config.plugins.alipay && config.plugins.alipay.use,
  });
};

exports.getMultiServerFlowStatus = (req, res) => {
  knex('webguiSetting').select().where({
    key: 'account',
  }).then(success => {
    if (!success.length) {
      return Promise.reject('settings not found');
    }
    success[0].value = JSON.parse(success[0].value);
    return success[0];
  }).then(success => {
    return res.send({ status: success.value.multiServerFlow });
  }).catch(err => {
    console.log(err);
    res.status(403).end();
  });
};

const paypal = appRequire('plugins/paypal/index');

exports.createPaypalOrder = async (req, res) => {
  try {
    const userId = req.session.user;
    const accountId = req.body.accountId ? +req.body.accountId : null;
    const orderId = req.body.orderId;
    if(accountId) {
      const own = await knex('account_plugin').where({ id: accountId, userId }).first();
      if(!own) {
        return res.status(403).end();
      }
    }
    const paypalOrder = await paypal.createOrder(userId, accountId, orderId);
    return res.send(paypalOrder);
  } catch(err) {
    console.log(err);
    res.status(403).end();
  }
};

exports.executePaypalOrder = (req, res) => {
  paypal.executeOrder(req.body)
    .then(success => {
      res.send(success);
    })
    .catch(() => {
      res.status(403).end();
    });
};

exports.paypalCallback = (req, res) => {
  console.log(req.body);
  return res.send('success');
};

exports.changePassword = (req, res) => {
  const oldPassword = req.body.password;
  const newPassword = req.body.newPassword;
  if (!oldPassword || !newPassword) {
    return res.status(403).end();
  }
  const userId = req.session.user;
  user.changePassword(userId, oldPassword, newPassword).then(() => {
    res.send('success');
  }).catch(err => {
    console.log(err);
    res.status(403).end();
  });
};

exports.getTelegramCode = (req, res) => {
  const telegramUser = appRequire('plugins/webgui_telegram/user');
  const userId = req.session.user;
  telegramUser.getCode(userId).then(success => {
    res.send(success);
  }).catch(err => {
    console.log(err);
    res.status(403).end();
  });
};

exports.unbindTelegram = (req, res) => {
  const telegramUser = appRequire('plugins/webgui_telegram/user');
  const userId = req.session.user;
  telegramUser.unbindUser(userId).then(() => {
    res.send('success');
  }).catch(err => {
    console.log(err);
    res.status(403).end();
  });
};

exports.payByGiftCard = async (req, res) => {
  const password = req.body.password;
  const userId = +req.session.user;
  const accountId = req.body.accountId ? +req.body.accountId : null;
  if (!userId) {
    res.status(400).end();
    return;
  }
  try {
    if(accountId) {
      const own = await knex('account_plugin').where({ id: accountId, userId }).first();
      if(!own) {
        return res.status(403).end();
      }
    }
    const checkGiftcardType = async () => {
      let accountInfo;
      let changeOrderTypeId = 0;
      let orderInfo;
      const isExpired = acc => {
        if(!acc) { return true; }
        const accountData = JSON.parse(acc.data);
        const time = {
          '2': 7 * 24 * 3600000,
          '3': 30 * 24 * 3600000,
          '4': 24 * 3600000,
          '5': 3600000,
        };
        const expire = accountData.create + time[acc.type] * accountData.limit;
        return expire <= Date.now();
      };
      if(accountId) {
        orderInfo = await orderPlugin.getOneOrderByAccountId(accountId);
        accountInfo = await knex('account_plugin').where({ id: accountId, userId }).then(s => s[0]);
        if(orderInfo && !orderInfo.changeOrderType) {
          changeOrderTypeId = orderInfo.id;
        }
      }
      const groupId = req.userInfo.group;
      let orders = await orderPlugin.getOrders();
      const groupSetting = await groupPlugin.getOneGroup(groupId);
      if(groupSetting.order) {
        orders = orders.filter(f => {
          return JSON.parse(groupSetting.order).indexOf(f.id) >= 0;
        });
        if(orderInfo) {
          orders = orders.filter(f => {
            if(!f.baseId) { return true; }
            if(f.baseId === orderInfo.id && !isExpired(accountInfo)) { return true; }
            return false;
          });
        } else {
          orders = orders.filter(f => !f.baseId);
        }
      }
      let currentOrder = [];
      if(changeOrderTypeId && !isExpired(accountInfo)) {
        currentOrder = orders.filter(f => {
          return (f.id === changeOrderTypeId || f.baseId === changeOrderTypeId);
        });
      }
      const giftCardInfo = await knex('giftcard').where({ password }).then(s => s[0]);
      if(!giftCardInfo) {
        return false;
      }
      const validTypes = currentOrder.length ? currentOrder.map(m => m.id) : orders.map(m => m.id);
      return validTypes.indexOf(giftCardInfo.orderType) < 0;
    };

    if(await checkGiftcardType()) {
      return res.send({ success: false, message: '充值码类型错误' });
    }
    const result = await giftcard.processOrder(userId, accountId, password);
    res.send(result);
  } catch (err) {
    logger.error(`使用充值码时出现错误：${err.toString()}`);
    res.status(500).end();
  }
};

exports.getRefCode = (req, res) => {
  const userId = +req.session.user;
  refUser.getRefCode(userId).then(success => {
    const result = success.filter(f => {
      return f.count < f.maxUser;
    });
    res.send(result);
  }).catch(err => {
    console.log(err);
    res.status(403).end();
  });
};

exports.getRefUser = (req, res) => {
  const userId = +req.session.user;
  refUser.getRefUser(userId).then(success => {
    res.send(success);
  }).catch(err => {
    console.log(err);
    res.status(403).end();
  });
};

exports.getAccountSubscribe = async (req, res) => {
  try {
    const userId = req.session.user;
    const accountId = +req.params.accountId;
    const acc = await knex('account_plugin').select([
      'id',
      'subscribe'
    ]).where({
      id: accountId,
      userId,
    }).then(s => s[0]);
    if(!acc) {
      return res.status(404).end();
    }
    if(!acc.subscribe) {
      const subscribeToken = crypto.randomBytes(16).toString('hex');
      await knex('account_plugin').update({
        subscribe: subscribeToken,
      }).where({
        id: accountId,
        userId,
      });
      acc.subscribe = subscribeToken;
    }
    res.send(acc);
  } catch(err) {
    console.log(err);
    res.status(403).end();
  }
};

exports.getAdminAccountSubscribe = async (req, res) => {
  try {
    const accountId = +req.params.accountId;
    const acc = await knex('account_plugin').select([
      'account_plugin.id',
      'account_plugin.subscribe',
      'user.group as userGroup',
    ])
    .leftJoin('user', 'user.id', 'account_plugin.userId')
    .where({
      'account_plugin.id': accountId,
    }).then(s => s[0]);
    if(!acc) {
      return res.status(404).end();
    }
    if(req.adminInfo && req.adminInfo.id !== 1 && acc.userGroup !== req.adminInfo.group) {
      return res.status(403).end();
    }
    if(!acc.subscribe) {
      const subscribeToken = crypto.randomBytes(16).toString('hex');
      await knex('account_plugin').update({
        subscribe: subscribeToken
      }).where({
        id: accountId,
      });
      acc.subscribe = subscribeToken;
    }
    res.send({
      id: acc.id,
      subscribe: acc.subscribe,
    });
  } catch(err) {
    console.log(err);
    res.status(403).end();
  }
};

exports.updateAccountSubscribe = async (req, res) => {
  try {
    const userId = req.session.user;
    const accountId = +req.params.accountId;
    const acc = await knex('account_plugin').select([
      'id',
      'subscribe'
    ]).where({
      id: accountId,
      userId,
    }).then(s => s[0]);
    if(!acc) { return Promise.reject('account not found'); }
    const subscribeToken = crypto.randomBytes(16).toString('hex');
    await knex('account_plugin').update({
      subscribe: subscribeToken
    }).where({
      id: accountId,
      userId,
    });
    acc.subscribe = subscribeToken;
    res.send(acc);
  } catch(err) {
    console.log(err);
    res.status(403).end();
  }
};

exports.activeAccount = async (req, res) => {
  try {
    const userId = req.session.user;
    const accountId = +req.params.accountId;
    const accountInfo = await account.getAccount({ id: accountId, userId }).then(s => s[0]);
    if(!accountInfo) { return Promise.reject('account not found'); }
    await account.activeAccount(accountInfo.id);
    res.send('success');
  } catch(err) {
    console.log(err);
    res.status(403).end();
  }
};

exports.getOrder = async (req, res) => {
  try {
    const userId = req.session.user;
    let orders = [];

    if(config.plugins.alipay && config.plugins.alipay.use) {
      const alipayOrders = await alipayPlugin.getUserFinishOrder(userId);
      orders = [...orders, ...alipayOrders];
    }

    if(config.plugins.paypal && config.plugins.paypal.use) {
      const paypalOrders = await paypal.getUserFinishOrder(userId);
      orders = [...orders, ...paypalOrders];
    }

    const refOrders = await refOrder.getUserFinishOrder(userId);
    orders = [...orders, ...refOrders];

    if(config.plugins.giftcard && config.plugins.giftcard.use) {
      const giftCardOrders = await giftcard.getUserFinishOrder(userId);
      orders = [...orders, ...giftCardOrders];
    }

    orders = orders.sort((a, b) => {
      return b.createTime - a.createTime;
    });
    res.send(orders);
  } catch(err) {
    console.log(err);
    res.status(403).end();
  }
};

exports.getMacAccount = async (req, res) => {
  try {
    const userId = req.session.user;
    const accounts = await macAccountPlugin.getAccountByUserId(userId);
    res.send(accounts);
  } catch(err) {
    console.log(err);
    res.status(403).end();
  }
};

exports.addMacAccount = async (req, res) => {
  try {
    const userId = req.session.user;
    const { mac } = req.body;
    await macAccountPlugin.userAddMacAccount(userId, mac);
    res.send('success');
  } catch(err) {
    console.log(err);
    res.status(403).end();
  }
};
