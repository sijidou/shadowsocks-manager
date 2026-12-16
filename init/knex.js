const config = appRequire('services/config').get('db');

let knex;
if(typeof config === 'object') {
  const { host, user, password, database, port } = config;
  knex = require('knex')({
    client: 'mysql2',
    connection: {
      host,
      user,
      port,
      password,
      database,
      charset: 'utf8mb4',
      collate: 'utf8mb4_unicode_ci',
    },
    useNullAsDefault: true,
    pool: { min: 2, max: 10 },
    acquireConnectionTimeout: 120 * 1000,
  });
} else {
  const fs = require('fs');
  const path = require('path');
  if (typeof config === 'string' && config.trim() && config.trim() !== ':memory:') {
    fs.mkdirSync(path.dirname(path.resolve(config)), { recursive: true });
  }
  knex = require('knex')({
    client: 'better-sqlite3',
    connection: {
      filename: config,
    },
    useNullAsDefault: true,
  });
}


exports.knex = knex;
