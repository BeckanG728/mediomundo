'use strict';

// Seguridad Ciudadana: incidencias con clasificación, estados, responsables
// autorizados, actuaciones/resultados e historial. Acceso restringido a
// usuarios expresamente autorizados (miembros del área).

const express = require('express');
const { z } = require('zod');
const { getPool, withTransaction } = require('../../database/pool');
const { asyncHandler } = require('../../utils/asyncHandler');
const { requirePermission } = require('../../middlewares/auth');
const { validate } = require('../../middlewares/validate');
const { audit, requestMeta } = require('../../utils/audit');
const { paginationFields, offsetOf, pageResult, escapeLike } = require('../../utils/pagination');
const { notFound, badRequest, forbidden, invalidTransition } = require('../../utils/errors');
const { nextCode, moduleAreaId, requireAreaMember } = require('../area-modules');

const AREA = 'SEGURIDAD_CIUDADANA';

const CLASSIFICATIONS = ['ROBO', 'ALTERCADO', 'EMERGENCIA', 'VIAL', 'OTRO'];
const STATUSES = ['REGISTRADA', 'EN_ATENCION', 'RESUELTA', 'DESESTIMADA'];
const PRIORITIES = ['BAJA', 'MEDIA', 'ALTA'];

// Transiciones válidas de la incidencia.
const TRANSITIONS = {
  REGISTRADA: ['EN_ATENCION', 'DESESTIMADA'],
  EN_ATENCION: ['RESUELTA', 'DESESTIMADA'],
  RESUELTA: [],
  DESESTIMADA: [],
};

const incidentCreateSchema = z.object({
  title: z.string().trim().min(1).max(300),
  description: z.string().trim().min(1, 'La descripción es obligatoria').max(5000),
  classification: z.enum(CLASSIFICATIONS),
  priority: z.enum(PRIORITIES).default('MEDIA'),
  assignedTo: z.string().trim().min(1).max(50).nullable().optional(),
  occurredAt: z.string().datetime({ offset: true }).nullable().optional(),
});

const incidentUpdateSchema = z.object({
  title: z.string().trim().min(1).max(300).optional(),
  description: z.string().trim().min(1).max(5000).optional(),
  classification: z.enum(CLASSIFICATIONS).optional(),
  priority: z.enum(PRIORITIES).optional(),
  status: z.enum(STATUSES).optional(),
  assignedTo: z.string().trim().min(1).max(50).nullable().optional(),
  result: z.string().trim().max(5000).nullable().optional(),
  notes: z.string().trim().max(2000).nullable().optional(),
  occurredAt: z.string().datetime({ offset: true }).nullable().optional(),
});

const incidentListQuerySchema = z.object({
  ...paginationFields,
  search: z.string().trim().max(100).optional(),
  classification: z.enum(CLASSIFICATIONS).optional(),
  status: z.enum(STATUSES).optional(),
  priority: z.enum(PRIORITIES).optional(),
});

const idParamSchema = z.object({ id: z.coerce.number().int().positive() });

function guard(auth) {
  if (!auth.permissions.includes('modules.area.read')) throw forbidden('Sin acceso al módulo del área');
  // Información sensible: solo miembros del área, sin excepciones globales.
  requireAreaMember(auth, AREA);
}

const BASE_SELECT = `SELECT i.id, i.code, i.title, i.description, i.classification, i.status, i.priority,
  u.username AS assignedTo, i.result, i.occurred_at AS occurredAt,
  r.username AS registeredBy, i.created_at AS createdAt, i.updated_at AS updatedAt
  FROM security_incidents i
  LEFT JOIN users u ON u.id = i.assigned_to
  LEFT JOIN users r ON r.id = i.registered_by`;

/** El responsable debe ser un usuario activo del área de Seguridad Ciudadana. */
async function resolveAssignee(conn, username) {
  if (username === null || username === undefined) return null;
  const [user] = await conn.execute(
    `SELECT u.id, u.is_active FROM users u
     JOIN user_areas ua ON ua.user_id = u.id
     JOIN areas a ON a.id = ua.area_id AND a.code = ?
     WHERE u.username = ?`,
    [AREA, username],
  );
  if (!user) throw badRequest(`El responsable ${username} no pertenece a Seguridad Ciudadana`);
  if (!user.is_active) throw badRequest(`El responsable ${username} está inactivo`);
  return user.id;
}

const router = express.Router();

router.get(
  '/',
  requirePermission('modules.area.read'),
  validate({ query: incidentListQuerySchema }),
  asyncHandler(async (req, res) => {
    guard(req.auth);
    const { page, pageSize, search, classification, status, priority } = req.query;
    const pool = getPool();
    const [area] = await pool.query('SELECT id FROM areas WHERE code = ?', [AREA]);
    const where = ['i.area_id = ?'];
    const params = [area.id];
    if (search) {
      where.push("(i.title LIKE ? ESCAPE '!' OR i.code LIKE ? ESCAPE '!')");
      const like = `%${escapeLike(search)}%`;
      params.push(like, like);
    }
    if (classification) {
      where.push('i.classification = ?');
      params.push(classification);
    }
    if (status) {
      where.push('i.status = ?');
      params.push(status);
    }
    if (priority) {
      where.push('i.priority = ?');
      params.push(priority);
    }
    const whereSql = `WHERE ${where.join(' AND ')}`;
    const [{ total }] = await pool.query(`SELECT COUNT(*) AS total FROM security_incidents i ${whereSql}`, params);
    const rows = await pool.query(
      `${BASE_SELECT} ${whereSql} ORDER BY i.id DESC LIMIT ? OFFSET ?`,
      [...params, pageSize, offsetOf({ page, pageSize })],
    );
    res.json(pageResult(rows, Number(total), { page, pageSize }));
  }),
);

