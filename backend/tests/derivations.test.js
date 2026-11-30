'use strict';

// Etapa 4: derivaciones entre áreas y recepción, más el flujo completo.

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

async function createAssignedRecord(mesa, docNumber) {
  const created = await fetch(`${base}/api/records`, {
    method: 'POST',
    headers: json(mesa),
    body: JSON.stringify({
      applicant: { personType: 'NATURAL', docType: 'DNI', docNumber, fullName: 'Derivado Demo', phone: '999000111' },
      procedureCode: procObras,
      subject: 'Derivación de prueba (demo)',
      description: 'Descripción',
    }),
  });
  assert.equal(created.status, 201);
  const { number } = (await created.json()).record;
  // Sin derivación automática: nace PENDIENTE en DESARROLLO_URBANO_RURAL para derivación manual.
  return number;
}

async function receiveAs(resp, number) {
  const res = await fetch(`${base}/api/records/${number}/reception`, {
    method: 'POST',
    headers: json(resp),
  });
  assert.equal(res.status, 200);
}

test.before(async () => {
  await resetDatabase();
  await up();
  await seed();
  await createUser({ username: 'admin', password: 'clave-admin-segura-01', roleCode: 'ADMIN-TI', areaCodes: ['SISTEMAS'] });
  await createUser({ username: 'mesa1', password: 'clave-mesa-segura-02', roleCode: 'MESA_PARTES', areaCodes: ['MESA_DE_PARTES'] });
  await createUser({ username: 'respObras', password: 'clave-resp-segura-03x', roleCode: 'OPERADOR', areaCodes: ['DESARROLLO_URBANO_RURAL'] });
  await createUser({ username: 'operObras', password: 'clave-oper-segura-04x', roleCode: 'OPERADOR', areaCodes: ['DESARROLLO_URBANO_RURAL'] });
  await createUser({ username: 'respSec', password: 'clave-secr-segura-05x', roleCode: 'OPERADOR', areaCodes: ['REGISTRO_CIVIL'] });
  server = createApp().listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  const oper = await sessionFor('respObras', 'clave-resp-segura-03x');
  const res = await fetch(`${base}/api/procedures`, {
    method: 'POST',
    headers: json(oper),
    body: JSON.stringify({ name: 'Obra (demo)', areaCode: 'DESARROLLO_URBANO_RURAL' }),
  });
  procObras = (await res.json()).procedure.code;
});
test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await closePool();
});

test('derivar cambia el área y deja el expediente pendiente de recepción', async () => {
  const mesa = await sessionFor('mesa1', 'clave-mesa-segura-02');
  const respSec = await sessionFor('respSec', 'clave-secr-segura-05x');
  const number = await createAssignedRecord(mesa, '10101010');

  const derived = await fetch(`${base}/api/records/${number}/derivations`, {
    method: 'POST',
    headers: json(mesa),
    body: JSON.stringify({ toAreaCode: 'REGISTRO_CIVIL', reason: 'Competencia de archivo (demo)' }),
  });
  assert.equal(derived.status, 201);
  const record = (await derived.json()).record;
  assert.equal(record.status, 'DERIVADO');
  assert.equal(record.area.code, 'REGISTRO_CIVIL');

  const list = await (
    await fetch(`${base}/api/records/${number}/derivations`, { headers: withAuth(mesa) })
  ).json();
  assert.equal(list.derivations.length, 1);
  assert.equal(list.derivations[0].status, 'ENVIADA');
  assert.equal(list.derivations[0].receivedAt, null);

  // Recepción por el área destino: el envío pasa a ACEPTADA y el documento a PENDIENTE.
  const received = await fetch(`${base}/api/records/${number}/reception`, {
    method: 'POST',
    headers: json(respSec),
  });
  assert.equal(received.status, 200);
  assert.equal((await received.json()).record.status, 'PENDIENTE');
  const after = await (
    await fetch(`${base}/api/records/${number}/derivations`, { headers: withAuth(mesa) })
  ).json();
  assert.equal(after.derivations[0].status, 'ACEPTADA');
  assert.ok(after.derivations[0].receivedAt);
  assert.equal(after.derivations[0].receivedBy, 'respSec');
});

