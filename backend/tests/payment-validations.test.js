'use strict';

// Validación de pagos por Tesorería: el voucher no basta; el área competente
// no inicia la atención sustantiva hasta CONFIRMADO (backend, no solo UI).

const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const fs = require('fs');
const { resetDatabase } = require('./helpers/db');
const { up } = require('../src/database/migrate');
const { getPool, closePool } = require('../src/database/pool');
const { seed } = require('../seeds');
const { createApp } = require('../src/app');

const ORIGIN = 'http://secretaria.municipalidad.test';
let server;
let base;
let procFree;
let procPaid;

const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.from('voucher demo')]);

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

async function createProcedure(s, body) {
  const res = await fetch(`${base}/api/procedures`, { method: 'POST', headers: json(s), body: JSON.stringify(body) });
  assert.equal(res.status, 201);
  return (await res.json()).procedure.code;
}

async function createRecord(mesa, procedureCode, docNumber) {
  const res = await fetch(`${base}/api/records`, {
    method: 'POST', headers: json(mesa),
    body: JSON.stringify({
      applicant: { personType: 'NATURAL', docType: 'DNI', docNumber, fullName: 'Pagos Demo', phone: '999000111' },
      procedureCode, subject: 'Trámite con pago (demo)', description: 'Descripción',
    }),
  });
  assert.equal(res.status, 201);
  return (await res.json()).record.number;
}

async function uploadVoucher(mesa, number) {
  const form = new FormData();
  form.append('file', new Blob([PDF], { type: 'application/pdf' }), 'voucher.pdf');
  form.append('docType', 'VOUCHER_PAGO');
  const res = await fetch(`${base}/api/records/${number}/documents`, {
    method: 'POST', headers: withAuth(mesa, { 'X-CSRF-Token': mesa.csrf }), body: form,
  });
  assert.equal(res.status, 201);
  const list = await (await fetch(`${base}/api/records/${number}/documents`, { headers: withAuth(mesa) })).json();
  return list.documents.find((d) => d.originalName === 'voucher.pdf').id;
}

async function changeStatus(s, number, body) {
  return fetch(`${base}/api/records/${number}/status`, {
    method: 'POST', headers: json(s), body: JSON.stringify(body),
  });
}

async function validateAs(s, number, body) {
  return fetch(`${base}/api/records/${number}/payment-validations`, {
    method: 'POST', headers: json(s), body: JSON.stringify(body),
  });
}

test.before(async () => {
  await resetDatabase();
  await up();
  await seed();
  await createUser({ username: 'admin', password: 'clave-admin-segura-01', roleCode: 'ADMIN-TI', areaCodes: ['SISTEMAS'] });
  await createUser({ username: 'mesa1', password: 'clave-mesa-segura-02', roleCode: 'MESA_PARTES', areaCodes: ['MESA_DE_PARTES'] });
  await createUser({ username: 'operObras', password: 'clave-oper-segura-04x', roleCode: 'OPERADOR', areaCodes: ['DESARROLLO_URBANO_RURAL'] });
  await createUser({ username: 'teso1', password: 'clave-teso-segura-09x', roleCode: 'ADMINISTRATIVO', areaCodes: ['TESORERIA'] });
  server = createApp().listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  const oper = await sessionFor('operObras', 'clave-oper-segura-04x');
  procFree = await createProcedure(oper, { name: 'Trámite sin costo (demo)', areaCode: 'DESARROLLO_URBANO_RURAL' });
  procPaid = await createProcedure(oper, {
    name: 'Trámite con costo (demo)', areaCode: 'DESARROLLO_URBANO_RURAL',
    requierePago: true, monto: '50.00', moneda: 'PEN',
  });
});
test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await closePool();
  await fs.promises.rm(process.env.DOCUMENT_STORAGE_DIR, { recursive: true, force: true });
});

test('sin costo: continúa sin validación de Tesorería', async () => {
  const mesa = await sessionFor('mesa1', 'clave-mesa-segura-02');
  const oper = await sessionFor('operObras', 'clave-oper-segura-04x');
  const number = await createRecord(mesa, procFree, '11110001');
  assert.equal((await changeStatus(oper, number, { to: 'EN_TRAMITE' })).status, 200);
  assert.equal((await changeStatus(oper, number, { to: 'ATENDIDO', result: 'Listo (demo)' })).status, 200);
  assert.equal((await changeStatus(oper, number, { to: 'ARCHIVADO', observations: 'Conforme (demo)' })).status, 200);
});

