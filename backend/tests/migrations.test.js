'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { resetDatabase } = require('./helpers/db');
const { up, status, listMigrations } = require('../src/database/migrate');
const { getPool, closePool } = require('../src/database/pool');

const EXPECTED_TABLES = [
  'areas', 'roles', 'permissions', 'role_permissions', 'users', 'user_areas', 'audit_log', 'schema_migrations',
];

test.before(async () => {
  await resetDatabase();
});
test.after(async () => {
  await closePool();
});

test('aplica todas las migraciones pendientes', async () => {
  const applied = await up();
  assert.deepEqual(applied, listMigrations().map((m) => m.name));
  const s = await status();
  assert.equal(s.pending.length, 0);
});

test('volver a migrar no aplica nada (idempotencia)', async () => {
  assert.deepEqual(await up(), []);
});

test('se crean las tablas esperadas', async () => {
  const rows = await getPool().query(
    'SELECT table_name AS t FROM information_schema.tables WHERE table_schema = DATABASE()',
  );
  const tables = rows.map((r) => r.t);
  for (const t of EXPECTED_TABLES) assert.ok(tables.includes(t), `falta la tabla ${t}`);
});

test('las tablas de módulos retirados ya no existen', async () => {
  const rows = await getPool().query(
    'SELECT table_name AS t FROM information_schema.tables WHERE table_schema = DATABASE()',
  );
  const tables = rows.map((r) => r.t);
  for (const t of [
    'rent_records', 'technical_activities', 'community_organizations', 'community_activities',
    'alcaldia_decisions', 'institutional_documents', 'archive_references',
  ]) {
    assert.ok(!tables.includes(t), `tabla retirada aún presente: ${t}`);
  }
  assert.ok(tables.includes('treasury_operations'), 'treasury_operations debe conservarse (ingresos automáticos)');
  assert.ok(tables.includes('record_payment_validations'), 'record_payment_validations debe conservarse');
});

test('la unicidad de roles.code la garantiza la base de datos', async () => {
  const pool = getPool();
  await pool.query("INSERT INTO roles (code, name) VALUES ('X_ROLE', 'Rol X')");
  await assert.rejects(pool.query("INSERT INTO roles (code, name) VALUES ('X_ROLE', 'Otro')"), { code: 'ER_DUP_ENTRY' });
});

test('las claves foráneas se aplican (usuario con rol inexistente)', async () => {
  await assert.rejects(
    getPool().query("INSERT INTO users (username, password_hash, full_name, role_id) VALUES ('u1', 'x', 'U Uno', 999999)"),
    { code: 'ER_NO_REFERENCED_ROW_2' },
  );
});

test('la unicidad de username ignora mayúsculas/minúsculas', async () => {
  const pool = getPool();
  const [role] = await pool.query("SELECT id FROM roles WHERE code = 'X_ROLE'");
  await pool.query("INSERT INTO users (username, password_hash, full_name, role_id) VALUES ('Ana', 'x', 'Ana', ?)", [role.id]);
  await assert.rejects(
    pool.query("INSERT INTO users (username, password_hash, full_name, role_id) VALUES ('ana', 'x', 'Ana 2', ?)", [role.id]),
    { code: 'ER_DUP_ENTRY' },
  );
});

test('detecta migraciones ya aplicadas que fueron modificadas', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mig-'));
  try {
    for (const m of listMigrations()) {
      fs.writeFileSync(path.join(tmp, m.name), `${m.sql}\n-- alterada\n`);
    }
    await assert.rejects(up({ dir: tmp }), /fue modificada/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('el cambio de saltos de línea (CRLF/LF) no cuenta como modificación', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mig-'));
  try {
    for (const m of listMigrations()) {
      fs.writeFileSync(path.join(tmp, m.name), m.sql.replace(/\r\n/g, '\n').replace(/\n/g, '\r\n'));
    }
    assert.deepEqual(await up({ dir: tmp }), []);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
