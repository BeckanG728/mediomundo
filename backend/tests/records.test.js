'use strict';

// Etapa 3: expedientes (numeración, transiciones, historial, acceso por área).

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
let procSecretaria;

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
  return { cookie: res.headers.get('set-cookie').split(';')[0], csrf: body.csrfToken, user: body.user };
}

const withAuth = (s, extra = {}) => ({ Cookie: s.cookie, Origin: ORIGIN, ...extra });
const json = (s) => withAuth(s, { 'Content-Type': 'application/json', 'X-CSRF-Token': s.csrf });

async function createProcedure(s, name, areaCode, isActive = true) {
  const res = await fetch(`${base}/api/procedures`, {
    method: 'POST',
    headers: json(s),
    body: JSON.stringify({ name, areaCode, isActive }),
  });
  assert.equal(res.status, 201);
  return (await res.json()).procedure.code;
}

function applicantPayload(docNumber, fullName = 'Solicitante Demo') {
  return {
    personType: 'NATURAL', docType: 'DNI', docNumber, fullName, phone: '999000111',
  };
}

async function createRecord(s, procedureCode, docNumber, subject = 'Asunto de prueba (demo)') {
  const res = await fetch(`${base}/api/records`, {
    method: 'POST',
    headers: json(s),
    body: JSON.stringify({
      applicant: applicantPayload(docNumber),
      procedureCode,
      subject,
      description: 'Descripción de prueba',
      folioCount: 3,
    }),
  });
  assert.equal(res.status, 201);
  return (await res.json()).record;
}

async function createAssignedRecord(mesa, docNumber) {
  return createRecord(mesa, procObras, docNumber);
}

async function receiveAs(resp, number) {
  const res = await fetch(`${base}/api/records/${number}/reception`, {
    method: 'POST',
    headers: json(resp),
  });
  assert.equal(res.status, 200);
}

async function changeStatus(s, number, body) {
  return fetch(`${base}/api/records/${number}/status`, {
    method: 'POST',
    headers: json(s),
    body: JSON.stringify(body),
  });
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
  await createUser({ username: 'alcaldia1', password: 'clave-alcal-segura-06', roleCode: 'OPERADOR', areaCodes: ['ALCALDIA'] });
  server = createApp().listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  const oper = await sessionFor('respObras', 'clave-resp-segura-03x');
  procObras = await createProcedure(oper, 'Mantenimiento de vía (demo)', 'DESARROLLO_URBANO_RURAL');
  const civil = await sessionFor('respSec', 'clave-secr-segura-05x');
  procSecretaria = await createProcedure(civil, 'Copia de documento (demo)', 'REGISTRO_CIVIL');
});
test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await closePool();
});

test('registro nace PENDIENTE en el área del trámite, sin derivación automática', async () => {
  const mesa = await sessionFor('mesa1', 'clave-mesa-segura-02');
  const record = await createRecord(mesa, procObras, '11111111');
  assert.match(record.number, /^MDM-\d{4}-\d{6}$/);
  assert.equal(record.status, 'PENDIENTE');
  assert.equal(record.area.code, 'DESARROLLO_URBANO_RURAL');
  assert.equal(record.procedure.code, procObras);
  assert.equal(record.applicant.docNumber, '11111111');
  const derivations = await (
    await fetch(`${base}/api/records/${record.number}/derivations`, { headers: withAuth(mesa) })
  ).json();
  assert.equal(derivations.derivations.length, 0);
  const second = await createRecord(mesa, procObras, '22222222');
  assert.notEqual(second.number, record.number);
  const civil = await createRecord(mesa, procSecretaria, '12121212');
  assert.equal(civil.status, 'PENDIENTE');
  assert.equal(civil.area.code, 'REGISTRO_CIVIL');
  const history = await (
    await fetch(`${base}/api/records/${record.number}/history`, { headers: withAuth(mesa) })
  ).json();
  assert.deepEqual(history.history.map((h) => h.toStatus), ['PENDIENTE']);
});

