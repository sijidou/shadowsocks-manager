const knex = appRequire('init/knex').knex;
const { ensureColumn } = appRequire('init/dbHelper');
const netUtils = appRequire('init/netUtils');
const tableName = 'server';
const config = appRequire('services/config').all();
const manager = appRequire('services/manager');
const log4js = require('log4js');
const logger = log4js.getLogger('flowSaver');

const createTable = async () => {
  const exist = await knex.schema.hasTable(tableName);
  if(exist) {
    await ensureColumn(knex, tableName, 'tjPort', table => {
      table.integer('tjPort');
    });
    await ensureColumn(knex, tableName, 'pluginOptions', table => {
      table.string('pluginOptions');
    });
    await ensureColumn(knex, tableName, 'hostMode', table => {
      table.string('hostMode').defaultTo('auto');
    });
    await ensureColumn(knex, tableName, 'clientHost', table => {
      table.string('clientHost').defaultTo('');
    });
  } else {
    await knex.schema.createTable(tableName, function(table) {
      table.increments('id');
      table.string('type').defaultTo('Shadowsocks');
      table.string('name');
      table.string('host');
      table.string('hostMode').defaultTo('auto');
      table.string('clientHost').defaultTo('');
      table.integer('port');
      table.string('password');
      table.float('scale').defaultTo(1);
      table.string('method').defaultTo('2022-blake3-aes-256-gcm');
      table.string('comment').defaultTo('');
      table.integer('shift').defaultTo(0);
      table.string('key');
      table.string('net');
      table.integer('wgPort');
      table.integer('tjPort');
      table.string('pluginOptions');
    });
  }
  const list = await knex('server').select(['name', 'host', 'port', 'password']);
  if(list.length === 0 && config.manager) {
    const parsed = netUtils.parseHostPort(config.manager.address);
    const host = parsed.host;
    const port = parsed.port;
    const hostMode = netUtils.isIPv6(host) ? 'ipv6' : 'auto';
    const password = config.manager.password;
    await manager.send({
      command: 'flow',
      options: {
        clear: false,
      },
    }, {
      host,
      port,
      password,
      hostMode,
    }).catch(() => {
      logger.error(`connect to server ${ password }@${ host }:${ port } fail.`);
    });
    await knex('server').insert({
      name: 'default',
      host,
      hostMode,
      clientHost: '',
      port,
      password,
    });
  }
  return;
};

exports.createTable = createTable;