test('derivaciones inválidas y recepción indebida se rechazan', async () => {
  const mesa = await sessionFor('mesa1', 'clave-mesa-segura-02');
  const oper = await sessionFor('operObras', 'clave-oper-segura-04x');
  const respObras = await sessionFor('respObras', 'clave-resp-segura-03x');
  const number = await createAssignedRecord(mesa, '20202020');

  const same = await fetch(`${base}/api/records/${number}/derivations`, {
    method: 'POST',
    headers: json(mesa),
    body: JSON.stringify({ toAreaCode: 'DESARROLLO_URBANO_RURAL', reason: 'X' }),
  });
  assert.equal(same.status, 400);
  const noArea = await fetch(`${base}/api/records/${number}/derivations`, {
    method: 'POST',
    headers: json(mesa),
    body: JSON.stringify({ toAreaCode: 'NO_EXISTE', reason: 'X' }),
  });
  assert.equal(noArea.status, 400);
  // Destino existente pero no habilitado en esta etapa.
  const notEnabled = await fetch(`${base}/api/records/${number}/derivations`, {
    method: 'POST',
    headers: json(mesa),
    body: JSON.stringify({ toAreaCode: 'GERENCIA_MUNICIPAL', reason: 'X' }),
  });
  assert.equal(notEnabled.status, 400);
  // La administración técnica no tiene records.derive.
  const admin = await sessionFor('admin', 'clave-admin-segura-01');
  const noPerm = await fetch(`${base}/api/records/${number}/derivations`, {
    method: 'POST',
    headers: json(admin),
    body: JSON.stringify({ toAreaCode: 'REGISTRO_CIVIL', reason: 'X' }),
  });
  assert.equal(noPerm.status, 403);

  await fetch(`${base}/api/records/${number}/derivations`, {
    method: 'POST',
    headers: json(mesa),
    body: JSON.stringify({ toAreaCode: 'REGISTRO_CIVIL', reason: 'Va (demo)' }),
  });
  // Doble derivación sin recepción.
  const twice = await fetch(`${base}/api/records/${number}/derivations`, {
    method: 'POST',
    headers: json(mesa),
    body: JSON.stringify({ toAreaCode: 'DESARROLLO_URBANO_RURAL', reason: 'Y' }),
  });
  assert.equal(twice.status, 400);
  // Recepción por quien no es del área destino.
  const foreign = await fetch(`${base}/api/records/${number}/reception`, {
    method: 'POST',
    headers: json(respObras),
  });
  assert.equal(foreign.status, 403);
  // Recepción sin estado DERIVADO.
  const fresh = await createAssignedRecord(mesa, '30303030');
  const notPending = await fetch(`${base}/api/records/${fresh}/reception`, {
    method: 'POST',
    headers: json(respObras),
  });
  assert.equal(notPending.status, 400);
});

