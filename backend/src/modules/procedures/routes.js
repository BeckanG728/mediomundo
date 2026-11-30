'use strict';

const express = require('express');
const { asyncHandler } = require('../../utils/asyncHandler');
const { requirePermission } = require('../../middlewares/auth');
const { validate } = require('../../middlewares/validate');
const { requestMeta } = require('../../utils/audit');
const service = require('./service');
const {
  procedureCreateSchema,
  procedureUpdateSchema,
  procedureListQuerySchema,
  procedureCodeParamSchema,
} = require('./schemas');

const router = express.Router();

router.get(
  '/',
  requirePermission('catalog.read'),
  validate({ query: procedureListQuerySchema }),
  asyncHandler(async (req, res) => {
    res.json(await service.list(req.query));
  }),
);

router.post(
  '/',
  requirePermission('catalog.write'),
  validate({ body: procedureCreateSchema }),
  asyncHandler(async (req, res) => {
    const code = await service.create({ data: req.body, actor: req.auth, meta: requestMeta(req) });
    res.status(201).json({ procedure: await service.getByCode(code) });
  }),
);

router.get(
  '/:code',
  requirePermission('catalog.read'),
  validate({ params: procedureCodeParamSchema }),
  asyncHandler(async (req, res) => {
    const procedure = await service.getByCode(req.params.code);
    if (!procedure) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Trámite no encontrado' } });
      return;
    }
    res.json({ procedure });
  }),
);

// Sin borrado físico: las entradas se activan/desactivan. Los códigos nunca se reutilizan.
router.patch(
  '/:code',
  requirePermission('catalog.write'),
  validate({ params: procedureCodeParamSchema, body: procedureUpdateSchema }),
  asyncHandler(async (req, res) => {
    await service.update({ code: req.params.code, data: req.body, actor: req.auth, meta: requestMeta(req) });
    res.json({ procedure: await service.getByCode(req.params.code) });
  }),
);

module.exports = router;
