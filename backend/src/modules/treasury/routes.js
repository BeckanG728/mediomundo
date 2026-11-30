'use strict';

// Tesorería: historial de solo lectura de los ingresos registrados
// automáticamente al confirmar pagos de trámites (ver
// records/payment-validations.js). Sin registro manual ni rentas: el alta
// de operaciones la genera el propio backend en la misma transacción de la
// confirmación. Todo limitado al área TESORERIA con payments.validate.

const express = require('express');
const { z } = require('zod');
const { getPool } = require('../../database/pool');
const { asyncHandler } = require('../../utils/asyncHandler');
const { requirePermission } = require('../../middlewares/auth');
const { validate } = require('../../middlewares/validate');
const { paginationFields, offsetOf, pageResult } = require('../../utils/pagination');
const { forbidden } = require('../../utils/errors');
const { requireAreaMember } = require('../area-modules');

const AREA = 'TESORERIA';

const treasuryListQuerySchema = z.object({
  ...paginationFields,
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

function guard(auth) {
  if (!auth.permissions.includes('payments.validate')) throw forbidden('Sin acceso a Tesorería');
  requireAreaMember(auth, AREA);
}

const treasuryRouter = express.Router();

treasuryRouter.get(
  '/',
  requirePermission('payments.validate'),
  validate({ query: treasuryListQuerySchema }),
  asyncHandler(async (req, res) => {
    guard(req.auth);
    const { page, pageSize, from, to } = req.query;
    const pool = getPool();
    const [area] = await pool.query('SELECT id FROM areas WHERE code = ?', [AREA]);
    const where = ['t.area_id = ?'];
    const params = [area.id];
    if (from) {
      where.push('t.operation_date >= ?');
      params.push(from);
    }
    if (to) {
      where.push('t.operation_date <= ?');
      params.push(to);
    }
    const whereSql = `WHERE ${where.join(' AND ')}`;
    const [{ total }] = await pool.query(`SELECT COUNT(*) AS total FROM treasury_operations t ${whereSql}`, params);
    const rows = await pool.query(
      `SELECT t.id, t.code, t.operation_type AS operationType, t.concept, t.amount, t.operation_date AS operationDate,
              t.observations, u.username AS registeredBy, t.created_at AS createdAt
       FROM treasury_operations t LEFT JOIN users u ON u.id = t.registered_by
       ${whereSql} ORDER BY t.operation_date DESC, t.id DESC LIMIT ? OFFSET ?`,
      [...params, pageSize, offsetOf({ page, pageSize })],
    );
    const [sums] = await pool.query(
      `SELECT COALESCE(SUM(CASE WHEN operation_type = 'INGRESO' THEN amount END), 0) AS ingresos
       FROM treasury_operations t ${whereSql}`,
      params,
    );
    res.json({ ...pageResult(rows, Number(total), { page, pageSize }), sums });
  }),
);

module.exports = { treasuryRouter };
