require('dotenv').config();

function required(name) {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Falta la variable de entorno requerida: ${name}`);
  }
  return value;
}

const THINKING_LEVELS = ['minimal', 'low', 'medium', 'high'];

/**
 * Lee un nivel de razonamiento de Gemini y falla al arrancar si es invalido.
 *
 * Se valida aca, al cargar la config, y no en tiempo de uso: la API rechaza
 * un valor desconocido con un 400, y ese 400 llegaria al usuario como "el
 * asistente de IA no esta disponible" en la primera generacion, sin pista de
 * que el problema es un typo en una variable de entorno.
 */
function thinkingLevel(name, porDefecto) {
  const value = process.env[name];
  if (!value) return porDefecto;

  const normalized = value.trim().toLowerCase();
  if (!THINKING_LEVELS.includes(normalized)) {
    throw new Error(
      `${name} tiene un valor invalido: "${value}". Valores aceptados: ${THINKING_LEVELS.join(', ')}.`
    );
  }
  return normalized;
}

module.exports = {
  port: process.env.PORT || 3000,
  nodeEnv: process.env.NODE_ENV || 'development',
  frontendUrl: process.env.FRONTEND_URL || 'http://localhost:5173',
  databaseUrl: required('DATABASE_URL'),
  // Cifrado hibrido del token de sesion (ver auth/jwe.service.js): ya no es
  // un JWT firmado (HS256, payload legible por cualquiera), es un JWE -
  // RSA-OAEP cifra una clave AES-256 por token, que a su vez cifra el
  // payload real. Las claves vienen en PEM con los saltos de linea
  // escapados como "\n" (asi se puede guardar en una sola linea de .env);
  // se desescapan aca, una sola vez al cargar el modulo.
  jwt: {
    expiresIn: process.env.JWT_EXPIRES_IN || '1d',
    rsaPrivateKey: required('JWT_RSA_PRIVATE_KEY').replace(/\\n/g, '\n'),
    rsaPublicKey: required('JWT_RSA_PUBLIC_KEY').replace(/\\n/g, '\n'),
  },
  // No se marcan como required(): entornos sin SSO configurado (ej. CI de
  // US-005) deben poder arrancar igual; sso.service falla en tiempo de uso
  // si Google rechaza credenciales vacias.
  sso: {
    clientId: process.env.SSO_CLIENT_ID,
    clientSecret: process.env.SSO_CLIENT_SECRET,
    callbackUrl: process.env.SSO_CALLBACK_URL,
  },
  // Igual que sso: no required(), CI y entornos sin IA configurada deben
  // poder arrancar; ai.client falla en tiempo de uso si faltan credenciales.
  ai: {
    endpoint: process.env.AI_ENDPOINT,
    apiKey: process.env.AI_PROVIDER_API_KEY,
    deployment: process.env.AI_DEPLOYMENT,
    // gpt-5 es un modelo de razonamiento: una respuesta real (con historial
    // de conversacion) tardo ~22s en pruebas manuales contra Azure, pero las
    // tareas de un solo turno que generan un artefacto completo (modelo de
    // datos, spec de API con CRUD + 401/403/404 para cada entidad, etc.)
    // tardaron hasta ~50s en pruebas manuales reales — 45s se quedaba corto
    // y disparaba timeouts espurios en esas tareas.
    timeoutMs: Number(process.env.AI_TIMEOUT_MS) || 90000,
    maxRetries: Number(process.env.AI_MAX_RETRIES) || 1,
    // Timeout de GENERAR UN ARTEFACTO (requestStructuredJson). El de arriba
    // queda para el chat del wizard, que mide 2-4 s.
    //
    // No es "para las etapas pesadas": es para todas, y el motivo es la
    // VARIANZA, no el promedio. Medido en vivo contra Vertex el 2026-12-06,
    // mismo proyecto (7 entidades / 21 endpoints / 9 pantallas) y mismo
    // prompt en cada corrida:
    //
    //   architecture     7 s                      (~180 tokens)
    //   api-spec        34 s                      (~6.100 tokens)
    //   data-model      41 s                      (~3.500 tokens)
    //   testing         47 / 51 / 52 / 83 s       (~6.100-6.500 tokens)
    //   screens         72 / 94 / 99 / 102 / 104 / 120 / 120 s  (~11.600 tokens)
    //
    // Testing varia 1,8x sobre entrada identica. La linea entre "pesada" y
    // "liviana" no se puede dibujar: se mueve con cada prompt que crece y
    // con cada proyecto mas grande, y la etapa falla de forma intermitente.
    //
    // 180 s no alcanzaron. Lo que faltaba en esa primera medicion eran las
    // REGLAS DE NEGOCIO: el sintetico tenia entidades sin claves foraneas ni
    // indices y endpoints sin `responses`, asi que `deriveBusinessRules`
    // devolvia 28 reglas donde un proyecto real tiene 108. Y el prompt de
    // pruebas pide un caso de aceptacion y una fila de trazabilidad por
    // regla. Repetida la medicion con reglas realistas (14 entidades, 51
    // endpoints, 13 pantallas, 108 reglas), cuatro corridas:
    //
    //   testing (real)  121 / 123 / 132 / 161 s   (~16.000-21.000 tokens)
    //
    // 161 s contra 180 s es 12% de margen, menos que la varianza medida de
    // la propia etapa. De ahi los 300 s: techo total 320 s.
    //
    // El numero correcto a futuro no es "mas reloj" sino menos trabajo: 51
    // de las 108 reglas son la misma restriccion de rol repetida por
    // endpoint, y ya estan cubiertas por `endpointCases.unauthorized`. Ver
    // docs/MODELO-IA.md.
    timeoutGenerationMs: Number(process.env.AI_TIMEOUT_GENERATION_MS) || 300000,
    // Migracion de proveedor (cuota de Azure del profesor agotada): Gemini
    // vive como modelo nativo del Google ADK (no necesita un adaptador de
    // BaseLlm como Azure). runAgentTurn.js elige automaticamente segun que
    // credenciales esten presentes (Vertex > API key de Gemini > Azure), sin
    // bandera separada.
    gemini: {
      // DOS modelos, uno por clase de llamada. Medido en vivo contra Vertex
      // AI el 2026-12-01 con el prompt real de generacion del modelo de
      // datos (dominio courier) y con un turno real del wizard, dos
      // muestras de cada uno:
      //
      //   GENERAR UN ARTEFACTO (schema estricto, se paga razonamiento)
      //     gemini-3.8-flash   16-29 s   4-5 entidades, 3 FKs, 29-34 attrs
      //     gemini-3.5-flash    9-11 s   3 entidades,   1 FK,  21-23 attrs
      //
      //   TURNO DE WIZARD (hay alguien esperando en pantalla)
      //     gemini-3.5-flash   2.4 s con nivel minimal
      //     gemini-3.8-flash   7.2 s en su mejor caso, y NO soporta minimal
      //
      // Ninguno gana en las dos. gemini-3.8-flash modela mucho mejor - el de
      // 3.5 devolvia 3 entidades con UNA sola clave foranea para un dominio
      // de courier, que esta sub-modelado: un envio necesita referencias al
      // comercio, al repartidor y al cliente. Pero para el chat es 3x mas
      // lento y encima rechaza el nivel `minimal` con "Thinking level is
      // unsupported", o sea que usarlo ahi romperia cada mensaje del wizard.
      //
      // Descartados, tambien medidos: gemini-3.1-pro-preview fue el MAS
      // LENTO (20 s) y a la vez el mas pobre (3 entidades, 19 atributos) -
      // "pro" no implica mejor para generacion estructurada. gemini-4-neon,
      // gemini-4-argon, gemini-4-carbon y gemini-4-hydrogen devuelven 429
      // "Resource exhausted" (capacidad, no cuota). gemini-3.6-flash y
      // gemini-3-pro-preview no estan disponibles en este proyecto.
      //
      // GEMINI_MODEL sigue funcionando y pisa LOS DOS, para poder fijar todo
      // a un modelo unico. Ojo si se usa: si ese modelo no soporta el nivel
      // del chat, hay que ajustar tambien GEMINI_THINKING_LEVEL_CHAT.
      //
      // La lista real de modelos de un proyecto de Vertex se obtiene con:
      //   GET https://aiplatform.googleapis.com/v1/projects/<id>/locations/global/publishers/google/models
      // Ver docs/MODELO-IA.md para el detalle y como repetir la medicion.
      modelTask: process.env.GEMINI_MODEL_TASK || process.env.GEMINI_MODEL || 'gemini-3.8-flash',
      modelChat: process.env.GEMINI_MODEL_CHAT || process.env.GEMINI_MODEL || 'gemini-3.5-flash',

      // Control de razonamiento. Ojo: en gemini-3.5-flash el knob real es
      // thinkingLevel (minimal | low | medium | high), NO thinkingBudget en
      // tokens. Verificado en vivo contra la API: `thinkingLevel` cambia el
      // trabajo que hace el modelo (low -> 330 thought tokens, high ->
      // 1030), mientras que `thinkingBudget: 512` se acepta pero se ignora
      // (la respuesta no trae thoughtsTokenCount). Un valor fuera de esos
      // cuatro lo rechaza la API con 400, asi que se validan aca y no en
      // tiempo de uso.
      //
      // Se usan dos niveles distintos a proposito, porque las dos clases de
      // llamada tienen necesidades opuestas. Medido en vivo el 2026-11-30
      // con gemini-3.5-flash:
      //
      //   generacion del modelo de datos, nivel medium ->  18.8 s, schema OK
      //   generacion del modelo de datos, sin nivel     ->  32.0 s, schema OK
      //   turno de wizard, nivel minimal                ->   5.3 s, 607 chars
      //   turno de wizard, nivel low                    -> 31.5 s y 73.6 s (!)
      //
      // - TASK (modelo de datos, API, pantallas, arquitectura, pruebas):
      //   genera un artefacto completo que tiene que cumplir un schema
      //   estricto. Vale pagar razonamiento, y encima `medium` resulto mas
      //   rapido que dejar el default del modelo. Default `medium`.
      // - CHAT (wizard conversacional y sugerencias): hay una persona
      //   esperando en pantalla. `minimal` responde en ~5 s y con respuestas
      //   mas largas que el modelo -lite, asi que es el mejor canje.
      //   Default `minimal`.
      //
      // Advertencia sobre estos numeros: son mediciones de una sola muestra
      // por caso y la varianza del proveedor es alta - el mismo nivel `low`
      // en chat dio 31.5 s en una corrida y 73.6 s en la siguiente. Sirven
      // para elegir entre opciones con diferencias de un orden de magnitud,
      // no como garantia de latencia. Por eso tambien se mantiene el timeout
      // por intento holgado (AI_TIMEOUT_MS, 90 s) y el reintento.
      // Compatibilidad: `model` sigue existiendo y apunta al de artefactos,
      // que es el default cuando runAgentTurn no recibe uno explicito.
      get model() {
        return this.modelTask;
      },
      thinkingLevelTask: thinkingLevel('GEMINI_THINKING_LEVEL_TASK', 'medium'),
      thinkingLevelChat: thinkingLevel('GEMINI_THINKING_LEVEL_CHAT', 'minimal'),
      // Via Google AI Studio (API key simple).
      apiKey: process.env.GEMINI_API_KEY,
      // Via Vertex AI (GCP): la autenticacion NO es esta API key, es
      // Application Default Credentials - normalmente un service account
      // apuntado por GOOGLE_APPLICATION_CREDENTIALS, que ni siquiera lo lee
      // este archivo: lo levanta solo la libreria de auth de Google en
      // cuanto esta esa variable de entorno seteada.
      vertexProject: process.env.GOOGLE_CLOUD_PROJECT,
      // "global" y NO una region. Medido contra el proyecto real: los
      // modelos Gemini se sirven desde el endpoint global, y pedirlos a una
      // region devuelve 404 aunque el listado de publisher models SI los
      // muestre para esa region:
      //
      //   location=global       gemini-3.5-flash -> 200 OK en 3.1 s
      //   location=us-central1  gemini-3.5-flash -> 404 NOT_FOUND
      //
      // El default anterior era 'us-central1', asi que activar Vertex sin
      // tocar esta variable fallaba con "Publisher model was not found or
      // your project does not have access to it" - un mensaje que apunta a
      // permisos y manda a revisar el IAM, cuando el problema es la region.
      vertexLocation: process.env.GOOGLE_CLOUD_LOCATION || 'global',
    },
  },
};

module.exports.THINKING_LEVELS = THINKING_LEVELS;
