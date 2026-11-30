const { Router } = require('express');
const { aiRateLimit } = require('../ai/aiRateLimit');
const { validate } = require('../../common/middlewares/validate');
const { requireAuth } = require('../../common/middlewares/auth.middleware');
const { requireProjectMembership } = require('../../common/middlewares/project-member.middleware');
const { requireRole } = require('../../common/middlewares/require-role.middleware');
const { selectArchitectureSchema } = require('../../common/dto/architecture.dto');
const {
  getCatalogController,
  getArchitectureController,
  recommendArchitectureController,
  selectArchitectureController,
} = require('./architecture.controller');

const router = Router();

router.use(requireAuth);

router.get('/:projectId/architecture/catalog', requireProjectMembership, getCatalogController);
router.get('/:projectId/architecture', requireProjectMembership, getArchitectureController);
// Pedir una recomendacion dispara una llamada de IA en nombre del
// proyecto: es "generar", no leer (hallazgo H-01 de la revision transversal).
router.post(
  '/:projectId/architecture/recommend',
  requireProjectMembership,
  requireRole(['owner', 'editor']),
  aiRateLimit,
  recommendArchitectureController
);

// Confirmar/elegir arquitectura es una decision tecnica definitiva del
// proyecto: mismo criterio que aprobar el modelo de datos o la API (owner).
router.post(
  '/:projectId/architecture/select',
  requireProjectMembership,
  requireRole('owner'),
  validate(selectArchitectureSchema),
  selectArchitectureController
);

module.exports = router;
