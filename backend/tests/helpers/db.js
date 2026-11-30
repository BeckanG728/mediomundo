'use strict';

require('./env');
const mariadb = require('mariadb');
const config = require('../../src/config');

/** Elimina y recrea la base de datos de pruebas (el nombre ya fue validado en env.js). */
async function resetDatabase() {
  const name = config.db.database;
  const conn = await mariadb.createConnection({
    host: config.db.host,
    port: config.db.port,
    user: config.db.user,
    password: config.db.password,
    insertIdAsNumber: true,
  });
  try {
    await conn.query(`DROP DATABASE IF EXISTS \`${name}\``);
    await conn.query(`CREATE DATABASE \`${name}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
  } finally {
    await conn.end();
  }
}

module.exports = { resetDatabase };
