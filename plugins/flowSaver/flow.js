const knex = appRequire('init/knex').knex;
const config = appRequire('services/config').all();
const netUtils = appRequire('init/netUtils');
const moment = require('moment');

const getFlow = function () {
  if(arguments[3]) {
    const host = arguments[0];
    const port = arguments[1];
    const startTime = arguments[2];
    const endTime = arguments[3];
    return knex('saveFlow').innerJoin('server', 'server.id', 'saveFlow.id')
    .sum('flow as sumFlow')
    .groupBy('saveFlow.port')
    .select(['saveFlow.port as port'])
    .where({
      'server.host': host,
      'server.port': port,
    })
    .whereBetween('time', [startTime, endTime]);
  } else if (arguments[2]) {
    const id = arguments[0];
    const startTime = arguments[1];
    const endTime = arguments[2];
    return knex('saveFlow')
    .sum('flow as sumFlow')
    .groupBy('port')
    .select(['port'])
    .where({id})
    .whereBetween('time', [startTime, endTime]);
  } else {
    const parsed = netUtils.parseHostPort(config.manager.address);
    const host = parsed.host;
    const port = parsed.port;
    const startTime = arguments[0];
    const endTime = arguments[1];
    return knex('saveFlow').innerJoin('server', 'server.id', 'saveFlow.id')
    .sum('flow as sumFlow')
    .groupBy('saveFlow.port')
    .select(['saveFlow.port as port'])
    .where({
      'server.host': host,
      'server.port': port,
    })
    .whereBetween('time', [startTime, endTime]);
  }
};

const getRollupBounds = async () => {
  const fetchBounds = async (tableName, interval) => {
    const row = await knex(tableName)
      .min('time as minTime')
      .max('time as maxTime')
      .first();
    if (!row || row.minTime === null || row.minTime === undefined || row.maxTime === null || row.maxTime === undefined) {
      return null;
    }
    return {
      min: Number(row.minTime),
      max: interval === 'day'
        ? moment(Number(row.maxTime)).add(1, 'days').startOf('day').valueOf()
        : Number(row.maxTime) + interval,
    };
  };
  const [day, hour, fiveMin] = await Promise.all([
    fetchBounds('saveFlowDay', 'day'),
    fetchBounds('saveFlowHour', 3600 * 1000),
    fetchBounds('saveFlow5min', 5 * 60 * 1000),
  ]);
  return { day, hour, fiveMin };
};

const splitTime = async (start, end, explicitBounds = null) => {
  const time = {
    day: [],
    hour: [],
    fiveMin: [],
    origin: [],
  };
  if (start >= end) {
    return time;
  }
  const now = Date.now();
  const getMinute = moment(now).get('minute');
  const splitEnd = {
    day: moment(now).hour(0).minute(0).second(0).millisecond(0).valueOf(),
    hour: moment(now).minute(0).second(0).millisecond(0).valueOf(),
    fiveMin: moment(now).minute(getMinute - getMinute % 5).second(0).millisecond(0).valueOf(),
  };
  const bounds = explicitBounds || await getRollupBounds();

  const isDay = t => {
    const m = moment(t);
    return !(m.get('hour') || m.get('minute') || m.get('second') || m.get('millisecond'));
  };
  const isHour = t => {
    const m = moment(t);
    return !(m.get('minute') || m.get('second') || m.get('millisecond'));
  };
  const is5min = t => {
    const m = moment(t);
    return !((m.get('minute') % 5) || m.get('second') || m.get('millisecond'));
  };
  const next = (t, type) => {
    if(type === 'day') {
      return moment(t).add(1, 'days').hour(0).minute(0).second(0).millisecond(0).valueOf();
    }
    if(type === 'hour') {
      return moment(t).add(1, 'hours').minute(0).second(0).millisecond(0).valueOf();
    }
    if(type === '5min') {
      const m = moment(t).get('minute');
      return moment(t).minute(m - m % 5).add(5, 'minutes').second(0).millisecond(0).valueOf();
    }
  };
  const isCovered = (b, s, e) => Boolean(b && s >= b.min && e <= b.max);
  const pushCoalesced = (arr, s, e) => {
    if (arr.length && arr[arr.length - 1][1] === s) {
      arr[arr.length - 1] = [arr[arr.length - 1][0], e];
    } else {
      arr.push([s, e]);
    }
  };

  let timeStart = start;
  const timeEnd = end;
  let i = 0;
  while(timeStart < timeEnd && i < 10000) {
    const nextDay = next(timeStart, 'day');
    const nextHour = next(timeStart, 'hour');
    const next5min = next(timeStart, '5min');
    if(isDay(timeStart) && nextDay <= splitEnd.day && nextDay <= timeEnd && isCovered(bounds.day, timeStart, nextDay)) {
      pushCoalesced(time.day, timeStart, nextDay);
      timeStart = nextDay;
    } else if(isHour(timeStart) && nextHour <= splitEnd.hour && nextHour <= timeEnd && isCovered(bounds.hour, timeStart, nextHour)) {
      pushCoalesced(time.hour, timeStart, nextHour);
      timeStart = nextHour;
    } else if(is5min(timeStart) && next5min <= splitEnd.fiveMin && next5min <= timeEnd && isCovered(bounds.fiveMin, timeStart, next5min)) {
      pushCoalesced(time.fiveMin, timeStart, next5min);
      timeStart = next5min;
    } else if(next5min < timeEnd && bounds.fiveMin && next5min <= bounds.fiveMin.max) {
      const hopEnd = next5min > timeStart ? next5min : timeEnd;
      pushCoalesced(time.origin, timeStart, hopEnd);
      timeStart = hopEnd;
    } else {
      pushCoalesced(time.origin, timeStart, timeEnd);
      timeStart = timeEnd;
    }
    i += 1;
  }
  return time;
};

