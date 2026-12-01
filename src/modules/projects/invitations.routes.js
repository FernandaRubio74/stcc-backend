/**
 * Rutas de invitaciones. Dos familias con guards distintos:
 *
 * - Bajo /projects/:projectId: las del owner (enviar, listar, cancelar,
 *   reenviar). Pasan por requireProjectMembership + requireRole('owner').
 * - Bajo /invitations: las del invitado (ver mis pendientes, aceptar,
 *   rechazar). NO pueden pasar por requireProjectMembership, porque
 *   justamente el invitado todavia NO es miembro - esa es la razon de ser
 *   del flujo. La autorizacion la hace el servicio comparando el email de
 *   la sesion con el de la invitacion.
 */
const { Router } = require('express');
const { validate } = require('../../common/middlewares/validate');
const { requireAuth } = require('../../common/middlewares/auth.middleware');
const { requireProjectMembership } = require('../../common/middlewares/project-member.middleware');
const { requireRole } = require('../../common/middlewares/require-role.middleware');
const { sendInvitationSchema } = require('../../common/dto/invitations.dto');
const {
  sendInvitationController,
  listProjectInvitationsController,
  cancelInvitationController,
  resendInvitationController,
  listMyInvitationsController,
  acceptInvitationController,
  rejectInvitationController,
} = require('./invitations.controller');

// --- Del owner, montado bajo /projects ---
const projectInvitationsRouter = Router();
projectInvitationsRouter.use(requireAuth);

projectInvitationsRouter.post(
  '/:projectId/invitations',
  requireProjectMembership,
  requireRole('owner'),
  validate(sendInvitationSchema),
  sendInvitationController
);

// Cualquier miembro ve las invitaciones del proyecto, igual que ya ve la
// lista de miembros: es informacion del proyecto, no de la base de usuarios.
projectInvitationsRouter.get(
  '/:projectId/invitations',
  requireProjectMembership,
  listProjectInvitationsController
);

projectInvitationsRouter.delete(
  '/:projectId/invitations/:invitationId',
  requireProjectMembership,
  requireRole('owner'),
  cancelInvitationController
);

projectInvitationsRouter.post(
  '/:projectId/invitations/:invitationId/resend',
  requireProjectMembership,
  requireRole('owner'),
  resendInvitationController
);

// --- Del invitado, montado bajo /invitations ---
const myInvitationsRouter = Router();
myInvitationsRouter.use(requireAuth);

myInvitationsRouter.get('/', listMyInvitationsController);
myInvitationsRouter.post('/:invitationId/accept', acceptInvitationController);
myInvitationsRouter.post('/:invitationId/reject', rejectInvitationController);

module.exports = { projectInvitationsRouter, myInvitationsRouter };
