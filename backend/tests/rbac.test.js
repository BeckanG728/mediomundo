'use strict';

// Autorización por rol y área + auditoría (Etapa 2).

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
  return result.insertId;
}

async function sessionFor(username, password) {
  const res = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
    body: JSON.stringify({ username, password }),
  });
  assert.equal(res.status, 200);
  const body = await res.json();
  const cookie = res.headers.get('set-cookie').split(';')[0];
  return { cookie, csrf: body.csrfToken, user: body.user };
}

const withAuth = (s, extra = {}) => ({
  Cookie: s.cookie,
  Origin: ORIGIN,
  ...extra,
});

test.before(async () => {
  await resetDatabase();
  await up();
  await seed();
  await createUser({ username: 'admin', password: 'clave-admin-segura-01', roleCode: 'ADMIN-TI', areaCodes: ['SISTEMAS'] });
  await createUser({ username: 'mesa1', password: 'clave-mesa-segura-02', roleCode: 'MESA_PARTES', areaCodes: ['MESA_DE_PARTES'] });
  await createUser({ username: 'oper1', password: 'clave-oper-segura-03', roleCode: 'OPERADOR', areaCodes: ['DESARROLLO_URBANO_RURAL'] });
  server = createApp().listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await closePool();
});

test('un operativo no puede listar usuarios (requiere users.read)', async () => {
  const s = await sessionFor('oper1', 'clave-oper-segura-03');
  const res = await fetch(`${base}/api/users`, { headers: withAuth(s) });
  assert.equal(res.status, 403);
});

test('Mesa de Partes no puede crear usuarios (requiere users.write)', async () => {
  const s = await sessionFor('mesa1', 'clave-mesa-segura-02');
  const res = await fetch(`${base}/api/users`, {
    method: 'POST',
    headers: withAuth(s, { 'Content-Type': 'application/json', 'X-CSRF-Token': s.csrf }),
    body: JSON.stringify({
      username: 'intruso1', fullName: 'Intruso', roleCode: 'OPERADOR',
      areaCodes: ['DESARROLLO_URBANO_RURAL'], password: 'clave-intruso-09-xx',
    }),
  });
  assert.equal(res.status, 403);
});

test('el administrador crea, consulta, actualiza áreas y restablece la contraseña', async () => {
  const s = await sessionFor('admin', 'clave-admin-segura-01');
  const created = await fetch(`${base}/api/users`, {
    method: 'POST',
    headers: withAuth(s, { 'Content-Type': 'application/json', 'X-CSRF-Token': s.csrf }),
    body: JSON.stringify({
      username: 'oper2', fullName: 'Operativo Dos', roleCode: 'OPERADOR',
      areaCodes: ['DESARROLLO_URBANO_RURAL'], password: 'clave-oper-dos-10-xx',
    }),
  });
  assert.equal(created.status, 201);
  const { user } = await created.json();
  assert.deepEqual(user.areaCodes, ['DESARROLLO_URBANO_RURAL']);

  // Duplicado exacto y con distintas mayúsculas se rechaza con 409.
  for (const dup of ['oper2', 'OPER2']) {
    const res = await fetch(`${base}/api/users`, {
      method: 'POST',
      headers: withAuth(s, { 'Content-Type': 'application/json', 'X-CSRF-Token': s.csrf }),
      body: JSON.stringify({
        username: dup, fullName: 'Duplicado', roleCode: 'OPERADOR',
        areaCodes: ['DESARROLLO_URBANO_RURAL'], password: 'clave-duplicada-11-x',
      }),
    });
    assert.equal(res.status, 409);
  }

  const listed = await fetch(`${base}/api/users?search=oper2`, { headers: withAuth(s) });
  assert.equal(listed.status, 200);
  assert.equal((await listed.json()).total, 1);

  // Áreas inexistentes se rechazan.
  const badAreas = await fetch(`${base}/api/users/${user.id}/areas`, {
    method: 'PUT',
    headers: withAuth(s, { 'Content-Type': 'application/json', 'X-CSRF-Token': s.csrf }),
    body: JSON.stringify({ areaCodes: ['NO_EXISTE'] }),
  });
  assert.equal(badAreas.status, 400);

  // El restablecimiento genera una temporal segura y obliga al cambio en el próximo uso.
  const reset = await fetch(`${base}/api/users/${user.id}/reset-password`, {
    method: 'POST',
    headers: withAuth(s, { 'Content-Type': 'application/json', 'X-CSRF-Token': s.csrf }),
    body: JSON.stringify({}),
  });
  assert.equal(reset.status, 200);
  const { temporaryPassword } = await reset.json();
  assert.ok(typeof temporaryPassword === 'string' && temporaryPassword.length >= 8);

  const loginRes = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
    body: JSON.stringify({ username: 'oper2', password: temporaryPassword }),
  });
  assert.equal(loginRes.status, 200);
  assert.equal((await loginRes.json()).user.mustChangePassword, true);
});

test('crear un usuario sin áreas no revienta (queda sin áreas asignadas)', async () => {
  const s = await sessionFor('admin', 'clave-admin-segura-01');
  const res = await fetch(`${base}/api/users`, {
    method: 'POST',
    headers: withAuth(s, { 'Content-Type': 'application/json', 'X-CSRF-Token': s.csrf }),
    body: JSON.stringify({
      username: 'sinareas', fullName: 'Sin Áreas', roleCode: 'OPERADOR',
      password: 'clave-sinareas-13-x',
    }),
  });
  assert.equal(res.status, 201);
  assert.deepEqual((await res.json()).user.areaCodes, []);
});

