'use strict';

const config = require('./config');
const { createApp } = require('./app');
const { getPool, closePool } = require('./database/pool');
const logger = require('./utils/logger');

const app = createApp();
const server = app.listen(config.port, () => {
  logger.info(`[start] API municipal escuchando en el puerto ${config.port} (NODE_ENV=${config.env})`);
  logger.info(`[start] base de datos ${config.db.host}:${config.db.port}/${config.db.database} (usuario ${config.db.user})`);
  logger.info(`[start] CORS: ${config.corsOrigins.length} origen(es) permitido(s) -> ${config.corsOrigins.join(', ') || '(ninguno)'}`);
  logger.info(`[start] trustProxy=${config.trustProxy ? 'on' : 'off'} cookieSecure=${config.session.cookieSecure} cookieDomain=${config.session.cookieDomain || '(host de la API)'}`);
});

server.on('error', (err) => {
  logger.error('[start] no se pudo iniciar el servidor:', err.code || err.message);
  if (err.code === 'EADDRINUSE') logger.error(`[start] el puerto ${config.port} ya está en uso`);
});

// Comprobación de conexión a la base de datos al arrancar. No bloquea el
// arranque: si falla, deja en el log el error real (el pool lo enmascara como
// ER_GET_CONNECTION_TIMEOUT; la causa real viaja en err.cause).
async function comprobarBaseDatos() {
  try {
    const conn = await getPool().getConnection();
    const [fila] = await conn.query('SELECT DATABASE() AS db, VERSION() AS version');
    conn.release();
    logger.info(`[start] base de datos OK: ${fila.db} (motor ${fila.version})`);
  } catch (err) {
    const causa = err.cause;
    const detalle = causa
      ? ` | causa: ${[causa.code, causa.sqlMessage || causa.message].filter(Boolean).join(' ')}`
      : '';
    logger.error(`[start] no se pudo conectar a la base de datos: ${err.code || err.message}${detalle}`);
  }
}

comprobarBaseDatos();

let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`${signal} recibido; cerrando...`);
  server.close(async () => {
    await closePool();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
