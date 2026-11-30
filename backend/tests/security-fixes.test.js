'use strict';

// Regresión: correcciones de auditoría (roles, transiciones, privacidad, alcance por área).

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
let procObras;
let procCivil;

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

test.before(async () => {
  await resetDatabase();
  await up();
  await seed();
  await createUser({ username: 'admin', password: 'clave-admin-segura-01', roleCode: 'ADMIN-TI', areaCodes: ['SISTEMAS'] });
  await createUser({ username: 'mesa1', password: 'clave-mesa-segura-02', roleCode: 'MESA_PARTES', areaCodes: ['MESA_DE_PARTES'] });
  await createUser({ username: 'operObras', password: 'clave-oper-segura-04x', roleCode: 'OPERADOR', areaCodes: ['DESARROLLO_URBANO_RURAL'] });
  await createUser({ username: 'operCivil', password: 'clave-civil-segura-09x', roleCode: 'OPERADOR', areaCodes: ['REGISTRO_CIVIL'] });
  await createUser({ username: 'operSeg', password: 'clave-seg-segura-06xx', roleCode: 'OPERADOR', areaCodes: ['SEGURIDAD_CIUDADANA'] });
  await createUser({ username: 'alcaldia1', password: 'clave-alcal-segura-08', roleCode: 'OPERADOR', areaCodes: ['ALCALDIA'] });
  server = createApp().listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  const oper = await sessionFor('operObras', 'clave-oper-segura-04x');
  const res = await fetch(`${base}/api/procedures`, {
    method: 'POST', headers: json(oper), body: JSON.stringify({ name: 'Obra (demo)', areaCode: 'DESARROLLO_URBANO_RURAL' }),
  });
  assert.equal(res.status, 201);
  procObras = (await res.json()).procedure.code;
  // Segundo trámite en otra área: permite derivar HACIA DESARROLLO_URBANO_RURAL (derivar a la
  // misma área se rechaza: derivations.test.js lo cubre con 400).
  const civil = await sessionFor('operCivil', 'clave-civil-segura-09x');
  const resCivil = await fetch(`${base}/api/procedures`, {
    method: 'POST', headers: json(civil), body: JSON.stringify({ name: 'Partida (demo)', areaCode: 'REGISTRO_CIVIL' }),
  });
  assert.equal(resCivil.status, 201);
  procCivil = (await resCivil.json()).procedure.code;
});
test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await closePool();
});

async function createRecord(mesa, docNumber, procedureCode) {
  const res = await fetch(`${base}/api/records`, {
    method: 'POST', headers: json(mesa),
    body: JSON.stringify({
      applicant: { personType: 'NATURAL', docType: 'DNI', docNumber, fullName: 'Demo', phone: '999000111', email: 'a@b.com', address: 'Calle 1' },
      procedureCode: procedureCode || procObras, subject: 'Asunto', description: 'Desc',
    }),
  });
  assert.equal(res.status, 201);
  return (await res.json()).record.number;
}

test('seguridad: tras RESUELTA no se editan datos, solo notas con historial', async () => {
  const s = await sessionFor('operSeg', 'clave-seg-segura-06xx');
  const created = await (await fetch(`${base}/api/incidents`, {
    method: 'POST', headers: json(s),
    body: JSON.stringify({ title: 'Caso', description: 'Desc', classification: 'ROBO', assignedTo: 'operSeg' }),
  })).json();
  const [inc] = await getPool().query('SELECT id FROM security_incidents WHERE code = ?', [created.incident.code]);
  assert.equal((await fetch(`${base}/api/incidents/${inc.id}`, {
    method: 'PATCH', headers: json(s), body: JSON.stringify({ status: 'EN_ATENCION' }),
  })).status, 200);
  assert.equal((await fetch(`${base}/api/incidents/${inc.id}`, {
    method: 'PATCH', headers: json(s), body: JSON.stringify({ status: 'RESUELTA', result: 'Atendido' }),
  })).status, 200);
  // Edición post-cierre bloqueada.
  assert.equal((await fetch(`${base}/api/incidents/${inc.id}`, {
    method: 'PATCH', headers: json(s), body: JSON.stringify({ title: 'Otro' }),
  })).status, 400);
  // Solo notas: se acepta y deja historial.
  assert.equal((await fetch(`${base}/api/incidents/${inc.id}`, {
    method: 'PATCH', headers: json(s), body: JSON.stringify({ notes: 'Nota posterior' }),
  })).status, 200);
  const detail = await (await fetch(`${base}/api/incidents/${inc.id}`, { headers: withAuth(s) })).json();
  assert.ok(detail.history.some((h) => (h.notes || '').includes('Nota posterior')));
});

test('expediente DERIVADO no admite edición ni /status directo', async () => {
  const mesa = await sessionFor('mesa1', 'clave-mesa-segura-02');
  const oper = await sessionFor('operObras', 'clave-oper-segura-04x');
  const number = await createRecord(mesa, '22334455', procCivil);
  assert.equal((await fetch(`${base}/api/records/${number}/derivations`, {
    method: 'POST', headers: json(mesa), body: JSON.stringify({ toAreaCode: 'DESARROLLO_URBANO_RURAL', reason: 'Competencia' }),
  })).status, 201);
  assert.equal((await fetch(`${base}/api/records/${number}`, {
    method: 'PATCH', headers: json(oper), body: JSON.stringify({ subject: 'Cambio' }),
  })).status, 400);
  assert.equal((await fetch(`${base}/api/records/${number}/status`, {
    method: 'POST', headers: json(oper), body: JSON.stringify({ to: 'DERIVADO' }),
  })).status, 400);
});

test('aislamiento por área: operador de otra área no ve el expediente', async () => {
  const mesa = await sessionFor('mesa1', 'clave-mesa-segura-02');
  const alc = await sessionFor('alcaldia1', 'clave-alcal-segura-08');
  const number = await createRecord(mesa, '87654321');
  const res = await fetch(`${base}/api/records/${number}`, { headers: withAuth(alc) });
  assert.equal(res.status, 404);
});
