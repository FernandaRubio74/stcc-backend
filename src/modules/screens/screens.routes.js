const { Router } = require('express');
const { aiRateLimit } = require('../ai/aiRateLimit');
const { validate } = require('../../common/middlewares/validate');
const { requireAuth } = require('../../common/middlewares/auth.middleware');
const { requireProjectMembership } = require('../../common/middlewares/project-member.middleware');
const { requireRole } = require('../../common/middlewares/require-role.middleware');
const { updateScreensSchema } = require('../../common/dto/screens.dto');
const { refineInstructionSchema } = require('../../common/dto/refine.dto');
const {
  getScreenMapController,
  generateScreenMapController,
  refineScreensController,
  updateScreensController,
  approveVersionController,
} = require('./screens.controller');
const {
  getScreenMockupController,
  listMockupsController,
  downloadMockupBundleController,
} = require('./mockup.controller');

const router = Router();

router.use(requireAuth);

// Mismo esquema de permisos que data-model/api-spec: cualquier miembro ve
// y genera, solo owner/editor edita a mano, solo owner aprueba.
router.get('/:projectId/screens', requireProjectMembership, getScreenMapController);

// Generar sobrescribe el borrador vigente: exige el mismo rol que editar a
// mano (hallazgo H-01 de la revision transversal).
router.post(
  '/:projectId/screens/generate',
  requireProjectMembership,
  requireRole(['owner', 'editor']),
  aiRateLimit,
  generateScreenMapController
);

router.post(
  '/:projectId/screens/refine',
  requireProjectMembership,
  requireRole(['owner', 'editor']),
  aiRateLimit,
  validate(refineInstructionSchema),
  refineScreensController
);

router.patch(
  '/:projectId/screens',
  requireProjectMembership,
  requireRole(['owner', 'editor']),
  validate(updateScreensSchema),
  updateScreensController
);

router.post('/:projectId/screens/approve', requireProjectMembership, requireRole('owner'), approveVersionController);

// Maquetas renderizadas (mockup/renderer.js). Solo lectura, asi que alcanza
// con ser miembro: no hay rol extra como en generar o editar.
//
// El orden importa: estas rutas mas especificas van ANTES de
// '/:projectId/screens/:screenRef/mockup' para que "mockups" no se
// interprete como el identificador de una pantalla.
router.get('/:projectId/screens/mockups', requireProjectMembership, listMockupsController);

router.get(
  '/:projectId/screens/mockups/download',
  requireProjectMembership,
  downloadMockupBundleController
);

// `screenRef` es el indice (0, 1, 2...) o el slug del nombre: las pantallas
// viven dentro de una columna JSON, no son filas con id propio.
router.get('/:projectId/screens/:screenRef/mockup', requireProjectMembership, getScreenMockupController);

module.exports = router;
