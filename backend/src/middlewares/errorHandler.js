'use strict';

const { AppError, notFound } = require('../utils/errors');
const logger = require('../utils/logger');

function notFoundHandler(req, res, next) {
  next(notFound('Ruta no encontrada'));
}

// Formato uniforme: { error: { code, message, details? } }
// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  if (res.headersSent) return next(err);

  if (err instanceof AppError) {
    return res.status(err.status).json({
      error: { code: err.code, message: err.message, ...(err.details ? { details: err.details } : {}) },
    });
  }
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: { code: 'INVALID_JSON', message: 'El cuerpo de la solicitud no es JSON válido' } });
  }
  if (err.type === 'entity.too.large') {
    return res.status(413).json({ error: { code: 'PAYLOAD_TOO_LARGE', message: 'El cuerpo de la solicitud es demasiado grande' } });
  }
  // Errores de multer (adjuntos): tamaño u otros límites del multipart.
  if (err && (err.name === 'MulterError' || err.code === 'LIMIT_FILE_SIZE')) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({ error: { code: 'FILE_TOO_LARGE', message: 'El archivo supera el tamaño máximo permitido' } });
    }
    return res.status(400).json({ error: { code: 'FILE_REJECTED', message: 'Archivo adjunto inválido' } });
  }

  // Error inesperado: se registra en el servidor y no se filtra información al cliente.
  logger.error(`[error] ${req.method} ${req.originalUrl}`, err);
  return res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Error interno del servidor' } });
}

module.exports = { notFoundHandler, errorHandler };
