'use strict';

const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const config = require('../../config');
const { getPool, withTransaction } = require('../../database/pool');
const { sha256Hex } = require('../../middlewares/auth');
const { audit, requestMeta } = require('../../utils/audit');
const { unauthorized, forbidden, badRequest, rateLimited } = require('../../utils/errors');

const GENERIC_CREDENTIALS_MESSAGE = 'Usuario o contraseña inválidos';

// Límite por IP contra fuerza bruta distribuida (el bloqueo por cuenta no
// basta y además permite bloquear cuentas ajenas). En memoria: 60 intentos
// por minuto y por IP; suficiente para 10–14 trabajadores, sin dependencias.
const LOGIN_IP_WINDOW_MS = 60_000;
const LOGIN_IP_MAX_ATTEMPTS = 60;
const loginAttemptsByIp = new Map();

function checkLoginRateLimit(ip) {
  const now = Date.now();
  const entry = loginAttemptsByIp.get(ip);
  if (!entry || now >= entry.resetAt) {
    loginAttemptsByIp.set(ip, { count: 1, resetAt: now + LOGIN_IP_WINDOW_MS });
    if (loginAttemptsByIp.size > 1000) {
      for (const [key, value] of loginAttemptsByIp) {
        if (now >= value.resetAt) loginAttemptsByIp.delete(key);
      }
    }
    return;
  }
  entry.count += 1;
  if (entry.count > LOGIN_IP_MAX_ATTEMPTS) throw rateLimited();
}

function randomToken() {
  return crypto.randomBytes(32).toString('hex');
}

async function loadPrincipal(userId) {
  const pool = getPool();
  const [user] = await pool.query(
    `SELECT u.id, u.username, u.full_name, u.email, u.is_active, u.must_change_password,
            r.code AS role_code, r.name AS role_name
     FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = ?`,
    [userId],
  );
  if (!user) return null;
  const permRows = await pool.query(
    `SELECT p.code FROM users u
      JOIN role_permissions rp ON rp.role_id = u.role_id
      JOIN permissions p ON p.id = rp.permission_id
     WHERE u.id = ? ORDER BY p.code`,
    [userId],
  );
  const areaRows = await pool.query(
    `SELECT a.id, a.code, a.name FROM user_areas ua JOIN areas a ON a.id = ua.area_id WHERE ua.user_id = ? ORDER BY a.code`,
    [userId],
  );
  return {
    id: user.id,
    username: user.username,
    fullName: user.full_name,
    email: user.email,
    isActive: user.is_active === 1,
    mustChangePassword: user.must_change_password === 1,
    role: { code: user.role_code, name: user.role_name },
    permissions: permRows.map((r) => r.code),
    areas: areaRows,
  };
}

