const { refineInstructionSchema, MAX_INSTRUCTION_CHARS } = require('../../src/common/dto/refine.dto');
const { postDefinitionMessageSchema } = require('../../src/common/dto/definition.dto');

function issues(value) {
  const result = refineInstructionSchema.safeParse({ instruction: value });
  return result.success ? [] : result.error.issues.map((issue) => issue.message);
}

describe('refineInstructionSchema', () => {
  it('acepta una instruccion larga pero dentro del tope', () => {
    expect(issues('a'.repeat(MAX_INSTRUCTION_CHARS))).toEqual([]);
  });

  it('rechaza pasado el tope con un mensaje que dice el maximo', () => {
    // El motivo del test: antes el `.max()` no tenia mensaje, el middleware
    // respondia "Datos invalidos" y el usuario no tenia forma de saber que
    // el problema era el largo.
    const [message] = issues('a'.repeat(MAX_INSTRUCTION_CHARS + 1));
    expect(message).toContain(String(MAX_INSTRUCTION_CHARS));
    expect(message).toMatch(/demasiado larga/i);
  });

  it('rechaza una instruccion de menos de 3 caracteres con mensaje propio', () => {
    expect(issues('ab')).toEqual([expect.stringMatching(/demasiado corta/i)]);
  });

  it('usa el mismo tope que el chat del wizard', () => {
    // Dos topes distintos para dos chats que el usuario percibe como el
    // mismo es justamente lo que provocaba el rechazo inexplicable.
    const justOverRefine = 'a'.repeat(MAX_INSTRUCTION_CHARS + 1);
    expect(postDefinitionMessageSchema.safeParse({ content: justOverRefine }).success).toBe(false);
    expect(postDefinitionMessageSchema.safeParse({ content: 'a'.repeat(MAX_INSTRUCTION_CHARS) }).success).toBe(true);
  });
});
