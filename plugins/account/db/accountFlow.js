const knex = appRequire('init/knex').knex;
const { ensureColumn, ensureIndex } = appRequire('init/dbHelper');
const tableName = 'account_flow';

const createTable = async() => {
  const exist = await knex.schema.hasTable(tableName);
  if(exist) {
    await ensureColumn(knex, tableName, 'checkFlowTime', table => {
      table.bigInteger('checkFlowTime').defaultTo(Date.now());
    });
  } else {
    await knex.schema.createTable(tableName, function(table) {
      table.increments('id');
      table.integer('serverId');
      table.integer('accountId');
      table.integer('port');
      table.bigInteger('updateTime');
      table.bigInteger('checkTime');
      table.bigInteger('nextCheckTime');
      table.bigInteger('checkFlowTime').defaultTo(Date.now());
      table.bigInteger('autobanTime');
      table.bigInteger('flow').defaultTo(0);
      table.string('status').defaultTo('checked');
    });
  }
  await ensureIndex(knex, tableName, ['serverId', 'accountId']);
  await ensureIndex(knex, tableName, ['accountId']);
  await ensureIndex(knex, tableName, ['updateTime']);
  await ensureIndex(knex, tableName, ['checkTime']);
  await ensureIndex(knex, tableName, ['nextCheckTime']);
  await ensureIndex(knex, tableName, ['checkFlowTime']);
};

exports.createTable = createTable;
