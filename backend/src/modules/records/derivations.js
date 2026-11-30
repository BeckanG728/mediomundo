'use strict';

const { z } = require('zod');
const { getPool, withTransaction } = require('../../database/pool');
const { audit } = require('../../utils/audit');
const { forbidden, notFound, badRequest } = require('../../utils/errors');
const { findByNumber, canRead, canWrite, TERMINAL } = require('./service');
const { ENABLED_DESTINATIONS } = require('../area-modules');

// Estados del documento desde los que se puede derivar. El envío entre áreas
// tiene su propio estado (derivations.status): el documento solo refleja DERIVADO.
const DERIVABLE_FROM = new Set(['PENDIENTE', 'EN_TRAMITE', 'OBSERVADO', 'RECHAZADO']);

const derivationCreateSchema = z.object({
  toAreaCode: z.string().trim().min(1, 'El área destino es obligatoria').max(40),
  reason: z.string().trim().min(1, 'El motivo es obligatorio').max(1000),
});

const rejectionSchema = z.object({
  reason: z.string().trim().min(1, 'El motivo del rechazo es obligatorio').max(1000),
});

function toPublic(row) {
  return {
    id: row.id,
    fromAreaCode: row.from_area_code,
    toAreaCode: row.to_area_code,
    status: row.status,
    reason: row.reason,
    derivedBy: row.derived_by_username,
    derivedAt: row.created_at,
    receivedAt: row.received_at,
    receivedBy: row.received_by_username,
    rejectedAt: row.rejected_at,
    rejectedBy: row.rejected_by_username,
    rejectReason: row.reject_reason,
  };
}

const BASE_SELECT = `SELECT d.id, fa.code AS from_area_code, ta.code AS to_area_code, d.status, d.reason,
  d.derived_by_username, d.created_at, d.received_at, d.received_by_username,
  d.rejected_at, d.rejected_by_username, d.reject_reason
  FROM derivations d
  JOIN areas fa ON fa.id = d.from_area_id
  JOIN areas ta ON ta.id = d.to_area_id
  WHERE d.record_id = ? ORDER BY d.id`;

async function list({ number, auth }) {
  const record = await findByNumber(number);
  if (!record || !canRead(auth, record)) {
    throw notFound('Expediente no encontrado');
  }
  const rows = await getPool().query(BASE_SELECT, [record.id]);
  return rows.map(toPublic);
}

/**
 * Deriva el expediente a otra área: cambia el área responsable, deja el
 * documento en DERIVADO y el envío en ENVIADA hasta la recepción.
 * Exige records.derive y escritura sobre el área de origen (o lectura global).
 */
async function derive({ number, toAreaCode, reason, actor, meta }) {
  await withTransaction(async (conn) => {
    const [record] = await conn.execute('SELECT * FROM records WHERE record_number = ?', [number]);
    if (!record) throw notFound('Expediente no encontrado');
    if (!canRead(actor, record) || !canWrite(actor, record)) {
      throw forbidden('No tiene acceso a este expediente');
    }
    if (!actor.permissions.includes('records.derive')) {
      throw forbidden('No tiene permisos para derivar expedientes');
    }
    if (TERMINAL.has(record.status)) throw badRequest(`El expediente está ${record.status} y ya no admite derivaciones`);
    if (record.status === 'DERIVADO') {
      throw badRequest('El expediente ya está derivado y pendiente de recepción');
    }
    if (!DERIVABLE_FROM.has(record.status)) {
      throw badRequest(`No se puede derivar un expediente en estado ${record.status}`);
    }
    // Recepción permitida con pago pendiente: el expediente puede derivarse
    // entre destinos habilitados y Tesorería valida por tarea complementaria
    // (sin ser destino), pero la atención sustantiva (EN_TRAMITE/ATENDIDO/
    // ARCHIVADO) queda bloqueada en service.changeStatus hasta CONFIRMADO.
    // Sin duplicar el expediente.
    const [toArea] = await conn.execute('SELECT id, code FROM areas WHERE code = ?', [toAreaCode]);
    if (!toArea) throw badRequest(`El área ${toAreaCode} no existe`);
    if (!ENABLED_DESTINATIONS.includes(toArea.code)) {
      throw badRequest(`El área ${toAreaCode} no está habilitada como destino en esta etapa`);
    }
    if (toArea.id === record.area_id) throw badRequest('El área destino debe ser distinta de la actual');

    await conn.execute('UPDATE records SET area_id = ?, status = ? WHERE id = ?', [toArea.id, 'DERIVADO', record.id]);
    await conn.execute(
      `INSERT INTO derivations (record_id, from_area_id, to_area_id, status, reason, derived_by, derived_by_username)
       VALUES (?, ?, ?, 'ENVIADA', ?, ?, ?)`,
      [record.id, record.area_id, toArea.id, reason.trim(), actor.userId, actor.username],
    );
    const [fromArea] = await conn.execute('SELECT code FROM areas WHERE id = ?', [record.area_id]);
    await conn.execute(
      `INSERT INTO record_status_history (record_id, from_status, to_status, changed_by, changed_by_username, notes)
       VALUES (?, ?, 'DERIVADO', ?, ?, ?)`,
      [record.id, record.status, actor.userId, actor.username, `Derivado de ${fromArea.code} a ${toArea.code}: ${reason.trim()}`],
    );
    await audit(conn, {
      userId: actor.userId, username: actor.username, action: 'records.derived',
      entityType: 'record', entityId: number, ip: meta.ip, userAgent: meta.userAgent,
      details: { from: fromArea.code, to: toArea.code },
    });
  });
}

