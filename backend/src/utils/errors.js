'use strict';

/** Error controlado que se traduce a una respuesta JSON uniforme. */
class AppError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

const badRequest = (message, details) => new AppError(400, 'BAD_REQUEST', message, details);
const validationError = (details) => new AppError(400, 'VALIDATION_ERROR', 'Datos inválidos', details);
const unauthorized = (message = 'Autenticación requerida') => new AppError(401, 'UNAUTHENTICATED', message);
const forbidden = (message = 'No tiene permisos para esta operación', code = 'FORBIDDEN') =>
  new AppError(403, code, message);
const notFound = (message = 'Recurso no encontrado') => new AppError(404, 'NOT_FOUND', message);
const conflict = (message, details) => new AppError(409, 'CONFLICT', message, details);
const invalidTransition = (message, details) => new AppError(400, 'INVALID_TRANSITION', message, details);
const fileRejected = (message, details) => new AppError(400, 'FILE_REJECTED', message, details);
const rateLimited = (message = 'Demasiados intentos; espere un momento') => new AppError(429, 'RATE_LIMITED', message);
const paymentRequired = (message = 'Falta el comprobante de pago requerido por el trámite') =>
  new AppError(400, 'PAYMENT_REQUIRED', message);

module.exports = { AppError, badRequest, validationError, unauthorized, forbidden, notFound, conflict, invalidTransition, fileRejected, rateLimited, paymentRequired };
