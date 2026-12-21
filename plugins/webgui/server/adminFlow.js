const flow = appRequire('plugins/flowSaver/flow');
const accountPlugin = appRequire('plugins/account/index');
const moment = require('moment');
const knex = appRequire('init/knex').knex;

const MAX_TIME_ARRAY_LEN = 64;

const isSuperAdmin = req => req.adminInfo && req.adminInfo.id === 1;

const ensureAccountGroupAccess = async (req, accountId) => {
  if (isSuperAdmin(req)) {
    return true;
  }
  if (!Number.isInteger(accountId) || accountId <= 0) {
    return false;
  }
  const accs = await accountPlugin.getAccount({ id: accountId, group: req.adminInfo.group });
  return accs.length > 0;
};

exports.getServerFlow = async (req, res) => {
  try {
    const serverId = req.params.serverId;
    const accountId = req.query.accountId;
    const type = req.query.type;
    const time = req.query.time || Date.now();
    if (accountId) {
      const allowed = await ensureAccountGroupAccess(req, +accountId);
      if (!allowed) {
        return res.status(403).end();
      }
    } else if (!isSuperAdmin(req)) {
      return res.status(403).end();
    }
    let timeArray = [];
    if(Array.isArray(time)) {
      if (time.length > MAX_TIME_ARRAY_LEN) {
        return res.status(400).send('Too many time segments');
      }
      timeArray = time.map(m => +m).filter(n => Number.isFinite(n));
    } else if(type === 'day') {
      let i = 0;
      while(i < 25) {
        timeArray.push(moment(+time).hour(i).minute(0).second(0).millisecond(0).toDate().valueOf());
        i++;
      }
    } else if (type === 'hour') {
      let i = 0;
      while(i < 13) {
        timeArray.push(moment(+time).minute(i * 5).second(0).millisecond(0).toDate().valueOf());
        i++;
      }
    } else if (type === 'week') {
      let i = 0;
      while(i < 8) {
        timeArray.push(moment(+time).day(i).hour(0).minute(0).second(0).millisecond(0).toDate().valueOf());
        i++;
      }
    }
    const success = accountId
      ? await flow.getServerPortFlow(serverId, +accountId, timeArray)
      : await flow.getServerFlow(serverId, timeArray);
    res.send(success);
  } catch (err) {
    console.log(err);
    res.status(403).end();
  }
};

exports.getServerLastHourFlow = (req, res) => {
  if (!isSuperAdmin(req)) {
    return res.status(403).end();
  }
  const serverId = req.params.serverId;
  let timeArray = [];
  let i = 0;
  const now = Date.now();
  const time = moment(now).add(0 - (moment(now).minute() % 5), 'm').second(0).millisecond(0).toDate().valueOf();
  while(i < 13) {
    timeArray.push(moment(time).add(i * 5 - 60, 'm').toDate().valueOf());
    i++;
  }
  const timeRet = timeArray.map((time, index) => {
    return moment(time).minute();
  }).slice(0, 12);
  flow.getServerFlow(serverId, timeArray).then(success => {
    res.send({
      time: timeRet,
      flow: success,
    });
  }).catch(err => {
    console.log(err);
    res.status(403).end();
  });
};

exports.getServerUserFlow = (req, res) => {
  if (!isSuperAdmin(req)) {
    return res.status(403).end();
  }
  const serverId = +req.params.serverId;
  const type = req.query.type;
  const time = +req.query.time || Date.now();
  let timeArray = [];
  if(Array.isArray(time)) {
    timeArray = time;
  } else if(type === 'day') {
    timeArray.push(moment(time).hour(0).minute(0).second(0).millisecond(0).toDate().valueOf());
    timeArray.push(moment(time).hour(24).minute(0).second(0).millisecond(0).toDate().valueOf());
  } else if (type === 'hour') {
    timeArray.push(moment(time).minute(0).second(0).millisecond(0).toDate().valueOf());
    timeArray.push(moment(time).minute(60).second(0).millisecond(0).toDate().valueOf());
  } else if (type === 'week') {
    timeArray.push(moment(time).day(0).hour(0).minute(0).second(0).millisecond(0).toDate().valueOf());
    timeArray.push(moment(time).day(7).hour(0).minute(0).second(0).millisecond(0).toDate().valueOf());
  }
  flow.getServerUserFlow(serverId, timeArray).then(success => {
    res.send(success);
  }).catch(err => {
    console.log(err);
    res.status(403).end();
  });
};

