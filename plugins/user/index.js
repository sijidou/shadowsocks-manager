const knex = appRequire('init/knex').knex;
const redis = appRequire('init/redis').redis;
const crypto = require('crypto');
const moment = require('moment');
const config = appRequire('services/config').all();
// const macAccount = appRequire('plugins/macAccount/index');

const checkPasswordLimit = {
  number: 5,
  time: 60,
};
// const checkPasswordFail = {};

const checkExist = async (obj) => {
  const user = await knex('user').select().where(obj);
  if(user.length === 0) {
    return;
  } else {
    return Promise.reject('user exists');
  }
};

const md5 = function(text) {
  return crypto.createHash('md5').update(text).digest('hex');
};

const scryptAsync = (password, salt, keylen) => new Promise((resolve, reject) => {
  crypto.scrypt(password, salt, keylen, { N: 16384, r: 8, p: 1 }, (err, derivedKey) => {
    if (err) {
      reject(err);
    } else {
      resolve(derivedKey);
    }
  });
});

const createPassword = async function(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = await scryptAsync(String(password), salt, 64);
  return `scrypt$${salt}$${derived.toString('hex')}`;
};

const verifyPasswordHash = async function(password, username, storedHash) {
  if (!storedHash || typeof storedHash !== 'string') {
    return { valid: false, needsRehash: false };
  }
  if (storedHash.startsWith('scrypt$')) {
    const parts = storedHash.split('$');
    if (parts.length !== 3) {
      return { valid: false, needsRehash: false };
    }
    const [, salt, expectedHex] = parts;
    const derived = await scryptAsync(String(password), salt, 64);
    const expected = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expected.length) {
      return { valid: false, needsRehash: false };
    }
    return { valid: crypto.timingSafeEqual(derived, expected), needsRehash: false };
  }
  const legacyHex = md5(String(password) + String(username || ''));
  const actualBuf = Buffer.from(legacyHex, 'utf8');
  const expectedBuf = Buffer.from(storedHash, 'utf8');
  if (actualBuf.length !== expectedBuf.length) {
    return { valid: false, needsRehash: false };
  }
  const valid = crypto.timingSafeEqual(actualBuf, expectedBuf);
  return { valid, needsRehash: valid };
};

const addUser = async (options) => {
  try {
    const insert = {};
    if(options.username) {
      await checkExist({username: options.username});
      Object.assign(insert, {username: options.username});
    }
    if(options.email) {
      await checkExist({email: options.email});
      Object.assign(insert, {email: options.email});
    }
    if(options.telegram) {
      await checkExist({telegram: options.telegram});
      Object.assign(insert, {telegram: options.telegram});
    }
    Object.assign(insert, {
      type: options.type,
      createTime: Date.now()
    });
    if(options.username && options.password) {
      Object.assign(insert, {
        password: await createPassword(options.password)
      });
    }
    if(options.group) {
      Object.assign(insert, { group: options.group });
    }
    if(options.telegramId) {
      Object.assign(insert, { telegram: options.telegramId });
    }
    const user = await knex('user').insert(insert);
    return user;
  } catch(err) {
    console.log(err);
    return Promise.reject(err);
  }
};

const checkPassword = async (username, password) => {
  try {
    const user = await knex('user').select(['id', 'type', 'username', 'password', 'group']).where({
      username,
    }).then(s => s[0]);
    if(!user) {
      return Promise.reject('user not exists');
    }
    const failNumber = await redis.get(`Temp:CheckPasswordFail:${ user.id }`);
    if(+failNumber >= checkPasswordLimit.number) {
      return Promise.reject('password retry out of limit');
    }
    const { valid, needsRehash } = await verifyPasswordHash(password, user.username, user.password);
    if(valid) {
      await redis.del(`Temp:CheckPasswordFail:${ user.id }`);
      const updatePatch = {
        lastLogin: Date.now(),
      };
      if (needsRehash) {
        updatePatch.password = await createPassword(password);
      }
      await knex('user').update(updatePatch).where({
        id: user.id,
      });
      return user;
    } else {
      const nextFail = await redis.incr(`Temp:CheckPasswordFail:${ user.id }`);
      if(+nextFail === 1) {
        await redis.expire(`Temp:CheckPasswordFail:${ user.id }`, checkPasswordLimit.time);
      }
      return Promise.reject('invalid password');
    }
  } catch(err) {
    return Promise.reject(err);
  }
};

