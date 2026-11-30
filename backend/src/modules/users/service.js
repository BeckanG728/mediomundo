'use strict';

const bcrypt = require('bcryptjs');
const config = require('../../config');
const { getPool, withTransaction } = require('../../database/pool');
const { audit } = require('../../utils/audit');
const { areasOutOfRole } = require('../area-modules');
const { escapeLike, offsetOf, pageResult } = require('../../utils/pagination');
const { conflict, notFound, badRequest, forbidden } = require('../../utils/errors');

function isDuplicate(err) {
  return err && err.code === 'ER_DUP_ENTRY';
}

function duplicateField(err) {
  const msg = String(err.sqlMessage || '');
  if (msg.includes('uq_users_username')) return 'username';
  if (msg.includes('uq_users_email')) return 'email';
  return null;
}

async function resolveRole(conn, roleCode) {
  const [role] = await conn.execute('SELECT id, code, name FROM roles WHERE code = ?', [roleCode]);
  return role || null;
}

async function resolveAreas(conn, areaCodes) {
  if (!areaCodes || areaCodes.length === 0) return { unique: [], rows: [] };
  const unique = [...new Set(areaCodes)];
  const placeholders = unique.map(() => '?').join(',');
  const rows = await conn.execute(`SELECT id, code FROM areas WHERE code IN (${placeholders})`, unique);
  return { unique, rows };
}

async function serializeUser(userId) {
  const pool = getPool();
  const [user] = await pool.query(
    `SELECT u.id, u.username, u.full_name, u.email, u.is_active, u.must_change_password,
            u.failed_login_attempts, u.locked_until, u.last_login_at, u.created_at, u.updated_at,
            r.code AS role_code, r.name AS role_name
     FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = ?`,
    [userId],
  );
  if (!user) return null;
  const areas = await pool.query(
    'SELECT a.code FROM user_areas ua JOIN areas a ON a.id = ua.area_id WHERE ua.user_id = ? ORDER BY a.code',
    [userId],
  );
  return {
    id: user.id,
    username: user.username,
    fullName: user.full_name,
    email: user.email,
    isActive: user.is_active === 1,
    mustChangePassword: user.must_change_password === 1,
    roleCode: user.role_code,
    roleName: user.role_name,
    areaCodes: areas.map((a) => a.code),
    lastLoginAt: user.last_login_at,
    createdAt: user.created_at,
    updatedAt: user.updated_at,
  };
}

