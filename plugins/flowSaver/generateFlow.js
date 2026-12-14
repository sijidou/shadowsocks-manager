const log4js = require('log4js');
const logger = log4js.getLogger('flowSaver');
const knex = appRequire('init/knex').knex;
const moment = require('moment');
const cron = appRequire('init/cron');

const runningRollups = {};

const generateFlow = async (type) => {
  if (runningRollups[type]) { return; }
  runningRollups[type] = true;
  try {
    let tableName;
    let interval;
    if(type === 'day') {
      tableName = 'saveFlowDay';
      interval = 24 * 3600 * 1000;
    }
    if(type === 'hour') {
      tableName = 'saveFlowHour';
      interval = 3600 * 1000;
    }
    if(type === '5min') {
      tableName = 'saveFlow5min';
      interval = 5 * 60 * 1000;
    }
    if (!tableName || !interval) { return; }

    const count = await knex('saveFlow').count('id as count').then(success => Number(success[0].count) || 0);
    if(!count) { return; }

    while (true) {
      const recent = await knex(tableName).select().orderBy('time', 'DESC').limit(1).then(success => success[0]);
      let time;
      if(!recent) {
        const firstFlow = await knex('saveFlow').select().orderBy('time', 'ASC').limit(1).then(success => success[0]);
        if (!firstFlow) { return; }
        if(type === 'day') {
          time = moment(firstFlow.time).hour(0).minute(0).second(0).millisecond(0).toDate().getTime();
        }
        if(type === 'hour') {
          time = moment(firstFlow.time).minute(0).second(0).millisecond(0).toDate().getTime();
        }
        if(type === '5min') {
          const minute = moment(firstFlow.time).minute();
          time = moment(firstFlow.time).minute(minute - minute % 5).second(0).millisecond(0).toDate().getTime();
        }
      } else {
        time = type === 'day'
          ? moment(Number(recent.time)).add(1, 'days').startOf('day').valueOf()
          : Number(recent.time) + interval;
      }
      const nextTime = type === 'day'
        ? moment(time).add(1, 'days').startOf('day').valueOf()
        : time + interval;
      if(Date.now() < nextTime) {
        return;
      }
      let sum = await knex('saveFlow')
        .sum('flow as sumFlow')
        .groupBy(['id', 'port', 'accountId'])
        .select(['saveFlow.port as port', 'saveFlow.id as id', 'saveFlow.accountId as accountId'])
        .where('time', '>=', time)
        .andWhere('time', '<', nextTime);
      if(!sum.length) { sum = [{ id: 0, port: 0, accountId: 0, sumFlow: 0 }]; }
      logger.info(`Generate ${ type } flow, length: ${ sum.length }`);
      const insertPromises = [];
      for(let i = 0; i < Math.ceil(sum.length / 50); i++) {
        const insert = knex(tableName).insert(sum.slice(i * 50, i * 50 + 50).map(m => {
          return {
            id: m.id,
            accountId: m.accountId || 0,
            port: m.port,
            flow: Number(m.sumFlow) || 0,
            time,
          };
        }));
        insertPromises.push(insert);
      }
      await Promise.all(insertPromises);
      await knex(tableName).delete().where({
        id: 0,
      }).whereBetween('time', [0, time - 1]);
    }
  } catch (err) {
    logger.error(err);
  } finally {
    runningRollups[type] = false;
  }
};

cron.minute(() => {
  return Promise.all([
    knex('saveFlow').delete().whereBetween('time', [0, Date.now() - 72 * 3600 * 1000]),
    knex('saveFlowDay').delete().whereBetween('time', [0, Date.now() - 1100 * 24 * 3600 * 1000]),
    knex('saveFlowHour').delete().whereBetween('time', [0, Date.now() - 95 * 24 * 3600 * 1000]),
    knex('saveFlow5min').delete().whereBetween('time', [0, Date.now() - 35 * 24 * 3600 * 1000]),
  ]);
}, 'RemoveOldFlow', 37);
cron.minute(() => {
  return generateFlow('5min');
}, 'Generate5minFlow', 5);
cron.cron(() => {
  return generateFlow('hour');
}, 'GenerateHourFlow', '1 * * * *', 3600);
cron.cron(() => {
  return generateFlow('day');
}, 'GenerateDayFlow', '10 0 * * *', 24 * 3600);
