'use strict';

const { getPool, withTransaction } = require('../../database/pool');
const { audit } = require('../../utils/audit');
const { escapeLike, offsetOf, pageResult } = require('../../utils/pagination');
const { insertApplicant, getById: getApplicantById } = require('../applicants/service');
const { forbidden, notFound, badRequest, invalidTransition, paymentRequired } = require('../../utils/errors');

// Transiciones válidas del documento: cada una exige su permiso. `DERIVADO` solo
// lo producen el registro automático y el endpoint de derivaciones; `RECHAZADO`
// solo vuelve vía re-derivación. El envío entre áreas tiene su propio estado
// en la tabla derivations (ENVIADA/ACEPTADA/RECHAZADA).
const TRANSITIONS = {
  PENDIENTE: [
    { to: 'EN_TRAMITE', permission: 'records.attend' },
    // Mesa anula registros recientes con classify; el resto exige close.
    { to: 'ANULADO', permission: ['records.close', 'records.classify'], needsObservations: true },
  ],
  EN_TRAMITE: [
    { to: 'OBSERVADO', permission: 'records.attend', needsObservations: true },
    { to: 'ATENDIDO', permission: 'records.attend', needsResult: true },
    { to: 'NO_ATENDIDO', permission: 'records.attend', needsResult: true },
    { to: 'ANULADO', permission: 'records.close', needsObservations: true },
  ],
  OBSERVADO: [
    // El área retoma con attend; Mesa devuelve el expediente completado con classify.
    { to: 'EN_TRAMITE', permission: ['records.attend', 'records.classify'] },
    { to: 'ANULADO', permission: 'records.close', needsObservations: true },
  ],
  RECHAZADO: [
    { to: 'ANULADO', permission: 'records.close', needsObservations: true },
  ],
  ATENDIDO: [{ to: 'ARCHIVADO', permission: 'records.close', needsObservations: true }],
  NO_ATENDIDO: [{ to: 'ARCHIVADO', permission: 'records.close', needsObservations: true }],
  ARCHIVADO: [],
  ANULADO: [],
};

const TERMINAL = new Set(['ARCHIVADO', 'ANULADO']);

function hasAny(auth, ...permissions) {
  return permissions.some((p) => auth.permissions.includes(p));
}

/** Acceso de lectura: global (read.all/supervise) o solo del área asignada. */
function canRead(auth, record) {
  if (auth.permissions.includes('records.read.all') || auth.permissions.includes('records.supervise')) return true;
  if (!auth.permissions.includes('records.read.area')) return false;
  return auth.areaIds.includes(record.area_id);
}

/** Acceso de escritura: exige permiso funcional y pertenencia (o lectura global con permiso). */
function canWrite(auth, record) {
  if (!hasAny(auth, 'records.classify', 'records.attend', 'records.close', 'records.derive')) return false;
  if (auth.permissions.includes('records.read.all')) return true;
  return auth.areaIds.includes(record.area_id);
}

/** Supervisión pura (Alcaldía): lectura sin documentos ni datos de contacto. */
function isSupervisionOnly(auth, record) {
  if (auth.permissions.includes('records.read.all')) return false;
  if (auth.permissions.includes('records.read.area') && auth.areaIds.includes(record.area_id)) return false;
  return auth.permissions.includes('records.supervise');
}

function maskSensitive(record) {
  const masked = { ...record };
  if (masked.applicant) {
    // Supervisión (Alcaldía): sin contacto ni documento identificatorio completo.
    // Se conserva el nombre como metadato de trámite; el DNI se enmascara salvo 4 últimos.
    const doc = masked.applicant.docNumber ? String(masked.applicant.docNumber) : '';
    masked.applicant = {
      ...masked.applicant,
      phone: null,
      email: null,
      address: null,
      docNumber: doc.length > 4 ? `***${doc.slice(-4)}` : '***',
    };
  }
  return masked;
}

const BASE_SELECT = `SELECT r.id, r.record_number, r.applicant_id, r.procedure_id, r.procedure_code, r.procedure_name,
  r.area_id, a.code AS area_code, a.name AS area_name, r.subject, r.description,
  r.presented_doc_type, r.presented_doc_number, r.doc_date, r.folio_count, r.observations,
  r.received_at, r.received_by, ur.username AS received_by_username, r.status, r.result,
  r.closed_at, r.closed_by, r.created_at, r.updated_at
  FROM records r
  JOIN areas a ON a.id = r.area_id
  LEFT JOIN users ur ON ur.id = r.received_by`;

