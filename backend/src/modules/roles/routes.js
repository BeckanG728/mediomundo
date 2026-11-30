'use strict';

const { getPool } = require('../../database/pool');
const { asyncHandler } = require('../../utils/asyncHandler');
const { requirePermission } = require('../../middlewares/auth');
const { ROLE_AREAS } = require('../area-modules');

async function listRoles() {
  const pool = getPool();
  const roles = await pool.query('SELECT code, name, description, is_system FROM roles ORDER BY code');
  const permRows = await pool.query(
    `SELECT r.code AS role_code, p.code AS permission
     FROM role_permissions rp
     JOIN roles r ON r.id = rp.role_id
     JOIN permissions p ON p.id = rp.permission_id
     ORDER BY r.code, p.code`,
  );
  const allPerms = await pool.query('SELECT code, description FROM permissions ORDER BY code');
  const byRole = new Map(roles.map((r) => [r.code, []]));
  for (const row of permRows) byRole.get(row.role_code)?.push(row.permission);
  return {
    roles: roles.map((r) => ({
      ...r,
      isSystem: r.is_system === 1,
      permissions: byRole.get(r.code) || [],
      allowedAreas: ROLE_AREAS[r.code] || [],
    })),
    permissions: allPerms,
  };
}

const express = require('express');

const router = express.Router();

router.get(
  '/',
  requirePermission('roles.read'),
  asyncHandler(async (req, res) => {
    res.json(await listRoles());
  }),
);

router.get(
  '/:code',
  requirePermission('roles.read'),
  asyncHandler(async (req, res) => {
    const { roles } = await listRoles();
    const role = roles.find((r) => r.code === req.params.code);
    if (!role) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Rol no encontrado' } });
      return;
    }
    res.json({ role });
  }),
);

module.exports = router;
