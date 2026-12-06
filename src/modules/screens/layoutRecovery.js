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
const { z } = require('zod');
const { screenLayoutSchema } = require('./mockup/layout.schema');
const { screenSchema, navigationEdgeSchema } = require('./screen.schema');

/**
 * Una pantalla sin su maquetado: el `layout` lo valida aparte
 * `sanitizeScreensLayout`, asi que aca pasa sin mirar.
 */
const screenCoreSchema = screenSchema.omit({ layout: true }).extend({ layout: z.unknown().optional() });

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
 * Traduce un `kind` del catalogo de bloques al `type` de `mainElements` mas
 * cercano.
 *
 * Por que existe: el prompt tiene DOS vocabularios que se solapan.
 * `mainElements[].type` acepta list/form/field/button/text/image/nav, y el
 * catalogo de bloques del maquetado acepta
 * stats/table/form/cards/list/detail/text/tabs. Tres valores (list, form,
 * text) estan en los dos, asi que el modelo los lee como un vocabulario
 * unico y usa `table` o `detail` en `mainElements`. Medido contra Vertex el
 * 2026-12-06: paso en 4 de 6 generaciones, con 3 a 7 elementos afectados
 * cada vez.
 *
 * Se TRADUCE en vez de descartar la pantalla, al contrario de lo que se hace
 * con un `visibleToRoles` invalido, y la diferencia es deliberada:
 *
 * - `type` es una PISTA VISUAL para el wireframe. La maqueta de verdad la
 *   define `layout.blocks`, y `dataField`/`endpointRef` - que es lo que
 *   consumen las validaciones de coherencia - se conservan intactos. Que una
 *   tabla se dibuje como lista no le miente a nadie.
 * - `visibleToRoles` define QUIEN VE la pantalla. Inventar un valor ahi si
 *   seria mentir, y se arrastraria a las etapas siguientes.
 */
const TIPO_DE_BLOQUE_A_ELEMENTO = {
  table: 'list',
  cards: 'list',
  stats: 'text',
  detail: 'text',
  tabs: 'nav',
};

function normalizeElementType(type) {
  return TIPO_DE_BLOQUE_A_ELEMENTO[type] ?? type;
}

/** Aplica la traduccion a los `mainElements` de una pantalla. */
function normalizeScreenElements(screen) {
  if (!Array.isArray(screen?.mainElements)) return screen;
  return {
    ...screen,
    mainElements: screen.mainElements.map((el) =>
      el && typeof el === 'object' ? { ...el, type: normalizeElementType(el.type) } : el
    ),
  };
}

/**
 * Valida cada PANTALLA por separado, igual que `sanitizeScreensLayout` hace
 * con el maquetado.
 *
 * Es el mismo argumento de este archivo, aplicado un nivel mas arriba. Antes
 * las pantallas se validaban como un array con `z.array(screenSchema)`, que
 * es todo-o-nada: una sola pantalla con un `visibleToRoles` fuera de
 * vocabulario, o con `mainElements` vacio, hacia fallar el parse de las 14 y
 * el usuario perdia la generacion completa - despues de esperar 100
 * segundos y pagar la llamada.
 *
 * Descartar la pantalla mala es mas honesto que repararla: rellenar un
 * `visibleToRoles` invalido con un valor inventado le mentiria al usuario
 * sobre quien ve esa pantalla, y eso se arrastra a las etapas siguientes.
 * Las aristas de navegacion que apuntaban a una pantalla descartada las
 * detecta `findInvalidEdges`, que ya existe, y se le avisan al usuario.
 *
 * @param {Array<object>} screens pantallas crudas de la IA
 * @returns {{screens: Array<object>, discarded: Array<{screen: string, issues: Array}>}}
 */
function sanitizeScreens(screens) {
  const discarded = [];
  const validas = [];

  (Array.isArray(screens) ? screens : []).forEach((crudo, indice) => {
    // La traduccion va ANTES de validar: un `type` recuperable no tiene que
    // costar la pantalla entera.
    const screen = normalizeScreenElements(crudo);
    const result = screenCoreSchema.safeParse(screen);
    if (result.success) {
      // Se conserva el `layout` crudo: lo valida despues
      // `sanitizeScreensLayout`.
      validas.push({ ...result.data, layout: screen?.layout });
      return;
    }
    discarded.push({
      // El nombre puede ser justamente el campo invalido, de ahi el fallback
      // al indice: sin esto el aviso diria "pantalla undefined".
      screen: typeof screen?.name === 'string' && screen.name ? screen.name : `(pantalla ${indice + 1})`,
      issues: describirProblemas(result.error),
    });
  });

  return { screens: validas, discarded };
}

/**
 * Filtra las aristas de navegacion mal formadas.
 *
 * Distinto de `findInvalidEdges`, que detecta aristas que apuntan a una
 * pantalla inexistente: aca se descartan las que no cumplen ni la forma
 * (`from`/`to` string no vacio). Una arista mal formada tampoco justifica
 * perder el mapa.
 */
function sanitizeNavigation(navigation) {
  const validas = [];
  let descartadas = 0;

  for (const edge of Array.isArray(navigation) ? navigation : []) {
    const result = navigationEdgeSchema.safeParse(edge);
    if (result.success) validas.push(result.data);
    else descartadas += 1;
  }

  return { navigation: validas, descartadas };
}

/**
 * Decide si vale la pena pedirle de nuevo el mapa a la IA.
 *
 * Dos motivos distintos:
 *
 * - Se descarto alguna PANTALLA. Es la perdida grave: falta un pedazo del
 *   mapa que las etapas siguientes van a consumir, asi que conviene gastar
 *   otra llamada para intentar un mapa completo.
 * - Ninguna pantalla trajo maquetado valido. Sugiere que el modelo no
 *   entendio el formato del layout. Si algunas si lo trajeron, el formato se
 *   entendio y reintentar costaria otra llamada completa para arreglar casos
 *   aislados que `deriveLayout` ya cubre.
 *
 * @param {{failures: Array, withLayout: number, discarded?: Array}} resultado
 */
function shouldRetryForLayout({ failures, withLayout, discarded = [] }) {
  if (discarded.length > 0) return true;
  return failures.length > 0 && withLayout === 0;
}

/**
 * Elige entre el primer intento y el reintento, sin poder quedar peor que el
 * original.
 *
 * Las pantallas pesan mas que el maquetado: una pantalla de menos es un
 * pedazo del mapa que falta, mientras que un maquetado invalido solo hace
 * que esa pantalla se vea simple. Por eso se compara primero la cantidad de
 * pantallas validas y solo despues el maquetado.
 */
function bestOf(primero, reintento) {
  const cuantas = (resultado) => resultado?.screens?.length ?? 0;

  if (cuantas(reintento) !== cuantas(primero)) {
    return cuantas(reintento) > cuantas(primero) ? reintento : primero;
  }
  return reintento.withLayout > primero.withLayout ? reintento : primero;
}

module.exports = {
  normalizeElementType,
  sanitizeScreens,
  sanitizeNavigation,
  sanitizeScreensLayout,
  shouldRetryForLayout,
  bestOf,
  MAX_PROBLEMAS_LOGUEADOS,
};
