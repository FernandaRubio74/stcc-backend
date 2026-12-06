/**
 * Servicio del mapa de pantallas (US-027).
 *
 * Mismo invariante que data-model/api-spec: a lo sumo un DRAFT por
 * proyecto a la vez, las APPROVED son inmutables, editar actualiza el
 * DRAFT existente in place o crea una version nueva si la ultima esta
 * APPROVED. Depende de que existan versiones APROBADAS del modelo de
 * datos Y de la API (no solo la API, como antes): "dataField"/"endpointRef"
 * de cada elemento se validan contra ambas (ver coherence.js).
 */
const defaultPrisma = require('../../database/client');
const defaultAiService = require('../ai/ai.service');
const dataModelService = require('../data-model/data-model.service');
const apiSpecService = require('../api-spec/api-spec.service');
const { generateNavigationFlowchart } = require('./flowchart');
const { validateRoleCoverage, findUncoveredRoles } = require('./coverage');
const { validateScreenReferences, findInvalidScreenReferences } = require('./coherence');
const { aiScreenMapGenerationSchema, screensSchema, navigationSchema } = require('./screen.schema');
const { SCREEN_MAP_SYSTEM_PROMPT, buildScreenMapUserContent } = require('./prompts');
const {
  sanitizeScreens,
  sanitizeNavigation,
  sanitizeScreensLayout,
  shouldRetryForLayout,
  bestOf,
} = require('./layoutRecovery');
const { logger } = require('../../common/utils/logger');
const env = require('../../config/env');
const { buildRefineUserContent } = require('../ai/refinePrompt');
const { AiResponseValidationError } = require('../ai/ai.errors');
const {
  NoApprovedApiSpecError,
  InvalidNavigationError,
  DraftNotFoundError,
  NoCurrentContentError,
} = require('./screens.errors');

function serializeVersion(version) {
  if (!version) return null;
  return {
    id: version.id,
    versionNumber: version.versionNumber,
    status: version.status,
    screens: version.screens,
    navigation: version.navigation,
    // Mismo criterio que data-model.service.js: el diagrama se re-deriva al
    // leer en vez de devolver el texto persistido, asi una version guardada
    // con un flowchart invalido (ej. un nombre de pantalla con comillas) se
    // sana sola, sin migracion.
    diagram: generateNavigationFlowchart(version.screens || [], version.navigation || []),
    createdAt: version.createdAt,
    createdById: version.createdById,
    approvedAt: version.approvedAt,
    approvedById: version.approvedById,
  };
}

async function getLatestVersion(prismaClient, projectId) {
  return prismaClient.screenMapVersion.findFirst({
    where: { projectId },
    orderBy: { versionNumber: 'desc' },
  });
}

async function getScreenMapState(projectId, deps = {}) {
  const prismaClient = deps.prisma || defaultPrisma;
  const latest = await getLatestVersion(prismaClient, projectId);

  if (!latest) {
    return { draft: null, approved: null };
  }
  if (latest.status === 'DRAFT') {
    const approved = await prismaClient.screenMapVersion.findFirst({
      where: { projectId, status: 'APPROVED' },
      orderBy: { versionNumber: 'desc' },
    });
    return { draft: serializeVersion(latest), approved: serializeVersion(approved) };
  }
  return { draft: null, approved: serializeVersion(latest) };
}

async function loadApprovedContext(projectId, deps) {
  const dataModel = await dataModelService.getApprovedVersionOrThrow(projectId, deps);
  const apiSpecState = await apiSpecService.getApiSpecState(projectId, deps);
  if (!apiSpecState.approved) {
    throw new NoApprovedApiSpecError(
      'El proyecto todavia no tiene una version aprobada de la especificacion de API'
    );
  }
  return { dataModel, apiSpec: apiSpecState.approved };
}

/**
 * Solo validaciones ESTRUCTURALES y exactas, que son las unicas que pueden
 * bloquear con certeza (hallazgo H-04 de la revision transversal): la
 * cobertura MVP<->pantallas se decidia por coincidencia de palabras sobre
 * texto libre y bloqueaba generaciones correctas, asi que dejo de ser un
 * gate (sigue disponible como diagnostico en coverage.js:
 * findUncoveredMvpFeatures). La fuga de alcance la detecta el motor de
 * consistencia por artefacto individual antes de la generacion final.
 */