const getFlowFromSplitTime = async (serverId, accountId, start, end) => {
  const time = await splitTime(start, end);
  const sum = [];
  let getFlowFn;
  if(serverId) {
    const where = { id: serverId };
    if(accountId) { where.accountId = accountId; }
    getFlowFn = (tableName, startTime, endTime) => {
      return knex(tableName)
      .sum('flow as sumFlow')
      .groupBy('id')
      .select(['id'])
      .where(where)
      .whereBetween('time', [startTime, endTime - 1]).then(success => {
        if(success[0]) { return Number(success[0].sumFlow) || 0; }
        return 0;
      });
    };
  } else {
    getFlowFn = (tableName, startTime, endTime) => {
      const where = {};
      where[`${ tableName }.accountId`] = accountId;
      return knex(tableName)
      .sum('flow as sumFlow')
      .groupBy('accountId')
      .select(['accountId'])
      .whereBetween('time', [startTime, endTime - 1])
      .andWhere(where)
      .then(success => {
        if(success[0]) { return Number(success[0].sumFlow) || 0; }
        return 0;
      });
    };
  }
  time.day.forEach(f => {
    sum.push(getFlowFn('saveFlowDay', f[0], f[1]));
  });
  time.hour.forEach(f => {
    sum.push(getFlowFn('saveFlowHour', f[0], f[1]));
  });
  time.fiveMin.forEach(f => {
    sum.push(getFlowFn('saveFlow5min', f[0], f[1]));
  });
  time.origin.forEach(f => {
    sum.push(getFlowFn('saveFlow', f[0], f[1]));
  });
  const result = await Promise.all(sum);
  return result.length ? result.reduce((a, b) => a + (Number(b) || 0), 0) : 0;
};

const getFlowFromSplitTimeWithScale = async (serverIds, accountId, start, end) => {
  if (!serverIds || !serverIds.length) {
    return [];
  }
  const time = await splitTime(start, end);
  const sum = [];
  const getFlowFn = (tableName, startTime, endTime) => {
    const where = {};
    where[`${ tableName }.accountId`] = accountId;
    return knex('server')
    .sum(`${ tableName }.flow as sumFlow`)
    .groupBy(['server.id', `${ tableName }.accountId`, 'server.scale'])
    .select(['server.id', `${ tableName }.accountId`, 'server.scale'])
    .innerJoin(tableName, `${ tableName }.id`, 'server.id')
    .whereBetween(`${ tableName }.time`, [startTime, endTime - 1])
    .whereIn('server.id', serverIds)
    .andWhere(where);
  };
  time.day.forEach(f => {
    sum.push(getFlowFn('saveFlowDay', f[0], f[1]));
  });
  time.hour.forEach(f => {
    sum.push(getFlowFn('saveFlowHour', f[0], f[1]));
  });
  time.fiveMin.forEach(f => {
    sum.push(getFlowFn('saveFlow5min', f[0], f[1]));
  });
  time.origin.forEach(f => {
    sum.push(getFlowFn('saveFlow', f[0], f[1]));
  });
  return Promise.all(sum);
};

