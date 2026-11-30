'use strict';

// Validación de pagos por Tesorería: control interno indispensable del trámite
// externo, no un trámite interno independiente. Solo ADMINISTRATIVO miembro de
// TESORERIA con permiso payments.validate puede confirmar, observar o
// rechazar. El área competente no muta la validación (solo la consulta).
// El estado vigente es la última fila; las correcciones son nuevas filas auditadas.

const { z } = require('zod');
const { getPool, withTransaction } = require('../../database/pool');
const { audit } = require('../../utils/audit');
const { badRequest, forbidden, notFound } = require('../../utils/errors');
const { findByNumber } = require('./service');
const { getById: getApplicantById } = require('../applicants/service');
const { requireAreaMember, nextCode } = require('../area-modules');
const { offsetOf, pageResult, paginationFields } = require('../../utils/pagination');

const queueQuerySchema = z.object({ ...paginationFields });

const TREASURY_AREA = 'TESORERIA';

const STATUSES = ['PENDIENTE', 'CONFIRMADO', 'OBSERVADO', 'RECHAZADO'];

const paymentValidationSchema = z.object({
  status: z.enum(['CONFIRMADO', 'OBSERVADO', 'RECHAZADO']),
  notes: z.string().trim().min(1, 'El motivo es obligatorio').max(2000),
  documentId: z.coerce.number().int().positive().nullable().optional(),
  operationRef: z.string().trim().max(100).nullable().optional(),
  paidAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha inválida (AAAA-MM-DD)').nullable().optional(),
  // Sin amount: el importe siempre es el del trámite (catálogo); si el cliente
  // lo envía, zod lo descarta. Ingreso manual = errores.
  currency: z.string().trim().length(3).nullable().optional(),
  entityChannel: z.string().trim().max(150).nullable().optional(),
  concepto: z.string().trim().max(200).nullable().optional(),
});

function toPublic(row) {
  return {
    id: row.id,
    status: row.status,
    notes: row.notes,
    documentId: row.document_id,
    operationRef: row.operation_ref,
    paidAt: row.paid_at,
    amount: row.amount === null || row.amount === undefined ? null : String(row.amount),
    currency: row.currency,
    entityChannel: row.entity_channel,
    concepto: row.concepto,
    createdBy: row.created_by_username,
    createdAt: row.created_at,
  };
}

async function currentStatus(conn, recordId) {
  const [row] = await conn.execute(
    'SELECT status FROM record_payment_validations WHERE record_id = ? ORDER BY id DESC LIMIT 1',
    [recordId],
  );
  return row ? row.status : null;
}

// Acceso por tarea: Tesorería solo consulta expedientes con pago requerido
// (requiere_pago=1); sin tarea de pago no hay acceso por esta vía.
async function taskRecord({ number, auth }) {
  const record = await findByNumber(number);
  if (!record) throw notFound('Expediente no encontrado');
  const [proc] = await getPool().query('SELECT requiere_pago FROM procedure_catalog WHERE id = ?', [record.procedure_id]);
  if (!proc || Number(proc.requiere_pago) !== 1) throw notFound('Expediente no encontrado');
  return record;
}

async function list({ number, auth }) {
  const record = await taskRecord({ number, auth });
  const rows = await getPool().query(
    `SELECT id, status, notes, document_id, operation_ref, paid_at, amount, currency,
            entity_channel, concepto, created_by_username, created_at
     FROM record_payment_validations WHERE record_id = ? ORDER BY id`,
    [record.id],
  );
  const applicant = await getApplicantById(record.applicant_id);
  return {
    record: {
      number: record.record_number,
      procedure: { code: record.procedure_code, name: record.procedure_name },
      area: { code: record.area_code, name: record.area_name },
      subject: record.subject,
      status: record.status,
      applicant: applicant
        ? { fullName: applicant.fullName, docType: applicant.docType, docNumber: applicant.docNumber }
        : null,
    },
    validations: rows.map(toPublic),
  };
}