test('flujo completo: registrar → comprobante → derivar → recibir → atender → cerrar', async () => {
  const mesa = await sessionFor('mesa1', 'clave-mesa-segura-02');
  const respSec = await sessionFor('respSec', 'clave-secr-segura-05x');
  const number = await createAssignedRecord(mesa, '40404040');

  const receipt = await fetch(`${base}/api/records/${number}/receipt`, { headers: withAuth(mesa) });
  assert.equal(receipt.status, 200);
  assert.match(receipt.headers.get('content-type'), /text\/html/);

  const derived = await fetch(`${base}/api/records/${number}/derivations`, {
    method: 'POST',
    headers: json(mesa),
    body: JSON.stringify({ toAreaCode: 'REGISTRO_CIVIL', reason: 'Atención final (demo)' }),
  });
  assert.equal(derived.status, 201);
  assert.equal((await fetch(`${base}/api/records/${number}/reception`, { method: 'POST', headers: json(respSec) })).status, 200);
  const started = await fetch(`${base}/api/records/${number}/status`, {
    method: 'POST',
    headers: json(respSec),
    body: JSON.stringify({ to: 'EN_TRAMITE' }),
  });
  assert.equal(started.status, 200);
  const attended = await fetch(`${base}/api/records/${number}/status`, {
    method: 'POST',
    headers: json(respSec),
    body: JSON.stringify({ to: 'ATENDIDO', result: 'Atendido en Registro Civil (demo)' }),
  });
  assert.equal(attended.status, 200);
  const closed = await fetch(`${base}/api/records/${number}/status`, {
    method: 'POST',
    headers: json(respSec),
    body: JSON.stringify({ to: 'ARCHIVADO', observations: 'Conforme (demo)' }),
  });
  assert.equal(closed.status, 200);

  const history = await (
    await fetch(`${base}/api/records/${number}/history`, { headers: withAuth(mesa) })
  ).json();
  assert.deepEqual(
    history.history.map((h) => h.toStatus),
    ['PENDIENTE', 'DERIVADO', 'PENDIENTE', 'EN_TRAMITE', 'ATENDIDO', 'ARCHIVADO'],
  );
});

test('rechazo de la derivación: vuelve al derivante con motivo para reasignar', async () => {
  const mesa = await sessionFor('mesa1', 'clave-mesa-segura-02');
  const respSec = await sessionFor('respSec', 'clave-secr-segura-05x');
  const respObras = await sessionFor('respObras', 'clave-resp-segura-03x');
  const created = await fetch(`${base}/api/records`, {
    method: 'POST',
    headers: json(mesa),
    body: JSON.stringify({
      applicant: { personType: 'NATURAL', docType: 'DNI', docNumber: '90909090', fullName: 'Rechazo Demo', phone: '999000111' },
      procedureCode: procObras,
      subject: 'Rechazo de prueba (demo)',
      description: 'Descripción',
    }),
  });
  const { number } = (await created.json()).record;
  const sent = await fetch(`${base}/api/records/${number}/derivations`, {
    method: 'POST',
    headers: json(mesa),
    body: JSON.stringify({ toAreaCode: 'REGISTRO_CIVIL', reason: 'Revisión (demo)' }),
  });
  assert.equal(sent.status, 201);

  // Sin motivo no hay rechazo.
  const noReason = await fetch(`${base}/api/records/${number}/rejection`, {
    method: 'POST',
    headers: json(respSec),
    body: JSON.stringify({ reason: '' }),
  });
  assert.equal(noReason.status, 400);
  // Quien no es del área destino no puede rechazar.
  const foreign = await fetch(`${base}/api/records/${number}/rejection`, {
    method: 'POST',
    headers: json(respObras),
    body: JSON.stringify({ reason: 'X' }),
  });
  assert.equal(foreign.status, 403);

  const rejected = await fetch(`${base}/api/records/${number}/rejection`, {
    method: 'POST',
    headers: json(respSec),
    body: JSON.stringify({ reason: 'No es competencia de Registro Civil (demo)' }),
  });
  assert.equal(rejected.status, 200);
  const record = (await rejected.json()).record;
  assert.equal(record.status, 'RECHAZADO');
  assert.equal(record.area.code, 'DESARROLLO_URBANO_RURAL');
  const list = await (
    await fetch(`${base}/api/records/${number}/derivations`, { headers: withAuth(mesa) })
  ).json();
  assert.equal(list.derivations[0].status, 'RECHAZADA');
  assert.equal(list.derivations[0].rejectReason, 'No es competencia de Registro Civil (demo)');

  // Mesa reasigna derivando a otra área.
  const rederived = await fetch(`${base}/api/records/${number}/derivations`, {
    method: 'POST',
    headers: json(mesa),
    body: JSON.stringify({ toAreaCode: 'REGISTRO_CIVIL', reason: 'Reasignado tras rechazo (demo)' }),
  });
  assert.equal(rederived.status, 201);
  assert.equal((await rederived.json()).record.status, 'DERIVADO');
});