/** "from"/"to" de navigation tienen que ser pantallas que existan. */
function findInvalidEdges(screens, navigation) {
  const screenNames = new Set((screens || []).map((s) => s.name));
  return (navigation || [])
    .filter((edge) => !screenNames.has(edge.from) || !screenNames.has(edge.to))
    .map((edge) => `${edge.from} -> ${edge.to}`);
}

/**
 * ENCUENTRA los problemas del mapa, sin tirar.
 *
 * @returns {{uncoveredRoles: string[], invalidReferences: string[], invalidEdges: string[]}|null}
 *   null si no hay ninguno.
 */
function findScreenMapIssues(screens, navigation, { dataModel, apiSpec }) {
  const uncoveredRoles = findUncoveredRoles(screens);
  const invalidReferences = findInvalidScreenReferences(screens, {
    entities: dataModel.entities,
    endpoints: apiSpec.endpoints,
  });
  const invalidEdges = findInvalidEdges(screens, navigation);

  const hayAlgo = uncoveredRoles.length > 0 || invalidReferences.length > 0 || invalidEdges.length > 0;
  return hayAlgo ? { uncoveredRoles, invalidReferences, invalidEdges } : null;
}

/**
 * EXIGE que el mapa sea coherente. La usa solo aprobar.
 *
 * Se mantiene el orden original de los chequeos para que el mensaje de
 * error sea el mismo que antes ante el mismo problema.
 */
function validateScreenMap(screens, navigation, { dataModel, apiSpec }) {
  validateRoleCoverage(screens);
  validateScreenReferences(screens, { entities: dataModel.entities, endpoints: apiSpec.endpoints });

  const invalidEdges = findInvalidEdges(screens, navigation);
  if (invalidEdges.length > 0) {
    throw new InvalidNavigationError(
      `La navegacion referencia pantallas que no existen: ${invalidEdges.join(', ')}`
    );
  }
}

/**
 * Guarda el borrador y le adjunta los problemas encontrados, en vez de
 * descartarlo. Mismo patron que testing/persistDraftWithCoverage y que
 * api-spec/persistDraftWithCoherence.
 *
 * Antes se validaba ANTES de persistir y se tiraba: un rol sin pantalla, o
 * una referencia a un campo que ya no existia, descartaba el mapa completo.
 * El usuario pedia un ajuste, recibia un 502 y se quedaba sin ver que habia
 * cambiado, teniendo que regenerar todo y pagar otra llamada a la IA.
 *
 * `mapIssues` es ADITIVO: null cuando esta todo bien.
 */
async function persistDraftWithIssues(prismaClient, projectId, userId, screens, navigation, context) {
  const draft = await persistDraft(prismaClient, projectId, userId, screens, navigation);
  return { ...draft, mapIssues: findScreenMapIssues(screens, navigation, context) };
}

async function persistDraft(prismaClient, projectId, userId, screens, navigation) {
  const diagram = generateNavigationFlowchart(screens, navigation);
  const latest = await getLatestVersion(prismaClient, projectId);

  if (latest && latest.status === 'DRAFT') {
    const updated = await prismaClient.screenMapVersion.update({
      where: { id: latest.id },
      data: { screens, navigation, diagram, createdById: userId },
    });
    return serializeVersion(updated);
  }

  const created = await prismaClient.screenMapVersion.create({
    data: {
      projectId,
      versionNumber: (latest?.versionNumber ?? 0) + 1,
      screens,
      navigation,
      diagram,
      createdById: userId,
    },
  });
  return serializeVersion(created);
}

/**
 * maxOutputTokens de la generacion del mapa.
 *
 * Subio de 16384 a 32768 porque ahora cada pantalla trae su `layout`
 * completo (bloques con filas de ejemplo, textos de los 4 estados,
 * acciones y anotaciones), que es varias veces mas texto que el mapa solo.
 * Con el limite anterior la respuesta se truncaba y el JSON quedaba cortado
 * a la mitad, lo que se manifestaba como AiResponseValidationError. El
 * limite del modelo es 65536, asi que sigue habiendo margen.
 */
const MAX_OUTPUT_TOKENS_MAPA = 32768;