async function login({ username, password, req }) {
  const { ip, userAgent } = requestMeta(req);
  checkLoginRateLimit(ip || 'unknown');
  const pool = getPool();
  const [user] = await pool.query('SELECT * FROM users WHERE username = ?', [username.trim()]);
  // Respuesta externa siempre genérica: no revela si el usuario existe, está
  // inactivo o bloqueado. El detalle queda en la auditoría interna protegida.
  if (!user) {
    await audit(pool, { action: 'auth.login.failed', entityType: 'user', ip, userAgent, details: { username } });
    throw unauthorized(GENERIC_CREDENTIALS_MESSAGE);
  }
  if (!user.is_active) {
    await audit(pool, {
      userId: user.id, username: user.username, action: 'auth.login.denied_inactive',
      entityType: 'user', entityId: user.id, ip, userAgent,
    });
    throw unauthorized(GENERIC_CREDENTIALS_MESSAGE);
  }
  if (user.locked_until && new Date(user.locked_until).getTime() > Date.now()) {
    await audit(pool, {
      userId: user.id, username: user.username, action: 'auth.login.denied_locked',
      entityType: 'user', entityId: user.id, ip, userAgent,
    });
    throw unauthorized(GENERIC_CREDENTIALS_MESSAGE);
  }
  const ok = await bcrypt.compare(password, user.password_hash);
  if (!ok) {
    const attempts = (user.failed_login_attempts || 0) + 1;
    if (attempts >= config.login.maxAttempts) {
      await pool.query(
        'UPDATE users SET failed_login_attempts = ?, locked_until = DATE_ADD(CURRENT_TIMESTAMP(3), INTERVAL ? MINUTE) WHERE id = ?',
        [attempts, config.login.lockMinutes, user.id],
      );
      await audit(pool, {
        userId: user.id, username: user.username, action: 'auth.login.locked',
        entityType: 'user', entityId: user.id, ip, userAgent, details: { attempts },
      });
      throw unauthorized(GENERIC_CREDENTIALS_MESSAGE);
    }
    await pool.query('UPDATE users SET failed_login_attempts = ? WHERE id = ?', [attempts, user.id]);
    await audit(pool, {
      userId: user.id, username: user.username, action: 'auth.login.failed',
      entityType: 'user', entityId: user.id, ip, userAgent,
    });
    throw unauthorized(GENERIC_CREDENTIALS_MESSAGE);
  }

  const token = randomToken();
  const id = sha256Hex(token);
  const csrfToken = randomToken();
  const principal = await withTransaction(async (conn) => {
    await conn.execute(
      `UPDATE users SET failed_login_attempts = 0, locked_until = NULL, last_login_at = CURRENT_TIMESTAMP(3) WHERE id = ?`,
      [user.id],
    );
    await conn.execute(
      `INSERT INTO sessions (id, user_id, csrf_token, ip_address, user_agent, expires_at)
       VALUES (?, ?, ?, ?, ?, DATE_ADD(CURRENT_TIMESTAMP(3), INTERVAL ? HOUR))`,
      [id, user.id, csrfToken, ip, userAgent ? String(userAgent).slice(0, 255) : null, config.session.absoluteHours],
    );
    await audit(conn, {
      userId: user.id, username: user.username, action: 'auth.login',
      entityType: 'user', entityId: user.id, ip, userAgent,
    });
    return loadPrincipal(user.id);
  });
  return { token, csrfToken, principal };
}

async function logout({ sessionIdHash, req }) {
  const pool = getPool();
  if (req.auth) {
    await pool.query('DELETE FROM sessions WHERE id = ?', [sessionIdHash]);
    const { ip, userAgent } = requestMeta(req);
    await audit(pool, {
      userId: req.auth.userId, username: req.auth.username, action: 'auth.logout',
      entityType: 'user', entityId: req.auth.userId, ip, userAgent,
    });
  }
}

async function changePassword({ userId, sessionIdHash, currentPassword, newPassword, req }) {
  if (!newPassword || newPassword.length < 8) {
    throw badRequest('La nueva contraseña debe tener al menos 8 caracteres');
  }
  const { ip, userAgent } = requestMeta(req);
  return withTransaction(async (conn) => {
    const [user] = await conn.execute('SELECT id, username, password_hash FROM users WHERE id = ?', [userId]);
    if (!user) throw unauthorized(GENERIC_CREDENTIALS_MESSAGE);
    const ok = await bcrypt.compare(currentPassword, user.password_hash);
    if (!ok) throw unauthorized('La contraseña actual no es correcta');
    const hash = await bcrypt.hash(newPassword, config.bcryptCost);
    await conn.execute('UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?', [hash, userId]);
    // Se cierran las demás sesiones del usuario; la actual continúa.
    await conn.execute('DELETE FROM sessions WHERE user_id = ? AND id != ?', [userId, sessionIdHash]);
    await audit(conn, {
      userId, username: user.username, action: 'auth.password.changed',
      entityType: 'user', entityId: userId, ip, userAgent,
    });
  });
}

module.exports = { login, logout, changePassword, loadPrincipal };