/**
 * Recepción por el área destino: el envío pasa a ACEPTADA y el documento a
 * PENDIENTE (a la espera de atención). Exige records.attend y pertenencia al
 * área destino (la lectura global no basta: la recepción es del área).
 */
async function receive({ number, actor, meta }) {
  await withTransaction(async (conn) => {
    const [record] = await conn.execute('SELECT * FROM records WHERE record_number = ?', [number]);
    if (!record) throw notFound('Expediente no encontrado');
    if (record.status !== 'DERIVADO') throw badRequest('El expediente no está pendiente de recepción');
    if (!actor.permissions.includes('records.attend')) {
      throw forbidden('No tiene permisos para recibir expedientes');
    }
    if (!actor.areaIds.includes(record.area_id)) {
      throw forbidden('Solo el área destino puede confirmar la recepción');
    }
    const [pending] = await conn.execute(
      "SELECT id FROM derivations WHERE record_id = ? AND status = 'ENVIADA' ORDER BY id DESC LIMIT 1",
      [record.id],
    );
    if (!pending) throw badRequest('No hay derivaciones pendientes de recepción');
    await conn.execute(
      `UPDATE derivations SET status = 'ACEPTADA', received_at = CURRENT_TIMESTAMP(3),
        received_by = ?, received_by_username = ? WHERE id = ?`,
      [actor.userId, actor.username, pending.id],
    );
    await conn.execute("UPDATE records SET status = 'PENDIENTE' WHERE id = ?", [record.id]);
    await conn.execute(
      `INSERT INTO record_status_history (record_id, from_status, to_status, changed_by, changed_by_username, notes)
       VALUES (?, 'DERIVADO', 'PENDIENTE', ?, ?, ?)`,
      [record.id, actor.userId, actor.username, 'Recepción del área destino'],
    );
    await audit(conn, {
      userId: actor.userId, username: actor.username, action: 'records.received',
      entityType: 'record', entityId: number, ip: meta.ip, userAgent: meta.userAgent,
    });
  });
}

/**
 * Rechazo de la derivación por el área destino (falta de competencia,
 * duplicada o mal asignada): el envío pasa a RECHAZADA con motivo y el
 * documento vuelve al área derivante en estado RECHAZADO para reasignar.
 * Exige records.attend y pertenencia al área destino. No es arbitrario:
 * requiere motivo y deja acción posterior definida (re-derivar o anular).
 */
async function reject({ number, reason, actor, meta }) {
  await withTransaction(async (conn) => {
    const [record] = await conn.execute('SELECT * FROM records WHERE record_number = ?', [number]);
    if (!record) throw notFound('Expediente no encontrado');
    if (record.status !== 'DERIVADO') throw badRequest('Solo se puede rechazar una derivación pendiente');
    if (!actor.permissions.includes('records.attend')) {
      throw forbidden('No tiene permisos para rechazar derivaciones');
    }
    if (!actor.areaIds.includes(record.area_id)) {
      throw forbidden('Solo el área destino puede rechazar la derivación');
    }
    const [pending] = await conn.execute(
      "SELECT id, from_area_id FROM derivations WHERE record_id = ? AND status = 'ENVIADA' ORDER BY id DESC LIMIT 1",
      [record.id],
    );
    if (!pending) throw badRequest('No hay derivaciones pendientes de rechazo');
    await conn.execute(
      `UPDATE derivations SET status = 'RECHAZADA', rejected_at = CURRENT_TIMESTAMP(3),
        rejected_by = ?, rejected_by_username = ?, reject_reason = ? WHERE id = ?`,
      [actor.userId, actor.username, reason.trim(), pending.id],
    );
    await conn.execute('UPDATE records SET area_id = ?, status = ? WHERE id = ?', [pending.from_area_id, 'RECHAZADO', record.id]);
    await conn.execute(
      `INSERT INTO record_status_history (record_id, from_status, to_status, changed_by, changed_by_username, notes)
       VALUES (?, 'DERIVADO', 'RECHAZADO', ?, ?, ?)`,
      [record.id, actor.userId, actor.username, `Rechazo de la derivación: ${reason.trim()}`],
    );
    await audit(conn, {
      userId: actor.userId, username: actor.username, action: 'records.rejected',
      entityType: 'record', entityId: number, ip: meta.ip, userAgent: meta.userAgent,
      details: { reason: reason.trim() },
    });
  });
}

module.exports = { list, derive, receive, reject, derivationCreateSchema, rejectionSchema };
