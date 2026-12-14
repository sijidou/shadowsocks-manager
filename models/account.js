const knex = appRequire('init/knex').knex;
const { ensureColumn } = appRequire('init/dbHelper');
const tableName = 'account';

const createTable = async() => {
  const exist = await knex.schema.hasTable(tableName);
  if(exist) {
    await ensureColumn(knex, tableName, 'method', table => {
      table.string('method');
    });
    return;
  }
  return knex.schema.createTable(tableName, function(table) {
    table.integer('port').primary();
    table.string('password');
    table.string('method');
  });
};

exports.createTable = createTable;
