const macAccount = appRequire('plugins/macAccount/index');
const account = appRequire('plugins/account/index');
const user = appRequire('plugins/user/index');
const subscribe = appRequire('plugins/webgui/server/subscribe');

const formatMacAddress = mac => String(mac || '').replace(/-/g, '').replace(/:/g, '').toLowerCase();
const isMacAddress = mac => /^[0-9a-f]{12}$/.test(mac);

const isSuperAdmin = req => req.adminInfo && req.adminInfo.id === 1;

exports.getMacAccount = (req, res) => {
  const userId = +req.query.userId;
  const group = isSuperAdmin(req) ? -1 : req.adminInfo.group;
  macAccount.getAccount(userId, group).then(success => {
    res.send(success);
  }).catch(err => {
    console.log(err);
    res.status(403).end();
  });
};

exports.addMacAccount = async (req, res) => {
  try {
    const mac = formatMacAddress(req.params.macAddress);
    if (!isMacAddress(mac)) {
      return res.status(403).end();
    }
    const userId = +req.body.userId;
    const accountId = req.body.accountId ? +req.body.accountId : null;
    const serverId = req.body.serverId ? +req.body.serverId : null;
    if (!isSuperAdmin(req)) {
      const targetUser = await user.getOne(userId);
      if (!targetUser || targetUser.group !== req.adminInfo.group) {
        return res.status(403).end();
      }
      if (accountId) {
        const accs = await account.getAccount({ id: accountId, group: req.adminInfo.group });
        if (!accs.length) {
          return res.status(403).end();
        }
      }
    }
    await macAccount.newAccount(mac, userId, serverId, accountId);
    res.send('success');
  } catch (err) {
    console.log(err);
    res.status(403).end();
  }
};

exports.editMacAccount = async (req, res) => {
  try {
    const id = +req.body.id;
    const mac = formatMacAddress(req.body.macAddress);
    if (req.body.macAddress !== undefined && !isMacAddress(mac)) {
      return res.status(403).end();
    }
    const accountId = req.body.accountId ? +req.body.accountId : null;
    const serverId = req.body.serverId ? +req.body.serverId : null;
    if (!isSuperAdmin(req)) {
      const existing = await macAccount.getOneMacAccount(id);
      if (!existing || existing.userGroup !== req.adminInfo.group) {
        return res.status(403).end();
      }
      if (accountId) {
        const accs = await account.getAccount({ id: accountId, group: req.adminInfo.group });
        if (!accs.length) {
          return res.status(403).end();
        }
      }
    }
    await macAccount.editAccount(id, mac, serverId, accountId);
    res.send('success');
  } catch (err) {
    console.log(err);
    res.status(403).end();
  }
};

exports.deleteMacAccount = async (req, res) => {
  try {
    const id = +req.query.id;
    if (!isSuperAdmin(req)) {
      const existing = await macAccount.getOneMacAccount(id);
      if (!existing || existing.userGroup !== req.adminInfo.group) {
        return res.status(403).end();
      }
    }
    await macAccount.deleteAccount(id);
    res.send('success');
  } catch (err) {
    console.log(err);
    res.status(403).end();
  }
};

exports.getMacAccountForUser = (req, res) => {
  const mac = req.params.macAddress;
  const ip = req.ip;
  const noPassword = !!(+req.query.noPassword);
  const noFlow = !!(+req.query.noFlow);
  const type = req.query.type || 'Shadowsocks';
  macAccount.getAccountForUser(mac.toLowerCase(), ip, {
    type,
    noPassword,
    noFlow,
  }).then(success => {
    res.send(success);
  }).catch(err => {
    console.log(err);
    res.status(403).end();
  });
};

exports.getNoticeForUser = (req, res) => {
  const mac = req.params.macAddress;
  const ip = req.ip;
  macAccount
  .getNoticeForUser(mac.toLowerCase(), ip)
  .then(success => {
    res.send(success);
  }).catch(err => {
    console.log(err);
    res.status(403).end();
  });
};

exports.banAccount = (req, res) => {
  const serverId = +req.params.serverId;
  const accountId = +req.params.accountId;
  const time = +req.body.time;
  account.banAccount({
    serverId,
    accountId,
    time,
  }).then(() => {
    res.send('success');
  }).catch(err => {
    console.log(err);
    res.status(403).end();
  });
};

exports.getBanAccount = (req, res) => {
  const serverId = +req.params.serverId;
  const accountId = +req.params.accountId;
  account.getBanAccount({
    serverId,
    accountId,
  }).then(success => {
    res.send(success);
  }).catch(err => {
    console.log(err);
    res.status(403).end();
  });
};

exports.getSubscribeAccountForUser = subscribe.getSubscribeAccountForUser;
