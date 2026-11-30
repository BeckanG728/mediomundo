'use strict';

const { getPool, withTransaction } = require('../../database/pool');
const { audit } = require('../../utils/audit');
const { escapeLike, offsetOf, pageResult } = require('../../utils/pagination');
const { conflict, notFound, badRequest } = require('../../utils/errors');

function toPublic(row) {
  if (!row) return null;
  return {
    id: row.id,
    personType: row.person_type,
    docType: row.doc_type,
    docNumber: row.doc_number,
    fullName: row.full_name,
    representative: row.representative,
    phone: row.phone,
    email: row.email,
    address: row.address,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function list({ page, pageSize, search, docType }) {
  const pool = getPool();
  const where = [];
  const params = [];
  if (search) {
    where.push('(full_name LIKE ? ESCAPE \'!\' OR doc_number LIKE ? ESCAPE \'!\' )');
    const like = `%${escapeLike(search)}%`;
    params.push(like, like);
  }
  if (docType) {
    where.push('doc_type = ?');
    params.push(docType);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const [{ total }] = await pool.query(`SELECT COUNT(*) AS total FROM applicants ${whereSql}`, params);
  const rows = await pool.query(
    `SELECT * FROM applicants ${whereSql} ORDER BY full_name LIMIT ? OFFSET ?`,
    [...params, pageSize, offsetOf({ page, pageSize })],
  );
  return pageResult(rows.map(toPublic), Number(total), { page, pageSize });
}

async function getById(id) {
  const [row] = await getPool().query('SELECT * FROM applicants WHERE id = ?', [id]);
  return toPublic(row || null);
}

async function insertApplicant(conn, data, actorId) {
  const result = await conn.execute(
    `INSERT INTO applicants (person_type, doc_type, doc_number, full_name, representative, phone, email, address, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      data.personType,
      data.docType,
      data.docNumber.trim(),
      data.fullName.trim(),
      data.representative || null,
      data.phone || null,
      data.email || null,
      data.address || null,
      actorId,
    ],
  );
  return result.insertId;
}

async function create({ data, actor, meta }) {
  try {
    const id = await withTransaction(async (conn) => {
      const applicantId = await insertApplicant(conn, data, actor.userId);
      await audit(conn, {
        userId: actor.userId, username: actor.username, action: 'applicants.created',
        entityType: 'applicant', entityId: applicantId, ip: meta.ip, userAgent: meta.userAgent,
        details: { docType: data.docType, docNumber: data.docNumber },
      });
      return applicantId;
    });
    return getById(id);
  } catch (err) {
    if (err && err.code === 'ER_DUP_ENTRY') throw conflict('Ya existe un solicitante con ese tipo y número de documento');
    throw err;
  }
}

async function update({ id, data, actor, meta }) {
  try {
    await withTransaction(async (conn) => {
      const [existing] = await conn.execute('SELECT id FROM applicants WHERE id = ?', [id]);
      if (!existing) throw notFound('Solicitante no encontrado');
      const sets = [];
      const params = [];
      for (const field of ['fullName', 'representative', 'phone', 'email', 'address']) {
        if (data[field] !== undefined) {
          const column = field.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
          sets.push(`${column} = ?`);
          params.push(data[field] && data[field].length ? data[field].trim() : null);
        }
      }
      if (sets.length === 0) throw badRequest('No hay cambios para aplicar');
      sets.push('updated_by = ?');
      params.push(actor.userId, id);
      await conn.execute(`UPDATE applicants SET ${sets.join(', ')} WHERE id = ?`, params);
      await audit(conn, {
        userId: actor.userId, username: actor.username, action: 'applicants.updated',
        entityType: 'applicant', entityId: id, ip: meta.ip, userAgent: meta.userAgent, details: data,
      });
    });
    return getById(id);
  } catch (err) {
    if (err && err.code === 'ER_DUP_ENTRY') throw conflict('El documento ya está registrado');
    throw err;
  }
}

module.exports = { list, getById, create, update, insertApplicant };
