'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { resetDatabase } = require('./helpers/db');
const { up } = require('../src/database/migrate');
const { closePool } = require('../src/database/pool');
const { createApp } = require('../src/app');

const ALLOWED = 'http://secretaria.municipalidad.test';
let server;
let base;

test.before(async () => {
  await resetDatabase();
  await up();
  server = createApp().listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await closePool();
});

test('GET /api/health responde 200 con la base de datos activa', async () => {
  const res = await fetch(`${base}/api/health`);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { status: 'ok', database: 'up' });
});

test('no expone la cabecera X-Powered-By y aplica cabeceras de helmet', async () => {
  const res = await fetch(`${base}/api/health`);
  assert.equal(res.headers.get('x-powered-by'), null);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
});

test('una ruta inexistente devuelve 404 con formato de error uniforme', async () => {
  const res = await fetch(`${base}/api/no-existe`);
  assert.equal(res.status, 404);
  const body = await res.json();
  assert.equal(body.error.code, 'NOT_FOUND');
  assert.equal(typeof body.error.message, 'string');
});

test('un JSON mal formado devuelve 400 INVALID_JSON', async () => {
  const res = await fetch(`${base}/api/health`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{"a":',
  });
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error.code, 'INVALID_JSON');
});

test('un cuerpo mayor al límite devuelve 413', async () => {
  const res = await fetch(`${base}/api/health`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ x: 'a'.repeat(200 * 1024) }),
  });
  assert.equal(res.status, 413);
  assert.equal((await res.json()).error.code, 'PAYLOAD_TOO_LARGE');
});

test('CORS: un origen configurado recibe cabeceras con credenciales', async () => {
  const res = await fetch(`${base}/api/health`, { headers: { Origin: ALLOWED } });
  assert.equal(res.headers.get('access-control-allow-origin'), ALLOWED);
  assert.equal(res.headers.get('access-control-allow-credentials'), 'true');
});

test('CORS: un origen no configurado no recibe cabeceras CORS', async () => {
  const res = await fetch(`${base}/api/health`, { headers: { Origin: 'http://malicioso.example' } });
  assert.equal(res.headers.get('access-control-allow-origin'), null);
});

test('CORS: la solicitud preflight de un origen no configurado no se autoriza', async () => {
  const res = await fetch(`${base}/api/health`, {
    method: 'OPTIONS',
    headers: { Origin: 'http://malicioso.example', 'Access-Control-Request-Method': 'POST' },
  });
  assert.equal(res.headers.get('access-control-allow-origin'), null);
});