/**
 * Pide el mapa a la IA y recupera el maquetado invalido en vez de perder
 * toda la generacion (ver layoutRecovery.js).
 *
 * Reintenta UNA sola vez, y solo si ninguna pantalla trajo maquetado valido
 * (senial de que el modelo no entendio el formato). Si algunas si lo
 * trajeron, reintentar costaria otra llamada completa para arreglar casos
 * aislados que `deriveLayout` ya cubre.
 */
async function requestScreenMapWithLayout(ai, { systemPrompt, userContent, context }) {
  const pedir = async () => {
    const { screens, navigation } = await ai.requestStructuredJson({
      systemPrompt,
      userContent,
      schema: aiScreenMapGenerationSchema,
      maxOutputTokens: MAX_OUTPUT_TOKENS_MAPA,
      // Esta es la generacion mas lenta de todas las etapas: cada pantalla
      // trae su layout completo. Medida real: 102 s. Con el timeout por
      // defecto de 90 s fallaba siempre (ver env.ai.timeoutLongTaskMs).
      timeoutMs: env.ai.timeoutLongTaskMs,
    });

    // Tres niveles de validacion tolerante, de lo grave a lo cosmetico:
    // la pantalla entera, la arista de navegacion, y el maquetado.
    const { screens: validas, discarded } = sanitizeScreens(screens);
    const { navigation: aristas } = sanitizeNavigation(navigation);
    return { ...sanitizeScreensLayout(validas), discarded, navigation: aristas };
  };

  let resultado = await pedir();

  if (shouldRetryForLayout(resultado)) {
    logger.warn('screen_layout_invalido', {
      ...context,
      intento: 1,
      pantallasDescartadas: resultado.discarded.length,
      detalleDescartadas: resultado.discarded,
      pantallasSinMaquetado: resultado.failures.length,
      detalle: resultado.failures,
    });
    const reintento = await pedir();
    resultado = bestOf(resultado, reintento);
  }

  // Si no quedo NINGUNA pantalla, no hay mapa que guardar: ahi si es un
  // fallo de contrato. Se lanza con los issues para que el log diga que
  // campo incumplio (ver ai.errors.js).
  if (resultado.screens.length === 0) {
    throw new AiResponseValidationError(
      'La respuesta de la IA no trajo ninguna pantalla valida para esta tarea',
      { issues: resultado.discarded.flatMap((d) => d.issues) }
    );
  }

  if (resultado.discarded.length > 0) {
    // A diferencia del maquetado, esto SI es una perdida real: falta un
    // pedazo del mapa. Se loguea como warn y no como error porque el mapa
    // igual se guarda, y las aristas que apuntaban a esas pantallas se le
    // avisan al usuario via findInvalidEdges.
    logger.warn('screen_descartada', {
      ...context,
      pantallasDescartadas: resultado.discarded.map((d) => d.screen),
      pantallasValidas: resultado.screens.length,
      detalle: resultado.discarded,
    });
  }

  if (resultado.failures.length > 0) {
    // No es un error: esas pantallas caen en deriveLayout y se ven simples.
    // Se loguea para poder detectar que el prompt o el schema se
    // desincronizaron, que de otra forma solo se notaria mirando maquetas.
    logger.warn('screen_layout_derivado', {
      ...context,
      pantallasSinMaquetado: resultado.failures.map((f) => f.screen),
      pantallasConMaquetado: resultado.withLayout,
      detalle: resultado.failures,
    });
  }

  return resultado;
}

/** T-027.1-3 - Genera (o regenera) el mapa de pantallas a partir del MVP y el modelo/API aprobados. */
async function generateScreenMap(projectId, userId, deps = {}) {
  const prismaClient = deps.prisma || defaultPrisma;
  const ai = deps.ai || defaultAiService;

  const { dataModel, apiSpec } = await loadApprovedContext(projectId, deps);
  const definition = await prismaClient.projectDefinition.findUnique({ where: { projectId } });
  const mvpScope = definition?.mvpScope && typeof definition.mvpScope === 'object' ? definition.mvpScope : {};

  const { screens, navigation } = await requestScreenMapWithLayout(ai, {
    systemPrompt: SCREEN_MAP_SYSTEM_PROMPT,
    userContent: buildScreenMapUserContent({
      mvpScope,
      entities: dataModel.entities,
      endpoints: apiSpec.endpoints,
      // Dominio y tipos de usuario: sin esto los datos de ejemplo del
      // maquetado salen genericos, que es justo lo que hacia que la maqueta
      // se viera como un esqueleto.
      problemSummary: definition?.problemSummary,
      targetUsers: definition?.targetUsers,
    }),
    context: { projectId, action: 'generate' },
  });

  return persistDraftWithIssues(prismaClient, projectId, userId, screens, navigation, {
    mvpScope,
    dataModel,
    apiSpec,
  });
}

