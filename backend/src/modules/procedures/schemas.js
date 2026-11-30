'use strict';

const { z } = require('zod');
const { paginationFields } = require('../../utils/pagination');

const MONTO_RE = /^\d{1,10}(\.\d{1,2})?$/;

const paymentFields = {
  requierePago: z.boolean().default(false),
  // Importe del trámite (fuente del ingreso automático): obligatorio si hay
  // pago; el service lo normaliza a 0 cuando no hay pago.
  monto: z.string().trim().regex(MONTO_RE, 'Monto inválido (hasta 10 enteros y 2 decimales)').nullable().optional(),
  moneda: z.string().trim().length(3, 'Moneda inválida (código de 3 letras)').regex(/^[A-Z]{3}$/, 'Moneda inválida (p. ej. PEN)').default('PEN'),
};

const procedureCreateSchema = z.object({
  name: z.string().trim().min(1, 'El nombre es obligatorio').max(200),
  description: z.string().trim().max(1000).nullable().optional(),
  areaCode: z.string().trim().min(1).max(40),
  requirements: z.string().trim().max(5000).nullable().optional(),
  isActive: z.boolean().default(true),
  ...paymentFields,
});

const procedureUpdateSchema = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  description: z.string().trim().max(1000).nullable().optional(),
  areaCode: z.string().trim().min(1).max(40).optional(),
  requirements: z.string().trim().max(5000).nullable().optional(),
  isActive: z.boolean().optional(),
  requierePago: z.boolean().optional(),
  monto: z.string().trim().regex(MONTO_RE, 'Monto inválido (hasta 10 enteros y 2 decimales)').nullable().optional(),
  moneda: z.string().trim().length(3, 'Moneda inválida (código de 3 letras)').regex(/^[A-Z]{3}$/, 'Moneda inválida (p. ej. PEN)').optional(),
});

const procedureListQuerySchema = z.object({
  ...paginationFields,
  search: z.string().trim().max(100).optional(),
  areaCode: z.string().trim().max(40).optional(),
  isActive: z.coerce.boolean().optional(),
});

const procedureCodeParamSchema = z.object({ code: z.string().trim().min(1).max(20) });

module.exports = {
  procedureCreateSchema,
  procedureUpdateSchema,
  procedureListQuerySchema,
  procedureCodeParamSchema,
};
