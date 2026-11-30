'use strict';

const crypto = require('crypto');
const fs = require('fs');
const config = require('../../config');
const { getPool, withTransaction } = require('../../database/pool');
const { audit } = require('../../utils/audit');
const { forbidden, notFound, badRequest } = require('../../utils/errors');
const {
  validateUpload,
  sha256Hex,
  saveStoredFile,
  removeStoredFile,
  storedPath,
  areaDir,
} = require('../../utils/files');
const { findByNumber, canRead, canWrite } = require('./service');

const DOC_TYPES = ['PRINCIPAL', 'ANEXO', 'SUBSANACION', 'VOUCHER_PAGO'];

function toPublic(row) {
  return {
    id: row.id,
    originalName: row.original_name,
    docType: row.doc_type || 'ANEXO',
    mimeType: row.mime_type,
    sizeBytes: row.size_bytes,
    uploadedBy: row.uploaded_by_username,
    createdAt: row.created_at,
  };
}

// Tesorería accede por tarea: ADMINISTRATIVO en TESORERIA con
// payments.validate puede consultar documentos solo si el trámite requiere
// pago (sin tarea de pago no hay acceso por esta vía).
async function canAccessByPaymentTask(auth, record) {
  if (canRead(auth, record)) return true;
  if (!auth.permissions.includes('payments.validate')) return false;
  if (!auth.areaCodes.includes('TESORERIA')) return false;
  const [proc] = await getPool().query('SELECT requiere_pago FROM procedure_catalog WHERE id = ?', [record.procedure_id]);
  return !!proc && Number(proc.requiere_pago) === 1;
}

async function list({ number, auth }) {
  const record = await findByNumber(number);
  if (!record || !(await canAccessByPaymentTask(auth, record))) throw notFound('Expediente no encontrado');
  if (!auth.permissions.includes('documents.download')) {
    throw forbidden('No tiene permisos para consultar documentos');
  }
  const rows = await getPool().query(
    'SELECT id, original_name, doc_type, mime_type, size_bytes, uploaded_by_username, created_at FROM documents WHERE record_id = ? ORDER BY id',
    [record.id],
  );
  return rows.map(toPublic);
}

/** Adjunta un archivo validado (tamaño, extensión y tipo real) al expediente. */
async function upload({ number, file, docType, actor, meta }) {
  const maxBytes = config.documents.maxMb * 1024 * 1024;
  const { mime } = validateUpload(file, maxBytes);
  const type = docType || 'ANEXO';
  if (!DOC_TYPES.includes(type)) throw badRequest(`Tipo de documento inválido: ${type}`);
  const record = await findByNumber(number);
  if (!record) {
    throw notFound('Expediente no encontrado');
  }
  if (!canRead(actor, record) || !canWrite(actor, record)) {
    throw forbidden('No tiene acceso a este expediente');
  }
  if (!actor.permissions.includes('documents.upload')) {
    throw forbidden('No tiene permisos para adjuntar documentos');
  }
  const storedName = crypto.randomBytes(32).toString('hex');
  const digest = sha256Hex(file.buffer);
  const dir = areaDir(config.documents.storageDir, record.area_code);
  await saveStoredFile(storedName, file.buffer, dir);
  try {
    const id = await withTransaction(async (conn) => {
      const result = await conn.execute(
        `INSERT INTO documents (record_id, stored_name, original_name, doc_type, mime_type, size_bytes, sha256, uploaded_by, uploaded_by_username)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          record.id,
          storedName,
          String(file.originalname).slice(0, 255),
          type,
          mime,
          file.buffer.length,
          digest,
          actor.userId,
          actor.username,
        ],
      );
      await audit(conn, {
        userId: actor.userId, username: actor.username, action: 'documents.uploaded',
        entityType: 'record', entityId: number, ip: meta.ip, userAgent: meta.userAgent,
        details: { documentId: result.insertId, originalName: file.originalname, docType: type, sizeBytes: file.buffer.length },
      });
      return result.insertId;
    });
    const [row] = await getPool().query(
      'SELECT id, original_name, doc_type, mime_type, size_bytes, uploaded_by_username, created_at FROM documents WHERE id = ?',
      [id],
    );
    return toPublic(row);
  } catch (err) {
    await removeStoredFile(storedName, dir);
    throw err;
  }
}

async function view({ number, documentId, auth }) {
  const record = await findByNumber(number);
  if (!record || !(await canAccessByPaymentTask(auth, record))) throw notFound('Expediente no encontrado');
  // La supervisión (Alcaldía) no tiene documents.download: nunca accede al contenido.
  if (!auth.permissions.includes('documents.download')) {
    throw forbidden('No tiene permisos para visualizar documentos');
  }
  const [doc] = await getPool().query(
    `SELECT d.id, d.record_id, d.stored_name, d.original_name, d.mime_type, d.size_bytes, a.code AS area_code
     FROM documents d
     JOIN records r ON r.id = d.record_id
     JOIN areas a ON a.id = r.area_id
     WHERE d.id = ? AND d.record_id = ?`,
    [documentId, record.id],
  );
  if (!doc) throw notFound('Documento no encontrado');
  const full = storedPath(doc.stored_name, areaDir(config.documents.storageDir, doc.area_code));
  let stat;
  try {
    stat = await fs.promises.stat(full);
  } catch {
    throw notFound('Archivo no disponible');
  }
  return { doc, full, size: stat.size };
}

module.exports = { DOC_TYPES, list, upload, view };
