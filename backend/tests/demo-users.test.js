'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const { resetDatabase } = require('./helpers/db');
const { up } = require('../src/database/migrate');
const { getPool, closePool } = require('../src/database/pool');
const { seed } = require('../seeds');
const { seedDemoUsers, demoUsers, DEFAULT_DEMO_PASSWORD, ACTIVE_AREA_CODES } = require('../seeds/demo-users');

const EXPECTED_USERS = ACTIVE_AREA_CODES.size;

async function userByUsername(username) {
  const [row] = await getPool().query('SELECT * FROM users WHERE username = ?', [username]);
  return row;
}

async function roleOf(username) {
  const rows = await getPool().query(
    'SELECT r.code FROM users u JOIN roles r ON r.id = u.role_id WHERE u.username = ?',
    [username],
  );
  return rows.map((r) => r.code);
}

async function areasOf(username) {
  const rows = await getPool().query(
    `SELECT a.code FROM users u
      JOIN user_areas ua ON ua.user_id = u.id
      JOIN areas a ON a.id = ua.area_id
      WHERE u.username = ? ORDER BY a.code`,
    [username],
  );
  return rows.map((r) => r.code);
}

test.before(async () => {
  await resetDatabase();
  await up();
  await seed();
  const result = await seedDemoUsers();
  assert.equal(result.created, EXPECTED_USERS);
  assert.equal(result.skipped, 0);
});

test.after(async () => {
  await closePool();
});

test('crea un usuario solo por área con página operativa', async () => {
  const [count] = await getPool().query('SELECT COUNT(*) AS n FROM users');
  assert.equal(Number(count.n), EXPECTED_USERS);
  for (const username of ['sistemas', 'gerencia', 'secretaria', 'imagen', 'administracion', 'contabilidad', 'logistica', 'rrhh', 'servicio']) {
    assert.equal(await userByUsername(username), undefined, `${username} no debe existir (área sin página)`);
  }
  for (const demo of demoUsers()) {
    const user = await userByUsername(demo.username);
    assert.ok(user, `falta el usuario ${demo.username}`);
    assert.deepEqual(await areasOf(demo.username), [demo.areaCode]);
  }
});

test('los demo no requieren cambiar contraseña y guardan un hash bcrypt', async () => {
  for (const demo of demoUsers()) {
    const user = await userByUsername(demo.username);
    assert.equal(user.must_change_password, 0, `${demo.username} exige cambio de clave`);
    assert.match(user.password_hash, /^\$2[aby]\$/);
    assert.equal(await bcrypt.compare(DEFAULT_DEMO_PASSWORD, user.password_hash), true);
  }
});

test('asigna el rol según el área y nunca ADMIN-TI', async () => {
  assert.deepEqual(await roleOf('tesoreria'), ['ADMINISTRATIVO']);
  assert.deepEqual(await roleOf('mesa'), ['MESA_PARTES']);
  assert.deepEqual(await roleOf('registro'), ['OPERADOR']);
  assert.deepEqual(await roleOf('rentas'), ['OPERADOR']);
  assert.deepEqual(await roleOf('alcaldia'), ['OPERADOR']);
  const [row] = await getPool().query(
    "SELECT COUNT(*) AS n FROM users u JOIN roles r ON r.id = u.role_id WHERE r.code = 'ADMIN-TI'",
  );
  assert.equal(Number(row.n), 0);
  const [mesaCount] = await getPool().query(
    "SELECT COUNT(*) AS n FROM users u JOIN roles r ON r.id = u.role_id WHERE r.code = 'MESA_PARTES'",
  );
  assert.equal(Number(mesaCount.n), 1, 'MESA_PARTES solo debe tener al usuario mesa');
});

test('los nombres de usuario son cortos (una palabra, sin guiones bajos)', () => {
  for (const demo of demoUsers()) {
    assert.ok(!demo.username.includes('_'), `${demo.username} contiene "_"`);
    assert.ok(demo.username.length <= 15, `${demo.username} es demasiado largo`);
  }
  assert.ok(demoUsers().some((u) => u.username === 'dhumano'));
});

test('es idempotente y no restablece contraseñas existentes', async () => {
  const before = await userByUsername('alcaldia');
  const result = await seedDemoUsers({ password: 'otra-clave-demo-99' });
  assert.equal(result.created, 0);
  assert.equal(result.skipped, EXPECTED_USERS);
  const after = await userByUsername('alcaldia');
  assert.equal(after.password_hash, before.password_hash);
});

test('rechaza contraseñas demo cortas', async () => {
  await assert.rejects(seedDemoUsers({ password: 'corta' }), /al menos 8/);
});

test('repara el rol de un demo ya creado sin cambiar su contraseña', async () => {
  const pool = getPool();
  const [mesa] = await pool.query("SELECT id FROM roles WHERE code = 'MESA_PARTES'");
  const [operador] = await pool.query("SELECT id FROM roles WHERE code = 'OPERADOR'");
  await pool.query('UPDATE users SET role_id = ? WHERE username = ?', [mesa.id, 'registro']);
  const before = await userByUsername('registro');
  const result = await seedDemoUsers();
  const after = await userByUsername('registro');
  assert.equal(result.repaired, 1);
  assert.equal(after.role_id, operador.id);
  assert.equal(after.password_hash, before.password_hash);
});