async function validatePayment({ number, data, actor, meta }) {
  if (!actor.permissions.includes('payments.validate')) {
    throw forbidden('No tiene permisos para validar pagos');
  }
  requireAreaMember(actor, TREASURY_AREA);
  return withTransaction(async (conn) => {
    const [record] = await conn.execute('SELECT * FROM records WHERE record_number = ?', [number]);
    if (!record) throw notFound('Expediente no encontrado');
    const [proc] = await conn.execute(
      'SELECT id, name, requiere_pago, monto, moneda FROM procedure_catalog WHERE id = ?',
      [record.procedure_id],
    );
    if (!proc || Number(proc.requiere_pago) !== 1) {
      throw badRequest('El trámite no requiere validación de pago');
    }
    if (data.documentId !== undefined && data.documentId !== null) {
      const [doc] = await conn.execute(
        "SELECT id FROM documents WHERE id = ? AND record_id = ? AND doc_type = 'VOUCHER_PAGO'",
        [data.documentId, record.id],
      );
      if (!doc) throw badRequest('El documento debe ser un comprobante de pago del expediente');
    }
    if (data.status === 'CONFIRMADO' && (data.documentId === undefined || data.documentId === null)) {
      const [{ n }] = await conn.execute(
        "SELECT COUNT(*) AS n FROM documents WHERE record_id = ? AND doc_type = 'VOUCHER_PAGO'",
        [record.id],
      );
      if (Number(n) === 0) throw badRequest('Para confirmar se requiere un comprobante de pago adjunto');
    }
    // Ingreso automático y único por expediente: se decide ANTES de insertar
    // la validación (si no, el conteo incluiría la fila recién creada).
    // El valor del trámite se registra como INGRESO en la misma transacción
    // (sin registro manual de tesorería). Confirmaciones posteriores no duplican.
    let alreadyConfirmed = false;
    if (data.status === 'CONFIRMADO') {
      const [prior] = await conn.execute(
        "SELECT COUNT(*) AS n FROM record_payment_validations WHERE record_id = ? AND status = 'CONFIRMADO'",
        [record.id],
      );
      alreadyConfirmed = Number(prior.n) > 0;
    }
    // Importe estricto del trámite (el operador no lo digita): se valida antes
    // de registrar para no dejar validaciones huérfanas sin ingreso.
    let catalogAmount = null;
    if (data.status === 'CONFIRMADO') {
      catalogAmount = proc.monto === null ? null : Number(proc.monto);
      if (catalogAmount === null || !(catalogAmount > 0)) {
        throw badRequest('El trámite no tiene importe registrado; actualice el catálogo');
      }
    }
    const result = await conn.execute(
      `INSERT INTO record_payment_validations
        (record_id, document_id, operation_ref, paid_at, amount, currency, entity_channel, concepto,
         status, notes, created_by, created_by_username)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        record.id,
        data.documentId ?? null,
        data.operationRef ?? null,
        data.paidAt ?? null,
        catalogAmount,
        data.currency || proc.moneda || 'PEN',
        data.entityChannel ?? null,
        data.concepto ?? null,
        data.status,
        data.notes.trim(),
        actor.userId,
        actor.username,
      ],
    );
    let incomeCode = null;
    if (data.status === 'CONFIRMADO' && !alreadyConfirmed) {
      const [treasuryArea] = await conn.execute('SELECT id FROM areas WHERE code = ?', [TREASURY_AREA]);
      incomeCode = await nextCode(conn, 'TES');
      await conn.execute(
        `INSERT INTO treasury_operations (code, operation_type, concept, amount, operation_date, observations, area_id, registered_by)
         VALUES (?, 'INGRESO', ?, ?, ?, ?, ?, ?)`,
        [
          incomeCode,
          data.concepto?.trim() || `Pago ${proc.name} ${number}`,
          catalogAmount,
          data.paidAt || new Date().toISOString().slice(0, 10),
          `Pago confirmado del expediente ${number} (validación ${result.insertId})`,
          treasuryArea.id,
          actor.userId,
        ],
      );
    }
    await audit(conn, {
      userId: actor.userId, username: actor.username, action: 'payments.validated',
      entityType: 'record', entityId: number, ip: meta.ip, userAgent: meta.userAgent,
      details: { status: data.status, validationId: result.insertId, incomeCode },
    });
    return result.insertId;
  });
}

// Cola de Tesorería: expedientes con pago requerido y su estado vigente
// (PENDIENTE si nunca se validó), con solicitante, trámite y vouchers.
// Pendientes primero; solo ADMINISTRATIVO de TESORERIA con payments.validate.
async function queue({ auth, page, pageSize }) {
  if (!auth.permissions.includes('payments.validate')) {
    throw forbidden('No tiene permisos para validar pagos');
  }
  requireAreaMember(auth, TREASURY_AREA);
  const pool = getPool();
  const from = `FROM records r
    JOIN procedure_catalog p ON p.id = r.procedure_id AND p.requiere_pago = 1
    JOIN applicants ap ON ap.id = r.applicant_id
    LEFT JOIN record_payment_validations v ON v.record_id = r.id
    LEFT JOIN record_payment_validations vnew ON vnew.record_id = r.id AND vnew.id > v.id
    WHERE vnew.id IS NULL`;
  const [{ total }] = await pool.query(`SELECT COUNT(*) AS total ${from}`);
  const rows = await pool.query(
    `SELECT r.record_number AS number, r.subject, r.status, r.received_at AS receivedAt,
            p.code AS procedureCode, p.name AS procedureName, p.monto, p.moneda,
            ap.full_name AS applicantName, ap.doc_type AS applicantDocType, ap.doc_number AS applicantDocNumber,
            COALESCE(v.status, 'PENDIENTE') AS paymentStatus,
            (SELECT COUNT(*) FROM documents d WHERE d.record_id = r.id AND d.doc_type = 'VOUCHER_PAGO') AS voucherCount
     ${from}
     ORDER BY (COALESCE(v.status, 'PENDIENTE') = 'CONFIRMADO'), r.id DESC
     LIMIT ? OFFSET ?`,
    [pageSize, offsetOf({ page, pageSize })],
  );
  return pageResult(
    rows.map((r) => ({
      number: r.number,
      subject: r.subject,
      status: r.status,
      receivedAt: r.receivedAt,
      procedure: { code: r.procedureCode, name: r.procedureName, monto: r.monto === null ? null : String(r.monto), moneda: r.moneda },
      applicant: { fullName: r.applicantName, docType: r.applicantDocType, docNumber: r.applicantDocNumber },
      paymentStatus: r.paymentStatus,
      voucherCount: Number(r.voucherCount),
    })),
    Number(total),
    { page, pageSize },
  );
}

module.exports = { list, queue, queueQuerySchema, validatePayment, currentStatus, paymentValidationSchema, TREASURY_AREA, STATUSES };
