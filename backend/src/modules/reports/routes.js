'use strict';

// Paneles y reportes operativos con datos reales. Respetan permisos:
// reports.area limita a las áreas asignadas; reports.global autoriza los
// reportes generales. Nunca exponen documentos ni datos de contacto.

const express = require('express');
const { z } = require('zod');
const { getPool } = require('../../database/pool');
const { asyncHandler } = require('../../utils/asyncHandler');
const { validate } = require('../../middlewares/validate');
const { forbidden, unauthorized } = require('../../utils/errors');

const summaryQuerySchema = z.object({
  areaCode: z.string().trim().min(1).max(40),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha inválida (AAAA-MM-DD)').optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha inválida (AAAA-MM-DD)').optional(),
});

function checkAccess(auth, areaCode) {
  if (!auth) throw unauthorized();
  if (auth.mustChangePassword) {
    throw forbidden('Debe cambiar su contraseña antes de continuar', 'PASSWORD_CHANGE_REQUIRED');
  }
  if (auth.permissions.includes('reports.global')) return;
  if (!auth.permissions.includes('reports.area')) throw forbidden('Sin permiso de reportes');
  if (!auth.areaCodes.includes(areaCode)) throw forbidden('Fuera de sus áreas asignadas');
}

async function areaId(areaCode) {
  const [area] = await getPool().query('SELECT id FROM areas WHERE code = ?', [areaCode]);
  return area ? area.id : null;
}

const router = express.Router();

// Resumen de expedientes del área por estado, con totales y rango de fechas.
router.get(
  '/records-summary',
  validate({ query: summaryQuerySchema }),
  asyncHandler(async (req, res) => {
    checkAccess(req.auth, req.query.areaCode);
    const id = await areaId(req.query.areaCode);
    if (!id) return res.json({ areaCode: req.query.areaCode, total: 0, byStatus: {} });
    const params = [id];
    let range = '';
    if (req.query.from) {
      range += ' AND r.received_at >= ?';
      params.push(`${req.query.from} 00:00:00`);
    }
    if (req.query.to) {
      range += ' AND r.received_at <= ?';
      params.push(`${req.query.to} 23:59:59.999`);
    }
    const rows = await getPool().query(
      `SELECT r.status, COUNT(*) AS n FROM records r WHERE r.area_id = ?${range} GROUP BY r.status`,
      params,
    );
    const byStatus = Object.fromEntries(rows.map((r) => [r.status, Number(r.n)]));
    const total = Object.values(byStatus).reduce((a, b) => a + b, 0);
    const pending = ['PENDIENTE', 'DERIVADO', 'EN_TRAMITE', 'OBSERVADO', 'RECHAZADO']
      .reduce((sum, s) => sum + (byStatus[s] || 0), 0);
    const attended = (byStatus.ATENDIDO || 0) + (byStatus.NO_ATENDIDO || 0) + (byStatus.ARCHIVADO || 0);
    res.json({ areaCode: req.query.areaCode, total, pending, attended, byStatus });
  }),
);

// Resumen del módulo propio del área (solo incidencias: el resto de módulos
// se retiró; el panel de Seguridad Ciudadana lo consume).
router.get(
  '/modules-summary',
  validate({ query: summaryQuerySchema }),
  asyncHandler(async (req, res) => {
    checkAccess(req.auth, req.query.areaCode);
    const id = await areaId(req.query.areaCode);
    if (!id) return res.json({ areaCode: req.query.areaCode, modules: {} });
    const pool = getPool();
    const incidents = await pool.query(
      'SELECT status, COUNT(*) AS n FROM security_incidents WHERE area_id = ? GROUP BY status',
      [id],
    );
    res.json({
      areaCode: req.query.areaCode,
      modules: {
        incidents: Object.fromEntries(incidents.map((r) => [r.status, Number(r.n)])),
      },
    });
  }),
);

module.exports = router;
