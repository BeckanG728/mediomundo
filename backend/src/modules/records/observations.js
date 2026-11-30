'use strict';

// Subsanación formal de trámites externos: historial de observaciones,
// respuestas y anexos de un expediente. Solo lectura (las transiciones que
// crean o responden observaciones pasan por POST /:number/status).

const { getPool } = require('../../database/pool');
const { notFound } = require('../../utils/errors');
const { findByNumber, canRead } = require('./service');

function toPublic(row) {
  return {
    id: row.id,
    detail: row.detail,
    requiresFile: row.requires_file === 1,
    dueAt: row.due_at,
    createdBy: row.created_by_username,
    createdAt: row.created_at,
    response: row.response,
    respondedBy: row.responded_by_username,
    respondedAt: row.responded_at,
    documentId: row.document_id,
  };
}

async function list({ number, auth }) {
  const record = await findByNumber(number);
  if (!record || !canRead(auth, record)) throw notFound('Expediente no encontrado');
  const rows = await getPool().query(
    `SELECT id, detail, requires_file, due_at, created_by_username, created_at,
            response, responded_by_username, responded_at, document_id
     FROM record_observations WHERE record_id = ? ORDER BY id`,
    [record.id],
  );
  return rows.map(toPublic);
}

module.exports = { list };