const editUser = async (userInfo, edit) => {
  try {
    const existing = await knex('user').select(['id', 'username']).where(userInfo).first();
    if(!existing) {
      return Promise.reject('user not found');
    }
    const patch = { ...edit };
    if(patch.password) {
      patch.password = await createPassword(patch.password);
    }
    await knex('user').update(patch).where({ id: existing.id });
    return;
  } catch(err) {
    return Promise.reject(err);
  }
};

const getUsers = async () => {
  const users = await knex('user').select().where({
    type: 'normal',
  });
  return users;
};

const getRecentSignUpUsers = async (number, group) => {
  const where = {};
  where['user.type'] = 'normal';
  if(group >= 0) { where.group = group; }
  const columns = [
    'user.id as id',
    'user.username as username',
    'user.email as email',
    'user.createTime as createTime',
    knex.raw('MAX(account_plugin.port) as port'),
  ];
  const users = await knex('user').select(columns)
  .leftJoin('account_plugin', 'user.id', 'account_plugin.userId')
  .where(where)
  .orderBy('createTime', 'desc')
  .groupBy(['user.id', 'user.username', 'user.email', 'user.createTime'])
  .limit(number);
  return users;
};

const getRecentLoginUsers = async (number, group) => {
  const where = {};
  where['user.type'] = 'normal';
  const columns = [
    'user.id as id',
    'user.username as username',
    'user.email as email',
    'user.lastLogin as lastLogin',
    knex.raw('MAX(account_plugin.port) as port'),
  ];
  if(group >= 0) { where.group = group; }
  if(number > 0) {
    return knex('user').select(columns)
    .leftJoin('account_plugin', 'user.id', 'account_plugin.userId')
    .where(where)
    .orderBy('lastLogin', 'desc')
    .groupBy(['user.id', 'user.username', 'user.email', 'user.lastLogin'])
    .limit(number);
  }
  const now = Date.now();
  const time = moment(now).hour(0).minute(0).second(0).millisecond(0).valueOf();
  let users = await knex('user').select(columns)
  .leftJoin('account_plugin', 'user.id', 'account_plugin.userId')
  .where(where)
  .where('lastLogin', '>', time)
  .orderBy('lastLogin', 'desc')
  .groupBy(['user.id', 'user.username', 'user.email', 'user.lastLogin']);
  if(users.length < 100) {
    users = [...users, ...await knex('user').select(columns)
    .leftJoin('account_plugin', 'user.id', 'account_plugin.userId')
    .where(where)
    .where('lastLogin', '<=', time)
    .orderBy('lastLogin', 'desc')
    .groupBy(['user.id', 'user.username', 'user.email', 'user.lastLogin'])
    .limit(100 - users.length)];
  }
  return users;
};

const getOneUser = async (id) => {
  const user = await knex('user').select([
    'id', 'username', 'email', 'telegram', 'type', 'createTime', 'lastLogin', 'group', 'comment',
  ]).where({
    type: 'normal',
    id,
  });
  if(!user.length) {
    return Promise.reject('User not found');
  }
  return user[0];
};

const getOneAdmin = async (id) => {
  const user = await knex('user').select([
    'id', 'username', 'email', 'telegram', 'type', 'createTime', 'lastLogin', 'group', 'comment',
  ]).where({
    type: 'admin',
    id,
  }).where('id', '>', 1);
  if(!user.length) {
    return Promise.reject('User not found');
  }
  return user[0];
};

const ALLOWED_USER_SORT_COLUMNS = {
  id: 'user.id',
  'user.id': 'user.id',
  username: 'user.username',
  'user.username': 'user.username',
  email: 'user.email',
  'user.email': 'user.email',
  type: 'user.type',
  createTime: 'user.createTime',
  'user.createTime': 'user.createTime',
  lastLogin: 'user.lastLogin',
  'user.lastLogin': 'user.lastLogin',
  port: 'port',
  'account_plugin.port': 'port',
};

