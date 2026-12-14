const log4js = require('log4js');
const logger = log4js.getLogger('flowSaver');
appRequire('plugins/flowSaver/server');
appRequire('plugins/flowSaver/flow');
appRequire('plugins/flowSaver/generateFlow');
const accountFlow = appRequire('plugins/account/accountFlow');
const cron = appRequire('init/cron');
const knex = appRequire('init/knex').knex;
const manager = appRequire('services/manager');
const minute = 1;
const time = minute * 60 * 1000;

const config = appRequire('services/config').all();
const isSQLite = typeof config.db === 'string';
const pendingClearEndTime = new Map();

let accountInfo = {};

const updateAccountInfo = async () => {
  const accounts = await knex('account_plugin').select().where({});
  accountInfo = {};
  accounts.forEach(account => {
    accountInfo[account.port] = account.id;
  });
  return;
};

const saveFlow = async () => {
  if (saveFlow.running) { return; }
  saveFlow.running = true;
  try {
    const servers = await knex('server').select(['id', 'name', 'host', 'port', 'password', 'shift', 'hostMode']);
    await updateAccountInfo();
    const saveServerFlow = async server => {
      if (pendingClearEndTime.has(server.id)) {
        const prevEnd = pendingClearEndTime.get(server.id);
        await manager.send({
          command: 'flow',
          options: {
            startTime: 0,
            endTime: prevEnd,
            clear: true,
          },
        }, {
          host: server.host,
          port: server.port,
          password: server.password,
          hostMode: server.hostMode,
        });
        pendingClearEndTime.delete(server.id);
      }

      const lastestFlow = await knex('saveFlow').select(['time']).where({
        id: server.id,
      }).orderBy('time', 'desc').limit(1);
      if(lastestFlow.length === 0 || Date.now() - lastestFlow[0].time >= time) {
        const collectEndTime = Date.now();
        const rawFlow = await manager.send({
          command: 'flow',
          options: {
            startTime: 0,
            endTime: collectEndTime,
            clear: false,
          },
        }, {
          host: server.host,
          port: server.port,
          password: server.password,
          hostMode: server.hostMode,
        });
        const flow = (rawFlow || []).map(f => {
          return {
            id: server.id,
            accountId: accountInfo[f.port - server.shift] || 0,
            port: f.port,
            flow: Number(f.sumFlow) || 0,
            time: collectEndTime,
          };
        }).filter(f => f.flow > 0);

        if(flow.length > 0) {
          const splitNumber = isSQLite ? 25 : 75;
          for(let i = 0; i < Math.ceil(flow.length / splitNumber); i++) {
            const insertFlow = flow.slice(i * splitNumber, i * splitNumber + splitNumber);
            await knex('saveFlow').insert(insertFlow);
            logger.info(`[server: ${ server.id }] insert ${ insertFlow.length } flow`);
          }
          await Promise.all(flow.map(f => accountFlow.updateFlow(f.id, f.accountId, f.flow)));
        }

        if (rawFlow && rawFlow.length > 0) {
          pendingClearEndTime.set(server.id, collectEndTime);
          await manager.send({
            command: 'flow',
            options: {
              startTime: 0,
              endTime: collectEndTime,
              clear: true,
            },
          }, {
            host: server.host,
            port: server.port,
            password: server.password,
            hostMode: server.hostMode,
          });
          pendingClearEndTime.delete(server.id);
        }
      }
    };
    const CONCURRENCY = 5;
    for(let i = 0; i < servers.length; i += CONCURRENCY) {
      const batch = servers.slice(i, i + CONCURRENCY);
      await Promise.all(batch.map(server => saveServerFlow(server).catch(err => {
        logger.error(`[server: ${ server.id }] save flow error`, err);
      })));
    }
  } catch(err) {
    logger.error(err);
    return;
  } finally {
    saveFlow.running = false;
  }
};

cron.minute(() => saveFlow(), 'SaveFlow', 1);