test('con costo: se recibe con pago pendiente, pero el voucher solo no habilita', async () => {
  const mesa = await sessionFor('mesa1', 'clave-mesa-segura-02');
  const oper = await sessionFor('operObras', 'clave-oper-segura-04x');
  const number = await createRecord(mesa, procPaid, '11110002');
  await uploadVoucher(mesa, number);
  const blocked = await changeStatus(oper, number, { to: 'EN_TRAMITE' });
  assert.equal(blocked.status, 400);
  assert.equal((await blocked.json()).error.code, 'PAYMENT_REQUIRED');
});

test('no autorizados no validan; confirmar sin voucher se rechaza', async () => {
  const mesa = await sessionFor('mesa1', 'clave-mesa-segura-02');
  const oper = await sessionFor('operObras', 'clave-oper-segura-04x');
  const teso = await sessionFor('teso1', 'clave-teso-segura-09x');
  const number = await createRecord(mesa, procPaid, '11110003');
  assert.equal((await validateAs(oper, number, { status: 'CONFIRMADO', notes: 'X' })).status, 403);
  assert.equal((await validateAs(mesa, number, { status: 'CONFIRMADO', notes: 'X' })).status, 403);
  const noVoucher = await validateAs(teso, number, { status: 'CONFIRMADO', notes: 'Sin voucher (demo)' });
  assert.equal(noVoucher.status, 400);
  const noNotes = await validateAs(teso, number, { status: 'OBSERVADO', notes: '' });
  assert.equal(noNotes.status, 400);
});

test('Tesorería confirma con evidencia y se habilita la continuación', async () => {
  const mesa = await sessionFor('mesa1', 'clave-mesa-segura-02');
  const oper = await sessionFor('operObras', 'clave-oper-segura-04x');
  const teso = await sessionFor('teso1', 'clave-teso-segura-09x');
  const number = await createRecord(mesa, procPaid, '11110004');
  const documentId = await uploadVoucher(mesa, number);
  const created = await validateAs(teso, number, {
    status: 'CONFIRMADO', notes: 'Verificado en recaudación (demo)',
    documentId, operationRef: 'OP-123', paidAt: '2026-01-10', entityChannel: 'Banco (demo)',
  });
  assert.equal(created.status, 201);
  const list = await (await fetch(`${base}/api/records/${number}/payment-validations`, { headers: withAuth(teso) })).json();
  assert.equal(list.validations.length, 1);
  assert.equal(list.validations[0].status, 'CONFIRMADO');
  assert.equal(list.validations[0].createdBy, 'teso1');
  assert.equal(list.record.number, number);
  assert.equal((await changeStatus(oper, number, { to: 'EN_TRAMITE' })).status, 200);
  assert.equal((await changeStatus(oper, number, { to: 'ATENDIDO', result: 'Atendido (demo)' })).status, 200);
});

test('observado o rechazado mantiene el bloqueo hasta confirmar', async () => {
  const mesa = await sessionFor('mesa1', 'clave-mesa-segura-02');
  const oper = await sessionFor('operObras', 'clave-oper-segura-04x');
  const teso = await sessionFor('teso1', 'clave-teso-segura-09x');
  const number = await createRecord(mesa, procPaid, '11110005');
  await uploadVoucher(mesa, number);
  assert.equal((await validateAs(teso, number, { status: 'OBSERVADO', notes: 'Monto ilegible (demo)' })).status, 201);
  assert.equal((await changeStatus(oper, number, { to: 'EN_TRAMITE' })).status, 400);
  assert.equal((await validateAs(teso, number, { status: 'RECHAZADO', notes: 'Operación inexistente (demo)' })).status, 201);
  assert.equal((await changeStatus(oper, number, { to: 'EN_TRAMITE' })).status, 400);
  const history = await (await fetch(`${base}/api/records/${number}/payment-validations`, { headers: withAuth(teso) })).json();
  assert.equal(history.validations.length, 2);
  assert.deepEqual(history.validations.map((v) => v.status), ['OBSERVADO', 'RECHAZADO']);
  assert.equal((await validateAs(teso, number, { status: 'CONFIRMADO', notes: 'Regularizado (demo)' })).status, 201);
  assert.equal((await changeStatus(oper, number, { to: 'EN_TRAMITE' })).status, 200);
});

test('Tesorería no accede a expedientes sin pago requerido', async () => {
  const mesa = await sessionFor('mesa1', 'clave-mesa-segura-02');
  const teso = await sessionFor('teso1', 'clave-teso-segura-09x');
  const number = await createRecord(mesa, procFree, '11110006');
  assert.equal((await fetch(`${base}/api/records/${number}/payment-validations`, { headers: withAuth(teso) })).status, 404);
  assert.equal((await fetch(`${base}/api/records/${number}/documents`, { headers: withAuth(teso) })).status, 404);
  assert.equal((await validateAs(teso, number, { status: 'CONFIRMADO', notes: 'X' })).status, 400);
});

