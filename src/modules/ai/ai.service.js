/**
 * Capa de validacion sobre el cliente de IA: toda llamada a la IA en
 * GENIAL devuelve JSON, pero la *forma* esperada depende de la tarea
 * (turno de wizard vs. generacion de un artefacto). `requestStructuredJson`
 * es el helper generico (parsear + validar con un schema de zod); las
 * tareas especificas (wizard, data-model, etc.) le pasan su propio schema.
 *
 * La llamada en si ya no le pega directo a completeWithRetry: pasa por un
 * agente real del Google ADK (ver adk/runAgentTurn.js), que corre sobre un
 * adaptador de Azure AI Foundry (adk/azureFoundryLlm.js). El contrato hacia
 * afuera de este modulo (firma de las funciones, validacion con zod, tipos
 * de error) no cambia - lo unico que cambia es que la orquestacion del
 * turno ahora la maneja el framework de agentes en vez de un fetch directo.
 */
const { z } = require('zod');
const env = require('../../config/env');
const { runAgentTurn } = require('./adk/runAgentTurn');
const { AiResponseValidationError } = require('./ai.errors');

// Dos niveles de razonamiento distintos segun la clase de llamada (ver
// config/env.js): generar un artefacto que debe cumplir un schema estricto
// justifica pagar razonamiento; el ida y vuelta del wizard prioriza que la
// persona no espere.
const NIVEL_TAREA = () => env.ai.gemini.thinkingLevelTask;
const NIVEL_CHAT = () => env.ai.gemini.thinkingLevelChat;

// Tambien el MODELO cambia por clase de llamada: el que modela mejor un
// artefacto es 3x mas lento en el chat y no soporta el nivel `minimal` (ver
// la medicion en config/env.js). Se eligen juntos a proposito: un modelo y
// un nivel que no se soportan entre si fallan en cada llamada.
const MODELO_TAREA = () => env.ai.gemini.modelTask;
const MODELO_CHAT = () => env.ai.gemini.modelChat;

const aiTurnResponseSchema = z.object({
  reply: z.string().min(1),
  stageComplete: z.boolean().default(false),
  blockingQuestions: z.array(z.string().min(1)).default([]),
  extracted: z.record(z.string(), z.unknown()).default({}),
});

/**
 * Cuanto se le permite al reloj global por encima de UN intento entero.
 *
 * El numero sale de lo que tiene que poder pasar en cada caso:
 *
 * - Si el primer intento falla RAPIDO (el 503 "high demand" de Gemini, que
 *   llega en segundos), el reintento tiene casi todo el presupuesto por
 *   delante y puede terminar. Ese reintento vale y se conserva: esta
 *   documentado en runAgentTurn.js como algo que pasa de verdad.
 * - Si el primer intento se COME el timeout entero, no hay segundo intento
 *   util: necesitaria el mismo tiempo que el primero. El reloj corta a los
 *   20 s en vez de regalarle un intento completo y condenado.
 *
 * Es la correccion de como quedo esto en el fix del timeout de pantallas,
 * donde se resolvio con `agentMaxRetries: 0`: eso evitaba el reintento
 * condenado, pero tambien mataba el reintento que si servia.
 */
const HARD_DEADLINE_EXTRA_MS = 20000;

/**
 * TODA generacion de artefacto usa el timeout de generacion, no el de 90 s.
 *
 * No se decide por etapa a proposito. Medido contra Vertex el 2026-12-06
 * (ver la tabla en config/env.js): la etapa de pruebas varia entre 47 s y
 * 83 s sobre entrada IDENTICA, y la de pantallas entre 72 s y 120 s. La
 * varianza del modelo es del orden del margen que dejaban los 90 s, asi que
 * la linea entre "etapa pesada" y "etapa liviana" no se sostiene: se mueve
 * con cada prompt que crece y con cada proyecto mas grande. El sintoma de
 * ese borde es una etapa que falla a veces, que es lo peor de diagnosticar.
 *
 * El chat del wizard sigue con los 90 s (`requestStructuredTurn`), porque
 * mide 2-4 s y ahi fallar rapido si es lo que corresponde.
 *
 * Y no alcanza con subir el timeout: `runAgentTurnWithRetries` trata
 * `AiTimeoutError` como transitorio y reintenta, asi que tambien hay que
 * acotar el reloj global (ver HARD_DEADLINE_EXTRA_MS).
 *
 * @param {{systemPrompt: string, userContent: string, schema: import('zod').ZodType, maxOutputTokens?: number, timeoutMs?: number}} params
 *   `timeoutMs` solo para pisar el default en un caso puntual o en un test.
 * @param {object} [deps] se reenvia tal cual a completeWithRetry (ver ai.client)
 */
