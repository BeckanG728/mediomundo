'use strict';

// dotenv no sobrescribe variables ya definidas en el entorno (útil para pruebas).
require('dotenv').config();

const path = require('path');

const env = process.env;

function required(name) {
  const value = env[name];
  if (value === undefined || value === '') {
    throw new Error(`Falta la variable de entorno obligatoria ${name}`);
  }
  return value;
}

function integer(name, defaultValue, { min = 0, max = Number.MAX_SAFE_INTEGER } = {}) {
  const raw = env[name];
  if (raw === undefined || raw === '') return defaultValue;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${name} debe ser un entero entre ${min} y ${max}`);
  }
  return value;
}

function boolean(name, defaultValue) {
  const raw = env[name];
  if (raw === undefined || raw === '') return defaultValue;
  if (raw !== 'true' && raw !== 'false') throw new Error(`${name} debe ser "true" o "false"`);
  return raw === 'true';
}

function parseOrigins(raw) {
  const origins = (raw || '')
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  for (const origin of origins) {
    if (origin.includes('*')) {
      throw new Error('CORS_ORIGINS no admite comodines; liste cada origen de forma explícita');
    }
    try {
      new URL(origin);
    } catch {
      throw new Error(`CORS_ORIGINS contiene un origen inválido: ${origin}`);
    }
  }
  return origins;
}

const nodeEnv = env.NODE_ENV || 'development';

const config = Object.freeze({
  env: nodeEnv,
  port: integer('PORT', 3000, { min: 0, max: 65535 }),
  trustProxy: env.TRUST_PROXY === 'true' ? 1 : false,
  bcryptCost: integer('BCRYPT_COST', 12, { min: 4, max: 15 }),
  corsOrigins: Object.freeze(parseOrigins(env.CORS_ORIGINS)),
  session: Object.freeze({
    idleMinutes: integer('SESSION_IDLE_MINUTES', 30, { min: 1, max: 1440 }),
    absoluteHours: integer('SESSION_ABSOLUTE_HOURS', 8, { min: 1, max: 72 }),
    // Con HTTPS debe ser true. Por defecto solo en producción.
    cookieSecure: boolean('COOKIE_SECURE', nodeEnv === 'production'),
    // Dominio padre para compartir la cookie entre subdominios (p. ej. .municipalidad.test). Vacío = solo el host de la API.
    cookieDomain: env.COOKIE_DOMAIN || undefined,
  }),
  login: Object.freeze({
    maxAttempts: integer('LOGIN_MAX_ATTEMPTS', 5, { min: 1, max: 20 }),
    lockMinutes: integer('LOGIN_LOCK_MINUTES', 15, { min: 1, max: 1440 }),
  }),
  documents: Object.freeze({
    maxMb: integer('DOCUMENT_MAX_MB', 10, { min: 1, max: 50 }),
    storageDir: env.DOCUMENT_STORAGE_DIR || path.resolve(__dirname, '../../adjuntos'),
  }),
  db: Object.freeze({
    host: env.DB_HOST || '127.0.0.1',
    port: integer('DB_PORT', 3306, { min: 1, max: 65535 }),
    user: required('DB_USER'),
    password: env.DB_PASSWORD ?? '',
    database: required('DB_NAME'),
    poolLimit: integer('DB_POOL_LIMIT', 10, { min: 1, max: 100 }),
  }),
});

module.exports = config;
