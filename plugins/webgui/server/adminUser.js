const user = appRequire('plugins/user/index');
const refUser = appRequire('plugins/webgui_ref/user');
const account = appRequire('plugins/account/index');
const log4js = require('log4js');
const logger = log4js.getLogger('webgui');

exports.getOneUser = async (req, res) => {
  try {
    const userId = +req.params.userId;
    const userInfo = await user.getOne(userId);
    if(!userInfo) {
      return res.status(404).end();
    }
    if(req.adminInfo.id !== 1 && userInfo.group !== req.adminInfo.group) {
      return res.status(403).end();
    }
    const group = req.adminInfo.id === 1 ? -1 : req.adminInfo.group;
    userInfo.account = await account.getAccount({ userId, group });
    const ref = await refUser.getRefSourceUser(userId);
    userInfo.ref = ref;
    return res.send(userInfo);
  } catch(err) {
    console.log(err);
    res.status(403).end();
  }
};

exports.getOneAdmin = (req, res) => {
  if(req.adminInfo.id !== 1) {
    return res.status(403).end();
  }
  const userId = +req.params.userId;
  user.getOneAdmin(userId).then(success => {
    return res.send(success);
  }).catch(err => {
    console.log(err);
    res.status(403).end();
  });
};

exports.getUsers = async (req, res) => {
  try {
    const page = +req.query.page || 1;
    const pageSize = +req.query.pageSize || 20;
    const search = req.query.search || '';
    const sort = req.query.sort || 'id_asc';
    const type = Array.isArray(req.query.type) ? req.query.type : [req.query.type || ''];
    const group = req.adminInfo.id === 1 ? +req.query.group : req.adminInfo.group;
    const result = await user.getUserAndPaging({
      page,
      pageSize,
      search,
      sort,
      type,
      group,
    });
    result.users = result.users.map(m => {
      return {
        id: m.id,
        type: m.type,
        email: m.email,
        lastLogin: m.lastLogin,
        username: m.username,
        port: m.port,
        alipay: m.alipay,
      };
    });
    return res.send(result);
  } catch(err) {
    logger.error(err);
    res.status(403).end();
  }
};

exports.addUser = (req, res) => {
  req.checkBody('email', 'Invalid email').isEmail();
  req.checkBody('password', 'Invalid password').notEmpty();
  req.checkBody('type', 'Invalid type').isIn(['normal', 'admin']);
  req.getValidationResult().then(result => {
    if(result.isEmpty()) {
      const email = req.body.email;
      const password = req.body.password;
      const group = req.adminInfo.id === 1 ? 0 : req.adminInfo.group;
      const type = req.adminInfo.id === 1 ? req.body.type: 'normal' ;
      return user.add({
        username: email,
        email,
        password,
        type,
        group,
      });
    }
    result.throw();
  }).then(success => {
    return res.send(success);
  }).catch(err => {
    console.log(err);
    res.status(403).end();
  });
};

exports.editUserComment = async (req, res) => {
  try {
    const userId = +req.params.userId;
    const comment = req.body.comment;
    if(req.adminInfo.id !== 1) {
      const userInfo = await user.getOne(userId);
      if(!userInfo || userInfo.group !== req.adminInfo.group) {
        return res.status(403).end();
      }
    }
    await user.edit({ id: userId }, { comment });
    res.send('success');
  } catch(err) {
    console.log(err);
    res.status(403).end();
  }
};
