'use strict';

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

function cookieFrom(res) {
  const setCookie = res.headers.get('set-cookie');
  assert.ok(setCookie, 'se esperaba Set-Cookie');
  return setCookie.split(';')[0];
}

async function createUser({ username, password, roleCode, areaCodes = [], mustChange = false, isActive = true }) {
  const pool = getPool();
  const hash = await bcrypt.hash(password, 4);
  const [role] = await pool.query('SELECT id FROM roles WHERE code = ?', [roleCode]);
  assert.ok(role, `rol inexistente ${roleCode}`);
  const result = await pool.query(
    `INSERT INTO users (username, password_hash, full_name, role_id, is_active, must_change_password)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [username, hash, `Nombre ${username}`, role.id, isActive ? 1 : 0, mustChange ? 1 : 0],
  );
  for (const code of areaCodes) {
    await pool.query(
      'INSERT INTO user_areas (user_id, area_id) SELECT ?, id FROM areas WHERE code = ?',
      [result.insertId, code],
    );
  }
  return result.insertId;
}

async function login(username, password, { origin = ORIGIN } = {}) {
  const res = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: origin },
    body: JSON.stringify({ username, password }),
  });
  return res;
}

test.before(async () => {
  await resetDatabase();
  await up();
  await seed();
  await createUser({ username: 'admin', password: 'clave-admin-segura-01', roleCode: 'ADMIN-TI', areaCodes: ['SISTEMAS'] });
  await createUser({ username: 'mesa1', password: 'clave-mesa-segura-02', roleCode: 'MESA_PARTES', areaCodes: ['MESA_DE_PARTES'] });
  await createUser({ username: 'oper1', password: 'clave-oper-segura-03', roleCode: 'OPERADOR', areaCodes: ['DESARROLLO_URBANO_RURAL'] });
  await createUser({ username: 'bloqueo', password: 'clave-bloqueo-04-xx', roleCode: 'OPERADOR', areaCodes: ['DESARROLLO_URBANO_RURAL'] });
  await createUser({ username: 'temporal', password: 'clave-temporal-05-xx', roleCode: 'OPERADOR', areaCodes: ['DESARROLLO_URBANO_RURAL'], mustChange: true });
  server = createApp().listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await closePool();
});

test('login correcto devuelve usuario, csrf y cookie HttpOnly', async () => {
  const res = await login('admin', 'clave-admin-segura-01');
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.user.username, 'admin');
  assert.equal(typeof body.csrfToken, 'string');
  const setCookie = res.headers.get('set-cookie');
  assert.match(setCookie, /municipal_session=/);
  assert.match(setCookie, /HttpOnly/i);
  assert.match(setCookie, /SameSite=Lax/i);
});

test('login con contraseña incorrecta responde 401 genérico', async () => {
  const res = await login('admin', 'incorrecta-xxxxx');
  assert.equal(res.status, 401);
  assert.equal((await res.json()).error.code, 'UNAUTHENTICATED');
});

test('origen no permitido en login responde 403', async () => {
  const res = await login('admin', 'clave-admin-segura-01', { origin: 'http://malicioso.example' });
  assert.equal(res.status, 403);
  assert.equal((await res.json()).error.code, 'ORIGIN_NOT_ALLOWED');
});

test('la cuenta se bloquea tras 5 intentos fallidos (respuesta externa genérica)', async () => {
  for (let i = 0; i < 4; i++) {
    const res = await login('bloqueo', 'mala-clave-1');
    assert.equal(res.status, 401);
  }
  // El bloqueo no se revela: la respuesta es indistinguible de credenciales inválidas.
  const fifth = await login('bloqueo', 'mala-clave-1');
  assert.equal(fifth.status, 401);
  assert.equal((await fifth.json()).error.code, 'UNAUTHENTICATED');
  // Aun con la clave correcta sigue bloqueada (mismo mensaje genérico).
  const good = await login('bloqueo', 'clave-bloqueo-04-xx');
  assert.equal(good.status, 401);
});

test('GET /me sin sesión responde 401', async () => {
  const res = await fetch(`${base}/api/auth/me`);
  assert.equal(res.status, 401);
});

test('el cambio de contraseña obligatorio bloquea otras rutas hasta cumplirlo', async () => {
  const res = await login('temporal', 'clave-temporal-05-xx');
  assert.equal(res.status, 200);
  const { csrfToken } = await res.json();
  const cookie = cookieFrom(res);
  const blocked = await fetch(`${base}/api/users`, { headers: { Cookie: cookie } });
  assert.equal(blocked.status, 403);
  assert.equal((await blocked.json()).error.code, 'PASSWORD_CHANGE_REQUIRED');
  // Sin CSRF no se puede cambiar la contraseña.
  const noCsrf = await fetch(`${base}/api/auth/password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie, Origin: ORIGIN },
    body: JSON.stringify({ currentPassword: 'clave-temporal-05-xx', newPassword: 'nueva-clave-segura-06' }),
  });
  assert.equal(noCsrf.status, 403);
  const change = await fetch(`${base}/api/auth/password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie, 'X-CSRF-Token': csrfToken, Origin: ORIGIN },
    body: JSON.stringify({ currentPassword: 'clave-temporal-05-xx', newPassword: 'nueva-clave-segura-06' }),
  });
  assert.equal(change.status, 200);
  // La contraseña actual incorrecta se rechaza.
  const wrong = await fetch(`${base}/api/auth/password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie, 'X-CSRF-Token': csrfToken, Origin: ORIGIN },
    body: JSON.stringify({ currentPassword: 'otra', newPassword: 'nueva-clave-segura-07' }),
  });
  assert.equal(wrong.status, 401);
});

test('logout invalida la sesión y limpia la cookie', async () => {
  const res = await login('mesa1', 'clave-mesa-segura-02');
  const { csrfToken } = await res.json();
  const cookie = cookieFrom(res);
  const out = await fetch(`${base}/api/auth/logout`, {
    method: 'POST',
    headers: { Cookie: cookie, 'X-CSRF-Token': csrfToken, Origin: ORIGIN },
  });
  assert.equal(out.status, 200);
  assert.match(out.headers.get('set-cookie'), /municipal_session=;/);
  const me = await fetch(`${base}/api/auth/me`, { headers: { Cookie: cookie } });
  assert.equal(me.status, 401);
});

test('las escrituras sin token CSRF se rechazan', async () => {
  const res = await login('admin', 'clave-admin-segura-01');
  const cookie = cookieFrom(res);
  const attempt = await fetch(`${base}/api/users`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie, Origin: ORIGIN },
    body: JSON.stringify({
      username: 'nuevo1', fullName: 'Nuevo Uno', roleCode: 'OPERADOR',
      areaCodes: ['DESARROLLO_URBANO_RURAL'], password: 'clave-nueva-segura-08',
    }),
  });
  assert.equal(attempt.status, 403);
  assert.equal((await attempt.json()).error.code, 'CSRF_INVALID');
});
