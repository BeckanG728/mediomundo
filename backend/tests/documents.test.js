'use strict';

// Etapa 4: documentos adjuntos (tipo real, almacenamiento privado, visualización
// en el navegador) y comprobante de recepción.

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
let procObras;
let recordNumber;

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

function uploadForm(s, filename, bytes, mime) {
  const form = new FormData();
  form.append('file', new Blob([bytes], { type: mime }), filename);
  return fetch(`${base}/api/records/${recordNumber}/documents`, {
    method: 'POST',
    headers: withAuth(s, { 'X-CSRF-Token': s.csrf }),
    body: form,
  });
}

const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.from('contenido demo')]);

test.before(async () => {
  await resetDatabase();
  await up();
  await seed();
  await createUser({ username: 'mesa1', password: 'clave-mesa-segura-02', roleCode: 'MESA_PARTES', areaCodes: ['MESA_DE_PARTES'] });
  await createUser({ username: 'respObras', password: 'clave-resp-segura-03x', roleCode: 'OPERADOR', areaCodes: ['DESARROLLO_URBANO_RURAL'] });
  await createUser({ username: 'operObras', password: 'clave-oper-segura-04x', roleCode: 'OPERADOR', areaCodes: ['DESARROLLO_URBANO_RURAL'] });
  await createUser({ username: 'respSec', password: 'clave-secr-segura-05x', roleCode: 'OPERADOR', areaCodes: ['REGISTRO_CIVIL'] });
  await createUser({ username: 'alcaldia1', password: 'clave-alcal-segura-06', roleCode: 'OPERADOR', areaCodes: ['ALCALDIA'] });
  server = createApp().listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  const oper = await sessionFor('respObras', 'clave-resp-segura-03x');
  const proc = await fetch(`${base}/api/procedures`, {
    method: 'POST',
    headers: json(oper),
    body: JSON.stringify({ name: 'Obra (demo)', areaCode: 'DESARROLLO_URBANO_RURAL' }),
  });
  procObras = (await proc.json()).procedure.code;
  const mesa = await sessionFor('mesa1', 'clave-mesa-segura-02');
  const created = await fetch(`${base}/api/records`, {
    method: 'POST',
    headers: json(mesa),
    body: JSON.stringify({
      applicant: { personType: 'NATURAL', docType: 'DNI', docNumber: '50505050', fullName: 'Con Anexos Demo', phone: '999000111' },
      procedureCode: procObras,
      subject: 'Con anexos (demo)',
      description: 'Descripción',
    }),
  });
  recordNumber = (await created.json()).record.number;
});
test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await closePool();
  await fs.promises.rm(process.env.DOCUMENT_STORAGE_DIR, { recursive: true, force: true });
});

test('adjunta un PDF válido y registra sus metadatos', async () => {
  const mesa = await sessionFor('mesa1', 'clave-mesa-segura-02');
  const res = await uploadForm(mesa, 'solicitud.pdf', PDF, 'application/pdf');
  assert.equal(res.status, 201);
  const { document } = await res.json();
  assert.equal(document.originalName, 'solicitud.pdf');
  assert.equal(document.mimeType, 'application/pdf');
  assert.equal(document.sizeBytes, PDF.length);
  assert.equal(document.uploadedBy, 'mesa1');
});

test('solo Mesa de Partes digitaliza: el área no puede adjuntar', async () => {
  const oper = await sessionFor('operObras', 'clave-oper-segura-04x');
  const res = await uploadForm(oper, 'otro.pdf', PDF, 'application/pdf');
  assert.equal(res.status, 403);
});

test('rechaza extensión no permitida y contenido que no corresponde', async () => {
  const mesa = await sessionFor('mesa1', 'clave-mesa-segura-02');
  const exe = await uploadForm(mesa, 'malware.exe', Buffer.from([0x4d, 0x5a, 0x90, 0x00]), 'application/octet-stream');
  assert.equal(exe.status, 400);
  assert.equal((await exe.json()).error.code, 'FILE_REJECTED');
  const fake = await uploadForm(mesa, 'falso.pdf', Buffer.from('hola, soy texto plano'), 'application/pdf');
  assert.equal(fake.status, 400);
  const empty = await uploadForm(mesa, 'vacio.pdf', Buffer.alloc(0), 'application/pdf');
  assert.equal(empty.status, 400);
});

test('rechaza archivos que superan el tamaño máximo', async () => {
  const mesa = await sessionFor('mesa1', 'clave-mesa-segura-02');
  const big = Buffer.alloc(11 * 1024 * 1024, 0);
  big.write('%PDF');
  const res = await uploadForm(mesa, 'grande.pdf', big, 'application/pdf');
  assert.equal(res.status, 413);
});

test('lista y visualiza con permisos; otros roles no acceden', async () => {
  const mesa = await sessionFor('mesa1', 'clave-mesa-segura-02');
  const oper = await sessionFor('operObras', 'clave-oper-segura-04x');
  const respSec = await sessionFor('respSec', 'clave-secr-segura-05x');
  const alc = await sessionFor('alcaldia1', 'clave-alcal-segura-06');

  const list = await (await fetch(`${base}/api/records/${recordNumber}/documents`, { headers: withAuth(mesa) })).json();
  assert.ok(list.documents.length >= 1);
  const id = list.documents[0].id;

  // Operador de otra área: sin acceso al expediente (404, sin filtrar existencia).
  assert.equal((await fetch(`${base}/api/records/${recordNumber}/documents`, { headers: withAuth(alc) })).status, 404);
  assert.equal(
    (await fetch(`${base}/api/records/${recordNumber}/documents/${id}/view`, { headers: withAuth(alc) })).status,
    404,
  );
  // Otra área no ve ni el expediente.
  assert.equal(
    (await fetch(`${base}/api/records/${recordNumber}/documents/${id}/view`, { headers: withAuth(respSec) })).status,
    404,
  );

  const dl = await fetch(`${base}/api/records/${recordNumber}/documents/${id}/view`, { headers: withAuth(oper) });
  assert.equal(dl.status, 200);
  assert.match(dl.headers.get('content-type'), /application\/pdf/);
  assert.match(dl.headers.get('content-disposition'), /^inline/);
  assert.deepEqual(Buffer.from(await dl.arrayBuffer()), PDF);

  const missing = await fetch(`${base}/api/records/${recordNumber}/documents/999999/view`, {
    headers: withAuth(mesa),
  });
  assert.equal(missing.status, 404);
});

test('comprobante A4: contenido, permiso y alcance por área', async () => {
  const mesa = await sessionFor('mesa1', 'clave-mesa-segura-02');
  const oper = await sessionFor('operObras', 'clave-oper-segura-04x');
  const respSec = await sessionFor('respSec', 'clave-secr-segura-05x');

  const res = await fetch(`${base}/api/records/${recordNumber}/receipt`, { headers: withAuth(mesa) });
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.ok(html.includes(recordNumber));
  assert.ok(html.includes('solicitud.pdf'));
  assert.ok(html.includes('No acredita su aprobación'));
  assert.ok(html.includes('Mesa de Partes'));

  // El operativo no tiene receipts.print.
  assert.equal((await fetch(`${base}/api/records/${recordNumber}/receipt`, { headers: withAuth(oper) })).status, 403);
  // Otra área no ve el expediente.
  assert.equal((await fetch(`${base}/api/records/${recordNumber}/receipt`, { headers: withAuth(respSec) })).status, 404);
});
