const { z } = require('zod');

const createProjectSchema = z.object({
  name: z.string().trim().min(1, 'El nombre es requerido').max(150, 'El nombre es demasiado largo'),
  description: z.string().trim().optional(),
});

const updateProjectSchema = z
  .object({
    name: z
      .string()
      .min(1, 'El nombre es requerido')
      .max(150, 'El nombre es demasiado largo')
      .optional(),
    description: z.string().trim().optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'Debe incluir al menos un campo para actualizar',
  });

module.exports = { createProjectSchema, updateProjectSchema };
