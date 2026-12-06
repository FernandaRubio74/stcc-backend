const { z } = require('zod');

/**
 * Tope de caracteres de una instruccion de "ajustar con IA".
 *
 * Es el mismo que el del chat del wizard (`definition.dto.js`): tener dos
 * topes distintos para dos chats que el usuario percibe como el mismo hacia
 * que una instruccion de 2500 caracteres pasara en Definicion y fuera
 * rechazada en Modelo de datos, sin explicacion.
 *
 * El frontend lo refleja con `maxLength` y un contador, asi que el usuario
 * se entera ANTES de mandar y no despues (ver StageAssistant.tsx).
 */
const MAX_INSTRUCTION_CHARS = 4000;

/** Body comun de "ajustar con IA" en cualquier etapa (ver ai/refinePrompt.js). */
const refineInstructionSchema = z.object({
  // Los mensajes son explicitos a proposito: el middleware de validacion
  // responde siempre "Datos invalidos" y manda el detalle en `details`, asi
  // que si el mensaje no se escribe aca el usuario no tiene con que
  // entender que paso.
  instruction: z
    .string()
    .trim()
    .min(3, 'La instruccion es demasiado corta: escribi al menos 3 caracteres')
    .max(
      MAX_INSTRUCTION_CHARS,
      `La instruccion es demasiado larga: el maximo es ${MAX_INSTRUCTION_CHARS} caracteres`
    ),
});

module.exports = { refineInstructionSchema, MAX_INSTRUCTION_CHARS };
