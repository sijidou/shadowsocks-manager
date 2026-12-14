const knex = appRequire('init/knex').knex;
const { ensureColumn, ensureIndex } = appRequire('init/dbHelper');
const tableName = 'saveFlow5min';

const createTable = async() => {
  const exist = await knex.schema.hasTable(tableName);
  if(exist) {
    await ensureColumn(knex, tableName, 'accountId', table => {
      table.integer('accountId').defaultTo(0);
    });
  } else {
    await knex.schema.createTable(tableName, function(table) {
      table.integer('id');
      table.integer('accountId').defaultTo(0);
      table.integer('port');
      table.bigInteger('flow');
      table.bigInteger('time');
    });
  }
  await ensureIndex(knex, tableName, ['time', 'port'], '5minIndex');
  await ensureIndex(knex, tableName, ['id']);
  await ensureIndex(knex, tableName, ['accountId']);
  await ensureIndex(knex, tableName, ['time']);
  await ensureIndex(knex, tableName, ['id', 'time']);
  await ensureIndex(knex, tableName, ['accountId', 'time']);
  await ensureIndex(knex, tableName, ['id', 'accountId', 'time']);
};

exports.createTable = createTable;
