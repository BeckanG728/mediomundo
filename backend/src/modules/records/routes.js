'use strict';

const express = require('express');
const fs = require('fs');
const multer = require('multer');
const config = require('../../config');
const { asyncHandler } = require('../../utils/asyncHandler');
const { requireAuth, requirePermission } = require('../../middlewares/auth');
const { validate } = require('../../middlewares/validate');
const { requestMeta } = require('../../utils/audit');
const { forbidden, unauthorized } = require('../../utils/errors');
const service = require('./service');
const derivations = require('./derivations');
const documents = require('./documents');
const observations = require('./observations');
const receipt = require('./receipt');
const payments = require('./payment-validations');
const {
  recordCreateSchema,
  recordUpdateSchema,
  recordStatusSchema,
  recordListQuerySchema,
  recordNumberParamSchema,
  recordDocumentParamSchema,
} = require('./schemas');
const { derivationCreateSchema, rejectionSchema } = require('./derivations');

const router = express.Router();

// Un anexo por solicitud; en memoria para validar el tipo real antes de guardarlo en disco.
const uploadSingle = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.documents.maxMb * 1024 * 1024, files: 1 },
}).single('file');

function hasAny(auth, ...permissions) {
  return permissions.some((p) => auth.permissions.includes(p));
}

/** Escritura documental: exige al menos un permiso funcional; el servicio valida área/recurso. */
function requireRecordWrite(req, res, next) {
  if (!req.auth) {
    return next(unauthorized());
  }
  if (req.auth.mustChangePassword) {
    return next(forbidden('Debe cambiar su contraseña antes de continuar', 'PASSWORD_CHANGE_REQUIRED'));
  }
  if (!hasAny(req.auth, 'records.classify', 'records.attend', 'records.close', 'records.derive', 'documents.upload')) {
    return next(forbidden('No tiene permisos para modificar expedientes'));
  }
  return next();
}
/** Lectura: basta uno de los tres permisos; el servicio limita el alcance. */
function canListOrView(req, res, next) {
  if (!req.auth) {
    return next(unauthorized());
  }
  if (req.auth.mustChangePassword) {
    return next(forbidden('Debe cambiar su contraseña antes de continuar', 'PASSWORD_CHANGE_REQUIRED'));
  }
  if (!hasAny(req.auth, 'records.read.all', 'records.read.area', 'records.supervise')) {
    return next(forbidden('No tiene permisos para consultar expedientes'));
  }
  return next();
}

router.get(
  '/',
  canListOrView,
  validate({ query: recordListQuerySchema }),
  asyncHandler(async (req, res) => {
    res.json(await service.list({ auth: req.auth, ...req.query }));
  }),
);

router.post(
  '/',
  requirePermission('records.create'),
  validate({ body: recordCreateSchema }),
  asyncHandler(async (req, res) => {
    const number = await service.create({ data: req.body, actor: req.auth, meta: requestMeta(req) });
    const row = await service.findByNumber(number);
    res.status(201).json({ record: await service.serializeRecord(row, { auth: req.auth }) });
  }),
);

router.get(
  '/payment-queue',
  requirePermission('payments.validate'),
  validate({ query: payments.queueQuerySchema }),
  asyncHandler(async (req, res) => {
    res.json(await payments.queue({ auth: req.auth, page: req.query.page, pageSize: req.query.pageSize }));
  }),
);

router.get(
  '/:number',
  canListOrView,
  validate({ params: recordNumberParamSchema }),
  asyncHandler(async (req, res) => {
    const row = await service.findByNumber(req.params.number);
    if (!row || !service.canRead(req.auth, row)) {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Expediente no encontrado' } });
      return;
    }
    res.json({ record: await service.serializeRecord(row, { auth: req.auth }) });
  }),
);

router.get(
  '/:number/history',
  canListOrView,
  validate({ params: recordNumberParamSchema }),
  asyncHandler(async (req, res) => {
    res.json({ history: await service.history({ number: req.params.number, auth: req.auth }) });
  }),
);

router.get(
  '/:number/observations',
  canListOrView,
  validate({ params: recordNumberParamSchema }),
  asyncHandler(async (req, res) => {
    res.json({ observations: await observations.list({ number: req.params.number, auth: req.auth }) });
  }),
);

router.patch(
  '/:number',
  requireRecordWrite,
  validate({ params: recordNumberParamSchema, body: recordUpdateSchema }),
  asyncHandler(async (req, res) => {
    await service.update({ number: req.params.number, data: req.body, actor: req.auth, meta: requestMeta(req) });
    const row = await service.findByNumber(req.params.number);
    res.json({ record: await service.serializeRecord(row, { auth: req.auth }) });
  }),
);