async function list({ page, pageSize, search, isActive, roleCode }) {
  const pool = getPool();
  const where = [];
  const params = [];
  if (search) {
    where.push('(u.username LIKE ? ESCAPE \'!\' OR u.full_name LIKE ? ESCAPE \'!\' OR u.email LIKE ? ESCAPE \'!\' )');
    const like = `%${escapeLike(search)}%`;
    params.push(like, like, like);
  }
  if (isActive !== undefined) {
    where.push('u.is_active = ?');
    params.push(isActive ? 1 : 0);
  }
  if (roleCode) {
    where.push('r.code = ?');
    params.push(roleCode);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const [{ total }] = await pool.query(
    `SELECT COUNT(*) AS total FROM users u JOIN roles r ON r.id = u.role_id ${whereSql}`,
    params,
  );
  const rows = await pool.query(
    `SELECT u.id, u.username, u.full_name, u.email, u.is_active, u.must_change_password,
            u.last_login_at, u.created_at, r.code AS role_code, r.name AS role_name
     FROM users u JOIN roles r ON r.id = u.role_id
     ${whereSql} ORDER BY u.username LIMIT ? OFFSET ?`,
    [...params, pageSize, offsetOf({ page, pageSize })],
  );
  const ids = rows.map((r) => r.id);
  let areasByUser = new Map();
  if (ids.length) {
    const areaRows = await pool.query(
      `SELECT ua.user_id, a.code FROM user_areas ua JOIN areas a ON a.id = ua.area_id WHERE ua.user_id IN (${ids.map(() => '?').join(',')}) ORDER BY a.code`,
      ids,
    );
    for (const row of areaRows) {
      if (!areasByUser.has(row.user_id)) areasByUser.set(row.user_id, []);
      areasByUser.get(row.user_id).push(row.code);
    }
  }
  const items = rows.map((r) => ({
    id: r.id,
    username: r.username,
    fullName: r.full_name,
    email: r.email,
    isActive: r.is_active === 1,
    mustChangePassword: r.must_change_password === 1,
    roleCode: r.role_code,
    roleName: r.role_name,
    areaCodes: areasByUser.get(r.id) || [],
    lastLoginAt: r.last_login_at,
    createdAt: r.created_at,
  }));
  return pageResult(items, Number(total), { page, pageSize });
}

async function create({ data, actor, meta }) {
  const hash = await bcrypt.hash(data.password, config.bcryptCost);
  try {
    return await withTransaction(async (conn) => {
      const role = await resolveRole(conn, data.roleCode);
      if (!role) throw badRequest(`El rol ${data.roleCode} no existe`);
      const { unique, rows } = await resolveAreas(conn, data.areaCodes);
      if (rows.length !== unique.length) {
        const found = new Set(rows.map((r) => r.code));
        throw badRequest(`Áreas inexistentes: ${unique.filter((c) => !found.has(c)).join(', ')}`);
      }
      const outOfRole = areasOutOfRole(data.roleCode, unique);
      if (outOfRole === null) {
        throw forbidden(`El rol ${data.roleCode} no tiene áreas asignables configuradas`);
      }
      if (outOfRole.length) {
        throw badRequest(`El rol ${data.roleCode} no admite las áreas: ${outOfRole.join(', ')}`);
      }
      const email = data.email ? data.email : null;
      const result = await conn.execute(
        `INSERT INTO users (username, password_hash, full_name, email, role_id, is_active, must_change_password, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [data.username.trim(), hash, data.fullName.trim(), email, role.id, data.isActive ? 1 : 0, data.mustChangePassword ? 1 : 0, actor.userId],
      );
      const userId = result.insertId;
      for (const area of rows) {
        await conn.execute('INSERT INTO user_areas (user_id, area_id) VALUES (?, ?)', [userId, area.id]);
      }
      await audit(conn, {
        userId: actor.userId, username: actor.username, action: 'users.created',
        entityType: 'user', entityId: userId, ip: meta.ip, userAgent: meta.userAgent,
        details: { username: data.username, roleCode: data.roleCode, areaCodes: unique },
      });
      return userId;
    });
  } catch (err) {
    if (isDuplicate(err)) {
      const field = duplicateField(err);
      throw conflict(field === 'email' ? 'El correo ya está registrado' : 'El usuario ya existe');
    }
    throw err;
  }
}

async function update({ id, data, actor, meta }) {
  try {
    await withTransaction(async (conn) => {
      const [existing] = await conn.execute(
        `SELECT u.id, u.is_active, r.code AS role_code FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = ?`,
        [id],
      );
      if (!existing) throw notFound('Usuario no encontrado');
      // Un administrador no puede cambiar su propio rol (evita autoelevación o
      // degradación que eluda los controles); lo solicita a otro administrador.
      if (actor.userId === id && data.roleCode !== undefined) {
        throw badRequest('No puede cambiar su propio rol; solicítelo a otro administrador');
      }
      // No dejar el sistema sin administradores activos.
      const leavesAdmin = existing.role_code === 'ADMIN-TI' && existing.is_active === 1 &&
        (data.isActive === false || (data.roleCode !== undefined && data.roleCode !== 'ADMIN-TI'));
      if (leavesAdmin) {
        const [{ n }] = await conn.execute(
          `SELECT COUNT(*) AS n FROM users u JOIN roles r ON r.id = u.role_id
           WHERE r.code = 'ADMIN-TI' AND u.is_active = 1 AND u.id != ?`,
          [id],
        );
        if (Number(n) === 0) throw badRequest('No puede dejar el sistema sin administradores activos');
      }
      const sets = [];
      const params = [];
      if (data.fullName !== undefined) {
        sets.push('full_name = ?');
        params.push(data.fullName.trim());
      }
      if (data.email !== undefined) {
        sets.push('email = ?');
        params.push(data.email ? data.email : null);
      }
      if (data.isActive !== undefined) {
        sets.push('is_active = ?');
        params.push(data.isActive ? 1 : 0);
      }
      if (data.mustChangePassword !== undefined) {
        sets.push('must_change_password = ?');
        params.push(data.mustChangePassword ? 1 : 0);
      }
      if (data.roleCode !== undefined) {
        const role = await resolveRole(conn, data.roleCode);
        if (!role) throw badRequest(`El rol ${data.roleCode} no existe`);
        // Al cambiar de rol, sus áreas actuales deben seguir siendo válidas.
        const currentAreas = await conn.execute(
          `SELECT a.code FROM user_areas ua JOIN areas a ON a.id = ua.area_id WHERE ua.user_id = ?`,
          [id],
        );
        const outOfRole = areasOutOfRole(data.roleCode, currentAreas.map((a) => a.code));
        if (outOfRole === null) {
          throw forbidden(`El rol ${data.roleCode} no tiene áreas asignables configuradas`);
        }
        if (outOfRole.length) {
          throw badRequest(`Ajuste primero las áreas (${outOfRole.join(', ')}) antes de cambiar al rol ${data.roleCode}`);
        }
        sets.push('role_id = ?');
        params.push(role.id);
      }
      if (actor.userId === id && data.isActive === false) {
        throw badRequest('No puede desactivar su propia cuenta');
      }
      if (sets.length) {
        sets.push('updated_by = ?');
        params.push(actor.userId, id);
        await conn.execute(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`, params);
      }
      await audit(conn, {
        userId: actor.userId, username: actor.username, action: 'users.updated',
        entityType: 'user', entityId: id, ip: meta.ip, userAgent: meta.userAgent, details: data,
      });
    });
  } catch (err) {
    if (isDuplicate(err)) throw conflict('El correo ya está registrado');
    throw err;
  }
}

