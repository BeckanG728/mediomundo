'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const { resetDatabase } = require('./helpers/db');
const { up } = require('../src/database/migrate');
const { getPool, closePool } = require('../src/database/pool');
const { seed } = require('../seeds');
const { ROLES, PERMISSIONS, AREAS } = require('../seeds/reference-data');

const ADMIN = { adminUsername: 'admin', adminPassword: 'clave-inicial-segura-1' };

async function permissionsOf(roleCode) {
  const rows = await getPool().query(
    `SELECT p.code FROM role_permissions rp
     JOIN roles r ON r.id = rp.role_id JOIN permissions p ON p.id = rp.permission_id
     WHERE r.code = ?`,
    [roleCode],
  );
  return rows.map((r) => r.code);
}

async function count(table) {
  const [row] = await getPool().query(`SELECT COUNT(*) AS n FROM ${table}`);
  return Number(row.n);
}

test.before(async () => {
  await resetDatabase();
  await up();
});
test.after(async () => {
  await closePool();
});

test('carga áreas, permisos y roles de referencia', async () => {
  await seed();
  assert.equal(await count('areas'), AREAS.length);
  assert.equal(await count('permissions'), PERMISSIONS.length);
  assert.equal(await count('roles'), ROLES.length);
  assert.equal(await count('users'), 0, 'sin credenciales no se crea administrador');
});

test('el seed es idempotente', async () => {
  const before = [await count('areas'), await count('permissions'), await count('roles'), await count('role_permissions')];
  await seed();
  await seed();
  const after = [await count('areas'), await count('permissions'), await count('roles'), await count('role_permissions')];
  assert.deepEqual(after, before);
});

test('el administrador técnico no recibe acceso a expedientes ni documentos por defecto', async () => {
  const perms = await permissionsOf('ADMIN-TI');
  assert.ok(perms.includes('users.write'));
  assert.ok(!perms.includes('catalog.write'));
  assert.ok(perms.includes('audit.read'));
  const forbidden = perms.filter((p) => p.startsWith('records.') || p.startsWith('documents.') || p.startsWith('modules.'));
  assert.deepEqual(forbidden, []);
});

test('Mesa de Partes registra y deriva, pero no administra usuarios ni catálogo', async () => {
  const perms = await permissionsOf('MESA_PARTES');
  assert.ok(perms.includes('records.create'));
  assert.ok(perms.includes('records.derive'));
  assert.ok(!perms.includes('users.write'));
  assert.ok(!perms.includes('catalog.write'));
});

test('Tesorería valida pagos sin resolver expedientes', async () => {
  const perms = await permissionsOf('ADMINISTRATIVO');
  assert.ok(perms.includes('payments.validate'));
  assert.ok(perms.includes('records.read.area'));
  assert.ok(perms.includes('documents.download'));
  assert.ok(!perms.includes('records.attend'));
  assert.ok(!perms.includes('records.derive'));
  assert.ok(!perms.includes('records.close'));
  assert.ok(!perms.includes('records.create'));
  assert.ok(!perms.includes('users.write'));
  assert.ok(!perms.includes('catalog.write'));
});

test('crea el administrador inicial con hash (no texto plano) y asignado al área SISTEMAS', async () => {
  const result = await seed(ADMIN);
  assert.equal(result.adminCreated, true);
  const [user] = await getPool().query('SELECT * FROM users WHERE username = ?', ['admin']);
  assert.notEqual(user.password_hash, ADMIN.adminPassword);
  assert.match(user.password_hash, /^\$2[aby]\$/);
  assert.equal(await bcrypt.compare(ADMIN.adminPassword, user.password_hash), true);
  assert.equal(user.must_change_password, 1);
  const areas = await getPool().query(
    'SELECT a.code FROM user_areas ua JOIN areas a ON a.id = ua.area_id WHERE ua.user_id = ?',
    [user.id],
  );
  assert.deepEqual(areas.map((a) => a.code), ['SISTEMAS']);
});

test('volver a ejecutar el seed no restablece la contraseña del administrador', async () => {
  const [before] = await getPool().query("SELECT password_hash FROM users WHERE username = 'admin'");
  const result = await seed({ adminUsername: 'admin', adminPassword: 'otra-clave-distinta-99' });
  assert.equal(result.adminCreated, false);
  const [after] = await getPool().query("SELECT password_hash FROM users WHERE username = 'admin'");
  assert.equal(after.password_hash, before.password_hash);
});

test('rechaza contraseñas iniciales cortas', async () => {
  await assert.rejects(seed({ adminUsername: 'otro', adminPassword: 'corta' }), /al menos 8/);
  assert.equal(await count('users'), 1);
});

test('acepta contraseñas iniciales de 8 caracteres', async () => {
  const result = await seed({ adminUsername: 'otro8', adminPassword: '12345678' });
  assert.equal(result.adminCreated, true);
});

test('roles operativos simplificados: 4 roles y operativo con plenos poderes de área', async () => {
  assert.equal(ROLES.length, 4);
  const perms = await permissionsOf('OPERADOR');
  for (const p of ['records.read.area', 'records.attend', 'records.derive', 'records.close', 'modules.area.write', 'catalog.write']) {
    assert.ok(perms.includes(p), `OPERADOR sin ${p}`);
  }
  // Solo Mesa digitaliza: el operativo visualiza pero no adjunta.
  assert.ok(perms.includes('documents.download'));
  assert.ok(!perms.includes('documents.upload'));
  const [old] = await getPool().query("SELECT id FROM roles WHERE code = 'RESPONSABLE_AREA'");
  assert.equal(old, undefined);
});

test('el seed respeta ajustes posteriores: no elimina permisos agregados a un rol', async () => {
  const pool = getPool();
  await pool.query(
    `INSERT INTO role_permissions (role_id, permission_id)
     SELECT r.id, p.id FROM roles r JOIN permissions p ON p.code = 'reports.global' WHERE r.code = 'OPERADOR'`,
  );
  await seed();
  assert.ok((await permissionsOf('OPERADOR')).includes('reports.global'));
});
