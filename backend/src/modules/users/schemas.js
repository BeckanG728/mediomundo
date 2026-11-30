'use strict';

const { z } = require('zod');
const { paginationFields } = require('../../utils/pagination');

const USERNAME_RE = /^[A-Za-z0-9._-]{3,50}$/;

const userCreateSchema = z.object({
  username: z.string().trim().min(3).max(50).regex(USERNAME_RE, 'Usuario inválido (3-50, letras, números, punto, guion)'),
  fullName: z.string().trim().min(1, 'El nombre completo es obligatorio').max(150),
  email: z.string().trim().email('Correo inválido').max(150).nullish(),
  roleCode: z.string().trim().min(1).max(40),
  areaCodes: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
  password: z.string().min(8, 'La contraseña debe tener al menos 8 caracteres').max(200),
  isActive: z.boolean().default(true),
  mustChangePassword: z.boolean().default(true),
});

const userUpdateSchema = z.object({
  fullName: z.string().trim().min(1).max(150).optional(),
  email: z.string().trim().email('Correo inválido').max(150).nullable().optional(),
  roleCode: z.string().trim().min(1).max(40).optional(),
  isActive: z.boolean().optional(),
  mustChangePassword: z.boolean().optional(),
});

const userListQuerySchema = z.object({
  ...paginationFields,
  search: z.string().trim().max(100).optional(),
  isActive: z.coerce.boolean().optional(),
  roleCode: z.string().trim().max(40).optional(),
});

const userIdParamSchema = z.object({ id: z.coerce.number().int().positive() });

const userAreasSchema = z.object({
  areaCodes: z.array(z.string().trim().min(1).max(40)).max(20),
});

const userResetPasswordSchema = z.object({}).strict();

module.exports = {
  userCreateSchema,
  userUpdateSchema,
  userListQuerySchema,
  userIdParamSchema,
  userAreasSchema,
  userResetPasswordSchema,
};
