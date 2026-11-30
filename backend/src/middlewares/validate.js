'use strict';

const { ZodError } = require('zod');
const { validationError } = require('../utils/errors');

/**
 * Valida y normaliza body, query y params con esquemas zod. Los valores validados
 * reemplazan a los originales; ante error responde 400 VALIDATION_ERROR.
 */
function validate({ body, query, params } = {}) {
  return (req, res, next) => {
    try {
      if (body) req.body = body.parse(req.body ?? {});
      if (query) req.query = query.parse(req.query);
      if (params) req.params = params.parse(req.params);
      next();
    } catch (err) {
      if (err instanceof ZodError) {
        return next(
          validationError(err.issues.map((i) => ({ path: i.path.join('.'), message: i.message }))),
        );
      }
      next(err);
    }
  };
}

module.exports = { validate };