test('el solicitante se reutiliza por documento y el trámite debe estar activo', async () => {
  const mesa = await sessionFor('mesa1', 'clave-mesa-segura-02');
  const oper = await sessionFor('operObras', 'clave-oper-segura-04x');
  const a = await createRecord(mesa, procObras, '33333333');
  const b = await createRecord(mesa, procSecretaria, '33333333');
  assert.equal(a.applicant.id, b.applicant.id);

  const badProc = await fetch(`${base}/api/records`, {
    method: 'POST',
    headers: json(mesa),
    body: JSON.stringify({
      applicant: applicantPayload('44444444'), procedureCode: 'TRM-9999',
      subject: 'X', description: 'Y',
    }),
  });
  assert.equal(badProc.status, 400);

  const inactive = await createProcedure(oper, 'Inactivo (demo)', 'DESARROLLO_URBANO_RURAL', false);
  const inactiveRes = await fetch(`${base}/api/records`, {
    method: 'POST',
    headers: json(mesa),
    body: JSON.stringify({
      applicant: applicantPayload('55555555'), procedureCode: inactive,
      subject: 'X', description: 'Y',
    }),
  });
  assert.equal(inactiveRes.status, 400);
});

test('la unicidad del número la garantiza la base de datos', async () => {
  const pool = getPool();
  const [ap] = await pool.query('SELECT id FROM applicants LIMIT 1');
  const [pc] = await pool.query('SELECT id FROM procedure_catalog LIMIT 1');
  const [ar] = await pool.query("SELECT id FROM areas WHERE code = 'DESARROLLO_URBANO_RURAL'");
  await pool.query(
    `INSERT INTO records (record_number, applicant_id, procedure_id, procedure_code, procedure_name, area_id, subject, description)
     VALUES ('MDM-2000-000001', ?, ?, 'TRM-1', 'P', ?, 'S', 'D')`,
    [ap.id, pc.id, ar.id],
  );
  await assert.rejects(
    pool.query(
      `INSERT INTO records (record_number, applicant_id, procedure_id, procedure_code, procedure_name, area_id, subject, description)
       VALUES ('MDM-2000-000001', ?, ?, 'TRM-1', 'P', ?, 'S', 'D')`,
      [ap.id, pc.id, ar.id],
    ),
    { code: 'ER_DUP_ENTRY' },
  );
});

