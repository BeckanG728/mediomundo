'use strict';

const config = require('../../config');
const { serializeSessionCookie, clearSessionCookie } = require('../../utils/cookies');
const { asyncHandler } = require('../../utils/asyncHandler');
const { requireAuth } = require('../../middlewares/auth');
const { validate } = require('../../middlewares/validate');
const { loginSchema, passwordChangeSchema } = require('./schemas');
const service = require('./service');

function cookieOptions() {
  return {
    secure: config.session.cookieSecure,
    domain: config.session.cookieDomain,
    maxAgeSeconds: config.session.absoluteHours * 3600,
  };
}

const login = [
  validate({ body: loginSchema }),
  asyncHandler(async (req, res) => {
    const { token, csrfToken, principal } = await service.login({
      username: req.body.username,
      password: req.body.password,
      req,
    });
    res.setHeader('Set-Cookie', serializeSessionCookie(token, cookieOptions()));
    res.status(200).json({ user: principal, csrfToken });
  }),
];

const logout = [
  requireAuth,
  asyncHandler(async (req, res) => {
    await service.logout({ sessionIdHash: req.auth.sessionIdHash, req });
    const opts = { secure: config.session.cookieSecure, domain: config.session.cookieDomain };
    res.setHeader('Set-Cookie', clearSessionCookie(opts));
    res.status(200).json({ ok: true });
  }),
];

const me = [
  requireAuth,
  asyncHandler(async (req, res) => {
    const principal = await service.loadPrincipal(req.auth.userId);
    if (!principal) {
      res.status(401).json({ error: { code: 'UNAUTHENTICATED', message: 'Autenticación requerida' } });
      return;
    }
    res.json({ user: principal, csrfToken: req.auth.csrfToken });
  }),
];

const changePassword = [
  requireAuth,
  validate({ body: passwordChangeSchema }),
  asyncHandler(async (req, res) => {
    await service.changePassword({
      userId: req.auth.userId,
      sessionIdHash: req.auth.sessionIdHash,
      currentPassword: req.body.currentPassword,
      newPassword: req.body.newPassword,
      req,
    });
    res.json({ ok: true });
  }),
];

module.exports = { login, logout, me, changePassword };