test('la matriz rol-área rechaza asignaciones inválidas', async () => {
  const s = await sessionFor('admin', 'clave-admin-segura-01');
  async function attempt(roleCode, areaCodes) {
    return fetch(`${base}/api/users`, {
      method: 'POST',
      headers: withAuth(s, { 'Content-Type': 'application/json', 'X-CSRF-Token': s.csrf }),
      body: JSON.stringify({
        username: 'ux' + roleCode + (areaCodes[0] || 'none'), fullName: 'Prueba Matriz',
        roleCode, areaCodes, password: 'clave-matriz-14-xx',
      }),
    });
  }
  // Casos inválidos: 400.
  assert.equal((await attempt('ADMIN-TI', ['DESARROLLO_URBANO_RURAL'])).status, 400);
  assert.equal((await attempt('MESA_PARTES', ['SEGURIDAD_CIUDADANA'])).status, 400);
  assert.equal((await attempt('MESA_PARTES', ['SECRETARIA'])).status, 400);
  assert.equal((await attempt('OPERADOR', ['SECRETARIA'])).status, 400);
  assert.equal((await attempt('OPERADOR', ['TESORERIA'])).status, 400);
  assert.equal((await attempt('ADMINISTRATIVO', ['DESARROLLO_URBANO_RURAL'])).status, 400);
  assert.equal((await attempt('ADMINISTRATIVO', ['SECRETARIA'])).status, 400);
  assert.equal((await attempt('NO_EXISTE', ['DESARROLLO_URBANO_RURAL'])).status, 400);
  // Casos válidos: 201.
  assert.equal((await attempt('ADMIN-TI', ['SISTEMAS'])).status, 201);
  assert.equal((await attempt('MESA_PARTES', ['MESA_DE_PARTES'])).status, 201);
  assert.equal((await attempt('OPERADOR', ['REGISTRO_CIVIL'])).status, 201);
  assert.equal((await attempt('OPERADOR', ['ALCALDIA'])).status, 201);
  assert.equal((await attempt('ADMINISTRATIVO', ['TESORERIA'])).status, 201);
  assert.equal((await attempt('ADMINISTRATIVO', ['CONTABILIDAD'])).status, 201);
  assert.equal((await attempt('ADMINISTRATIVO', ['LOGISTICA'])).status, 201);
  assert.equal((await attempt('ADMINISTRATIVO', ['RECURSOS_HUMANOS'])).status, 201);

  // Cambiar de rol con áreas incompatibles se rechaza.
  const created = await (
    await attempt('OPERADOR', ['DESARROLLO_URBANO_RURAL'])
  ).json();
  const switchRole = await fetch(`${base}/api/users/${created.user.id}`, {
    method: 'PATCH',
    headers: withAuth(s, { 'Content-Type': 'application/json', 'X-CSRF-Token': s.csrf }),
    body: JSON.stringify({ roleCode: 'MESA_PARTES' }),
  });
  assert.equal(switchRole.status, 400);
});

test('crear usuario con o sin cambio obligatorio de contraseña', async () => {
  const s = await sessionFor('admin', 'clave-admin-segura-01');
  async function create(username, body) {
    const res = await fetch(`${base}/api/users`, {
      method: 'POST',
      headers: withAuth(s, { 'Content-Type': 'application/json', 'X-CSRF-Token': s.csrf }),
      body: JSON.stringify({
        username, fullName: 'Cambio Opcional', roleCode: 'OPERADOR',
        areaCodes: ['DESARROLLO_URBANO_RURAL'], password: 'clave-opcional-15-x', ...body,
      }),
    });
    assert.equal(res.status, 201);
    return (await res.json()).user;
  }
  assert.equal((await create('concambio', {})).mustChangePassword, true);
  assert.equal((await create('sincambio', { mustChangePassword: false })).mustChangePassword, false);
});

test('nadie puede desactivar su propia cuenta', async () => {
  const s = await sessionFor('admin', 'clave-admin-segura-01');
  const me = await (await fetch(`${base}/api/auth/me`, { headers: withAuth(s) })).json();
  const res = await fetch(`${base}/api/users/${me.user.id}`, {
    method: 'PATCH',
    headers: withAuth(s, { 'Content-Type': 'application/json', 'X-CSRF-Token': s.csrf }),
    body: JSON.stringify({ isActive: false }),
  });
  assert.equal(res.status, 400);
});

test('roles y áreas se consultan con sus permisos; la auditoría exige audit.read', async () => {
  const admin = await sessionFor('admin', 'clave-admin-segura-01');
  const oper = await sessionFor('oper1', 'clave-oper-segura-03');

  const roles = await fetch(`${base}/api/roles`, { headers: withAuth(admin) });
  assert.equal(roles.status, 200);
  const rolesBody = await roles.json();
  assert.ok(rolesBody.roles.length >= 4);
  assert.deepEqual(rolesBody.roles.map((r) => r.code).sort(), ['ADMIN-TI', 'ADMINISTRATIVO', 'MESA_PARTES', 'OPERADOR']);
  assert.ok(rolesBody.permissions.length > 20);
  assert.ok(rolesBody.permissions.every((p) => p.code && p.description));

  const areas = await fetch(`${base}/api/areas`, { headers: withAuth(admin) });
  assert.equal(areas.status, 200);
  assert.ok((await areas.json()).areas.length >= 7);

  const denied = await fetch(`${base}/api/audit`, { headers: withAuth(oper) });
  assert.equal(denied.status, 403);

  const auditRes = await fetch(`${base}/api/audit?action=auth.login`, { headers: withAuth(admin) });
  assert.equal(auditRes.status, 200);
  const auditBody = await auditRes.json();
  assert.ok(auditBody.total >= 1);
  assert.ok(auditBody.items[0].action);
});
