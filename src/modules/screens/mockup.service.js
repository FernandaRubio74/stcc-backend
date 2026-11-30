/**
 * Expone las maquetas renderizadas del mapa de pantallas.
 *
 * El renderizador (mockup/renderer.js) ya era deterministico y seguro, pero
 * no estaba conectado a ningun endpoint: el frontend no tenia forma de
 * mostrarlo y el zip de documentos no lo incluia. Este servicio es el puente.
 *
 * Determinismo: no hay fechas ni aleatoriedad, asi que la misma version del
 * mapa produce byte por byte el mismo HTML. Eso permite cachear, comparar
 * versiones y testear con snapshots.
 *
 * Se renderiza desde el DRAFT si existe, y si no desde la APPROVED: es lo
 * que el usuario esta mirando en la etapa, igual que el resto de la pagina.
 */
const defaultPrisma = require('../../database/client');
const { renderScreenMockup, renderScreenVariants, VIEWPORTS } = require('./mockup/renderer');
const { getScreenMapState } = require('./screens.service');
const { ScreenNotFoundError, NoCurrentContentError } = require('./screens.errors');

const ESTADOS = ['normal', 'loading', 'empty', 'error', 'success'];

/**
 * Nombre de archivo estable para una pantalla.
 *
 * Se normaliza agresivamente (solo a-z, 0-9 y guiones) porque estos nombres
 * terminan como entradas de un zip que se descomprime en Windows, macOS y
 * Linux: un acento o un caracter reservado ahi genera archivos corruptos o
 * imposibles de abrir segun el sistema.
 */
function slugify(name) {
  return (
    String(name || '')
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'pantalla'
  );
}

/**
 * Resuelve la pantalla pedida.
 *
 * Acepta el indice (0, 1, 2...) o el slug del nombre, para que la URL del
 * frontend no dependa de un id que el modelo de datos no tiene: las
 * pantallas viven dentro de una columna JSON, no son filas con id propio.
 */
function findScreen(screens, ref) {
  const raw = String(ref ?? '').trim();

  if (/^\d+$/.test(raw)) {
    const index = Number(raw);
    if (index >= 0 && index < screens.length) return { screen: screens[index], index };
  }

  const wanted = slugify(raw);
  const index = screens.findIndex((screen) => slugify(screen.name) === wanted);
  if (index !== -1) return { screen: screens[index], index };

  return null;
}

function normalizeViewport(value) {
  return Object.prototype.hasOwnProperty.call(VIEWPORTS, value) ? value : 'desktop';
}

function normalizeState(value) {
  return ESTADOS.includes(value) ? value : 'normal';
}

/** Carga el mapa vigente (DRAFT si hay, si no APPROVED) y el nombre del proyecto. */
async function loadContext(projectId, deps = {}) {
  const prismaClient = deps.prisma || defaultPrisma;

  const [state, project] = await Promise.all([
    getScreenMapState(projectId, deps),
    prismaClient.project.findUnique({ where: { id: projectId }, select: { name: true } }),
  ]);

  const version = state.draft ?? state.approved;
  if (!version) {
    throw new NoCurrentContentError(
      'Todavia no hay un mapa de pantallas generado para este proyecto - genera uno primero'
    );
  }

  return {
    screens: version.screens || [],
    // El nombre del proyecto es la semilla del color de acento (ver
    // mockup/tokens.js), asi que dos proyectos distintos se ven distintos.
    projectName: project?.name || 'Proyecto',
    versionNumber: version.versionNumber,
  };
}

/**
 * HTML de una pantalla.
 *
 * @param {string} projectId
 * @param {string|number} screenRef indice o slug del nombre
 * @param {{viewport?: string, state?: string, role?: string|null, annotations?: boolean}} options
 * @returns {Promise<{html: string, screenName: string, index: number}>}
 */
async function renderScreen(projectId, screenRef, options = {}, deps = {}) {
  const { screens, projectName } = await loadContext(projectId, deps);

  const hit = findScreen(screens, screenRef);
  if (!hit) {
    throw new ScreenNotFoundError(`No existe una pantalla "${screenRef}" en el mapa vigente`);
  }

  const html = renderScreenMockup(hit.screen, {
    projectName,
    sections: screens.map((screen) => screen.name),
    viewport: normalizeViewport(options.viewport),
    state: normalizeState(options.state),
    role: options.role || null,
    annotations: Boolean(options.annotations),
  });

  return { html, screenName: hit.screen.name, index: hit.index };
}

/**
 * Catalogo de pantallas para la galeria del frontend.
 *
 * Devuelve solo lo necesario para dibujar la galeria y el prototipo clicable
 * (nombre, slug, roles y a donde navega cada accion) sin que el frontend
 * tenga que conocer la forma interna del `layout`.
 */