exports.getServerPortFlow = async (req, res) => {
  try {
    const serverId = +req.params.serverId;
    const accountId = +req.params.accountId;
    const allowed = await ensureAccountGroupAccess(req, accountId);
    if (!allowed) {
      return res.status(403).end();
    }
    const rows = await knex('account_plugin').select().where({ id: accountId });
    if(!rows.length) {
      return Promise.reject('account not found');
    }
    const account = rows[0];
    account.data = JSON.parse(account.data);
    const time = {
      '2': 7 * 24 * 3600000,
      '3': 30 * 24 * 3600000,
      '4': 24 * 3600000,
      '5': 3600000,
    };
    let success;
    if(account.type >=2 && account.type <= 5) {
      const period = time[account.type];
      const now = Date.now();
      let from = account.data.create;
      if (period > 0 && from <= now) {
        const elapsed = Math.floor((now - from) / period);
        from += elapsed * period;
      }
      const timeArray = [from, from + period];
      success = await flow.getServerPortFlowWithScale(serverId, accountId, timeArray, account.multiServerFlow);
    } else if(account.type === 1) {
      success = await flow.getServerPortFlowWithScale(serverId, accountId, [Date.now() - 24 * 60 * 60 * 1000 * 365 * 3, Date.now()], account.multiServerFlow);
    } else {
      success = [ 0 ];
    }
    res.send(success);
  } catch (err) {
    console.log(err);
    res.status(403).end();
  }
};

exports.getAccountServerFlow = async (req, res) => {
  try {
    const accountId = +req.params.accountId;
    const allowed = await ensureAccountGroupAccess(req, accountId);
    if (!allowed) {
      return res.status(403).end();
    }
    const type = req.query.type;
    const time = +req.query.time || Date.now();
    let timeArray = [];
    if(Array.isArray(time)) {
      timeArray = time;
    } else if(type === 'day') {
      timeArray.push(moment(time).hour(0).minute(0).second(0).millisecond(0).toDate().valueOf());
      timeArray.push(moment(time).hour(24).minute(0).second(0).millisecond(0).toDate().valueOf());
    } else if (type === 'hour') {
      timeArray.push(moment(time).minute(0).second(0).millisecond(0).toDate().valueOf());
      timeArray.push(moment(time).minute(60).second(0).millisecond(0).toDate().valueOf());
    } else if (type === 'week') {
      timeArray.push(moment(time).day(0).hour(0).minute(0).second(0).millisecond(0).toDate().valueOf());
      timeArray.push(moment(time).day(7).hour(0).minute(0).second(0).millisecond(0).toDate().valueOf());
    }
    const success = await flow.getAccountServerFlow(accountId, timeArray);
    res.send(success);
  } catch (err) {
    console.log(err);
    res.status(403).end();
  }
};

exports.getServerPortLastConnect = async (req, res) => {
  try {
    const serverId = +req.params.serverId;
    const accountId = +req.params.accountId;
    const allowed = await ensureAccountGroupAccess(req, accountId);
    if (!allowed) {
      return res.status(403).end();
    }
    const success = await flow.getlastConnectTime(serverId, accountId);
    res.send(success);
  } catch (err) {
    console.log(err);
    res.status(403).end();
  }
};

exports.getTopFlow = (req, res) => {
  const group = req.adminInfo.id === 1 ? -1 : req.adminInfo.group;
  const number = req.query.number ? +req.query.number : 5;
  flow.getTopFlow(number, group)
  .then(success => {
    res.send(success);
  }).catch(err => {
    console.log(err);
    res.status(403).end();
  });
};
