'use strict';

// Etapa 3: catálogo de trámites y solicitantes.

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

test.before(async () => {
  await resetDatabase();
  await up();
  await seed();
  await createUser({ username: 'admin', password: 'clave-admin-segura-01', roleCode: 'ADMIN-TI', areaCodes: ['SISTEMAS'] });
  await createUser({ username: 'mesa1', password: 'clave-mesa-segura-02', roleCode: 'MESA_PARTES', areaCodes: ['MESA_DE_PARTES'] });
  await createUser({ username: 'operDURR', password: 'clave-durr-segura-10x', roleCode: 'OPERADOR', areaCodes: ['DESARROLLO_URBANO_RURAL'] });
  await createUser({ username: 'operReg', password: 'clave-reg-segura-11xx', roleCode: 'OPERADOR', areaCodes: ['REGISTRO_CIVIL'] });
  await createUser({ username: 'operAlc', password: 'clave-alc-segura-12xx', roleCode: 'OPERADOR', areaCodes: ['ALCALDIA'] });
  server = createApp().listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await closePool();
});

test('el área crea un trámite y el código lo genera el backend', async () => {
  const s = await sessionFor('operDURR', 'clave-durr-segura-10x');
  const res = await fetch(`${base}/api/procedures`, {
    method: 'POST',
    headers: withAuth(s, { 'Content-Type': 'application/json', 'X-CSRF-Token': s.csrf }),
    body: JSON.stringify({
      name: 'Licencia de funcionamiento (demo)',
      description: 'Entrada ficticia de demostración, no es un catálogo oficial',
      areaCode: 'DESARROLLO_URBANO_RURAL',
      requirements: 'Solicitud simple, copia de DNI',
    }),
  });
  assert.equal(res.status, 201);
  const { procedure } = await res.json();
  assert.match(procedure.code, /^TRM-\d{4,}$/);
  assert.equal(procedure.areaCode, 'DESARROLLO_URBANO_RURAL');
  assert.equal(procedure.isActive, true);
  assert.equal(procedure.monto, '0.00');
  assert.equal(procedure.createdBy, 'operDURR');
  // Fuera de sus áreas no puede crear (ni la administración técnica global).
  const other = await fetch(`${base}/api/procedures`, {
    method: 'POST',
    headers: withAuth(s, { 'Content-Type': 'application/json', 'X-CSRF-Token': s.csrf }),
    body: JSON.stringify({ name: 'Ajeno (demo)', areaCode: 'REGISTRO_CIVIL' }),
  });
  assert.equal(other.status, 403);
  const admin = await sessionFor('admin', 'clave-admin-segura-01');
  const adminCreate = await fetch(`${base}/api/procedures`, {
    method: 'POST',
    headers: withAuth(admin, { 'Content-Type': 'application/json', 'X-CSRF-Token': admin.csrf }),
    body: JSON.stringify({ name: 'Central (demo)', areaCode: 'DESARROLLO_URBANO_RURAL' }),
  });
  assert.equal(adminCreate.status, 403);
});

test('Mesa de Partes consulta el catálogo pero no puede crearlo', async () => {
  const s = await sessionFor('mesa1', 'clave-mesa-segura-02');
  const list = await fetch(`${base}/api/procedures`, { headers: withAuth(s) });
  assert.equal(list.status, 200);
  assert.ok((await list.json()).total >= 1);
  const denied = await fetch(`${base}/api/procedures`, {
    method: 'POST',
    headers: withAuth(s, { 'Content-Type': 'application/json', 'X-CSRF-Token': s.csrf }),
    body: JSON.stringify({ name: 'X', areaCode: 'DESARROLLO_URBANO_RURAL' }),
  });
  assert.equal(denied.status, 403);
});

