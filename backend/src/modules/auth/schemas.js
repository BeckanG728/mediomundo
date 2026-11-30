'use strict';

const { z } = require('zod');

const loginSchema = z.object({
  username: z.string().trim().min(1, 'El usuario es obligatorio').max(50),
  password: z.string().min(1, 'La contraseña es obligatoria').max(200),
});

const passwordChangeSchema = z.object({
  currentPassword: z.string().min(1, 'La contraseña actual es obligatoria').max(200),
  newPassword: z
    .string()
    .min(8, 'La nueva contraseña debe tener al menos 8 caracteres')
    .max(200, 'La nueva contraseña es demasiado larga'),
});

module.exports = { loginSchema, passwordChangeSchema };