const getUserAndPaging = async (opt = {}) => {
  const search = opt.search || '';
  const sort = opt.sort || 'id_asc';
  const page = opt.page || 1;
  const pageSize = opt.pageSize || 20;
  const type = opt.type || ['normal'];
  const group = opt.hasOwnProperty('group') ? opt.group : -1;

  let count = knex('user')
  .where('id', '>', 1)
  .whereIn('type', type);

  const hasAlipay = !!config.plugins.alipay && !!config.plugins.alipay.use;
  const columns = [
    'user.id as id',
    'user.username as username',
    'user.email as email',
    'user.telegram as telegram',
    'user.type as type',
    'user.comment as comment',
    'user.createTime as createTime',
    'user.lastLogin as lastLogin',
    'user.group as group',
    knex.raw('MAX(account_plugin.port) as port'),
  ];
  const groupByCols = [
    'user.id',
    'user.username',
    'user.email',
    'user.telegram',
    'user.type',
    'user.comment',
    'user.createTime',
    'user.lastLogin',
    'user.group',
  ];
  if(hasAlipay) {
    columns.push(knex.raw('MAX(alipay.orderId) as alipay'));
  }

  let users = knex('user').select(columns)
  .leftJoin('account_plugin', 'user.id', 'account_plugin.userId');

  if(hasAlipay) {
    users.leftJoin('alipay', 'user.id', 'alipay.user');
  }

  users = users
  .where('user.id', '>', 1)
  .whereIn('user.type', type)
  .groupBy(groupByCols);

  if(group >= 0) {
    count = count.where({ 'user.group': group });
    users = users.where({ 'user.group': group });
  }
  if(search) {
    count = count.andWhere(function() {
      this.where('username', 'like', `%${ search }%`)
        .orWhere('email', 'like', `%${ search }%`)
        .orWhere('comment', 'like', `%${ search }%`);
    });
    users = users.andWhere(function() {
      this.where('user.username', 'like', `%${ search }%`)
        .orWhere('user.email', 'like', `%${ search }%`)
        .orWhere('user.comment', 'like', `%${ search }%`);
    });
  }

  count = await count.count('id as count').then(success => Number(success[0].count) || 0);
  const sortStr = String(sort || 'id_asc');
  const idx = sortStr.lastIndexOf('_');
  const rawCol = idx > 0 ? sortStr.slice(0, idx) : 'id';
  const rawDir = idx > 0 ? sortStr.slice(idx + 1).toLowerCase() : 'asc';
  const safeCol = ALLOWED_USER_SORT_COLUMNS[rawCol] || 'user.id';
  const safeDir = rawDir === 'desc' ? 'desc' : 'asc';
  users = await users.orderBy(safeCol, safeDir).limit(pageSize).offset((page - 1) * pageSize);
  const maxPage = Math.ceil(count / pageSize);
  return {
    total: count,
    page,
    maxPage,
    pageSize,
    users,
  };
};

const deleteUser = async userId => {
  if(!userId) {
    return Promise.reject('invalid userId');
  }
  const existAccount = await knex('account_plugin').select().where({
    userId,
  });
  if(existAccount.length) {
    return Promise.reject('delete user fail');
  }
  const macAccount = appRequire('plugins/macAccount/index');
  const macAccounts = await macAccount.getAccountByUserId(userId);
  if(macAccounts.length) {
    macAccounts.forEach(f => {
      macAccount.deleteAccount(f.id);
    });
  }
  const deleteCount = await knex('user').delete().where({
    id: userId,
  }).where('id', '>', 1);
  if(deleteCount >= 1) {
    return;
  } else {
    return Promise.reject('delete user fail');
  }
};

const changePassword = async (userId, oldPassword, newPassword) => {
  const userInfo = await knex('user').where({
    id: userId,
  }).then(user => {
    if(!user.length) { return Promise.reject('user not found'); }
    return user[0];
  });
  await checkPassword(userInfo.username, oldPassword);
  await editUser({
    id: userId,
  }, {
    password: newPassword,
  });
};

exports.createPassword = createPassword;
exports.verifyPasswordHash = verifyPasswordHash;
exports.md5 = md5;
exports.add = addUser;
exports.edit = editUser;
exports.checkPassword = checkPassword;
exports.get = getUsers;
exports.getRecentSignUp = getRecentSignUpUsers;
exports.getRecentLogin = getRecentLoginUsers;
exports.getOne = getOneUser;
exports.getOneAdmin = getOneAdmin;
exports.getUserAndPaging = getUserAndPaging;
exports.delete = deleteUser;
exports.changePassword = changePassword;
