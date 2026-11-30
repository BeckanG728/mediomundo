'use strict';

const crypto = require('crypto');
const config = require('../config');
const { forbidden } = require('../utils/errors');

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const allowedOrigins = new Set(config.corsOrigins);

/**
 * Rechaza solicitudes que cambian estado desde un origen no configurado (incluido el inicio de sesión,
 * que no tiene sesión previa). Los clientes que no envían Origin (no navegadores) pasan a la siguiente capa.
 */
function originCheck(req, res, next) {
  if (SAFE_METHODS.has(req.method)) return next();
  const origin = req.get('Origin');
  if (origin && !allowedOrigins.has(origin)) {
    return next(forbidden('Origen no permitido', 'ORIGIN_NOT_ALLOWED'));
  }
  next();
}

/** Con sesión activa, toda solicitud que cambia estado debe traer el token CSRF de esa sesión.
 *  Excepción: /api/auth/login establece una sesión nueva (una cookie/token
 *  obsoletos no deben bloquear el acceso); originCheck ya lo protege. */
function csrfProtection(req, res, next) {
  if (SAFE_METHODS.has(req.method) || !req.auth) return next();
  const pathname = (req.originalUrl || '').split('?')[0];
  if (req.method === 'POST' && pathname === '/api/auth/login') return next();
  const sent = Buffer.from(req.get('X-CSRF-Token') || '');
  const expected = Buffer.from(req.auth.csrfToken);
  if (sent.length !== expected.length || !crypto.timingSafeEqual(sent, expected)) {
    return next(forbidden('Token CSRF inválido o ausente', 'CSRF_INVALID'));
  }
  next();
}

module.exports = { originCheck, csrfProtection };
