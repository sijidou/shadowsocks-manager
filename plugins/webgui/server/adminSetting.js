const knex = appRequire('init/knex').knex;
const user = appRequire('plugins/user/index');
const ciphers = appRequire('init/ciphers');
const analytics = appRequire('plugins/webgui/server/analytics');
const themePresets = appRequire('plugins/webgui/themePresets');

const setDefaultValue = (key, value) => {
  knex('webguiSetting').select().where({
    key,
  }).then(success => {
    if(success.length) {
      return;
    }
    return knex('webguiSetting').insert({
      key,
      value: JSON.stringify(value),
    });
  }).then();
};
setDefaultValue('account', {
  accountForNewUser: {
    isEnable: true,
    flow: 350,
    type: 5,
    limit: 8,
  },
  signUp: {
    isEnable: true,
  },
  multiServerFlow: false,
  subscribe: true,
  defaultMethod: ciphers.DEFAULT_2022_METHOD,
  port: {
    start: 50000,
    end: 60000,
    random: false,
  }
});
setDefaultValue('base', {
  title: 'Shadowsocks-Manager',
  shortTitle: 'ssmgr',
  themeAccent: 'nord-accent',
  themePrimary: 'nord',
  serviceWorker: false,
  googleAnalytics: '',
  googleAnalyticsPropertyId: '',
});
setDefaultValue('payment', {
  hour: {
    paypal: 0,
    flow: 500,
  },
  day: {
    paypal: 0,
    flow: 5000,
  },
  week: {
    paypal: 0,
    flow: 30000,
  },
  month: {
    paypal: 0,
    flow: 100000,
  },
  season: {
    paypal: 0,
    flow: 100000,
  },
  year: {
    paypal: 0,
    flow: 100000,
  },
});
setDefaultValue('mail', {
  code: {
    title: 'ss验证码',
    content: '欢迎新用户注册，\n您的验证码是：${code}',
  },
  reset: {
    title: 'ss密码重置',
    content: '请访问下列地址重置您的密码：\n${address}',
  },
  order: {
    title: 'ss订单支付成功',
    content: '暂时没想好这里要写什么',
  },
});

exports.getPayment = (req, res) => {
  knex('webguiSetting').select().where({
    key: 'payment',
  }).then(success => {
    if(!success.length) {
      return Promise.reject('settings not found');
    }
    success[0].value = JSON.parse(success[0].value);
    return success[0].value;
  }).then(success => {
    return res.send(success);
  }).catch(err => {
    console.log(err);
    res.status(403).end();
  });
};

exports.modifyPayment = (req, res) => {
  const data = req.body.data;
  knex('webguiSetting').update({
    value: JSON.stringify(data)
  }).where({
    key: 'payment',
  }).then(success => {
    return res.send('success');
  }).catch(err => {
    console.log(err);
    res.status(403).end();
  });
};

exports.getAccount = (req, res) => {
  knex('webguiSetting').select().where({
    key: 'account',
  }).then(success => {
    if(!success.length) {
      return Promise.reject('settings not found');
    }
    success[0].value = JSON.parse(success[0].value);
    return success[0].value;
  }).then(success => {
    return res.send(success);
  }).catch(err => {
    console.log(err);
    res.status(403).end();
  });
};

exports.modifyAccount = (req, res) => {
  const data = req.body.data;
  if(data && data.defaultMethod !== undefined && !ciphers.isAead2022(data.defaultMethod)) {
    return res.status(400).send('新账号默认加密方式仅支持 AEAD-2022');
  }
  knex('webguiSetting').update({
    value: JSON.stringify(data)
  }).where({
    key: 'account',
  }).then(success => {
    return res.send('success');
  }).catch(err => {
    console.log(err);
    res.status(403).end();
  });
};

exports.getBase = (req, res) => {
  knex('webguiSetting').select().where({
    key: 'base',
  }).then(success => {
    if(!success.length) {
      return Promise.reject('settings not found');
    }
    success[0].value = JSON.parse(success[0].value);
    return success[0].value;
  }).then(success => {
    return res.send(success);
  }).catch(err => {
    console.log(err);
    res.status(403).end();
  });
};

exports.modifyBase = (req, res) => {
  const data = req.body && req.body.data;
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return res.status(400).send('Invalid base settings');
  }
  const cleanData = Object.assign({}, data);
  delete cleanData.effectiveGoogleAnalytics;
  delete cleanData.configGoogleAnalytics;
  const parsedId = analytics.parseMeasurementId(cleanData.googleAnalytics);
  if (!parsedId.valid) {
    return res.status(400).send('Google Analytics 衡量 ID 格式无效（示例：G-XXXXXXXXXX）');
  }
  const parsedProp = analytics.parsePropertyId(cleanData.googleAnalyticsPropertyId);
  if (!parsedProp.valid) {
    return res.status(400).send('GA4 媒体资源 ID 格式无效（请填写纯数字 ID）');
  }
  cleanData.googleAnalytics = parsedId.measurementId;
  cleanData.googleAnalyticsPropertyId = parsedProp.propertyId;
  const resolvedTheme = themePresets.resolvePreset(cleanData.themePrimary, cleanData.themeAccent);
  cleanData.themePrimary = resolvedTheme.primaryValue;
  cleanData.themeAccent = resolvedTheme.accentValue;
  knex('webguiSetting').update({
    value: JSON.stringify(cleanData)
  }).where({
    key: 'base',
  }).then(() => {
    analytics.invalidateConfigCache();
    return res.send('success');
  }).catch(err => {
    console.log(err);
    res.status(403).end();
  });
};

exports.getMail = (req, res) => {
  const type = req.query.type;
  knex('webguiSetting').select().where({
    key: 'mail',
  }).then(success => {
    if(!success.length) {
      return Promise.reject('settings not found');
    }
    success[0].value = JSON.parse(success[0].value);
    return success[0].value[type];
  }).then(success => {
    return res.send(success);
  }).catch(err => {
    console.log(err);
    res.status(403).end();
  });
};

exports.modifyMail = (req, res) => {
  const type = req.body.type;
  const title = req.body.title;
  const content = req.body.content;
  knex('webguiSetting').select().where({
    key: 'mail',
  }).then(success => {
    if(!success.length) {
      return Promise.reject('settings not found');
    }
    success[0].value = JSON.parse(success[0].value);
    return success[0].value;
  }).then(success => {
    success[type].title = title;
    success[type].content = content;
    return knex('webguiSetting').update({
      value: JSON.stringify(success)
    }).where({
      key: 'mail',
    });
  }).then(success => {
    return res.send('success');
  }).catch(err => {
    console.log(err);
    res.status(403).end();
  });
};

exports.changePassword = (req, res) => {
  const oldPassword = req.body.password;
  const newPassword = req.body.newPassword;
  if(!oldPassword || !newPassword) {
    return res.status(403).end();
  }
  const userId = req.session.user;
  user.changePassword(userId, oldPassword, newPassword).then(success => {
    res.send('success');
  }).catch(err => {
    console.log(err);
    res.status(403).end();
  });
};
