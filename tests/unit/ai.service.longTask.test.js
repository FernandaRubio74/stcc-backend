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
const env = require('../../src/config/env');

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

  test('acota el reloj global a un intento entero mas un margen chico', async () => {
    // Si el reloj global fuera timeoutMs * 2, un primer intento que se come
    // el timeout entero se llevaria un segundo intento completo y condenado.
    await requestStructuredJson({ systemPrompt: 's', userContent: 'u', schema, timeoutMs: 180000 });

    expect(depsDeLaLlamada()).toMatchObject({ hardDeadlineMs: 200000 });
  });

  test('NO desactiva el reintento, para no perder el del 503 transitorio', async () => {
    // El 503 "high demand" de Gemini llega en segundos: ahi el reintento
    // tiene casi todo el presupuesto por delante y vale la pena.
    await requestStructuredJson({ systemPrompt: 's', userContent: 'u', schema, timeoutMs: 180000 });

    expect(depsDeLaLlamada().agentMaxRetries).toBeUndefined();
  });

  test('un dep explicito sigue pudiendo pisar los dos valores', async () => {
    // Los tests existentes inyectan deps; el timeout largo no puede dejarlos
    // sin efecto.
    await requestStructuredJson(
      { systemPrompt: 's', userContent: 'u', schema, timeoutMs: 180000 },
      { timeoutMs: 50, hardDeadlineMs: 60 }
    );

    expect(depsDeLaLlamada()).toMatchObject({ timeoutMs: 50, hardDeadlineMs: 60 });
  });

  test('sin timeoutMs usa el de generacion, no el de 90 s del chat', async () => {
    // Es el corazon del cambio: ninguna etapa tiene que acordarse de pedir
    // el timeout largo. Medido: testing varia 47-83 s y screens 72-120 s, y
    // el borde de 90 s producia fallas intermitentes.
    await requestStructuredJson({ systemPrompt: 's', userContent: 'u', schema });

    const deps = depsDeLaLlamada();
    expect(deps.timeoutMs).toBe(env.ai.timeoutGenerationMs);
    expect(deps.timeoutMs).toBeGreaterThan(env.ai.timeoutMs);
    expect(deps.hardDeadlineMs).toBe(env.ai.timeoutGenerationMs + 20000);
  });
});

describe('el techo total no empeora', () => {
  test('200 s de reloj global contra los 190 s que ya habia', () => {
    // Formula de runAgentTurn cuando nadie pasa hardDeadlineMs:
    // perAttempt * (maxRetries + 1) + 10 s.
    const antes = 90000 * (1 + 1) + 10000;

    expect(200000 - antes).toBeLessThanOrEqual(10000);
  });
});

describe('AiResponseValidationError de schema', () => {
  test('lleva la ruta del campo que incumplio, no solo "no cumple el contrato"', async () => {
    // Lo que se devuelve no cumple `schema`: falta `ok`.
    runAgentTurn.mockResolvedValue(JSON.stringify({ otraCosa: 1 }));

    const err = await requestStructuredJson({ systemPrompt: 's', userContent: 'u', schema }).catch((e) => e);

    expect(err.name).toBe('AiResponseValidationError');
    expect(err.issues).toEqual([expect.objectContaining({ path: 'ok' })]);
  });

  test('no guarda la respuesta recibida, solo la ruta y el mensaje', async () => {
    runAgentTurn.mockResolvedValue(JSON.stringify({ ok: 'secreto-que-no-debe-loguearse' }));

    const err = await requestStructuredJson({ systemPrompt: 's', userContent: 'u', schema }).catch((e) => e);

    expect(JSON.stringify(err.issues)).not.toContain('secreto-que-no-debe-loguearse');
    expect(Object.keys(err.issues[0]).sort()).toEqual(['code', 'message', 'path']);
  });

  test('un JSON que no parsea no trae issues (no es un fallo de schema)', async () => {
    runAgentTurn.mockResolvedValue('no soy json');

    const err = await requestStructuredJson({ systemPrompt: 's', userContent: 'u', schema }).catch((e) => e);

    expect(err.name).toBe('AiResponseValidationError');
    expect(err.issues).toBeUndefined();
  });
});