const getServerFlow = async (serverId, timeArray) => {
  const result = [];
  timeArray.forEach((time, index) => {
    if(index === timeArray.length - 1) {
      return;
    }
    const startTime = +time;
    const endTime = +timeArray[index + 1];
    result.push(getFlowFromSplitTime(serverId, 0, startTime, endTime));
  });
  return Promise.all(result);
};

const getServerPortFlow = async (serverId, accountId, timeArray, isMultiServerFlow) => {
  const result = [];
  timeArray.forEach((time, index) => {
    if(index === timeArray.length - 1) {
      return;
    }
    const startTime = +time;
    const endTime = +timeArray[index + 1];
    result.push(getFlowFromSplitTime(isMultiServerFlow ? 0 : serverId, accountId, startTime, endTime));
  });
  return Promise.all(result);
};

const getServerPortFlowWithScale = async (serverId, accountId, timeArray, isMultiServerFlow) => {
  const serverIdFilter = {};
  if(!isMultiServerFlow) {
    serverIdFilter.id = serverId;
  }
  const servers = await knex('server').where(serverIdFilter);

  const flows = await getFlowFromSplitTimeWithScale(servers.map(m => m.id), accountId, timeArray[0], timeArray[1]);

  const serverObj = {};
  servers.forEach(server => {
    serverObj[server.id] = server;
  });
  flows.forEach(flo => {
    flo.forEach(f => {
      if(serverObj[f.id]) {
        const val = Number(f.sumFlow) || 0;
        if(!serverObj[f.id].flow) {
          serverObj[f.id].flow = val;
        } else {
          serverObj[f.id].flow += val;
        }
      }
    });
  });
  let sumFlow = 0;
  for(const s in serverObj) {
    const flowVal = Number(serverObj[s].flow) || 0;
    sumFlow += Math.ceil(flowVal * serverObj[s].scale);
  }
  return [ sumFlow ];
};

const getlastConnectTime = async (serverId, accountId) => {
  const lastConnectFromSaveFlow = await knex('saveFlow')
  .select([ 'time' ])
  .where({ id: serverId, accountId })
  .where('flow', '>', 100000)
  .orderBy('time', 'desc').limit(1).then(success => {
    if(success[0]) {
      return success[0].time;
    }
    return 0;
  });
  if(lastConnectFromSaveFlow) {
    return { lastConnect: lastConnectFromSaveFlow };
  }
  return knex('saveFlow5min')
  .select(['time'])
  .where({ id: serverId, accountId })
  .where('flow', '>', 100000)
  .orderBy('time', 'desc').limit(1).then(success => {
    if(success[0]) {
      return { lastConnect: success[0].time };
    }
    return { lastConnect: 0 };
  });
};

const getUserPortLastConnect = async accountId => {
  const lastConnectFromSaveFlow = await knex('saveFlow')
  .select(['time']).where({ accountId })
  .orderBy('time', 'desc').limit(1).then(success => {
    if(success[0]) {
      return success[0].time;
    }
    return 0;
  });
  if(lastConnectFromSaveFlow) {
    return { lastConnect: lastConnectFromSaveFlow };
  }
  return knex('saveFlow5min').select(['time']).where({ accountId })
  .orderBy('time', 'desc').limit(1).then(success => {
    if(success[0]) {
      return { lastConnect: success[0].time };
    }
    return { lastConnect: 0 };
  });
};

const getServerUserFlow = (serverId, timeArray) => {
  const timeStart = timeArray[0];
  const timeEnd = timeArray[1];
  let tableName = 'saveFlow5min';
  let queryRange = timeArray;
  if(timeArray.length === 2) {
    if(timeEnd - timeStart === 3600 * 1000 && Date.now() - timeEnd >= 15 * 60 * 1000) {
      tableName = 'saveFlowHour';
    }
    if(timeEnd - timeStart === 24 * 3600 * 1000 && Date.now() - timeEnd >= 3600 * 1000) {
      tableName = 'saveFlowDay';
    }
    if(timeEnd - timeStart === 7 * 24 * 3600 * 1000 && Date.now() - timeEnd >= 3600 * 1000) {
      tableName = 'saveFlowDay';
    }
    queryRange = [timeStart, timeEnd - 1];
  }
  const where = {};
  where[tableName + '.id'] = +serverId;
  return knex(tableName).sum(`${ tableName }.flow as flow`)
  .select([
    `${ tableName }.port`,
    `${ tableName }.accountId`,
    'user.userName',
  ])
  .groupBy([`${ tableName }.accountId`, `${ tableName }.port`, 'user.userName'])
  .leftJoin('account_plugin', 'account_plugin.id', `${ tableName }.accountId`)
  .leftJoin('user', 'account_plugin.userId', 'user.id')
  .where(where).whereBetween(`${ tableName }.time`, queryRange)
  .then(rows => rows.map(r => ({ ...r, flow: Number(r.flow) || 0 })));
};