/** "Ajustar con IA" (chatbot transversal) - ver data-model.service.js:refineDataModel para el mismo patron. */
async function refineScreens(projectId, userId, instruction, deps = {}) {
  const prismaClient = deps.prisma || defaultPrisma;
  const ai = deps.ai || defaultAiService;

  const { dataModel, apiSpec } = await loadApprovedContext(projectId, deps);
  const definition = await prismaClient.projectDefinition.findUnique({ where: { projectId } });
  const mvpScope = definition?.mvpScope && typeof definition.mvpScope === 'object' ? definition.mvpScope : {};

  const state = await getScreenMapState(projectId, deps);
  const current = state.draft ?? state.approved;
  if (!current) {
    throw new NoCurrentContentError(
      'Todavia no hay un mapa de pantallas generado para ajustar - genera uno primero'
    );
  }

  const { screens, navigation } = await requestScreenMapWithLayout(ai, {
    systemPrompt: SCREEN_MAP_SYSTEM_PROMPT,
    userContent: buildRefineUserContent(
      buildScreenMapUserContent({
        mvpScope,
        entities: dataModel.entities,
        endpoints: apiSpec.endpoints,
        problemSummary: definition?.problemSummary,
        targetUsers: definition?.targetUsers,
      }),
      { screens: current.screens, navigation: current.navigation },
      instruction
    ),
    context: { projectId, action: 'refine' },
  });

  return persistDraftWithIssues(prismaClient, projectId, userId, screens, navigation, {
    mvpScope,
    dataModel,
    apiSpec,
  });
}

/** Edicion manual del DRAFT, revalidada contra el modelo/API/MVP/roles vigentes. */
async function updateScreens(projectId, userId, screens, navigation, deps = {}) {
  const prismaClient = deps.prisma || defaultPrisma;
  const parsedScreens = screensSchema.parse(screens);
  const parsedNavigation = navigationSchema.parse(navigation);

  const { dataModel, apiSpec } = await loadApprovedContext(projectId, deps);
  const definition = await prismaClient.projectDefinition.findUnique({ where: { projectId } });
  const mvpScope = definition?.mvpScope && typeof definition.mvpScope === 'object' ? definition.mvpScope : {};

  // La edicion manual tambien guarda con avisos: permite dejar un trabajo a
  // medias sin perderlo, igual que la generacion.
  return persistDraftWithIssues(prismaClient, projectId, userId, parsedScreens, parsedNavigation, {
    mvpScope,
    dataModel,
    apiSpec,
  });
}

/** Aprueba el DRAFT vigente: queda inmutable y es el que usan Pruebas y los documentos finales. */
async function approveVersion(projectId, userId, deps = {}) {
  const prismaClient = deps.prisma || defaultPrisma;
  const latest = await getLatestVersion(prismaClient, projectId);

  if (!latest || latest.status !== 'DRAFT') {
    throw new DraftNotFoundError('No hay una version en edicion para aprobar');
  }

  // La coherencia se exige AL APROBAR, no al generar. El borrador puede
  // quedar con avisos (ver persistDraftWithIssues) para no perder el
  // trabajo, pero lo que consumen Pruebas y los documentos finales son las
  // versiones APROBADAS: aca la invariante no se negocia.
  //
  // Se revalida contra el modelo y la API VIGENTES, no contra los que habia
  // al generar: si alguno se re-aprobo en el medio, un mapa que era
  // coherente puede haber dejado de serlo.
  const { dataModel, apiSpec } = await loadApprovedContext(projectId, deps);
  validateScreenMap(latest.screens, latest.navigation, { dataModel, apiSpec });

  const approved = await prismaClient.screenMapVersion.update({
    where: { id: latest.id },
    data: { status: 'APPROVED', approvedAt: new Date(), approvedById: userId },
  });
  return serializeVersion(approved);
}

module.exports = {
  findScreenMapIssues,
  getScreenMapState,
  generateScreenMap,
  refineScreens,
  updateScreens,
  approveVersion,
};
