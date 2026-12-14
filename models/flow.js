const knex = appRequire('init/knex').knex;
const { ensureIndex } = appRequire('init/dbHelper');
const tableName = 'flow';

const createTable = async() => {
  const exist = await knex.schema.hasTable(tableName);
  if(!exist) {
    await knex.schema.createTable(tableName, function(table) {
      table.integer('port');
      table.bigInteger('flow');
      table.bigInteger('time');
    });
  }
  await ensureIndex(knex, tableName, ['time']);
  await ensureIndex(knex, tableName, ['port', 'time']);
};

exports.createTable = createTable;
