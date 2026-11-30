'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const mariadb = require('mariadb');
const config = require('../config');

const DEFAULT_DIR = path.resolve(__dirname, '../../migrations');
const LOCK_NAME = 'municipal_migrations';

function listMigrations(dir = DEFAULT_DIR) {
  return fs
    .readdirSync(dir)
    .filter((f) => /^\d{3}_[a-z0-9_]+\.sql$/.test(f))
    .sort()
    .map((name) => {
      const sql = fs.readFileSync(path.join(dir, name), 'utf8');
      // Se normalizan los saltos de línea para que el checksum no dependa de CRLF/LF (Git en Windows).
      const checksum = crypto.createHash('sha256').update(sql.replace(/\r\n/g, '\n')).digest('hex');
      return { name, sql, checksum };
    });
}

async function connect() {
  // Conexión dedicada con multipleStatements: solo se usa para ejecutar archivos de migración.
  return mariadb.createConnection({
    host: config.db.host,
    port: config.db.port,
    user: config.db.user,
    password: config.db.password,
    database: config.db.database,
    charset: 'utf8mb4',
    multipleStatements: true,
    insertIdAsNumber: true,
  });
}

async function ensureMigrationsTable(conn) {
  await conn.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      name VARCHAR(255) NOT NULL,
      checksum CHAR(64) NOT NULL,
      applied_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
      PRIMARY KEY (name)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
}

async function withLock(conn, fn) {
  const [row] = await conn.query('SELECT GET_LOCK(?, 30) AS got', [LOCK_NAME]);
  if (Number(row.got) !== 1) {
    throw new Error('No se pudo obtener el bloqueo de migraciones; ¿hay otra migración en curso?');
  }
  try {
    return await fn();
  } finally {
    await conn.query('SELECT RELEASE_LOCK(?)', [LOCK_NAME]);
  }
}

async function loadState(conn, dir) {
  await ensureMigrationsTable(conn);
  const rows = await conn.query('SELECT name, checksum FROM schema_migrations ORDER BY name');
  const applied = new Map(rows.map((r) => [r.name, r.checksum]));
  const files = listMigrations(dir);
  for (const m of files) {
    if (applied.has(m.name) && applied.get(m.name) !== m.checksum) {
      throw new Error(`La migración ya aplicada ${m.name} fue modificada; cree una migración nueva en su lugar`);
    }
  }
  return { applied, files, pending: files.filter((m) => !applied.has(m.name)) };
}

/** Aplica las migraciones pendientes. Devuelve los nombres aplicados. */
async function up({ dir = DEFAULT_DIR } = {}) {
  const conn = await connect();
  try {
    return await withLock(conn, async () => {
      const { pending } = await loadState(conn, dir);
      const done = [];
      for (const m of pending) {
        // El DDL hace commit implícito en MySQL/MariaDB: cada archivo debe poder
        // aplicarse de una vez sobre una base vacía (el esquema base es un único archivo).
        await conn.query(m.sql);
        await conn.query('INSERT INTO schema_migrations (name, checksum) VALUES (?, ?)', [m.name, m.checksum]);
        done.push(m.name);
      }
      return done;
    });
  } finally {
    await conn.end();
  }
}

async function status({ dir = DEFAULT_DIR } = {}) {
  const conn = await connect();
  try {
    const { applied, pending } = await loadState(conn, dir);
    return { applied: [...applied.keys()], pending: pending.map((m) => m.name) };
  } finally {
    await conn.end();
  }
}

module.exports = { up, status, listMigrations };

if (require.main === module) {
  const command = process.argv[2] || 'up';
  const run = command === 'status' ? status : command === 'up' ? up : null;
  if (!run) {
    console.error('Uso: node src/database/migrate.js [up|status]');
    process.exit(2);
  }
  run()
    .then((result) => {
      console.log(JSON.stringify(result, null, 2));
    })
    .catch((err) => {
      console.error(`Error de migración: ${err.message}`);
      process.exit(1);
    });
}