test('solo destinos habilitados admiten trámites en esta etapa', async () => {
  const durr = await sessionFor('operDURR', 'clave-durr-segura-10x');
  const reg = await sessionFor('operReg', 'clave-reg-segura-11xx');
  const alc = await sessionFor('operAlc', 'clave-alc-segura-12xx');
  const mk = (s, areaCode) => fetch(`${base}/api/procedures`, {
    method: 'POST', headers: withAuth(s, { 'Content-Type': 'application/json', 'X-CSRF-Token': s.csrf }),
    body: JSON.stringify({ name: `Trámite (demo)`, areaCode }),
  });
  assert.equal((await mk(durr, 'GERENCIA_MUNICIPAL')).status, 400);
  assert.equal((await mk(durr, 'TESORERIA')).status, 400);
  assert.equal((await mk(reg, 'REGISTRO_CIVIL')).status, 201);
  assert.equal((await mk(alc, 'ALCALDIA')).status, 201);
});

test('un trámite con pago exige monto positivo (fuente del ingreso automático)', async () => {
  const s = await sessionFor('operDURR', 'clave-durr-segura-10x');
  const headers = withAuth(s, { 'Content-Type': 'application/json', 'X-CSRF-Token': s.csrf });
  const mk = (body) => fetch(`${base}/api/procedures`, { method: 'POST', headers, body: JSON.stringify(body) });
  assert.equal((await mk({ name: 'Con pago sin monto (demo)', areaCode: 'DESARROLLO_URBANO_RURAL', requierePago: true })).status, 400);
  assert.equal((await mk({ name: 'Con pago monto cero (demo)', areaCode: 'DESARROLLO_URBANO_RURAL', requierePago: true, monto: '0.00' })).status, 400);
  const ok = await mk({ name: 'Con pago (demo)', areaCode: 'DESARROLLO_URBANO_RURAL', requierePago: true, monto: '50.00' });
  assert.equal(ok.status, 201);
  const code = (await ok.json()).procedure.code;
  // Quitar el monto a un trámite con pago se rechaza; desactivar el pago sí admite sin monto.
  assert.equal((await fetch(`${base}/api/procedures/${code}`, {
    method: 'PATCH', headers, body: JSON.stringify({ monto: null }),
  })).status, 400);
  assert.equal((await fetch(`${base}/api/procedures/${code}`, {
    method: 'PATCH', headers, body: JSON.stringify({ requierePago: false }),
  })).status, 200);
});

test('desactivar no reutiliza el código: el siguiente trámite obtiene otro', async () => {
  const s = await sessionFor('operDURR', 'clave-durr-segura-10x');
  const headers = withAuth(s, { 'Content-Type': 'application/json', 'X-CSRF-Token': s.csrf });
  const first = await (
    await fetch(`${base}/api/procedures`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ name: 'Trámite temporal (demo)', areaCode: 'DESARROLLO_URBANO_RURAL' }),
    })
  ).json();
  const off = await fetch(`${base}/api/procedures/${first.procedure.code}`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify({ isActive: false }),
  });
  assert.equal(off.status, 200);
  assert.equal((await off.json()).procedure.isActive, false);
  const second = await (
    await fetch(`${base}/api/procedures`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ name: 'Otro trámite (demo)', areaCode: 'DESARROLLO_URBANO_RURAL' }),
    })
  ).json();
  assert.notEqual(second.procedure.code, first.procedure.code);
});

test('la unicidad del código la garantiza la base de datos', async () => {
  const [existing] = await getPool().query('SELECT code FROM procedure_catalog LIMIT 1');
  await assert.rejects(
    getPool().query('INSERT INTO procedure_catalog (code, name, area_id) VALUES (?, ?, 1)', [existing.code, 'Dup']),
    { code: 'ER_DUP_ENTRY' },
  );
});

test('la búsqueda con comodines LIKE se trata literalmente (sin error SQL)', async () => {
  const mesa = await sessionFor('mesa1', 'clave-mesa-segura-02');
  const res = await fetch(`${base}/api/records?applicant=${encodeURIComponent('%!_')}`, {
    headers: withAuth(mesa),
  });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).total, 0);
});
