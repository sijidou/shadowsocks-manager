const manager = appRequire('services/manager');
const serverManager = appRequire('plugins/flowSaver/server');
const webguiTag = appRequire('plugins/webgui_tag');
const knex = appRequire('init/knex').knex;
const netUtils = appRequire('init/netUtils');
const config = appRequire('services/config').all();
const managerProtocol = appRequire('init/managerProtocol');
const ciphers = appRequire('init/ciphers');

const validateHostForMode = (address, hostMode) => {
  const clean = netUtils.stripBrackets(address);
  if (!clean || /\s/.test(clean)) {
    return false;
  }
  if (hostMode === 'ipv6') {
    return netUtils.isIPv6(clean);
  }
  if (hostMode === 'domain') {
    return !netUtils.isIP(clean) && /^[a-zA-Z0-9.-]+$/.test(clean);
  }
  return true;
};

const validateManagerPassword = password => {
  const raw = password === undefined || password === null ? '' : String(password);
  if (raw.length < 6) {
    return '节点管理密码至少需要 6 位字符';
  }
  if (config.manager && config.manager.rejectWeakPassword) {
    const strength = managerProtocol.assessPasswordStrength(raw);
    if (strength.level === 'weak') {
      return `节点管理密码强度不足（${ strength.reason }）`;
    }
  }
  return null;
};

exports.getServers = (req, res) => {
  serverManager.list({
    status: !!req.query.status,
  }).then(success => {
    const isSuperAdmin = req.adminInfo && req.adminInfo.id === 1;
    const sanitized = isSuperAdmin
      ? success
      : success.map(s => {
        const copy = { ...s };
        delete copy.password;
        return copy;
      });
    res.send(sanitized);
  }).catch(err => {
    console.log(err);
    res.status(500).end();
  });
};

exports.getOneServer = (req, res) => {
  const serverId = req.params.serverId;
  const noPort = req.query.noPort;
  const isSuperAdmin = req.adminInfo && req.adminInfo.id === 1;
  let result = null;
  knex('server').select().where({
    id: +serverId,
  }).then(success => {
    if(success.length) {
      result = success[0];
      if(noPort || !isSuperAdmin) { return; }
      return manager.send({
        command: 'list',
      }, {
        host: success[0].host,
        port: success[0].port,
        password: success[0].password,
        hostMode: success[0].hostMode,
      });
    }
    return null;
  }).then(success => {
    if(!result) {
      return res.status(404).end();
    }
    if(isSuperAdmin) {
      if(success) { result.ports = success; }
    } else {
      delete result.password;
      result.ports = [];
    }
    res.send(result);
  }).catch(err => {
    console.log(err);
    res.status(500).end();
  });
};

exports.addServer = async (req, res) => {
  try {
    req.checkBody('type', 'Invalid type').notEmpty();
    req.checkBody('name', 'Invalid name').notEmpty();
    req.checkBody('address', 'Invalid address').notEmpty();
    req.checkBody('port', 'Invalid port').isInt({min: 1, max: 65535});
    req.checkBody('password', 'Invalid password').notEmpty();
    req.checkBody('method', 'Invalid method').notEmpty();
    req.checkBody('scale', 'Invalid scale').notEmpty();
    req.checkBody('shift', 'Invalid shift').isInt();
    const result = await req.getValidationResult();
    if(!result.isEmpty()) { return Promise.reject(result.array()); }
    const type = req.body.type;
    const isWG = type === 'WireGuard';
    const isTj = type === 'Trojan';
    const name = req.body.name;
    const comment = req.body.comment;
    const address = netUtils.stripBrackets(req.body.address);
    const hostMode = netUtils.normalizeHostMode(req.body.hostMode);
    if(!validateHostForMode(address, hostMode)) {
      return res.status(400).send('Invalid address for selected hostMode');
    }
    const clientHost = req.body.clientHost ? req.body.clientHost.toString().trim() : null;
    const port = +req.body.port;
    const password = req.body.password;
    const pwdErr = validateManagerPassword(password);
    if (pwdErr) {
      return res.status(400).send(pwdErr);
    }
    const method = req.body.method;
    if(!isWG && !isTj && !ciphers.isAead2022(method)) {
      return res.status(400).send('新增 Shadowsocks 节点仅支持 AEAD-2022 加密方式');
    }
    const scale = req.body.scale;
    const shift = isWG ? 0 : req.body.shift;
    const key = isWG ? req.body.key : null;
    const net = isWG ? req.body.net: null;
    const wgPort = isWG ? req.body.wgPort : null;
    const tjPort = isTj ? req.body.tjPort : null;
    const pluginOptions = req.body.pluginOptions;
    await manager.send({
      command: 'flow',
      options: { clear: false, },
    }, {
      host: address,
      port,
      password,
      hostMode,
    });
    const [ serverId ] = await serverManager.add({
      type,
      name,
      host: address,
      hostMode,
      clientHost,
      port,
      password,
      method,
      scale,
      comment,
      shift,
      key,
      net,
      wgPort,
      tjPort,
      pluginOptions,
    });
    res.send({ serverId });
  } catch(err) {
    console.log(err);
    res.status(403).end();
  }
};