test('al confirmar se registra el ingreso automáticamente (sin registro manual)', async () => {
  const mesa = await sessionFor('mesa1', 'clave-mesa-segura-02');
  const teso = await sessionFor('teso1', 'clave-teso-segura-09x');
  const number = await createRecord(mesa, procPaid, '11110007');
  const documentId = await uploadVoucher(mesa, number);
  assert.equal((await validateAs(teso, number, {
    status: 'CONFIRMADO', notes: 'Verificado (demo)', documentId, amount: 999,
  })).status, 201);
  const [op] = await getPool().query(
    "SELECT code, operation_type, amount FROM treasury_operations WHERE observations LIKE ? ORDER BY id DESC LIMIT 1",
    [`%${number}%`],
  );
  assert.match(op.code, /^TES-\d{4,}$/);
  assert.equal(op.operation_type, 'INGRESO');
  assert.equal(Number(op.amount), 50);
  const history = await (await fetch(`${base}/api/treasury`, { headers: withAuth(teso) })).json();
  assert.ok(history.items.some((i) => i.code === op.code));
  assert.ok(Number(history.sums.ingresos) >= 50);
  // Sin permiso de validación no se ve el historial.
  const oper = await sessionFor('operObras', 'clave-oper-segura-04x');
  assert.equal((await fetch(`${base}/api/treasury`, { headers: withAuth(oper) })).status, 403);
});

test('una segunda confirmación no duplica el ingreso', async () => {
  const mesa = await sessionFor('mesa1', 'clave-mesa-segura-02');
  const teso = await sessionFor('teso1', 'clave-teso-segura-09x');
  const number = await createRecord(mesa, procPaid, '11110008');
  const documentId = await uploadVoucher(mesa, number);
  assert.equal((await validateAs(teso, number, { status: 'CONFIRMADO', notes: 'Primera (demo)', documentId })).status, 201);
  assert.equal((await validateAs(teso, number, { status: 'OBSERVADO', notes: 'Revisión (demo)' })).status, 201);
  assert.equal((await validateAs(teso, number, { status: 'CONFIRMADO', notes: 'Segunda (demo)', documentId })).status, 201);
  const [{ n }] = await getPool().query(
    'SELECT COUNT(*) AS n FROM treasury_operations WHERE observations LIKE ?',
    [`%${number}%`],
  );
  assert.equal(Number(n), 1);
});

test('sin importe en el trámite no se puede confirmar (el catálogo lo exige)', async () => {
  const mesa = await sessionFor('mesa1', 'clave-mesa-segura-02');
  const teso = await sessionFor('teso1', 'clave-teso-segura-09x');
  // Trámite con pago pero sin importe útil (vía SQL: el API ya lo rechaza).
  const [area] = await getPool().query("SELECT id FROM areas WHERE code = 'DESARROLLO_URBANO_RURAL'");
  await getPool().query(
    "INSERT INTO procedure_catalog (code, name, area_id, requiere_pago, monto) VALUES ('TRM-SINMONTO', 'Trámite sin monto (demo)', ?, 1, 0.00)",
    [area.id],
  );
  const number = await createRecord(mesa, 'TRM-SINMONTO', '11110010');
  const documentId = await uploadVoucher(mesa, number);
  assert.equal((await validateAs(teso, number, { status: 'CONFIRMADO', notes: 'X', documentId })).status, 400);
});

test('cola de validación con solicitante, trámite y vouchers', async () => {
  const mesa = await sessionFor('mesa1', 'clave-mesa-segura-02');
  const oper = await sessionFor('operObras', 'clave-oper-segura-04x');
  const teso = await sessionFor('teso1', 'clave-teso-segura-09x');
  const number = await createRecord(mesa, procPaid, '11110009');
  await uploadVoucher(mesa, number);
  const queue = await (await fetch(`${base}/api/records/payment-queue`, { headers: withAuth(teso) })).json();
  const item = queue.items.find((i) => i.number === number);
  assert.ok(item);
  assert.equal(item.applicant.docNumber, '11110009');
  assert.equal(item.paymentStatus, 'PENDIENTE');
  assert.equal(item.voucherCount, 1);
  assert.ok(item.procedure.code);
  // Sin payments.validate no hay cola.
  assert.equal((await fetch(`${base}/api/records/payment-queue`, { headers: withAuth(oper) })).status, 403);
  assert.equal((await fetch(`${base}/api/records/payment-queue`, { headers: withAuth(mesa) })).status, 403);
});
