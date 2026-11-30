'use strict';

const { getPool, withTransaction } = require('../../database/pool');
const { audit } = require('../../utils/audit');
const { escapeLike, offsetOf, pageResult } = require('../../utils/pagination');
const { conflict, notFound, badRequest } = require('../../utils/errors');
const { ENABLED_DESTINATIONS, requireAreaMember } = require('../area-modules');

function toPublic(row) {
  if (!row) return null;
  return {
    code: row.code,
    name: row.name,
    description: row.description,
    areaCode: row.area_code,
    areaName: row.area_name,
    requirements: row.requirements,
    isActive: row.is_active === 1,
    // Pago informativo y provisional (no es tasa oficial verificada).
    requierePago: row.requiere_pago === 1,
    monto: row.monto === null || row.monto === undefined ? '0.00' : String(row.monto),
    moneda: row.moneda,
    createdBy: row.created_by_username,
    updatedBy: row.updated_by_username,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const BASE_SELECT = `SELECT p.code, p.name, p.description, a.code AS area_code, a.name AS area_name,
  p.requirements, p.is_active, p.requiere_pago, p.monto, p.moneda,
  uc.username AS created_by_username, uu.username AS updated_by_username,
  p.created_at, p.updated_at
  FROM procedure_catalog p
  JOIN areas a ON a.id = p.area_id
  LEFT JOIN users uc ON uc.id = p.created_by
  LEFT JOIN users uu ON uu.id = p.updated_by`;

async function list({ page, pageSize, search, areaCode, isActive }) {
  const pool = getPool();
  const where = [];
  const params = [];
  if (search) {
    where.push('(p.code LIKE ? ESCAPE \'!\' OR p.name LIKE ? ESCAPE \'!\' )');
    const like = `%${escapeLike(search)}%`;
    params.push(like, like);
  }
  if (areaCode) {
    where.push('a.code = ?');
    params.push(areaCode);
  }
  if (isActive !== undefined) {
    where.push('p.is_active = ?');
    params.push(isActive ? 1 : 0);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const [{ total }] = await pool.query(
    `SELECT COUNT(*) AS total FROM procedure_catalog p JOIN areas a ON a.id = p.area_id ${whereSql}`,
    params,
  );
  const rows = await pool.query(
    `${BASE_SELECT} ${whereSql} ORDER BY p.code LIMIT ? OFFSET ?`,
    [...params, pageSize, offsetOf({ page, pageSize })],
  );
  return pageResult(rows.map(toPublic), Number(total), { page, pageSize });
}

async function getByCode(code) {
  const [row] = await getPool().query(`${BASE_SELECT} WHERE p.code = ?`, [code]);
  return toPublic(row || null);
}

/**
 * Crea un trámite con código generado en el backend (TRM-0001, ...).
 * La secuencia AUTO_INCREMENT garantiza unicidad ante concurrencia y que los
 * códigos de entradas desactivadas nunca se reutilicen.
 */
async function create({ data, actor, meta }) {
  return withTransaction(async (conn) => {
    const [area] = await conn.execute('SELECT id, is_active FROM areas WHERE code = ?', [data.areaCode]);
    if (!area) throw badRequest(`El área ${data.areaCode} no existe`);
    if (!area.is_active) throw badRequest(`El área ${data.areaCode} está inactiva`);
    if (!ENABLED_DESTINATIONS.includes(data.areaCode)) {
      throw badRequest(`El área ${data.areaCode} no está habilitada como destino en esta etapa`);
    }
    // Cada área crea sus trámites: exige pertenencia al área destino.
    requireAreaMember(actor, data.areaCode);
    // El importe es la única fuente para la validación de pagos e ingresos
    // automáticos: con pago exige monto positivo; sin pago se normaliza a 0.
    const paid = !!data.requierePago;
    const monto = paid ? data.monto : '0.00';
    if (paid && (monto === null || monto === undefined || Number(monto) <= 0)) {
      throw badRequest('Un trámite con pago requiere un monto positivo');
    }
    const seq = await conn.execute('INSERT INTO procedure_code_seq VALUES ()');
    const code = `TRM-${String(seq.insertId).padStart(4, '0')}`;
    try {
      await conn.execute(
        `INSERT INTO procedure_catalog (code, name, description, area_id, requirements, is_active,
          requiere_pago, monto, moneda, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          code,
          data.name.trim(),
          data.description ?? null,
          area.id,
          data.requirements ?? null,
          data.isActive ? 1 : 0,
          paid ? 1 : 0,
          monto ?? null,
          data.moneda || 'PEN',
          actor.userId,
        ],
      );
    } catch (err) {
      if (err && err.code === 'ER_DUP_ENTRY') throw conflict('El código generado ya existe; reintente la operación');
      throw err;
    }
    await audit(conn, {
      userId: actor.userId, username: actor.username, action: 'catalog.created',
      entityType: 'procedure', entityId: code, ip: meta.ip, userAgent: meta.userAgent,
      details: { code, name: data.name, areaCode: data.areaCode },
    });
    return code;
  });
}

async function update({ code, data, actor, meta }) {
  await withTransaction(async (conn) => {
    const [existing] = await conn.execute(
      `SELECT p.id, p.requiere_pago, p.monto, a.code AS area_code
       FROM procedure_catalog p JOIN areas a ON a.id = p.area_id WHERE p.code = ?`,
      [code],
    );
    if (!existing) throw notFound('Trámite no encontrado');
    // Solo el área dueña edita sus trámites (y el destino si cambia de área).
    requireAreaMember(actor, existing.area_code);
    // Valores efectivos tras el cambio: con pago exige monto positivo, sin pago se normaliza a 0.
    const effectivePaid = data.requierePago !== undefined ? data.requierePago : Number(existing.requiere_pago) === 1;
    if (data.requierePago !== undefined || data.monto !== undefined) {
      const effectiveMonto = data.monto !== undefined ? data.monto : existing.monto;
      if (effectivePaid && (effectiveMonto === null || effectiveMonto === undefined || Number(effectiveMonto) <= 0)) {
        throw badRequest('Un trámite con pago requiere un monto positivo');
      }
    }
    // Sin pago el monto siempre es 0 (aunque el cliente envíe otro valor).
    if (!effectivePaid && (data.requierePago !== undefined || data.monto !== undefined)) {
      data.monto = '0.00';
    }
    const sets = [];
    const params = [];
    if (data.name !== undefined) {
      sets.push('name = ?');
      params.push(data.name.trim());
    }
    if (data.description !== undefined) {
      sets.push('description = ?');
      params.push(data.description);
    }
    if (data.requirements !== undefined) {
      sets.push('requirements = ?');
      params.push(data.requirements);
    }
    if (data.isActive !== undefined) {
      sets.push('is_active = ?');
      params.push(data.isActive ? 1 : 0);
    }
    if (data.requierePago !== undefined) {
      sets.push('requiere_pago = ?');
      params.push(data.requierePago ? 1 : 0);
    }
    if (data.monto !== undefined) {
      sets.push('monto = ?');
      params.push(data.monto);
    }
    if (data.moneda !== undefined) {
      sets.push('moneda = ?');
      params.push(data.moneda);
    }
    if (data.areaCode !== undefined) {
      const [area] = await conn.execute('SELECT id, is_active FROM areas WHERE code = ?', [data.areaCode]);
      if (!area) throw badRequest(`El área ${data.areaCode} no existe`);
      if (!area.is_active) throw badRequest(`El área ${data.areaCode} está inactiva`);
      if (!ENABLED_DESTINATIONS.includes(data.areaCode)) {
        throw badRequest(`El área ${data.areaCode} no está habilitada como destino en esta etapa`);
      }
      requireAreaMember(actor, data.areaCode);
      sets.push('area_id = ?');
      params.push(area.id);
    }
    if (sets.length === 0) throw badRequest('No hay cambios para aplicar');
    sets.push('updated_by = ?');
    params.push(actor.userId, code);
    await conn.execute(`UPDATE procedure_catalog SET ${sets.join(', ')} WHERE code = ?`, params);
    await audit(conn, {
      userId: actor.userId, username: actor.username,
      action: data.isActive === false ? 'catalog.deactivated' : 'catalog.updated',
      entityType: 'procedure', entityId: code, ip: meta.ip, userAgent: meta.userAgent, details: data,
    });
  });
}

module.exports = { list, getByCode, create, update };