test('ciclo observado: atender → observar → completar anexos → re-derivar → cerrar', async () => {
  const mesa = await sessionFor('mesa1', 'clave-mesa-segura-02');
  const oper = await sessionFor('operObras', 'clave-oper-segura-04x');
  const resp = await sessionFor('respObras', 'clave-resp-segura-03x');
  const { number } = await createAssignedRecord(mesa, '66666666');
  assert.equal((await changeStatus(oper, number, { to: 'EN_TRAMITE' })).status, 200);

  // Observar exige el detalle de lo faltante.
  const noNotes = await changeStatus(oper, number, { to: 'OBSERVADO' });
  assert.equal(noNotes.status, 400);
  assert.equal(
    (await changeStatus(oper, number, { to: 'OBSERVADO', observations: 'Falta copia de DNI (demo)' })).status,
    200,
  );
  // Desde OBSERVADO no se atiende directo: Mesa completa y re-deriva.
  const direct = await changeStatus(oper, number, { to: 'ATENDIDO', result: 'X' });
  assert.equal(direct.status, 400);
  assert.equal((await direct.json()).error.code, 'INVALID_TRANSITION');

  // Mesa adjunta el documento faltante al expediente observado.
  const form = new FormData();
  form.append('file', new Blob([Buffer.from('%PDF-1.4\nanexo')], { type: 'application/pdf' }), 'dni.pdf');
  const up = await fetch(`${base}/api/records/${number}/documents`, {
    method: 'POST',
    headers: withAuth(mesa, { 'X-CSRF-Token': mesa.csrf }),
    body: form,
  });
  assert.equal(up.status, 201);

  const rederived = await fetch(`${base}/api/records/${number}/derivations`, {
    method: 'POST',
    headers: json(mesa),
    body: JSON.stringify({ toAreaCode: 'DESARROLLO_URBANO_RURAL', reason: 'Anexos completos (demo)' }),
  });
  // Ya está en DESARROLLO_URBANO_RURAL: re-derivar a la misma área se rechaza; Mesa devuelve
  // el expediente completado a EN_TRAMITE con su permiso de clasificación,
  // registrando la respuesta a la observación.
  assert.equal(rederived.status, 400);
  assert.equal((await changeStatus(mesa, number, { to: 'EN_TRAMITE', notes: 'Documento adjuntado (demo)', response: 'Se adjuntó la copia de DNI (demo)' })).status, 200);
  assert.equal((await changeStatus(oper, number, { to: 'ATENDIDO', result: 'Vía reparada (demo)' })).status, 200);

  // Cerrar exige el motivo y el permiso records.close (Mesa no lo tiene).
  const noClose = await changeStatus(mesa, number, { to: 'ARCHIVADO', observations: 'X' });
  assert.equal(noClose.status, 403);
  assert.equal(
    (await changeStatus(resp, number, { to: 'ARCHIVADO', observations: 'Conforme (demo)' })).status,
    200,
  );

  const view = await fetch(`${base}/api/records/${number}`, { headers: withAuth(resp) });
  const record = (await view.json()).record;
  assert.equal(record.status, 'ARCHIVADO');
  assert.ok(record.closedAt);
  // El motivo de cierre reemplaza las observaciones (el detalle queda en el historial).
  assert.equal(record.observations, 'Conforme (demo)');

  const history = await (
    await fetch(`${base}/api/records/${number}/history`, { headers: withAuth(resp) })
  ).json();
  assert.deepEqual(
    history.history.map((h) => h.toStatus),
    ['PENDIENTE', 'EN_TRAMITE', 'OBSERVADO', 'EN_TRAMITE', 'ATENDIDO', 'ARCHIVADO'],
  );
  assert.ok(history.history.every((h) => h.changedBy && h.createdAt));

  // Un expediente cerrado ya no admite cambios ni transiciones.
  const patch = await fetch(`${base}/api/records/${number}`, {
    method: 'PATCH',
    headers: json(resp),
    body: JSON.stringify({ subject: 'Otro' }),
  });
  assert.equal(patch.status, 400);
});

test('Mesa anula registros recientes con motivo; en otros estados sigue restringido', async () => {
  const mesa = await sessionFor('mesa1', 'clave-mesa-segura-02');
  const oper = await sessionFor('operObras', 'clave-oper-segura-04x');
  const { number } = await createRecord(mesa, procSecretaria, '63636363');
  const noMotive = await changeStatus(mesa, number, { to: 'ANULADO' });
  assert.equal(noMotive.status, 400);
  assert.equal((await changeStatus(mesa, number, { to: 'ANULADO', observations: 'Duplicado en ventanilla (demo)' })).status, 200);
  const view = await (await fetch(`${base}/api/records/${number}`, { headers: withAuth(mesa) })).json();
  assert.equal(view.record.status, 'ANULADO');

  // En OBSERVADO la anulación sigue exigiendo close.
  const { number: obs } = await createRecord(mesa, procObras, '64646464');
  assert.equal((await changeStatus(oper, obs, { to: 'EN_TRAMITE' })).status, 200);
  assert.equal(
    (await changeStatus(oper, obs, { to: 'OBSERVADO', observations: 'Falta anexo (demo)' })).status,
    200,
  );
  const denied = await changeStatus(mesa, obs, { to: 'ANULADO', observations: 'X' });
  assert.equal(denied.status, 403);
});

