'use strict';

// Debe cargarse ANTES que cualquier módulo de src/ (la configuración se lee al importarla).
require('dotenv').config();

process.env.NODE_ENV = 'test';
process.env.DB_NAME = process.env.TEST_DB_NAME || 'municipal_test';
if (process.env.TEST_DB_USER) process.env.DB_USER = process.env.TEST_DB_USER;
if (process.env.TEST_DB_PASSWORD !== undefined) process.env.DB_PASSWORD = process.env.TEST_DB_PASSWORD;
process.env.BCRYPT_COST = '4';
process.env.CORS_ORIGINS = 'http://secretaria.municipalidad.test';
// Los adjuntos de las pruebas van a directorios temporales, nunca a los de desarrollo.
process.env.DOCUMENT_STORAGE_DIR = require('path').join(
  require('os').tmpdir(),
  `municipal-test-docs-${process.pid}`,
);

// Protección: las pruebas eliminan y recrean la base de datos; solo si su nombre termina en _test.
if (!/^[A-Za-z0-9_]+_test$/.test(process.env.DB_NAME)) {
  throw new Error(`Por seguridad la base de datos de pruebas debe terminar en "_test" (actual: ${process.env.DB_NAME})`);
}
