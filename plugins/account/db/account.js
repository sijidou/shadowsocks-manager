const knex = appRequire('init/knex').knex;
const { ensureColumn, ensureIndex } = appRequire('init/dbHelper');
const tableName = 'account_plugin';

const createTable = async() => {
  const exist = await knex.schema.hasTable(tableName);
  if(exist) {
    await ensureColumn(knex, tableName, 'key', table => {
      table.string('key');
    });
    await ensureColumn(knex, tableName, 'method', table => {
      table.string('method');
    });
    const results = await knex(tableName).whereNull('orderId');
    for(const result of results) {
      await knex(tableName).update({ orderId: result.type === 1 ? 0 : result.type }).where({ id: result.id });
    }
  } else {
    await knex.schema.createTable(tableName, function(table) {
      table.increments('id');
      table.integer('type');
      table.integer('orderId');
      table.integer('userId');
      table.string('server');
      table.integer('port').unique();
      table.string('password');
      table.string('method');
      table.string('key');
      table.string('data');
      table.string('subscribe');
      table.integer('status');
      table.integer('autoRemove').defaultTo(0);
      table.bigInteger('autoRemoveDelay').defaultTo(0);
      table.integer('multiServerFlow').defaultTo(0);
      table.integer('active').defaultTo(1);
    });
  }
  await ensureIndex(knex, tableName, ['userId']);
  await ensureIndex(knex, tableName, ['subscribe']);
};

exports.createTable = createTable;
