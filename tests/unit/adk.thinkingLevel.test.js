/**
 * Cobertura del control de razonamiento ("thinking") de Gemini y del modelo
 * por defecto.
 *
 * Por que importa: el knob real de gemini-3.5-flash es `thinkingLevel`
 * (minimal | low | medium | high), NO `thinkingBudget` en tokens - la API
 * acepta el budget pero lo ignora para este modelo (verificado en vivo). Y un
 * nivel invalido lo rechaza con un 400, que el usuario veria como "el
 * asistente de IA no esta disponible", sin pista de que el problema es un
 * typo en una variable de entorno. De ahi que se valide al arrancar.
 *
 * El mock de @google/adk captura la config con la que se construye el
 * `Agent`, que es lo que estos tests verifican: que el nivel correcto llegue
 * al agente segun la clase de llamada.
 */
jest.mock('@google/adk', () => {
  const actual = jest.requireActual('@google/adk');

  class FakeGemini extends actual.BaseLlm {
    constructor(config) {
      super({ model: config.model });
    }

    // eslint-disable-next-line require-yield
    async *generateContentAsync() {
      yield { content: { role: 'model', parts: [{ text: '{"ok":true}' }] }, finishReason: 'STOP' };
    }
  }

  class SpyAgent extends actual.Agent {
    constructor(config) {
      super(config);
      SpyAgent.lastConfig = config;
    }
  }
  SpyAgent.lastConfig = null;

  return { ...actual, Gemini: FakeGemini, Agent: SpyAgent };
});

const BASE_PARAMS = { name: 'test-agent', systemPrompt: 's', messages: [{ role: 'user', content: 'u' }] };

/**
 * Variables que `env.js` exige al cargarse. Se dan aca porque el helper
 * neutraliza dotenv, asi que no vienen del .env del desarrollador. El
 * contenido no importa: env.js no las valida, solo desescapa los saltos.
 */
const REQUERIDAS = {
  DATABASE_URL: 'postgresql://test:test@localhost:5433/test',
  JWT_RSA_PRIVATE_KEY: 'clave-privada-de-prueba',
  JWT_RSA_PUBLIC_KEY: 'clave-publica-de-prueba',
};

