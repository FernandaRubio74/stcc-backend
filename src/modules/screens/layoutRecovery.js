/**
 * Validacion tolerante del maquetado (`layout`) de cada pantalla.
 *
 * El problema que resuelve: `layout` es la parte mas grande y mas compleja
 * de la respuesta de la IA (ocho tipos de bloque, cada uno con sus campos).
 * Si se validara junto con el resto de la pantalla, un solo error de
 * maquetado en una sola pantalla haria fallar el `parse` de TODA la
 * respuesta, y el usuario perderia el mapa completo - pantallas, navegacion
 * y referencias incluidas - por un detalle cosmetico.
 *
 * La estrategia es separar las dos cosas:
 * - El mapa (pantallas, elementos, navegacion, roles) se sigue validando
 *   estricto: ahi un error SI es grave, porque es el contrato que consumen
 *   las etapas siguientes.
 * - El maquetado se valida pantalla por pantalla. El que pasa, se queda. El
 *   que no, se descarta y esa pantalla cae en `deriveLayout` del
 *   renderizador, que arma una maqueta minima desde `mainElements`.
 *
 * Asi el peor caso de un maquetado invalido es una pantalla que se ve
 * simple, no una generacion perdida.
 */
const { screenLayoutSchema } = require('./mockup/layout.schema');

/** Cuantos problemas de zod se guardan por pantalla, para no inflar el log. */
const MAX_PROBLEMAS_LOGUEADOS = 3;

function describirProblemas(error) {
  return (error.issues || []).slice(0, MAX_PROBLEMAS_LOGUEADOS).map((issue) => ({
    path: issue.path.join('.'),
    message: issue.message,
  }));
}

/**
 * Valida el `layout` de cada pantalla por separado.
 *
 * @param {Array<object>} screens pantallas tal como vinieron de la IA
 * @returns {{screens: Array<object>, failures: Array<{screen: string, issues: Array}>, withLayout: number}}
 *   `screens` con los layouts validos ya normalizados por zod (defaults
 *   aplicados) y los invalidos en null.
 */
function sanitizeScreensLayout(screens) {
  const failures = [];
  let withLayout = 0;

  const sanitized = (screens || []).map((screen) => {
    if (screen.layout === null || screen.layout === undefined) {
      return { ...screen, layout: null };
    }

    const result = screenLayoutSchema.safeParse(screen.layout);
    if (result.success) {
      withLayout += 1;
      return { ...screen, layout: result.data };
    }

    failures.push({ screen: screen.name, issues: describirProblemas(result.error) });
    return { ...screen, layout: null };
  });

  return { screens: sanitized, failures, withLayout };
}

/**
 * Decide si vale la pena pedirle de nuevo el mapa a la IA.
 *
 * Solo se reintenta cuando NINGUNA pantalla trajo maquetado valido: eso
 * sugiere que el modelo no entendio el formato, y un segundo intento tiene
 * chances reales de salir bien. Si algunas pantallas si lo trajeron, el
 * formato se entendio y reintentar costaria otra llamada completa para
 * arreglar casos aislados que `deriveLayout` ya cubre.
 *
 * @param {{failures: Array, withLayout: number}} resultado de sanitizeScreensLayout
 */
function shouldRetryForLayout({ failures, withLayout }) {
  return failures.length > 0 && withLayout === 0;
}

/**
 * Elige entre el primer intento y el reintento, sin poder quedar peor que
 * el original: si el reintento trae menos maquetado valido, se queda el
 * primero.
 */
function bestOf(primero, reintento) {
  return reintento.withLayout > primero.withLayout ? reintento : primero;
}

module.exports = { sanitizeScreensLayout, shouldRetryForLayout, bestOf, MAX_PROBLEMAS_LOGUEADOS };