async function setAreas({ id, areaCodes, actor, meta }) {
  await withTransaction(async (conn) => {
    const [existing] = await conn.execute(
      `SELECT u.id, u.username, r.code AS role_code FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = ?`,
      [id],
    );
    if (!existing) throw notFound('Usuario no encontrado');
    const { unique, rows } = await resolveAreas(conn, areaCodes);
    if (rows.length !== unique.length) {
      const found = new Set(rows.map((r) => r.code));
      throw badRequest(`Áreas inexistentes: ${unique.filter((c) => !found.has(c)).join(', ')}`);
    }
    const outOfRole = areasOutOfRole(existing.role_code, unique);
    if (outOfRole === null) {
      throw forbidden(`El rol ${existing.role_code} no tiene áreas asignables configuradas`);
    }
    if (outOfRole.length) {
      throw badRequest(`El rol ${existing.role_code} no admite las áreas: ${outOfRole.join(', ')}`);
    }
    await conn.execute('DELETE FROM user_areas WHERE user_id = ?', [id]);
    for (const area of rows) {
      await conn.execute('INSERT INTO user_areas (user_id, area_id) VALUES (?, ?)', [id, area.id]);
    }
    await audit(conn, {
      userId: actor.userId, username: actor.username, action: 'users.areas.updated',
      entityType: 'user', entityId: id, ip: meta.ip, userAgent: meta.userAgent, details: { areaCodes: unique },
    });
  });
}

async function resetPassword({ id, actor, meta }) {
  // Contraseña temporal generada en el servidor (no la elige el administrador
  // ni viaja en claro más que una vez en la respuesta); exige cambio en el
  // próximo inicio de sesión. Nunca se registra en logs.
  const crypto = require('crypto');
  const temporaryPassword = crypto.randomBytes(12).toString('base64url');
  const hash = await bcrypt.hash(temporaryPassword, config.bcryptCost);
  await withTransaction(async (conn) => {
    const [existing] = await conn.execute('SELECT id, username FROM users WHERE id = ?', [id]);
    if (!existing) throw notFound('Usuario no encontrado');
    await conn.execute(
      'UPDATE users SET password_hash = ?, must_change_password = 1, failed_login_attempts = 0, locked_until = NULL WHERE id = ?',
      [hash, id],
    );
    // Se cierran todas sus sesiones para obligar un nuevo inicio de sesión.
    await conn.execute('DELETE FROM sessions WHERE user_id = ?', [id]);
    await audit(conn, {
      userId: actor.userId, username: actor.username, action: 'users.password.reset',
      entityType: 'user', entityId: id, ip: meta.ip, userAgent: meta.userAgent,
    });
  });
  return { temporaryPassword };
}

module.exports = { list, create, update, setAreas, resetPassword, serializeUser };
