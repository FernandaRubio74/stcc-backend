// .trim() antes de validar: zod no recorta, asi que "  a@b.com " se
// rechazaba como email invalido. Lo mismo el nombre, donde ademas hace
// que .min(1) signifique algo (sin recortar, "   " pasa).
//
// La CONTRASENA no se recorta a proposito: un espacio al principio o al
// final es parte de la credencial que la persona eligio. Recortarla la
// cambiaria en silencio, y si se recortara en el registro pero no en el
// login (o al reves) esa cuenta quedaria inaccesible.
const { z } = require('zod');

const registerSchema = z.object({
  email: z.string().trim().email('Email invalido'),
  password: z.string().min(8, 'La contrasena debe tener al menos 8 caracteres'),
  fullName: z.string().trim().min(1, 'El nombre es requerido'),
});

const loginSchema = z.object({
  email: z.string().trim().email('Email invalido'),
  password: z.string().min(1, 'La contrasena es requerida'),
});

module.exports = { registerSchema, loginSchema };
