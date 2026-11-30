'use strict';

const { asyncHandler } = require('../../utils/asyncHandler');
const { requirePermission } = require('../../middlewares/auth');
const { validate } = require('../../middlewares/validate');
const { requestMeta } = require('../../utils/audit');
const service = require('./service');
const {
  userCreateSchema,
  userUpdateSchema,
  userListQuerySchema,
  userIdParamSchema,
  userAreasSchema,
  userResetPasswordSchema,
} = require('./schemas');

const list = [
  requirePermission('users.read'),
  validate({ query: userListQuerySchema }),
  asyncHandler(async (req, res) => {
    res.json(await service.list(req.query));
  }),
];

const getById = [
  requirePermission('users.read'),
  validate({ params: userIdParamSchema }),
  asyncHandler(async (req, res) => {
    const user = await service.serializeUser(req.params.id);
    if (!user) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Usuario no encontrado' } });
      return;
    }
    res.json({ user });
  }),
];

const create = [
  requirePermission('users.write'),
  validate({ body: userCreateSchema }),
  asyncHandler(async (req, res) => {
    const id = await service.create({ data: req.body, actor: req.auth, meta: requestMeta(req) });
    res.status(201).json({ user: await service.serializeUser(id) });
  }),
];

const update = [
  requirePermission('users.write'),
  validate({ params: userIdParamSchema, body: userUpdateSchema }),
  asyncHandler(async (req, res) => {
    await service.update({ id: req.params.id, data: req.body, actor: req.auth, meta: requestMeta(req) });
    res.json({ user: await service.serializeUser(req.params.id) });
  }),
];

const setAreas = [
  requirePermission('users.write'),
  validate({ params: userIdParamSchema, body: userAreasSchema }),
  asyncHandler(async (req, res) => {
    await service.setAreas({ id: req.params.id, areaCodes: req.body.areaCodes, actor: req.auth, meta: requestMeta(req) });
    res.json({ user: await service.serializeUser(req.params.id) });
  }),
];

const resetPassword = [
  requirePermission('users.write'),
  validate({ params: userIdParamSchema, body: userResetPasswordSchema }),
  asyncHandler(async (req, res) => {
    const { temporaryPassword } = await service.resetPassword({
      id: req.params.id,
      actor: req.auth,
      meta: requestMeta(req),
    });
    // Se entrega una sola vez para comunicarla al usuario por un canal seguro.
    res.json({ ok: true, temporaryPassword });
  }),
];

module.exports = { list, getById, create, update, setAreas, resetPassword };