router.post(
  '/',
  requirePermission('modules.area.write'),
  validate({ body: incidentCreateSchema }),
  asyncHandler(async (req, res) => {
    guard(req.auth);
    const code = await withTransaction(async (conn) => {
      const areaId = await moduleAreaId(conn, AREA);
      const assigneeId = await resolveAssignee(conn, req.body.assignedTo ?? null);
      const generated = await nextCode(conn, 'SEG');
      const result = await conn.execute(
        `INSERT INTO security_incidents (code, title, description, classification, priority, assigned_to, occurred_at, area_id, registered_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          generated, req.body.title.trim(), req.body.description.trim(), req.body.classification,
          req.body.priority, assigneeId,
          req.body.occurredAt ? new Date(req.body.occurredAt) : null,
          areaId, req.auth.userId,
        ],
      );
      await conn.execute(
        `INSERT INTO security_incident_history (incident_id, from_status, to_status, changed_by, changed_by_username, notes)
         VALUES (?, NULL, 'REGISTRADA', ?, ?, ?)`,
        [result.insertId, req.auth.userId, req.auth.username, 'Registro de la incidencia'],
      );
      await audit(conn, {
        userId: req.auth.userId, username: req.auth.username, action: 'security.incident.created',
        entityType: 'security_incident', entityId: generated, ...requestMeta(req),
      });
      return generated;
    });
    res.status(201).json({ incident: { code } });
  }),
);

router.get(
  '/:id',
  requirePermission('modules.area.read'),
  validate({ params: idParamSchema }),
  asyncHandler(async (req, res) => {
    guard(req.auth);
    const [areaRow] = await getPool().query('SELECT id FROM areas WHERE code = ?', [AREA]);
    const [row] = await getPool().query(`${BASE_SELECT} WHERE i.id = ? AND i.area_id = ?`, [req.params.id, areaRow.id]);
    if (!row) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Incidencia no encontrada' } });
      return;
    }
    const history = await getPool().query(
      `SELECT from_status AS fromStatus, to_status AS toStatus, changed_by_username AS changedBy,
              notes, created_at AS createdAt
       FROM security_incident_history WHERE incident_id = ? ORDER BY id`,
      [req.params.id],
    );
    res.json({ incident: row, history });
  }),
);

router.patch(
  '/:id',
  requirePermission('modules.area.write'),
  validate({ params: idParamSchema, body: incidentUpdateSchema }),
  asyncHandler(async (req, res) => {
    guard(req.auth);
    if (Object.keys(req.body).length === 0) throw badRequest('No hay cambios para aplicar');
    await withTransaction(async (conn) => {
      const [areaRow2] = await conn.execute('SELECT id FROM areas WHERE code = ?', [AREA]);
      const [existing] = await conn.execute('SELECT id, status FROM security_incidents WHERE id = ? AND area_id = ?', [req.params.id, areaRow2.id]);
      if (!existing) throw notFound('Incidencia no encontrada');
      // Cierre: en RESUELTA/DESESTIMADA no se editan datos operativos; solo notas de historial.
      const TERMINAL_CLOSED = new Set(['RESUELTA', 'DESESTIMADA']);
      if (TERMINAL_CLOSED.has(existing.status)) {
        const extra = Object.keys(req.body).filter((k) => k !== 'notes');
        if (extra.length > 0) throw invalidTransition(`La incidencia está ${existing.status} y ya no admite cambios`);
      }
      if (req.body.status !== undefined) {
        if (!TRANSITIONS[existing.status].includes(req.body.status)) {
          throw invalidTransition(`Transición no permitida de ${existing.status} a ${req.body.status}`);
        }
        if (req.body.status === 'RESUELTA' && (!req.body.result || !req.body.result.trim())) {
          const [current] = await conn.execute('SELECT result FROM security_incidents WHERE id = ?', [req.params.id]);
          if (!current.result) throw badRequest('El resultado es obligatorio para resolver');
        }
      }
      const sets = [];
      const params = [];
      for (const [field, column] of [
        ['title', 'title'],
        ['description', 'description'],
        ['classification', 'classification'],
        ['priority', 'priority'],
        ['status', 'status'],
        ['result', 'result'],
      ]) {
        if (req.body[field] !== undefined) {
          sets.push(`${column} = ?`);
          params.push(typeof req.body[field] === 'string' ? req.body[field].trim() || null : req.body[field]);
        }
      }
      if (req.body.assignedTo !== undefined) {
        sets.push('assigned_to = ?');
        params.push(await resolveAssignee(conn, req.body.assignedTo));
      }
      if (req.body.occurredAt !== undefined) {
        sets.push('occurred_at = ?');
        params.push(req.body.occurredAt ? new Date(req.body.occurredAt) : null);
      }
      params.push(req.params.id);
      if (sets.length > 0) {
        await conn.execute(`UPDATE security_incidents SET ${sets.join(', ')} WHERE id = ?`, params);
      }
      if (req.body.status !== undefined || req.body.notes !== undefined) {
        await conn.execute(
          `INSERT INTO security_incident_history (incident_id, from_status, to_status, changed_by, changed_by_username, notes)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [req.params.id, existing.status, req.body.status ?? existing.status, req.auth.userId, req.auth.username, req.body.notes?.trim() || null],
        );
      }
      await audit(conn, {
        userId: req.auth.userId, username: req.auth.username, action: 'security.incident.updated',
        entityType: 'security_incident', entityId: req.params.id, ...requestMeta(req),
      });
    });
    res.json({ ok: true });
  }),
);

module.exports = router;
