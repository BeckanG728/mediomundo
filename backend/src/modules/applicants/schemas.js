'use strict';

const { z } = require('zod');
const { paginationFields } = require('../../utils/pagination');

const DOC_TYPES = ['DNI', 'RUC', 'CE', 'PASAPORTE', 'OTRO'];

const applicantSchema = z.object({
  personType: z.enum(['NATURAL', 'JURIDICA']),
  docType: z.enum(DOC_TYPES),
  docNumber: z.string().trim().min(1, 'El número de documento es obligatorio').max(20),
  fullName: z.string().trim().min(1, 'El nombre o razón social es obligatorio').max(200),
  representative: z.string().trim().max(200).nullable().optional(),
  phone: z.string().trim().max(30).nullable().optional(),
  email: z.string().trim().email('Correo inválido').max(150).nullable().optional(),
  address: z.string().trim().max(300).nullable().optional(),
});

const applicantCreateSchema = applicantSchema.refine(
  (v) => (v.personType === 'NATURAL' ? v.phone && v.phone.length > 0 : true),
  { message: 'El teléfono es obligatorio para personas naturales', path: ['phone'] },
);

const applicantUpdateSchema = z.object({
  fullName: z.string().trim().min(1).max(200).optional(),
  representative: z.string().trim().max(200).nullable().optional(),
  phone: z.string().trim().max(30).nullable().optional(),
  email: z.string().trim().email('Correo inválido').max(150).nullable().optional(),
  address: z.string().trim().max(300).nullable().optional(),
});

const applicantListQuerySchema = z.object({
  ...paginationFields,
  search: z.string().trim().max(100).optional(),
  docType: z.enum(DOC_TYPES).optional(),
});

const applicantIdParamSchema = z.object({ id: z.coerce.number().int().positive() });

module.exports = {
  DOC_TYPES,
  applicantSchema,
  applicantCreateSchema,
  applicantUpdateSchema,
  applicantListQuerySchema,
  applicantIdParamSchema,
};
