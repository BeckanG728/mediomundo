'use strict';

const express = require('express');
const { z } = require('zod');
const { getPool } = require('../../database/pool');
const { asyncHandler } = require('../../utils/asyncHandler');
const { requirePermission } = require('../../middlewares/auth');
const { validate } = require('../../middlewares/validate');
const { paginationFields, offsetOf, pageResult } = require('../../utils/pagination');

const auditQuerySchema = z.object({
  ...paginationFields,
  action: z.string().trim().max(60).optional(),
  entityType: z.string().trim().max(60).optional(),
  entityId: z.string().trim().max(64).optional(),
  userId: z.coerce.number().int().positive().optional(),
  from: z.string().datetime({ offset: true }).optional(),
  to: z.string().datetime({ offset: true }).optional(),
});

const router = express.Router();

// Solo lectura y solo para administración técnica (permiso audit.read).
router.get(
  '/',
  requirePermission('audit.read'),
  validate({ query: auditQuerySchema }),
  asyncHandler(async (req, res) => {
    const { page, pageSize, action, entityType, entityId, userId, from, to } = req.query;
    const where = [];
    const params = [];
    if (action) {
      where.push('action = ?');
      params.push(action);
    }
    if (entityType) {
      where.push('entity_type = ?');
      params.push(entityType);
    }
    if (entityId) {
      where.push('entity_id = ?');
      params.push(entityId);
    }
    if (userId) {
      where.push('user_id = ?');
      params.push(userId);
    }
    if (from) {
      where.push('created_at >= ?');
      params.push(new Date(from));
    }
    if (to) {
      where.push('created_at <= ?');
      params.push(new Date(to));
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const pool = getPool();
    const [{ total }] = await pool.query(`SELECT COUNT(*) AS total FROM audit_log ${whereSql}`, params);
    const rows = await pool.query(
      `SELECT id, user_id AS userId, username_snapshot AS username, action,
              entity_type AS entityType, entity_id AS entityId,
              ip_address AS ip, user_agent AS userAgent, details, created_at AS createdAt
       FROM audit_log ${whereSql} ORDER BY id DESC LIMIT ? OFFSET ?`,
      [...params, pageSize, offsetOf({ page, pageSize })],
    );
    res.json(pageResult(rows, Number(total), { page, pageSize }));
  }),
);

module.exports = router;
