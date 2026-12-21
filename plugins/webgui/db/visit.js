const knex = appRequire('init/knex').knex;
const tableName = 'webguiVisitDaily';

const createTable = async () => {
  const exist = await knex.schema.hasTable(tableName);
  if (exist) {
    return;
  }
  return knex.schema.createTable(tableName, function(table) {
    table.increments('id').primary();
    table.string('date', 16).notNullable();
    table.string('path', 128).notNullable();
    table.integer('pv').notNullable().defaultTo(0);
    table.integer('uv').notNullable().defaultTo(0);
    table.unique(['date', 'path'], 'uniq_webgui_visit_date_path');
    table.index(['date'], 'idx_webgui_visit_date');
  });
};

exports.createTable = createTable;