async function listScreensForGallery(projectId, deps = {}) {
  const { screens, versionNumber } = await loadContext(projectId, deps);

  return {
    versionNumber,
    screens: screens.map((screen, index) => {
      const layout = screen.layout || null;
      const acciones = [
        ...(layout?.primaryAction ? [layout.primaryAction] : []),
        ...(layout?.secondaryActions || []),
      ];

      return {
        index,
        slug: slugify(screen.name),
        name: screen.name,
        purpose: screen.purpose,
        visibleToRoles: screen.visibleToRoles || [],
        // Roles de dominio del producto, distintos de los de permisos.
        roles: layout?.roles || [],
        // true = la IA produjo maquetado de alta fidelidad; false = se
        // deriva de mainElements y se ve simple. El frontend lo usa para
        // ofrecer "Regenerar con alta fidelidad".
        hasLayout: Boolean(layout),
        navigatesTo: acciones.map((action) => action?.navigatesTo).filter(Boolean),
      };
    }),
  };
}

/**
 * Entradas del zip: cada pantalla en los dos viewports, mas un indice que
 * las enlaza. Se arma en memoria (son documentos de texto chicos) y se
 * devuelve para que el controller lo meta en el archive, igual que hace
 * documents.controller.js con los .md.
 */
async function buildMockupBundle(projectId, deps = {}) {
  const { screens, projectName } = await loadContext(projectId, deps);
  const sections = screens.map((screen) => screen.name);
  const entries = [];

  // renderScreenVariants devuelve los 4 estados por viewport. El estado
  // normal queda en la raiz de su carpeta (es el que se abre al navegar
  // desde el indice) y los otros tres en "estados/", para que el paquete
  // sirva para mostrar tambien como se ve la pantalla vacia o con error sin
  // llenar de ruido el nivel principal.
  screens.forEach((screen) => {
    const slug = slugify(screen.name);
    const variantes = renderScreenVariants(screen, { projectName, sections });

    Object.entries(variantes).forEach(([viewport, porEstado]) => {
      Object.entries(porEstado).forEach(([state, html]) => {
        const nombre = state === 'normal' ? `${viewport}/${slug}.html` : `${viewport}/estados/${slug}-${state}.html`;
        entries.push({ name: nombre, content: html });
      });
    });
  });

  entries.push({ name: 'indice.html', content: renderIndex(projectName, screens) });

  return entries;
}

/**
 * Indice del zip. Es HTML plano, sin el renderizador de maquetas, porque no
 * representa una pantalla del producto sino la navegacion del paquete.
 * Mismas reglas de seguridad: todo texto escapado, sin scripts.
 */
function renderIndex(projectName, screens) {
  const { esc } = require('./mockup/html');

  const filas = screens
    .map((screen) => {
      const slug = slugify(screen.name);
      return (
        '<tr>' +
        `<td>${esc(screen.name)}</td>` +
        `<td>${esc(screen.purpose || '')}</td>` +
        `<td><a href="desktop/${esc(slug)}.html">escritorio</a></td>` +
        `<td><a href="mobile/${esc(slug)}.html">movil</a></td>` +
        '</tr>'
      );
    })
    .join('');

  return (
    '<!doctype html>\n<html lang="es">\n<head>\n<meta charset="utf-8">\n' +
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'">\n' +
    `<title>Maquetas de ${esc(projectName)}</title>\n` +
    '<style>' +
    'body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;margin:0;padding:40px;color:#1a1c1e;background:#f7f8fa}' +
    'h1{font-size:24px;margin:0 0 4px}p.sub{color:#5f6368;margin:0 0 32px}' +
    'table{border-collapse:collapse;width:100%;background:#fff;border-radius:12px;overflow:hidden;box-shadow:0 1px 3px rgba(0,0,0,.08)}' +
    'th,td{text-align:left;padding:12px 16px;border-bottom:1px solid #e8eaed;font-size:14px}' +
    'th{background:#f1f3f4;font-weight:600}tr:last-child td{border-bottom:none}' +
    'a{color:#1a73e8;text-decoration:none}a:hover{text-decoration:underline}' +
    '</style>\n</head>\n<body>\n' +
    `<h1>Maquetas de ${esc(projectName)}</h1>\n` +
    `<p class="sub">${screens.length} pantallas, cada una en escritorio y movil.</p>\n` +
    '<table><thead><tr><th>Pantalla</th><th>Proposito</th><th>Escritorio</th><th>Movil</th></tr></thead>' +
    `<tbody>${filas}</tbody></table>\n</body>\n</html>`
  );
}

module.exports = {
  renderScreen,
  listScreensForGallery,
  buildMockupBundle,
  slugify,
  findScreen,
  normalizeViewport,
  normalizeState,
  ESTADOS,
};
