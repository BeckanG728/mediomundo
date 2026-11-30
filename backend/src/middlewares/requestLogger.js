'use strict';

const logger = require('../utils/logger');

// Registro de accesos: una línea por petición al terminar la respuesta
// (método, ruta, estado, duración e IP de origen). Sin dependencias externas.
// Se omite en el entorno de pruebas para no ensuciar la salida.
function requestLogger(req, res, next) {
  if (process.env.NODE_ENV === 'test') return next();
  const start = process.hrtime.bigint();
  res.on('finish', () => {
    const ms = Number(process.hrtime.bigint() - start) / 1e6;
    const ip = req.ip || req.socket.remoteAddress || '-';
    logger.info(`[http] ${req.method} ${req.originalUrl} -> ${res.statusCode} ${ms.toFixed(1)}ms ip=${ip}`);
  });
  next();
}

module.exports = { requestLogger };