const getAccountServerFlow = (accountId, timeArray) => {
  const timeStart = timeArray[0];
  const timeEnd = timeArray[1];
  let tableName = 'saveFlow5min';
  let queryRange = timeArray;
  if(timeArray.length === 2) {
    if(timeEnd - timeStart === 3600 * 1000 && Date.now() - timeEnd >= 15 * 60 * 1000) {
      tableName = 'saveFlowHour';
    }
    if(timeEnd - timeStart === 24 * 3600 * 1000 && Date.now() - timeEnd >= 3600 * 1000) {
      tableName = 'saveFlowDay';
    }
    if(timeEnd - timeStart === 7 * 24 * 3600 * 1000 && Date.now() - timeEnd >= 3600 * 1000) {
      tableName = 'saveFlowDay';
    }
    queryRange = [timeStart, timeEnd - 1];
  }
  return knex(tableName).sum(`${ tableName }.flow as flow`)
  .groupBy([`${ tableName }.id`, 'server.name'])
  .select([
    'server.name',
  ])
  .leftJoin('server', 'server.id', `${ tableName }.id`)
  .leftJoin('account_plugin', 'account_plugin.id', `${ tableName }.accountId`)
  .where({ 'account_plugin.id': accountId })
  .whereBetween(`${ tableName }.time`, queryRange)
  .then(rows => rows.map(r => ({ ...r, flow: Number(r.flow) || 0 })));
};

const getTopFlow = (number, groupId) => {
  const startTime = moment().hour(0).minute(0).second(0).millisecond(0).toDate().getTime();
  const endTime = Date.now();
  const where = {};
  if(groupId >= 0) { where['user.group'] = groupId; }
  return knex('saveFlow').sum('saveFlow.flow as sumFlow')
  .groupBy(['user.id', 'user.username', 'account_plugin.port', 'account_plugin.id'])
  .orderBy('sumFlow', 'desc')
  .limit(number)
  .select([
    'user.id as userId',
    'user.username as email',
    'account_plugin.port as port',
    'account_plugin.id as accountId',
  ])
  .leftJoin('account_plugin', 'account_plugin.id', 'saveFlow.accountId')
  .innerJoin('user', 'account_plugin.userId', 'user.id')
  .whereBetween('saveFlow.time', [startTime, endTime]).where(where)
  .then(rows => rows.map(r => ({ ...r, sumFlow: Number(r.sumFlow) || 0 })));
};

const cleanAccountFlow = async id => {
  const account = await knex('account_plugin').where({ id }).then(s => s[0]);
  if(!account) { return Promise.reject('account id not found'); }
  await knex('saveFlow').update({ accountId: 0 }).where({ accountId: id });
  await knex('saveFlow5min').update({ accountId: 0 }).where({ accountId: id });
  await knex('saveFlowHour').update({ accountId: 0 }).where({ accountId: id });
  await knex('saveFlowDay').update({ accountId: 0 }).where({ accountId: id });
};

exports.getFlow = getFlow;
exports.getTopFlow = getTopFlow;
exports.getServerFlow = getServerFlow;
exports.getServerPortFlow = getServerPortFlow;
exports.getServerPortFlowWithScale = getServerPortFlowWithScale;
exports.getServerUserFlow = getServerUserFlow;
exports.getlastConnectTime = getlastConnectTime;
exports.getAccountServerFlow = getAccountServerFlow;
exports.getUserPortLastConnect = getUserPortLastConnect;

exports.splitTime = splitTime;
exports.getFlowFromSplitTime = getFlowFromSplitTime;
exports.getFlowFromSplitTimeWithScale = getFlowFromSplitTimeWithScale;
exports.cleanAccountFlow = cleanAccountFlow;