async function requestStructuredJson(
  { systemPrompt, userContent, schema, maxOutputTokens, timeoutMs },
  deps = {}
) {
  const efectivo = timeoutMs ?? env.ai.timeoutGenerationMs;

  const raw = await runAgentTurn(
    {
      name: 'genial-structured-task-agent',
      systemPrompt,
      messages: [{ role: 'user', content: userContent }],
      maxOutputTokens,
      model: MODELO_TAREA(),
      thinkingLevel: NIVEL_TAREA(),
    },
    // `deps` va al final para que un test pueda seguir pisando cualquiera de
    // los dos valores.
    { timeoutMs: efectivo, hardDeadlineMs: efectivo + HARD_DEADLINE_EXTRA_MS, ...deps }
  );

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new AiResponseValidationError('El proveedor de IA no devolvio JSON valido', { cause: err });
  }

  const result = schema.safeParse(parsed);
  if (!result.success) {
    throw new AiResponseValidationError('La respuesta de la IA no cumple el contrato esperado para esta tarea', {
      issues: resumirIssues(result.error.issues),
    });
  }

  return result.data;
}

/** Cuantos problemas de zod se guardan en el error. */
const MAX_ISSUES = 10;

/**
 * Reduce los problemas de zod a algo logueable.
 *
 * Se guarda la RUTA del campo, el codigo y el mensaje; nunca el objeto
 * recibido. Es la diferencia entre un log que dice "no cumple el contrato" y
 * uno que dice "screens.3.visibleToRoles.0: invalid_enum_value", que se
 * arregla sin reproducir nada.
 *
 * El mensaje de zod puede incluir el valor recibido en algunos codigos (ej.
 * un enum invalido), y eso se quiere: es salida del modelo, no dato del
 * usuario. Se recorta igual, para no volcar una respuesta entera en una
 * linea de log.
 */
function resumirIssues(issues = []) {
  return issues.slice(0, MAX_ISSUES).map((issue) => ({
    path: issue.path.join('.'),
    code: issue.code,
    message: String(issue.message ?? '').slice(0, 200),
  }));
}

/**
 * El wizard conversacional (US-015/016/017) necesita el historial completo
 * como mensajes, a diferencia de las tareas de un solo turno que usan
 * `requestStructuredJson` con un unico `userContent`. Por eso no reutiliza
 * ese helper: la forma de la llamada al cliente de IA es distinta.
 *
 * @param {{systemPrompt: string, messages: Array<{role: string, content: string}>, maxOutputTokens?: number}} params
 * @param {object} [deps] se reenvia tal cual a completeWithRetry (ver ai.client)
 */
async function requestStructuredTurn({ systemPrompt, messages, maxOutputTokens }, deps = {}) {
  const raw = await runAgentTurn(
    {
      name: 'genial-wizard-agent',
      systemPrompt,
      messages,
      maxOutputTokens,
      model: MODELO_CHAT(),
      thinkingLevel: NIVEL_CHAT(),
    },
    deps
  );

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new AiResponseValidationError('El proveedor de IA no devolvio JSON valido', { cause: err });
  }

  const result = aiTurnResponseSchema.safeParse(parsed);
  if (!result.success) {
    throw new AiResponseValidationError(
      'La respuesta de la IA no cumple el contrato esperado (reply/stageComplete/blockingQuestions/extracted)'
    );
  }

  return result.data;
}

const suggestionsResponseSchema = z.object({
  suggestions: z.array(z.string().min(1)).max(5).default([]),
});

/**
 * Agente de sugerencias (US de UX del wizard): separado del agente que
 * conduce la conversacion (`genial-wizard-agent`) y del generico de
 * tareas de un solo artefacto (`genial-structured-task-agent`) - tiene su
 * propio nombre de agente a proposito, para que quede claro en los logs
 * del ADK que es un agente distinto coordinandose con el principal, no el
 * mismo agente reutilizado para dos cosas.
 *
 * @param {{systemPrompt: string, userContent: string, maxOutputTokens?: number}} params
 * @param {object} [deps] se reenvia tal cual a runAgentTurn
 */
async function requestSuggestions({ systemPrompt, userContent, maxOutputTokens }, deps = {}) {
  const raw = await runAgentTurn(
    {
      name: 'genial-suggestion-agent',
      systemPrompt,
      messages: [{ role: 'user', content: userContent }],
      maxOutputTokens,
      model: MODELO_CHAT(),
      thinkingLevel: NIVEL_CHAT(),
    },
    deps
  );

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new AiResponseValidationError('El agente de sugerencias no devolvio JSON valido', { cause: err });
  }

  const result = suggestionsResponseSchema.safeParse(parsed);
  if (!result.success) {
    throw new AiResponseValidationError('La respuesta del agente de sugerencias no cumple el contrato esperado');
  }

  return result.data.suggestions;
}

module.exports = {
  requestStructuredTurn,
  requestStructuredJson,
  requestSuggestions,
  aiTurnResponseSchema,
};