exports.editServer = async (req, res) => {
  try {
    req.checkBody('type', 'Invalid type').notEmpty();
    req.checkBody('name', 'Invalid name').notEmpty();
    req.checkBody('address', 'Invalid address').notEmpty();
    req.checkBody('port', 'Invalid port').isInt({min: 1, max: 65535});
    req.checkBody('password', 'Invalid password').notEmpty();
    req.checkBody('method', 'Invalid method').notEmpty();
    req.checkBody('scale', 'Invalid scale').notEmpty();
    req.checkBody('shift', 'Invalid shift').isInt();
    const result = await req.getValidationResult();
    if(!result.isEmpty()) { return Promise.reject(result.array()); }
    const serverId = req.params.serverId;
    const existingServer = await knex('server').where({ id: +serverId }).first();
    if(!existingServer) {
      return res.status(404).end();
    }
    const type = req.body.type;
    const isWG = type === 'WireGuard';
    const isTj = type === 'Trojan';
    const name = req.body.name;
    const comment = req.body.comment;
    const address = netUtils.stripBrackets(req.body.address);
    const hostMode = netUtils.normalizeHostMode(req.body.hostMode);
    if(!validateHostForMode(address, hostMode)) {
      return res.status(400).send('Invalid address for selected hostMode');
    }
    const clientHost = req.body.clientHost ? req.body.clientHost.toString().trim() : null;
    const port = +req.body.port;
    const password = req.body.password;
    const pwdErr = validateManagerPassword(password);
    if (pwdErr) {
      return res.status(400).send(pwdErr);
    }
    const method = req.body.method;
    if(!isWG && !isTj) {
      const transition = ciphers.validateMethodTransition(existingServer.method, method);
      if(!transition.ok) {
        return res.status(400).send(transition.reason);
      }
    }
    const scale = req.body.scale;
    const shift = isWG ? 0 : req.body.shift;
    const key = isWG ? req.body.key : null;
    const net = isWG ? req.body.net: null;
    const wgPort = isWG ? req.body.wgPort : null;
    const tjPort = isTj ? req.body.tjPort : null;
    const pluginOptions = req.body.pluginOptions;
    const check = +req.body.check;
    await manager.send({
      command: 'flow',
      options: { clear: false, },
    }, {
      host: address,
      port,
      password,
      hostMode,
    });
    await serverManager.edit({
      id: serverId,
      type,
      name,
      host: address,
      hostMode,
      clientHost,
      port,
      password,
      method,
      scale,
      comment,
      shift,
      key,
      net,
      wgPort,
      tjPort,
      pluginOptions,
      check,
    });
    res.send('success');
  } catch(err) {
    console.log(err);
    res.status(403).end();
  }
};

exports.deleteServer = (req, res) => {
  const serverId = req.params.serverId;
  serverManager.del(serverId)
  .then(success => {
    res.send('success');
  }).catch(err => {
    console.log(err);
    res.status(403).end();
  });
};

exports.getTags = async (req, res) => {
  try {
    const type = req.query.type;
    const key = +req.query.key;
    const tags = await webguiTag.getTags(type, key);
    res.send(tags);
  } catch(err) {
    console.log(err);
    res.status(403).end();
  }
};

exports.setTags = async (req, res) => {
  try {
    const type = req.body.type;
    const key = +req.body.key;
    const tags = req.body.tags;
    await webguiTag.setTags(type, key, tags);
    res.send('success');
  } catch(err) {
    console.log(err);
    res.status(403).end();
  }
};
