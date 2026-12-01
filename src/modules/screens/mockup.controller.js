const archiver = require('archiver');
const mockupService = require('./mockup.service');
const { CSP } = require('./mockup/renderer');
const { ScreenNotFoundError, NoCurrentContentError } = require('./screens.errors');

/**
 * Cabeceras de la respuesta HTML de una maqueta.
 *
 * La CSP viaja tambien como cabecera, no solo en el <meta> del documento:
 * cuando el HTML se sirve por este endpoint (en vez de inyectarse como
 * srcDoc en el iframe), la cabecera es la que aplica el navegador con mas
 * confianza. `X-Content-Type-Options` evita que un navegador reinterprete
 * el tipo. `nosniff` + CSP sin scripts es lo que hace seguro abrir esta URL
 * directamente.
 */
function setMockupHeaders(res) {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Content-Security-Policy', CSP);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  // Determinista para una misma version del mapa, pero la version puede
  // cambiar al regenerar: no se cachea para no mostrar una maqueta vieja.
  res.setHeader('Cache-Control', 'no-store');
}

function handleDomainErrors(err, res) {
  if (err instanceof ScreenNotFoundError) {
    return res.status(404).json({ error: err.message });
  }
  if (err instanceof NoCurrentContentError) {
    return res.status(409).json({ error: err.message });
  }
  return null;
}

/** GET /:projectId/screens/:screenRef/mockup?viewport=&state=&role=&annotations= */
async function getScreenMockupController(req, res) {
  try {
    const { html } = await mockupService.renderScreen(req.params.projectId, req.params.screenRef, {
      viewport: req.query.viewport,
      state: req.query.state,
      role: req.query.role,
      annotations: req.query.annotations === 'true',
    });

    setMockupHeaders(res);
    return res.status(200).send(html);
  } catch (err) {
    const handled = handleDomainErrors(err, res);
    if (handled) return handled;
    throw err;
  }
}

/** GET /:projectId/screens/mockups - catalogo para la galeria. */
async function listMockupsController(req, res) {
  try {
    const catalogo = await mockupService.listScreensForGallery(req.params.projectId);
    return res.status(200).json(catalogo);
  } catch (err) {
    const handled = handleDomainErrors(err, res);
    if (handled) return handled;
    throw err;
  }
}

/**
 * GET /:projectId/screens/mockups/download - zip con todas las maquetas.
 *
 * Mismo patron que documents.controller.js: las entradas se arman ANTES de
 * escribir cabeceras, para poder responder un 409 en JSON si todavia no hay
 * mapa; una vez que empieza el stream del zip ya no hay forma de cambiar el
 * status.
 */
async function downloadMockupBundleController(req, res) {
  let entries;
  try {
    entries = await mockupService.buildMockupBundle(req.params.projectId);
  } catch (err) {
    const handled = handleDomainErrors(err, res);
    if (handled) return handled;
    throw err;
  }

  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', 'attachment; filename="genial-maquetas.zip"');

  const archive = archiver('zip', { zlib: { level: 9 } });
  archive.on('error', () => res.destroy());
  archive.pipe(res);
  entries.forEach((entry) => archive.append(entry.content, { name: entry.name }));

  return archive.finalize();
}

module.exports = { getScreenMockupController, listMockupsController, downloadMockupBundleController };
