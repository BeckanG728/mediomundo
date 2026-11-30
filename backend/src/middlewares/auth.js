'use strict';

const crypto = require('crypto');
const config = require('../config');
const { getPool } = require('../database/pool');
const { parseCookies } = require('../utils/cookies');
const { unauthorized, forbidden } = require('../utils/errors');

const SESSION_COOKIE_NAME = 'municipal_session';

function sha256Hex(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

/**
 * Carga la sesión desde la cookie HttpOnly. No rechaza la solicitud:
 * si no hay sesión válida, deja `req.auth = null` y los middlewares
 * de autorización responden 401.
 */
async function loadAuth(req, res, next) {
  try {
    const cookies = parseCookies(req);
    const token = cookies[SESSION_COOKIE_NAME];
    if (!token || typeof token !== 'string' || token.length < 32 || token.length > 256) {
      req.auth = null;
      return next();
    }
    const id = sha256Hex(token);
    const pool = getPool();
    const [session] = await pool.query(
      `SELECT s.id, s.user_id, s.csrf_token, s.created_at, s.last_seen_at, s.expires_at,
              (s.expires_at > CURRENT_TIMESTAMP(3)) AS valid_absolute,
              (s.last_seen_at > DATE_SUB(CURRENT_TIMESTAMP(3), INTERVAL ? MINUTE)) AS valid_idle,
              u.username, u.full_name, u.email, u.role_id, u.is_active, u.must_change_password,
              r.code AS role_code, r.name AS role_name
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       JOIN roles r ON r.id = u.role_id
       WHERE s.id = ?`,
      [config.session.idleMinutes, id],
    );
    if (!session || !session.is_active) {
      if (session) await pool.query('DELETE FROM sessions WHERE id = ?', [id]);
      req.auth = null;
      return next();
    }
    // Expiración absoluta y por inactividad calculadas por el motor SQL: la misma
    // referencia (CURRENT_TIMESTAMP) se usa al crear y actualizar la sesión, así
    // que funciona igual en MariaDB y MySQL sin depender de la zona horaria de Node.
    if (Number(session.valid_absolute) !== 1 || Number(session.valid_idle) !== 1) {
      await pool.query('DELETE FROM sessions WHERE id = ?', [id]);
      req.auth = null;
      return next();
    }
    const permRows = await pool.query(
      `SELECT p.code FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id WHERE rp.role_id = ?`,
      [session.role_id],
    );
    const areaRows = await pool.query(
      `SELECT a.id, a.code FROM user_areas ua JOIN areas a ON a.id = ua.area_id WHERE ua.user_id = ?`,
      [session.user_id],
    );
    // Deslizante por inactividad: se actualiza la última actividad; la expiración absoluta no cambia.
    await pool.query('UPDATE sessions SET last_seen_at = CURRENT_TIMESTAMP(3) WHERE id = ?', [id]);
    req.auth = {
      sessionIdHash: id,
      userId: session.user_id,
      username: session.username,
      fullName: session.full_name,
      email: session.email,
      roleCode: session.role_code,
      roleName: session.role_name,
      permissions: permRows.map((r) => r.code),
      areaIds: areaRows.map((r) => r.id),
      areaCodes: areaRows.map((r) => r.code),
      csrfToken: session.csrf_token,
      mustChangePassword: session.must_change_password === 1,
    };
    return next();
  } catch (err) {
    return next(err);
  }
}

// Rutas permitidas mientras la contraseña está marcada como obligatoria.
// Se compara contra la URL original (/api/...) porque req.path varía según el punto de montaje.
function isPasswordChangeAllowed(req) {
  const pathname = (req.originalUrl || '').split('?')[0];
  if (req.method === 'GET' && pathname === '/api/auth/me') return true;
  if (req.method === 'POST' && (pathname === '/api/auth/password' || pathname === '/api/auth/logout')) return true;
  return false;
}

function requireAuth(req, res, next) {
  if (!req.auth) return next(unauthorized());
  if (req.auth.mustChangePassword && !isPasswordChangeAllowed(req)) {
    return next(forbidden('Debe cambiar su contraseña antes de continuar', 'PASSWORD_CHANGE_REQUIRED'));
  }
  return next();
}

/** Exige un permiso concreto (además de la sesión y el cambio de contraseña). */
function requirePermission(permission) {
  return (req, res, next) => {
    if (!req.auth) return next(unauthorized());
    if (req.auth.mustChangePassword && !isPasswordChangeAllowed(req)) {
      return next(forbidden('Debe cambiar su contraseña antes de continuar', 'PASSWORD_CHANGE_REQUIRED'));
    }
    if (!req.auth.permissions.includes(permission)) {
      return next(forbidden('No tiene permisos para esta operación'));
    }
    return next();
  };
}

module.exports = { loadAuth, requireAuth, requirePermission, sha256Hex };