function toPublic(row, applicant) {
  return {
    number: row.record_number,
    applicant,
    procedure: { code: row.procedure_code, name: row.procedure_name },
    area: { code: row.area_code, name: row.area_name },
    subject: row.subject,
    description: row.description,
    presentedDocument: { type: row.presented_doc_type, number: row.presented_doc_number, date: row.doc_date },
    folioCount: row.folio_count,
    observations: row.observations,
    receivedAt: row.received_at,
    receivedBy: row.received_by_username,
    status: row.status,
    result: row.result,
    closedAt: row.closed_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function serializeRecord(row, { auth } = {}) {
  const applicant = await getApplicantById(row.applicant_id);
  const pub = toPublic(row, applicant);
  return auth && isSupervisionOnly(auth, row) ? maskSensitive(pub) : pub;
}

async function findByNumber(number) {
  const [row] = await getPool().query(`${BASE_SELECT} WHERE r.record_number = ?`, [number]);
  return row || null;
}

async function list({ auth, page, pageSize, number, applicant, procedureCode, areaCode, status, from, to }) {
  const scopedToAreas =
    !auth.permissions.includes('records.read.all') && !auth.permissions.includes('records.supervise');
  if (scopedToAreas && !auth.permissions.includes('records.read.area')) {
    throw forbidden('No tiene permisos para consultar expedientes');
  }
  const pool = getPool();
  const where = [];
  const params = [];
  if (scopedToAreas) {
    if (auth.areaIds.length === 0) return pageResult([], 0, { page, pageSize });
    where.push(`r.area_id IN (${auth.areaIds.map(() => '?').join(',')})`);
    params.push(...auth.areaIds);
  }
  if (number) {
    where.push("r.record_number LIKE ? ESCAPE '!'");
    params.push(`%${escapeLike(number)}%`);
  }
  if (applicant) {
    where.push(
        'EXISTS (SELECT 1 FROM applicants ap WHERE ap.id = r.applicant_id AND (ap.full_name LIKE ? ESCAPE \'!\' OR ap.doc_number LIKE ? ESCAPE \'!\' ))',
    );
    const like = `%${escapeLike(applicant)}%`;
    params.push(like, like);
  }
  if (procedureCode) {
    where.push('r.procedure_code = ?');
    params.push(procedureCode);
  }
  if (areaCode) {
    where.push('EXISTS (SELECT 1 FROM areas ax WHERE ax.id = r.area_id AND ax.code = ?)');
    params.push(areaCode);
  }
  if (status) {
    where.push('r.status = ?');
    params.push(status);
  }
  if (from) {
    where.push('r.received_at >= ?');
    params.push(`${from} 00:00:00`);
  }
  if (to) {
    where.push('r.received_at <= ?');
    params.push(`${to} 23:59:59.999`);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const [{ total }] = await pool.query(`SELECT COUNT(*) AS total FROM records r ${whereSql}`, params);
  const rows = await pool.query(
    `${BASE_SELECT} ${whereSql} ORDER BY r.id DESC LIMIT ? OFFSET ?`,
    [...params, pageSize, offsetOf({ page, pageSize })],
  );
  const items = [];
  for (const row of rows) items.push(await serializeRecord(row, { auth }));
  return pageResult(items, Number(total), { page, pageSize });
}

async function create({ data, actor, meta }) {
  return withTransaction(async (conn) => {
    const [procedure] = await conn.execute(
      'SELECT p.id, p.code, p.name, p.area_id, p.is_active FROM procedure_catalog p WHERE p.code = ?',
      [data.procedureCode],
    );
    if (!procedure) throw badRequest(`El trámite ${data.procedureCode} no existe`);
    if (!procedure.is_active) throw badRequest(`El trámite ${data.procedureCode} está inactivo`);

    let applicantId = data.applicantId || null;
    if (applicantId) {
      const [existing] = await conn.execute('SELECT id FROM applicants WHERE id = ?', [applicantId]);
      if (!existing) throw badRequest('El solicitante indicado no existe');
    } else {
      // Reutiliza el solicitante si el documento ya está registrado; si no, lo crea.
      const [existing] = await conn.execute(
        'SELECT id FROM applicants WHERE doc_type = ? AND doc_number = ?',
        [data.applicant.docType, data.applicant.docNumber.trim()],
      );
      applicantId = existing
        ? existing.id
        : await insertApplicant(conn, data.applicant, actor.userId);
    }

    const seq = await conn.execute('INSERT INTO record_number_seq VALUES ()');
    const year = new Date().getUTCFullYear();
    const number = `MDM-${year}-${String(seq.insertId).padStart(6, '0')}`;
    const result = await conn.execute(
      `INSERT INTO records (record_number, applicant_id, procedure_id, procedure_code, procedure_name, area_id,
        subject, description, presented_doc_type, presented_doc_number, doc_date, folio_count, observations,
        received_by, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDIENTE')`,
      [
        number,
        applicantId,
        procedure.id,
        procedure.code,
        procedure.name,
        procedure.area_id,
        data.subject.trim(),
        data.description.trim(),
        data.presentedDocType || null,
        data.presentedDocNumber || null,
        data.docDate || null,
        data.folioCount ?? null,
        data.observations || null,
        actor.userId,
      ],
    );
    // Sin derivación automática: el registro nace PENDIENTE en el área del
    // trámite y DERIVADO solo existe por derivación manual entre áreas.
    await conn.execute(
      `INSERT INTO record_status_history (record_id, from_status, to_status, changed_by, changed_by_username, notes)
       VALUES (?, NULL, 'PENDIENTE', ?, ?, ?)`,
      [result.insertId, actor.userId, actor.username, 'Registro en Mesa de Partes'],
    );
    await audit(conn, {
      userId: actor.userId, username: actor.username, action: 'records.created',
      entityType: 'record', entityId: number, ip: meta.ip, userAgent: meta.userAgent,
      details: { number, procedureCode: procedure.code, applicantId },
    });
    return number;
  });
}

async function update({ number, data, actor, meta }) {
  if (Object.keys(data).length === 0) throw badRequest('No hay cambios para aplicar');
  await withTransaction(async (conn) => {
    const [row] = await conn.execute('SELECT * FROM records WHERE record_number = ?', [number]);
    if (!row) throw notFound('Expediente no encontrado');
    if (!canRead(actor, row)) throw forbidden('No tiene acceso a este expediente');
    if (!canWrite(actor, row)) throw forbidden('No tiene acceso a este expediente');
    if (!hasAny(actor, 'records.classify', 'records.attend')) {
      throw forbidden('No tiene permisos para modificar expedientes');
    }
    if (TERMINAL.has(row.status)) throw invalidTransition(`El expediente está ${row.status} y ya no admite cambios`);
    // En tránsito (DERIVADO) no se editan datos: primero recepción o rechazo.
    if (row.status === 'DERIVADO') throw invalidTransition('El expediente está derivado y pendiente de recepción');
    const sets = [];
    const params = [];
    for (const [field, column] of [
      ['subject', 'subject'],
      ['description', 'description'],
      ['presentedDocType', 'presented_doc_type'],
      ['presentedDocNumber', 'presented_doc_number'],
      ['docDate', 'doc_date'],
      ['folioCount', 'folio_count'],
      ['observations', 'observations'],
    ]) {
      if (data[field] !== undefined) {
        sets.push(`${column} = ?`);
        params.push(
          data[field] === null ? null : typeof data[field] === 'string' ? data[field].trim() || null : data[field],
        );
      }
    }
    if (sets.length === 0) throw badRequest('No hay cambios para aplicar');
    params.push(number);
    await conn.execute(`UPDATE records SET ${sets.join(', ')} WHERE record_number = ?`, params);
    await audit(conn, {
      userId: actor.userId, username: actor.username, action: 'records.updated',
      entityType: 'record', entityId: number, ip: meta.ip, userAgent: meta.userAgent, details: data,
    });
  });
}

async function changeStatus({ number, to, notes, result, observations, response, requiresFile, dueDate, actor, meta }) {
  await withTransaction(async (conn) => {
    const [row] = await conn.execute('SELECT * FROM records WHERE record_number = ?', [number]);
    if (!row) throw notFound('Expediente no encontrado');
    if (!canRead(actor, row)) throw forbidden('No tiene acceso a este expediente');
    if (!canWrite(actor, row)) throw forbidden('No tiene acceso a este expediente');
    const rule = (TRANSITIONS[row.status] || []).find((t) => t.to === to);
    if (!rule) {
      if (to === row.status) throw invalidTransition(`El expediente ya está en estado ${to}`);
      throw invalidTransition(`Transición no permitida de ${row.status} a ${to}`);
    }
    const required = Array.isArray(rule.permission) ? rule.permission : [rule.permission];
    if (!required.some((p) => actor.permissions.includes(p))) {
      throw forbidden('No tiene permisos para este cambio de estado');
    }
    if (rule.needsResult && (!result || !result.trim())) {
      throw badRequest('El resultado de la atención es obligatorio para este estado');
    }
    if (rule.needsObservations && (!observations || !observations.trim())) {
      throw badRequest('El motivo es obligatorio para este estado');
    }
    // Validación de pago por Tesorería: el voucher adjunto (VOUCHER_PAGO) no
    // basta por sí solo; el área competente no inicia la atención sustantiva
    // (EN_TRAMITE) ni cierra (ATENDIDO/ARCHIVADO) hasta que Tesorería registre
    // CONFIRMADO, solo cuando el catálogo indica requiere_pago (nunca por un
    // campo del cliente; un ANEXO genérico no satisface el requisito). La
    // recepción y derivación informativa siguen permitidas con pago pendiente;
    // ANULADO nunca se bloquea. Montos/moneda/concepto son provisionales.
    if (to === 'EN_TRAMITE' || to === 'ATENDIDO' || to === 'ARCHIVADO') {
      const [proc] = await conn.execute('SELECT requiere_pago FROM procedure_catalog WHERE id = ?', [row.procedure_id]);
      if (proc && Number(proc.requiere_pago) === 1) {
        const [v] = await conn.execute(
          'SELECT status FROM record_payment_validations WHERE record_id = ? ORDER BY id DESC LIMIT 1',
          [row.id],
        );
        if (!v || v.status !== 'CONFIRMADO') {
          throw paymentRequired('El trámite exige pago confirmado por Tesorería antes de continuar');
        }
      }
    }
    // Subsanación formal: al observar se registra la observación (motivo, qué
    // falta, si exige archivo, fecha límite informativa); al reanudar se exige
    // respuesta registrada, y anexo SUBSANACION solo si se exigió. Sin esto, un
    // simple cambio de estado no reanuda el expediente.
    if (to === 'OBSERVADO') {
      await conn.execute(
        `INSERT INTO record_observations (record_id, detail, requires_file, due_at, created_by, created_by_username)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [row.id, observations.trim(), requiresFile ? 1 : 0, dueDate || null, actor.userId, actor.username],
      );
    }
    if (row.status === 'OBSERVADO' && to === 'EN_TRAMITE') {
      if (!response || !response.trim()) {
        throw badRequest('La respuesta a la observación es obligatoria para reanudar el expediente');
      }
      const [open] = await conn.execute(
        `SELECT id, requires_file, created_at FROM record_observations
         WHERE record_id = ? AND response IS NULL ORDER BY id DESC LIMIT 1`,
        [row.id],
      );
      let documentId = null;
      if (open && Number(open.requires_file) === 1) {
        const [doc] = await conn.execute(
          `SELECT id FROM documents WHERE record_id = ? AND doc_type = 'SUBSANACION' AND created_at > ?
           ORDER BY id DESC LIMIT 1`,
          [row.id, open.created_at],
        );
        if (!doc) throw badRequest('La observación exige un anexo de subsanación: adjúntelo antes de reanudar');
        documentId = doc.id;
      }
      if (open) {
        await conn.execute(
          `UPDATE record_observations
           SET response = ?, responded_by = ?, responded_by_username = ?, responded_at = CURRENT_TIMESTAMP(3), document_id = ?
           WHERE id = ?`,
          [response.trim(), actor.userId, actor.username, documentId, open.id],
        );
      } else {
        // Observaciones anteriores a esta funcionalidad: se conserva la
        // respuesta como fila ya cerrada para no perder trazabilidad.
        await conn.execute(
          `INSERT INTO record_observations
             (record_id, detail, requires_file, created_by, created_by_username,
              response, responded_by, responded_by_username, responded_at)
           VALUES (?, ?, 0, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP(3))`,
          [row.id, '(observación registrada antes de la subsanación formal)',
            actor.userId, actor.username, response.trim(), actor.userId, actor.username],
        );
      }
    }
    const sets = ['status = ?'];
    const params = [to];
    if (rule.needsResult) {
      sets.push('result = ?');
      params.push(result.trim());
    }
    if (rule.needsObservations) {
      sets.push('observations = ?');
      params.push(observations.trim());
    }
    if (TERMINAL.has(to)) {
      sets.push('closed_at = CURRENT_TIMESTAMP(3)', 'closed_by = ?');
      params.push(actor.userId);
    }
    params.push(number);
    await conn.execute(`UPDATE records SET ${sets.join(', ')} WHERE record_number = ?`, params);
    await conn.execute(
      `INSERT INTO record_status_history (record_id, from_status, to_status, changed_by, changed_by_username, notes)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [row.id, row.status, to, actor.userId, actor.username, notes ? notes.trim() : null],
    );
    await audit(conn, {
      userId: actor.userId, username: actor.username, action: 'records.status.changed',
      entityType: 'record', entityId: number, ip: meta.ip, userAgent: meta.userAgent,
      details: { from: row.status, to },
    });
  });
}

async function history({ number, auth }) {
  const row = await findByNumber(number);
  if (!row) throw notFound('Expediente no encontrado');
  if (!canRead(auth, row)) throw forbidden('No tiene acceso a este expediente');
  const rows = await getPool().query(
    `SELECT from_status AS fromStatus, to_status AS toStatus, changed_by_username AS changedBy,
            notes, created_at AS createdAt
     FROM record_status_history WHERE record_id = ? ORDER BY id`,
    [row.id],
  );
  return rows;
}

module.exports = {
  TRANSITIONS,
  TERMINAL,
  canRead,
  canWrite,
  findByNumber,
  serializeRecord,
  list,
  create,
  update,
  changeStatus,
  history,
};
