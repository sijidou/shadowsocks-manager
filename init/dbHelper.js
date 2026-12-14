'use strict';

const ensureColumn = async (knex, tableName, columnName, buildColumnFn) => {
  const exists = await knex.schema.hasColumn(tableName, columnName);
  if (!exists) {
    await knex.schema.table(tableName, table => {
      buildColumnFn(table);
    });
  }
};

const indexExists = async (knex, tableName, candidateNames) => {
  const client = (knex.client && knex.client.config && knex.client.config.client) || '';
  try {
    if (client === 'sqlite3' || client === 'better-sqlite3') {
      const rows = await knex.raw('PRAGMA index_list(??)', [tableName]);
      const names = new Set((rows || []).map(r => r.name));
      return candidateNames.some(n => names.has(n));
    }
    const res = await knex.raw('SHOW INDEX FROM ??', [tableName]);
    const rows = Array.isArray(res) && Array.isArray(res[0]) ? res[0] : res;
    const names = new Set((rows || []).map(r => r.Key_name));
    return candidateNames.some(n => names.has(n));
  } catch {
    return false;
  }
};

const ensureIndex = async (knex, tableName, columns, customName) => {
  const cols = Array.isArray(columns) ? columns : [columns];
  const idxName = customName || `idx_${tableName}_${cols.join('_')}`;
  const defaultKnexName = `${tableName}_${cols.join('_')}_index`;
  const candidates = [idxName, defaultKnexName];
  if (await indexExists(knex, tableName, candidates)) {
    return;
  }
  try {
    await knex.schema.alterTable(tableName, table => {
      table.index(cols, idxName);
    });
  } catch (err) {
    if (/already exists|ER_DUP_KEYNAME|Duplicate key name/i.test(err && err.message)) {
      return;
    }
    throw err;
  }
};

exports.ensureColumn = ensureColumn;
exports.ensureIndex = ensureIndex;