test('derivación manual desde PENDIENTE (Registro Civil en Secretaría)', async () => {
  const mesa = await sessionFor('mesa1', 'clave-mesa-segura-02');
  const respSec = await sessionFor('respSec', 'clave-secr-segura-05x');
  const { number } = await createRecord(mesa, procSecretaria, '61616161');
  const derived = await fetch(`${base}/api/records/${number}/derivations`, {
    method: 'POST',
    headers: json(mesa),
    body: JSON.stringify({ toAreaCode: 'DESARROLLO_URBANO_RURAL', reason: 'Competencia (demo)' }),
  });
  assert.equal(derived.status, 201);
  assert.equal((await derived.json()).record.status, 'DERIVADO');
  // Anulación desde PENDIENTE: Mesa con classify y operador con close.
  const { number: number2 } = await createRecord(mesa, procSecretaria, '62626262');
  assert.equal((await changeStatus(mesa, number2, { to: 'ANULADO', observations: 'Duplicado (demo)' })).status, 200);
});

test('acceso indebido: otra área no ve el expediente (aislamiento por área)', async () => {
  const mesa = await sessionFor('mesa1', 'clave-mesa-segura-02');
  const respSec = await sessionFor('respSec', 'clave-secr-segura-05x');
  const alc = await sessionFor('alcaldia1', 'clave-alcal-segura-06');
  const admin = await sessionFor('admin', 'clave-admin-segura-01');
  const { number } = await createRecord(mesa, procObras, '77777777');

  const other = await fetch(`${base}/api/records/${number}`, { headers: withAuth(respSec) });
  assert.equal(other.status, 404);
  const otherWrite = await changeStatus(respSec, number, { to: 'PENDIENTE' });
  assert.equal(otherWrite.status, 403);

  // La administración técnica no tiene ningún permiso sobre expedientes: 403 en el control de acceso.
  const adminView = await fetch(`${base}/api/records/${number}`, { headers: withAuth(admin) });
  assert.equal(adminView.status, 403);
  const adminCreate = await fetch(`${base}/api/records`, {
    method: 'POST',
    headers: json(admin),
    body: JSON.stringify({
      applicant: applicantPayload('88888888'), procedureCode: procObras,
      subject: 'X', description: 'Y',
    }),
  });
  assert.equal(adminCreate.status, 403);

  // Operador de otra área (Alcaldía) tampoco ve el expediente de Obras.
  const sup = await fetch(`${base}/api/records/${number}`, { headers: withAuth(alc) });
  assert.equal(sup.status, 404);
  const full = await (await fetch(`${base}/api/records/${number}`, { headers: withAuth(mesa) })).json();
  assert.equal(full.record.applicant.phone, '999000111');
});

test('búsqueda, filtros y paginación', async () => {
  const mesa = await sessionFor('mesa1', 'clave-mesa-segura-02');
  const { number } = await createRecord(mesa, procSecretaria, '99999999', 'Búsqueda especial (demo)');

  const byNumber = await (await fetch(`${base}/api/records?number=${number.slice(-4)}`, { headers: withAuth(mesa) })).json();
  assert.ok(byNumber.total >= 1);
  const byStatus = await (
    await fetch(`${base}/api/records?status=PENDIENTE`, { headers: withAuth(mesa) })
  ).json();
  assert.ok(byStatus.items.every((r) => r.status === 'PENDIENTE'));
  const byDerivado = await (
    await fetch(`${base}/api/records?status=DERIVADO`, { headers: withAuth(mesa) })
  ).json();
  assert.ok(byDerivado.items.every((r) => r.status === 'DERIVADO'));
  const byArea = await (await fetch(`${base}/api/records?areaCode=DESARROLLO_URBANO_RURAL`, { headers: withAuth(mesa) })).json();
  assert.ok(byArea.items.every((r) => r.area.code === 'DESARROLLO_URBANO_RURAL'));
  const byProc = await (
    await fetch(`${base}/api/records?procedureCode=${procSecretaria}`, { headers: withAuth(mesa) })
  ).json();
  assert.ok(byProc.items.every((r) => r.procedure.code === procSecretaria));
  const page = await (await fetch(`${base}/api/records?page=1&pageSize=2`, { headers: withAuth(mesa) })).json();
  assert.equal(page.pageSize, 2);
  assert.ok(page.total >= page.items.length);
});
