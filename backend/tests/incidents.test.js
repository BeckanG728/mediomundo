'use strict';

// Incidencias de Seguridad Ciudadana (único módulo de área restante).

const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const { resetDatabase } = require('./helpers/db');
const { up } = require('../src/database/migrate');
const { getPool, closePool } = require('../src/database/pool');
const { seed } = require('../seeds');
const { createApp } = require('../src/app');

const ORIGIN = 'http://secretaria.municipalidad.test';
let server;
let base;

async function createUser({ username, password, roleCode, areaCodes = [] }) {
  const pool = getPool();
  const hash = await bcrypt.hash(password, 4);
  const [role] = await pool.query('SELECT id FROM roles WHERE code = ?', [roleCode]);
  const result = await pool.query(
    'INSERT INTO users (username, password_hash, full_name, role_id, must_change_password) VALUES (?, ?, ?, ?, 0)',
    [username, hash, `Nombre ${username}`, role.id],
  );
  for (const code of areaCodes) {
    await pool.query('INSERT INTO user_areas (user_id, area_id) SELECT ?, id FROM areas WHERE code = ?', [
      result.insertId,
      code,
    ]);
  }
}

async function sessionFor(username, password) {
  const res = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
    body: JSON.stringify({ username, password }),
  });
  assert.equal(res.status, 200);
  const body = await res.json();
  return { cookie: res.headers.get('set-cookie').split(';')[0], csrf: body.csrfToken };
}

const withAuth = (s, extra = {}) => ({ Cookie: s.cookie, Origin: ORIGIN, ...extra });
const json = (s) => withAuth(s, { 'Content-Type': 'application/json', 'X-CSRF-Token': s.csrf });

async function post(s, path, body) {
  const res = await fetch(`${base}${path}`, { method: 'POST', headers: json(s), body: JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
}

test.before(async () => {
  await resetDatabase();
  await up();
  await seed();
  await createUser({ username: 'mesa1', password: 'clave-mesa-segura-02', roleCode: 'MESA_PARTES', areaCodes: ['MESA_DE_PARTES'] });
  await createUser({ username: 'operSeg', password: 'clave-seg-segura-06xx', roleCode: 'OPERADOR', areaCodes: ['SEGURIDAD_CIUDADANA'] });
  await createUser({ username: 'respSeg', password: 'clave-seg-segura-07xx', roleCode: 'OPERADOR', areaCodes: ['SEGURIDAD_CIUDADANA'] });
  server = createApp().listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await closePool();
});

test('seguridad: incidencia con responsable autorizado, transiciones e historial', async () => {
  const operSeg = await sessionFor('operSeg', 'clave-seg-segura-06xx');
  const mesa = await sessionFor('mesa1', 'clave-mesa-segura-02');
  const created = await post(operSeg, '/api/incidents', {
    title: 'Altercado en plaza (demo)', description: 'Reporte ficticio', classification: 'ALTERCADO', assignedTo: 'respSeg',
  });
  assert.equal(created.status, 201);
  const [inc] = await getPool().query('SELECT id FROM security_incidents WHERE code = ?', [created.body.incident.code]);
  const outsider = await post(operSeg, '/api/incidents', {
    title: 'X', description: 'Y', classification: 'OTRO', assignedTo: 'operObras',
  });
  assert.equal(outsider.status, 400);
  const jump = await fetch(`${base}/api/incidents/${inc.id}`, {
    method: 'PATCH', headers: json(operSeg), body: JSON.stringify({ status: 'RESUELTA', result: 'X' }),
  });
  assert.equal(jump.status, 400);
  assert.equal((await fetch(`${base}/api/incidents/${inc.id}`, {
    method: 'PATCH', headers: json(operSeg), body: JSON.stringify({ status: 'EN_ATENCION' }),
  })).status, 200);
  const solved = await fetch(`${base}/api/incidents/${inc.id}`, {
    method: 'PATCH', headers: json(operSeg),
    body: JSON.stringify({ status: 'RESUELTA', result: 'Zona calmada (demo)' }),
  });
  assert.equal(solved.status, 200);
  const view = await (await fetch(`${base}/api/incidents/${inc.id}`, { headers: withAuth(operSeg) })).json();
  assert.equal(view.history.length, 3);
  assert.equal(view.incident.assignedTo, 'respSeg');
  // Sin permiso del módulo no se accede (ni Mesa ni administración técnica).
  assert.equal((await fetch(`${base}/api/incidents`, { headers: withAuth(mesa) })).status, 403);
});