router.post(
  '/:number/status',
  requireRecordWrite,
  validate({ params: recordNumberParamSchema, body: recordStatusSchema }),
  asyncHandler(async (req, res) => {
    await service.changeStatus({
      number: req.params.number,
      to: req.body.to,
      notes: req.body.notes,
      result: req.body.result,
      observations: req.body.observations,
      response: req.body.response,
      requiresFile: req.body.requiresFile,
      dueDate: req.body.dueDate,
      actor: req.auth,
      meta: requestMeta(req),
    });
    const row = await service.findByNumber(req.params.number);
    res.json({ record: await service.serializeRecord(row, { auth: req.auth }) });
  }),
);

router.get(
  '/:number/derivations',
  canListOrView,
  validate({ params: recordNumberParamSchema }),
  asyncHandler(async (req, res) => {
    res.json({ derivations: await derivations.list({ number: req.params.number, auth: req.auth }) });
  }),
);

router.post(
  '/:number/derivations',
  requireRecordWrite,
  validate({ params: recordNumberParamSchema, body: derivationCreateSchema }),
  asyncHandler(async (req, res) => {
    await derivations.derive({
      number: req.params.number,
      toAreaCode: req.body.toAreaCode,
      reason: req.body.reason,
      actor: req.auth,
      meta: requestMeta(req),
    });
    const row = await service.findByNumber(req.params.number);
    res.status(201).json({ record: await service.serializeRecord(row, { auth: req.auth }) });
  }),
);

router.post(
  '/:number/reception',
  requireRecordWrite,
  validate({ params: recordNumberParamSchema }),
  asyncHandler(async (req, res) => {
    await derivations.receive({ number: req.params.number, actor: req.auth, meta: requestMeta(req) });
    const row = await service.findByNumber(req.params.number);
    res.json({ record: await service.serializeRecord(row, { auth: req.auth }) });
  }),
);

router.post(
  '/:number/rejection',
  requireRecordWrite,
  validate({ params: recordNumberParamSchema, body: rejectionSchema }),
  asyncHandler(async (req, res) => {
    await derivations.reject({ number: req.params.number, reason: req.body.reason, actor: req.auth, meta: requestMeta(req) });
    const row = await service.findByNumber(req.params.number);
    res.json({ record: await service.serializeRecord(row, { auth: req.auth }) });
  }),
);

router.get(
  '/:number/documents',
  canListOrView,
  validate({ params: recordNumberParamSchema }),
  asyncHandler(async (req, res) => {
    res.json({ documents: await documents.list({ number: req.params.number, auth: req.auth }) });
  }),
);

router.post('/:number/documents', requireRecordWrite, validate({ params: recordNumberParamSchema }), (req, res, next) => {
  uploadSingle(req, res, (err) => {
    if (err) return next(err);
    service
      .findByNumber(req.params.number)
      .then(() =>
        documents.upload({
          number: req.params.number,
          file: req.file,
          docType: req.body && typeof req.body.docType === 'string' ? req.body.docType.trim().toUpperCase() : undefined,
          actor: req.auth,
          meta: requestMeta(req),
        }),
      )
      .then((document) => res.status(201).json({ document }))
      .catch(next);
  });
});

router.get(
  '/:number/documents/:documentId/view',
  canListOrView,
  validate({ params: recordDocumentParamSchema }),
  (req, res, next) => {
    // Visualización en el navegador (no descarga) para PDF e imágenes; los
    // demás tipos (office, texto) se sirven como adjunto para evitar contenido
    // activo en el origen de la API. El documento se digitalizó una vez en
    // Mesa de Partes y se revisa desde el servidor.
    documents
      .view({ number: req.params.number, documentId: req.params.documentId, auth: req.auth })
      .then(({ doc, full, size }) => {
        const inline = doc.mime_type === 'application/pdf' || doc.mime_type.startsWith('image/');
        res.setHeader('Content-Type', doc.mime_type);
        res.setHeader('Content-Length', size);
        res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(doc.original_name)}`);
        // Solo el visor en línea relaja la CSP de helmet (el tipo proviene de
        // la whitelist validada por firma binaria en la carga, no del cliente).
        // Las descargas conservan todas las cabeceras de seguridad.
        if (inline) res.removeHeader('Content-Security-Policy');
        fs.createReadStream(full).on('error', () => res.destroy()).pipe(res);
      })
      .catch(next);
  },
);

router.get(
  '/:number/receipt',
  canListOrView,
  validate({ params: recordNumberParamSchema }),
  asyncHandler(async (req, res) => {
    res.type('html').send(await receipt.render({ number: req.params.number, auth: req.auth }));
  }),
);

router.get(
  '/:number/payment-validations',
  canListOrView,
  validate({ params: recordNumberParamSchema }),
  asyncHandler(async (req, res) => {
    res.json(await payments.list({ number: req.params.number, auth: req.auth }));
  }),
);

router.post(
  '/:number/payment-validations',
  requirePermission('payments.validate'),
  validate({ params: recordNumberParamSchema, body: payments.paymentValidationSchema }),
  asyncHandler(async (req, res) => {
    const id = await payments.validatePayment({
      number: req.params.number,
      data: req.body,
      actor: req.auth,
      meta: requestMeta(req),
    });
    res.status(201).json({ validation: { id } });
  }),
);

module.exports = router;