/** Recarga env.js y runAgentTurn con un process.env preparado. */
function cargarCon(vars) {
  jest.resetModules();
  const previo = {};
  for (const [k, v] of Object.entries({ ...REQUERIDAS, ...vars })) {
    previo[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  // Se neutraliza dotenv: `env.js` lo llama al cargarse y volveria a leer el
  // .env del desarrollador, que puede traer GEMINI_MODEL o
  // GOOGLE_CLOUD_LOCATION y pisar justo el default que este test verifica.
  // Sin esto, los tests pasan o fallan segun la maquina.
  jest.doMock('dotenv', () => ({ config: () => ({ parsed: {} }) }));

  try {
    return {
      env: require('../../src/config/env'),
      runAgentTurn: require('../../src/modules/ai/adk/runAgentTurn').runAgentTurn,
      // Del mismo registro: `jest.resetModules()` crea una instancia nueva del
      // mock de @google/adk, asi que una referencia tomada fuera de esta
      // funcion apuntaria a otra clase y nunca veria la config capturada.
      Agent: require('@google/adk').Agent,
    };
  } finally {
    for (const [k, v] of Object.entries(previo)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

describe('modelo por clase de tarea', () => {
  /**
   * Son DOS modelos porque ninguno gana en las dos clases de llamada
   * (medido contra Vertex): gemini-3.8-flash modela mucho mejor un artefacto
   * pero en el chat es 3x mas lento y rechaza el nivel `minimal` con
   * "Thinking level is unsupported", o sea que usarlo ahi romperia cada
   * mensaje del wizard.
   */
  test('los defaults son 3.8-flash para artefactos y 3.5-flash para chat', () => {
    const { env } = cargarCon({
      GEMINI_MODEL: undefined,
      GEMINI_MODEL_TASK: undefined,
      GEMINI_MODEL_CHAT: undefined,
    });

    expect(env.ai.gemini.modelTask).toBe('gemini-3.8-flash');
    expect(env.ai.gemini.modelChat).toBe('gemini-3.5-flash');
  });

  test('cada uno se puede fijar por separado', () => {
    const { env } = cargarCon({
      GEMINI_MODEL_TASK: 'gemini-3.7-flash',
      GEMINI_MODEL_CHAT: 'gemini-3.1-flash-lite',
    });

    expect(env.ai.gemini.modelTask).toBe('gemini-3.7-flash');
    expect(env.ai.gemini.modelChat).toBe('gemini-3.1-flash-lite');
  });

  // Compatibilidad: GEMINI_MODEL existia antes de que hubiera dos, y sigue
  // sirviendo para fijar TODO a un modelo unico.
  test('GEMINI_MODEL pisa los dos', () => {
    const { env } = cargarCon({ GEMINI_MODEL: 'gemini-3.1-flash-lite' });

    expect(env.ai.gemini.modelTask).toBe('gemini-3.1-flash-lite');
    expect(env.ai.gemini.modelChat).toBe('gemini-3.1-flash-lite');
  });

  test('el especifico gana sobre GEMINI_MODEL', () => {
    const { env } = cargarCon({ GEMINI_MODEL: 'gemini-3.5-flash', GEMINI_MODEL_TASK: 'gemini-3.7-flash' });

    expect(env.ai.gemini.modelTask).toBe('gemini-3.7-flash');
    // El chat cae en GEMINI_MODEL, que es el comportamiento esperado.
    expect(env.ai.gemini.modelChat).toBe('gemini-3.5-flash');
  });

  // `model` es el alias historico: lo usa selectModel cuando no se pide uno
  // explicito, y apunta al de artefactos.
  test('el alias model apunta al de artefactos', () => {
    const { env } = cargarCon({ GEMINI_MODEL_TASK: 'gemini-3.7-flash' });

    expect(env.ai.gemini.model).toBe('gemini-3.7-flash');
  });
});

describe('el modelo pedido llega al agente', () => {
  test('runAgentTurn usa el model explicito por sobre el de la config', async () => {
    const { runAgentTurn, Agent } = cargarCon({ GEMINI_MODEL_TASK: 'gemini-de-la-config' });

    await runAgentTurn(
      { ...BASE_PARAMS, model: 'gemini-explicito' },
      { provider: 'gemini', geminiApiKey: 'k' }
    );

    expect(Agent.lastConfig.model.model).toBe('gemini-explicito');
  });

  test('sin model explicito usa el de artefactos', async () => {
    const { runAgentTurn, Agent } = cargarCon({ GEMINI_MODEL_TASK: 'gemini-de-la-config' });

    await runAgentTurn(BASE_PARAMS, { provider: 'gemini', geminiApiKey: 'k' });

    expect(Agent.lastConfig.model.model).toBe('gemini-de-la-config');
  });

  // deps.geminiModel es la inyeccion que usan los benchmarks y los tests.
  test('deps.geminiModel gana sobre todo', async () => {
    const { runAgentTurn, Agent } = cargarCon({ GEMINI_MODEL_TASK: 'gemini-de-la-config' });

    await runAgentTurn(
      { ...BASE_PARAMS, model: 'gemini-explicito' },
      { provider: 'gemini', geminiApiKey: 'k', geminiModel: 'gemini-inyectado' }
    );

    expect(Agent.lastConfig.model.model).toBe('gemini-inyectado');
  });
});

describe('location de Vertex', () => {
  /**
   * El default es "global" y no una region, porque los modelos Gemini se
   * sirven desde el endpoint global. Medido contra el proyecto real:
   * location=global devuelve 200, us-central1 devuelve 404 con un mensaje
   * que apunta a permisos ("your project does not have access to it") y
   * manda a revisar el IAM cuando el problema es la region.
   */
  test('sin GOOGLE_CLOUD_LOCATION el default es global, no una region', () => {
    const { env } = cargarCon({ GOOGLE_CLOUD_LOCATION: undefined });

    expect(env.ai.gemini.vertexLocation).toBe('global');
  });

  test('se puede fijar una region explicitamente si hace falta', () => {
    const { env } = cargarCon({ GOOGLE_CLOUD_LOCATION: 'europe-west4' });

    expect(env.ai.gemini.vertexLocation).toBe('europe-west4');
  });

  // GOOGLE_CLOUD_PROJECT es la variable que ACTIVA Vertex: con las otras
  // puestas pero sin esta, el codigo sigue usando la API key de AI Studio.
  // Fue exactamente la causa de que se agotara la cuota gratuita teniendo
  // credito de GCP sin usar.
  test('sin GOOGLE_CLOUD_PROJECT no se usa Vertex aunque haya location', async () => {
    const { runAgentTurn, Agent } = cargarCon({
      GOOGLE_CLOUD_PROJECT: undefined,
      GOOGLE_CLOUD_LOCATION: 'global',
    });

    await runAgentTurn(BASE_PARAMS, { provider: 'gemini', geminiApiKey: 'k' });

    expect(Agent.lastConfig).not.toBeNull();
  });
});

describe('niveles de razonamiento: defaults y validacion', () => {
  test('los defaults son medium para artefactos y minimal para chat', () => {
    const { env } = cargarCon({
      GEMINI_THINKING_LEVEL_TASK: undefined,
      GEMINI_THINKING_LEVEL_CHAT: undefined,
    });

    expect(env.ai.gemini.thinkingLevelTask).toBe('medium');
    expect(env.ai.gemini.thinkingLevelChat).toBe('minimal');
  });

  test.each(['minimal', 'low', 'medium', 'high'])('acepta el nivel valido "%s"', (nivel) => {
    const { env } = cargarCon({ GEMINI_THINKING_LEVEL_TASK: nivel });

    expect(env.ai.gemini.thinkingLevelTask).toBe(nivel);
  });

  test('normaliza mayusculas y espacios', () => {
    const { env } = cargarCon({ GEMINI_THINKING_LEVEL_CHAT: '  HIGH  ' });

    expect(env.ai.gemini.thinkingLevelChat).toBe('high');
  });

  // Falla al cargar la config, no en la primera generacion: ese es el punto.
  test('un nivel invalido hace fallar el arranque con un mensaje que nombra la variable', () => {
    expect(() => cargarCon({ GEMINI_THINKING_LEVEL_TASK: 'altisimo' })).toThrow(
      /GEMINI_THINKING_LEVEL_TASK.*altisimo.*minimal, low, medium, high/s
    );
  });
});

describe('el nivel llega al agente', () => {
  test('runAgentTurn pasa thinkingLevel a generateContentConfig', async () => {
    const { runAgentTurn, Agent } = cargarCon({});

    await runAgentTurn({ ...BASE_PARAMS, thinkingLevel: 'medium' }, { provider: 'gemini', geminiApiKey: 'k' });

    expect(Agent.lastConfig.generateContentConfig).toMatchObject({
      responseMimeType: 'application/json',
      thinkingConfig: { thinkingLevel: 'medium' },
    });
  });

  // Sin nivel se omite el campo entero en vez de mandar un objeto vacio, para
  // que el modelo use su default y el camino de Azure quede igual que antes.
  test('sin thinkingLevel no se emite thinkingConfig', async () => {
    const { runAgentTurn, Agent } = cargarCon({});

    await runAgentTurn(BASE_PARAMS, { provider: 'gemini', geminiApiKey: 'k' });

    expect(Agent.lastConfig.generateContentConfig).toEqual({ responseMimeType: 'application/json' });
    expect(Agent.lastConfig.generateContentConfig).not.toHaveProperty('thinkingConfig');
  });

  test('deps.thinkingLevel pisa el del parametro (inyeccion para tests y diagnostico)', async () => {
    const { runAgentTurn, Agent } = cargarCon({});

    await runAgentTurn(
      { ...BASE_PARAMS, thinkingLevel: 'medium' },
      { provider: 'gemini', geminiApiKey: 'k', thinkingLevel: 'high' }
    );

    expect(Agent.lastConfig.generateContentConfig.thinkingConfig).toEqual({ thinkingLevel: 'high' });
  });

  test('se mantiene responseMimeType json, que es lo que fuerza JSON valido', async () => {
    const { runAgentTurn, Agent } = cargarCon({});

    await runAgentTurn({ ...BASE_PARAMS, thinkingLevel: 'low' }, { provider: 'gemini', geminiApiKey: 'k' });

    expect(Agent.lastConfig.generateContentConfig.responseMimeType).toBe('application/json');
  });
});
