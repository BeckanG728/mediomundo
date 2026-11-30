'use strict';

// Etapa 5: paneles y reportes con datos reales, respetando permisos.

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

test.before(async () => {
  await resetDatabase();
  await up();
  await seed();
  await createUser({ username: 'admin', password: 'clave-admin-segura-01', roleCode: 'ADMIN-TI', areaCodes: ['SISTEMAS'] });
  await createUser({ username: 'mesa1', password: 'clave-mesa-segura-02', roleCode: 'MESA_PARTES', areaCodes: ['MESA_DE_PARTES'] });
  await createUser({ username: 'respObras', password: 'clave-resp-segura-03x', roleCode: 'OPERADOR', areaCodes: ['DESARROLLO_URBANO_RURAL'] });
  await createUser({ username: 'operSeg', password: 'clave-seg-segura-05xx', roleCode: 'OPERADOR', areaCodes: ['SEGURIDAD_CIUDADANA'] });
  await createUser({ username: 'alcaldia1', password: 'clave-alcal-segura-06', roleCode: 'OPERADOR', areaCodes: ['ALCALDIA'] });
  server = createApp().listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;

  // Datos reales: trámite + expediente en DESARROLLO_URBANO_RURAL e incidencia en SEGURIDAD.
  const oper = await sessionFor('respObras', 'clave-resp-segura-03x');
  const proc = await (
    await fetch(`${base}/api/procedures`, {
      method: 'POST', headers: json(oper), body: JSON.stringify({ name: 'Obra (demo)', areaCode: 'DESARROLLO_URBANO_RURAL' }),
    })
  ).json();
  const mesa = await sessionFor('mesa1', 'clave-mesa-segura-02');
  await fetch(`${base}/api/records`, {
    method: 'POST', headers: json(mesa),
    body: JSON.stringify({
      applicant: { personType: 'NATURAL', docType: 'DNI', docNumber: '70707070', fullName: 'Reporte Demo', phone: '999000111' },
      procedureCode: proc.procedure.code, subject: 'Para reportes (demo)', description: 'D',
    }),
  });
  const operSeg = await sessionFor('operSeg', 'clave-seg-segura-05xx');
  await fetch(`${base}/api/incidents`, {
    method: 'POST', headers: json(operSeg),
    body: JSON.stringify({ title: 'Incidencia (demo)', description: 'D', classification: 'VIAL' }),
  });
});
test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await closePool();
});

test('resumen de expedientes del área propia con totales coherentes', async () => {
  const respObras = await sessionFor('respObras', 'clave-resp-segura-03x');
  const res = await fetch(`${base}/api/reports/records-summary?areaCode=DESARROLLO_URBANO_RURAL`, { headers: withAuth(respObras) });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.total, 1);
  assert.equal(body.pending, 1);
  assert.equal(body.byStatus.PENDIENTE, 1);
  assert.equal(body.total, Object.values(body.byStatus).reduce((a, b) => a + b, 0));
});

test('fuera de sus áreas se rechaza; sin global no hay acceso transversal', async () => {
  const respObras = await sessionFor('respObras', 'clave-resp-segura-03x');
  const alc = await sessionFor('alcaldia1', 'clave-alcal-segura-06');
  assert.equal(
    (await fetch(`${base}/api/reports/records-summary?areaCode=REGISTRO_CIVIL`, { headers: withAuth(respObras) })).status,
    403,
  );
  assert.equal(
    (await fetch(`${base}/api/reports/records-summary?areaCode=SEGURIDAD_CIUDADANA`, { headers: withAuth(alc) })).status,
    403,
  );
  const own = await fetch(`${base}/api/reports/records-summary?areaCode=ALCALDIA`, { headers: withAuth(alc) });
  assert.equal(own.status, 200);
  assert.equal((await own.json()).total, 0);
});

test('sin permiso de reportes no se accede', async () => {
  const admin = await sessionFor('admin', 'clave-admin-segura-01');
  assert.equal(
    (await fetch(`${base}/api/reports/records-summary?areaCode=SEGURIDAD_CIUDADANA`, { headers: withAuth(admin) })).status,
    403,
  );
});

test('resumen de módulos: solo incidencias, sin tablas retiradas', async () => {
  const operSeg = await sessionFor('operSeg', 'clave-seg-segura-05xx');
  const seg = await (
    await fetch(`${base}/api/reports/modules-summary?areaCode=SEGURIDAD_CIUDADANA`, { headers: withAuth(operSeg) })
  ).json();
  assert.equal(seg.modules.incidents.REGISTRADA, 1);
  // Módulos retirados: ya no aparecen en la respuesta.
  for (const k of ['treasury', 'rents', 'works', 'communityOrganizations', 'communityActivities', 'decisions', 'archiveReferences']) {
    assert.ok(!(k in seg.modules), `módulo retirado aún presente: ${k}`);
  }
  // Nunca expone documentos ni datos de contacto.
  assert.ok(!('documents' in seg.modules));
  assert.ok(!JSON.stringify(seg).includes('70707070'));
});
