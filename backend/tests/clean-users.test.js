'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { resetDatabase } = require('./helpers/db');
const { up } = require('../src/database/migrate');
const { getPool, closePool } = require('../src/database/pool');
const { seed } = require('../seeds');
const { cleanUsers } = require('../scripts/clean-users');
const { seedDemoUsers, demoUsers } = require('../seeds/demo-users');

async function insertUser(username, roleCode) {
  await getPool().query(
    `INSERT INTO users (username, password_hash, full_name, role_id)
     VALUES (?, 'x', ?, (SELECT id FROM roles WHERE code = ?))`,
    [username, username, roleCode],
  );
}

async function usernames() {
  const rows = await getPool().query('SELECT username FROM users ORDER BY username');
  return rows.map((r) => r.username);
}

test.before(async () => {
  await resetDatabase();
  await up();
  await seed();
});

test.after(async () => {
  await closePool();
});

test('elimina todos los usuarios, incluido el administrador', async () => {
  await insertUser('admin', 'ADMIN-TI');
  await insertUser('usuario_real', 'OPERADOR');
  assert.equal((await usernames()).length, 2);
  const result = await cleanUsers();
  assert.equal(result.deleted, 2);
  assert.deepEqual(await usernames(), []);
});

test('seed:demo inserta los usuarios después de la limpieza', async () => {
  const result = await seedDemoUsers();
  assert.equal(result.created, demoUsers().length);
  assert.deepEqual(
    await usernames(),
    demoUsers().map((u) => u.username).sort(),
  );
});
