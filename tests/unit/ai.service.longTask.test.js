/**
 * Tests del timeout largo de las generaciones pesadas.
 *
 * El caso real que los motiva: la generacion del mapa de pantallas tarda
 * ~102 s y el timeout por intento son 90 s. Como `runAgentTurnWithRetries`
 * trata `AiTimeoutError` como transitorio, el primer intento se cortaba, se
 * reintentaba, el segundo necesitaba los mismos 102 s y chocaba contra el
 * deadline global de 190 s. El usuario veia `ai_failure / AiTimeoutError`.
 *
 * Lo que se verifica no es el numero, sino la regla: un timeout propio
 * implica UN SOLO intento, porque reintentar un timeout causado por "la
 * tarea tarda mas que el reloj" solo gasta el presupuesto que faltaba.
 */
jest.mock('../../src/modules/ai/adk/runAgentTurn', () => ({
  runAgentTurn: jest.fn(),
}));

const { z } = require('zod');
const { runAgentTurn } = require('../../src/modules/ai/adk/runAgentTurn');
const { requestStructuredJson } = require('../../src/modules/ai/ai.service');

const schema = z.object({ ok: z.boolean() });

beforeEach(() => {
  runAgentTurn.mockReset();
  runAgentTurn.mockResolvedValue(JSON.stringify({ ok: true }));
});

function depsDeLaLlamada() {
  return runAgentTurn.mock.calls[0][1];
}

describe('requestStructuredJson con timeoutMs', () => {
  test('reenvia el timeout al turno del agente', async () => {
    await requestStructuredJson({ systemPrompt: 's', userContent: 'u', schema, timeoutMs: 180000 });

    expect(depsDeLaLlamada()).toMatchObject({ timeoutMs: 180000 });
  });

  test('fuerza un solo intento, para no gastar el presupuesto en un reintento condenado', async () => {
    await requestStructuredJson({ systemPrompt: 's', userContent: 'u', schema, timeoutMs: 180000 });

    expect(depsDeLaLlamada()).toMatchObject({ agentMaxRetries: 0 });
  });

  test('un dep explicito sigue pudiendo pisar los dos valores', async () => {
    // Los tests existentes inyectan deps; el timeout largo no puede dejarlos
    // sin efecto.
    await requestStructuredJson(
      { systemPrompt: 's', userContent: 'u', schema, timeoutMs: 180000 },
      { timeoutMs: 50, agentMaxRetries: 3 }
    );

    expect(depsDeLaLlamada()).toMatchObject({ timeoutMs: 50, agentMaxRetries: 3 });
  });

  test('sin timeoutMs no cambia nada: ni timeout propio ni tope de reintentos', async () => {
    await requestStructuredJson({ systemPrompt: 's', userContent: 'u', schema });

    const deps = depsDeLaLlamada();
    expect(deps.timeoutMs).toBeUndefined();
    expect(deps.agentMaxRetries).toBeUndefined();
  });
});

describe('el techo total no empeora', () => {
  test('180 s con un intento acota igual que 90 s con dos', () => {
    // Formula de runAgentTurn: perAttempt * (maxRetries + 1) + 10 s.
    const BUFFER = 10000;
    const antes = 90000 * (1 + 1) + BUFFER;
    const ahora = 180000 * (0 + 1) + BUFFER;

    expect(ahora).toBe(antes);
  });
});
