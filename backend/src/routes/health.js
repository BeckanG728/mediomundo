'use strict';

const express = require('express');
const { getPool } = require('../database/pool');
const logger = require('../utils/logger');

const router = express.Router();

// Público, sin datos sensibles: solo indica si la API y la base de datos responden.
router.get('/health', async (req, res) => {
  try {
    await getPool().query('SELECT 1');
    res.json({ status: 'ok', database: 'up' });
  } catch (err) {
    // El pool enmascara el fallo real como ER_GET_CONNECTION_TIMEOUT; el error
    // de fondo (ECONNREFUSED, ER_BAD_DB_ERROR, ...) viaja en err.cause.
    const causa = err.cause;
    const detalle = causa
      ? ` | causa: ${[causa.code, causa.sqlMessage || causa.message].filter(Boolean).join(' ')}`
      : '';
    logger.error(`[health] base de datos no disponible: ${err.code || err.message}${detalle}`);
    res.status(503).json({ status: 'degraded', database: 'down' });
  }
});

module.exports = router;
