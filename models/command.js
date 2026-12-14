const knex = appRequire('init/knex').knex;
const { ensureIndex } = appRequire('init/dbHelper');
const tableName = 'command';

const createTable = async () => {
  const exist = await knex.schema.hasTable(tableName);
  if(!exist) {
    await knex.schema.createTable(tableName, function(table) {
      table.string('code').primary();
      table.bigInteger('time');
    });
  }
  await ensureIndex(knex, tableName, ['time']);
};

exports.createTable = createTable;
