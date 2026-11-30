'use strict';

const { z } = require('zod');
const { paginationFields } = require('../../utils/pagination');
const { applicantCreateSchema } = require('../applicants/schemas');

const STATUSES = [
  'PENDIENTE',
  'DERIVADO',
  'EN_TRAMITE',
  'OBSERVADO',
  'ATENDIDO',
  'NO_ATENDIDO',
  'RECHAZADO',
  'ARCHIVADO',
  'ANULADO',
];

const recordCreateSchema = z.object({
  applicantId: z.number().int().positive().optional(),
  applicant: applicantCreateSchema.optional(),
  procedureCode: z.string().trim().min(1, 'El trámite es obligatorio').max(20),
  subject: z.string().trim().min(1, 'El asunto es obligatorio').max(300),
  description: z.string().trim().min(1, 'La descripción es obligatoria').max(5000),
  presentedDocType: z.string().trim().max(40).nullable().optional(),
  presentedDocNumber: z.string().trim().max(60).nullable().optional(),
  docDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha de documento inválida (AAAA-MM-DD)').nullable().optional(),
  folioCount: z.number().int().min(0).max(10000).nullable().optional(),
  observations: z.string().trim().max(5000).nullable().optional(),
}).refine((v) => v.applicantId || v.applicant, {
  message: 'Debe indicar applicantId o los datos del solicitante',
  path: ['applicantId'],
});

const recordUpdateSchema = z.object({
  subject: z.string().trim().min(1).max(300).optional(),
  description: z.string().trim().min(1).max(5000).optional(),
  presentedDocType: z.string().trim().max(40).nullable().optional(),
  presentedDocNumber: z.string().trim().max(60).nullable().optional(),
  docDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha de documento inválida (AAAA-MM-DD)').nullable().optional(),
  folioCount: z.number().int().min(0).max(10000).nullable().optional(),
  observations: z.string().trim().max(5000).nullable().optional(),
});

const recordStatusSchema = z.object({
  // DERIVADO y RECHAZADO no entran por /status: solo vía derivaciones.
  to: z.enum(['PENDIENTE', 'EN_TRAMITE', 'OBSERVADO', 'ATENDIDO', 'NO_ATENDIDO', 'ARCHIVADO', 'ANULADO']),
  notes: z.string().trim().max(2000).nullable().optional(),
  result: z.string().trim().max(5000).nullable().optional(),
  observations: z.string().trim().max(5000).nullable().optional(),
  // Subsanación: respuesta obligatoria al reanudar desde OBSERVADO; al observar,
  // si exige archivo adicional y fecha límite informativa (sin plazos legales).
  response: z.string().trim().max(5000).nullable().optional(),
  requiresFile: z.boolean().optional(),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha límite inválida (AAAA-MM-DD)').nullable().optional(),
});

const recordListQuerySchema = z.object({
  ...paginationFields,
  number: z.string().trim().max(20).optional(),
  applicant: z.string().trim().max(100).optional(),
  procedureCode: z.string().trim().max(20).optional(),
  areaCode: z.string().trim().max(40).optional(),
  status: z.enum(STATUSES).optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha inválida (AAAA-MM-DD)').optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha inválida (AAAA-MM-DD)').optional(),
});

const recordNumberParamSchema = z.object({ number: z.string().trim().min(1).max(20) });

const recordDocumentParamSchema = z.object({
  number: z.string().trim().min(1).max(20),
  documentId: z.coerce.number().int().positive(),
});

module.exports = {
  STATUSES,
  recordCreateSchema,
  recordUpdateSchema,
  recordStatusSchema,
  recordListQuerySchema,
  recordNumberParamSchema,
  recordDocumentParamSchema,
};
