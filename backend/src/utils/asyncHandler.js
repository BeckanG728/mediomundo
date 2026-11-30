'use strict';

/** Express 4 no captura rechazos de promesas: este envoltorio los envía al manejador de errores. */
const asyncHandler = (fn) => (req, res, next) => {
  Promise.resolve(fn(req, res, next)).catch(next);
};

module.exports = { asyncHandler };
