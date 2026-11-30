'use strict';

const mariadb = require('mariadb');
const config = require('../config');

let pool = null;

function getPool() {
  if (!pool) {
    pool = mariadb.createPool({
      host: config.db.host,
      port: config.db.port,
      user: config.db.user,
      password: config.db.password,
      database: config.db.database,
      connectionLimit: config.db.poolLimit,
      // Tiempo máximo de espera para obtener una conexión del pool (ms).
      acquireTimeout: 30000,
      charset: 'utf8mb4',
      multipleStatements: false, // evita encadenar sentencias por inyección
      // Conserva el comportamiento numérico anterior: BIGINT e insertId como number.
      bigIntAsNumber: true,
      insertIdAsNumber: true,
    });
    // Importante (driver `mariadb`): NO fijar `timezone` ni `SET time_zone`. El
    // driver parsea los DATETIME como hora local y, si además se fuerza la sesión
    // a UTC (`timezone: 'Z'`), resta el huso dos veces (p. ej. 2 h con
    // Europe/Paris). Eso hacía que toda sesión se viera inactiva y se borrara en
    // el primer uso (401). Con la zona por defecto (local del servidor), la BD y
    // Node coinciden en el instante. (Con mysql2, `timezone: 'Z'` sí era correcto.)
  }
  return pool;
}

/**
 * Ejecuta `fn(conn)` dentro de una transacción. Confirma si termina bien y
 * revierte ante cualquier error.
 */
async function withTransaction(fn) {
  const conn = await getPool().getConnection();
  try {
    await conn.beginTransaction();
    const result = await fn(conn);
    await conn.commit();
    return result;
  } catch (err) {
    try {
      await conn.rollback();
    } catch {
      /* la conexión pudo haberse perdido; se propaga el error original */
    }
    throw err;
  } finally {
    conn.release();
  }
}

async function closePool() {
  if (pool) {
    const current = pool;
    pool = null;
    await current.end();
  }
}

module.exports = { getPool, withTransaction, closePool };
