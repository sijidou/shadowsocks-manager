const webpushMod = require('web-push');
const webpush = webpushMod.default || webpushMod;
const vapidKeys = webpush.generateVAPIDKeys();
const knex = appRequire('init/knex').knex;
const config = appRequire('services/config').all();
if(config.plugins.webgui.gcmAPIKey && config.plugins.webgui.gcmSenderId) {
  webpush.setGCMAPIKey(config.plugins.webgui.gcmAPIKey);
  webpush.setVapidDetails(
    'mailto:xxx@ooo.com',
    vapidKeys.publicKey,
    vapidKeys.privateKey
  );

  exports.pushMessage = async (title, options) => {
    const users = await knex('push').select();
    const arr = [];
    users.filter(f => f.userId === 1).forEach(user => {
      const promise = webpush.sendNotification({
        endpoint: user.endpoint,
        keys: {
          auth: user.auth,
          p256dh: user.p256dh,
        }
      }, JSON.stringify({ title, options })).catch(() => {
        return knex('push').delete().where({ endpoint: user.endpoint });
      });
      arr.push(promise);
    });
    await Promise.all(arr);
    return;
  };

  const isValidPushData = data => {
    return Boolean(
      data &&
      typeof data.endpoint === 'string' &&
      data.endpoint.startsWith('https://') &&
      data.keys &&
      typeof data.keys.auth === 'string' &&
      typeof data.keys.p256dh === 'string'
    );
  };

  const insertPushList = async (userId, data) => {
    if (!isValidPushData(data)) {
      return Promise.reject('invalid push data');
    }
    const push = await knex('push').select().where({
      endpoint: data.endpoint,
    }).then(success => success[0]);
    if(push) {
      await knex('push').update({
        userId,
        auth: data.keys.auth,
        p256dh: data.keys.p256dh,
      }).where({ endpoint: data.endpoint });
    } else {
      await knex('push').insert({
        userId,
        endpoint: data.endpoint,
        auth: data.keys.auth,
        p256dh: data.keys.p256dh,
      });
    }
    return;
  };

  exports.client = (req, res) => {
    const data = req.body && req.body.data;
    if(!data || typeof data.endpoint !== 'string' || !data.endpoint.startsWith('https://')) {
      return res.status(400).end();
    }
    if(req.session.type !== 'admin') {
      return res.send('success');
    }
    if(!isValidPushData(data)) {
      return res.status(400).end();
    }
    const userId = req.session.user;
    insertPushList(userId, data).then(success => {
      res.send('success');
    }).catch(err => {
      console.log(err);
      res.status(403).end();
    });
  };
  exports.deleteClient = (req, res) => {
    if(!req.query.data) {
      return res.send('success');
    }
    let data;
    try {
      data = JSON.parse(req.query.data);
    } catch {
      return res.status(400).end();
    }
    if (!data || !data.endpoint) {
      return res.status(400).end();
    }
    return knex('push').delete().where({ endpoint: data.endpoint })
    .then(() => {
      res.send('success');
    })
    .catch(err => {
      console.log(err);
      res.status(403).end();
    });
  };

} else {

  exports.pushMessage = () => Promise.resolve();
  exports.client = (req, res) => res.send('success');
  exports.deleteClient = (req, res) => res.send('success');
}
