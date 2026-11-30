'use strict';

const express = require('express');
const { z } = require('zod');
const { getPool } = require('../../database/pool');
const { asyncHandler } = require('../../utils/asyncHandler');
const { requirePermission } = require('../../middlewares/auth');
const { validate } = require('../../middlewares/validate');
const { audit, requestMeta } = require('../../utils/audit');
const { conflict, notFound, badRequest } = require('../../utils/errors');

const CODE_RE = /^[A-Z0-9_]{2,40}$/;

const areaCreateSchema = z.object({
  code: z.string().trim().min(2).max(40).regex(CODE_RE, 'Código inválido (A-Z, 0-9, _)'),
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(500).nullable().optional(),
  isActive: z.boolean().default(true),
  parentCode: z.string().trim().min(2).max(40).regex(CODE_RE, 'Código inválido (A-Z, 0-9, _)').nullable().optional(),
});

const areaUpdateSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().trim().max(500).nullable().optional(),
  isActive: z.boolean().optional(),
});

const router = express.Router();

const AREA_SELECT = `SELECT a.code, a.name, a.description, a.area_type AS areaType,
  p.code AS parentCode, a.is_active AS isActive, a.created_at AS createdAt, a.updated_at AS updatedAt
  FROM areas a LEFT JOIN areas p ON p.id = a.parent_id`;

router.get(
  '/',
  requirePermission('areas.read'),
  asyncHandler(async (req, res) => {
    const rows = await getPool().query(`${AREA_SELECT} ORDER BY a.code`);
    res.json({ areas: rows.map((r) => ({ ...r, isActive: r.isActive === 1 })) });
  }),
);

router.get(
  '/:code',
  requirePermission('areas.read'),
  asyncHandler(async (req, res) => {
    const [area] = await getPool().query(
      `${AREA_SELECT} WHERE a.code = ?`,
      [req.params.code],
    );
    if (!area) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Área no encontrada' } });
      return;
    }
    res.json({ area: { ...area, isActive: area.isActive === 1 } });
  }),
);

router.post(
  '/',
  requirePermission('areas.write'),
  validate({ body: areaCreateSchema }),
  asyncHandler(async (req, res) => {
    const pool = getPool();
    try {
      // Con padre indicado se registra como SUBAREA; sin padre, como AREA.
      let parentId = null;
      let areaType = 'AREA';
      if (req.body.parentCode) {
        if (req.body.parentCode === req.body.code) throw badRequest('Un área no puede depender de sí misma');
        const [parent] = await pool.query(
          "SELECT id FROM areas WHERE code = ? AND area_type = 'AREA'",
          [req.body.parentCode],
        );
        if (!parent) throw badRequest(`El área padre ${req.body.parentCode} no existe o no es un área principal`);
        parentId = parent.id;
        areaType = 'SUBAREA';
      }
      await pool.query('INSERT INTO areas (code, name, description, is_active, parent_id, area_type) VALUES (?, ?, ?, ?, ?, ?)', [
        req.body.code,
        req.body.name.trim(),
        req.body.description ?? null,
        req.body.isActive ? 1 : 0,
        parentId,
        areaType,
      ]);
    } catch (err) {
      if (err && err.code === 'ER_DUP_ENTRY') throw conflict('El código de área ya existe');
      throw err;
    }
    await audit(pool, {
      userId: req.auth.userId, username: req.auth.username, action: 'areas.created',
      entityType: 'area', entityId: req.body.code, ...requestMeta(req), details: req.body,
    });
    res.status(201).json({ area: { code: req.body.code, name: req.body.name } });
  }),
);

router.patch(
  '/:code',
  requirePermission('areas.write'),
  validate({ body: areaUpdateSchema }),
  asyncHandler(async (req, res) => {
    if (Object.keys(req.body).length === 0) throw badRequest('No hay cambios para aplicar');
    const pool = getPool();
    const [existing] = await pool.query('SELECT code FROM areas WHERE code = ?', [req.params.code]);
    if (!existing) throw notFound('Área no encontrada');
    const sets = [];
    const params = [];
    if (req.body.name !== undefined) {
      sets.push('name = ?');
      params.push(req.body.name.trim());
    }
    if (req.body.description !== undefined) {
      sets.push('description = ?');
      params.push(req.body.description);
    }
    if (req.body.isActive !== undefined) {
      sets.push('is_active = ?');
      params.push(req.body.isActive ? 1 : 0);
    }
    params.push(req.params.code);
    await pool.query(`UPDATE areas SET ${sets.join(', ')} WHERE code = ?`, params);
    await audit(pool, {
      userId: req.auth.userId, username: req.auth.username, action: 'areas.updated',
      entityType: 'area', entityId: req.params.code, ...requestMeta(req), details: req.body,
    });
    res.json({ ok: true });
  }),
);

module.exports = router;
