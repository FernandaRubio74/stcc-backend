const invitationsService = require('./invitations.service');

/**
 * Traduce los errores de dominio a codigos HTTP.
 *
 * `InvitationNotFoundError` es 404 tanto si la invitacion no existe como si
 * es de otra persona u otro proyecto: un 403 le confirmaria a un tercero que
 * ese id corresponde a una invitacion real.
 */
function handleDomainErrors(err, res) {
  if (err instanceof invitationsService.InvitationNotFoundError) {
    return res.status(404).json({ error: err.message });
  }
  if (err instanceof invitationsService.InvitationExpiredError) {
    return res.status(410).json({ error: err.message });
  }
  if (
    err instanceof invitationsService.InvitationNotPendingError ||
    err instanceof invitationsService.AlreadyMemberError
  ) {
    return res.status(409).json({ error: err.message });
  }
  return null;
}

// --- Del lado del owner ---

/** POST /projects/:projectId/invitations */
async function sendInvitationController(req, res) {
  try {
    const invitation = await invitationsService.sendInvitation({
      projectId: req.params.projectId,
      email: req.body.email,
      role: req.body.role,
      invitedById: req.user.id,
    });
    return res.status(201).json(invitation);
  } catch (err) {
    const handled = handleDomainErrors(err, res);
    if (handled) return handled;
    throw err;
  }
}

/** GET /projects/:projectId/invitations */
async function listProjectInvitationsController(req, res) {
  const invitations = await invitationsService.listProjectInvitations(req.params.projectId);
  return res.status(200).json(invitations);
}

/** DELETE /projects/:projectId/invitations/:invitationId */
async function cancelInvitationController(req, res) {
  try {
    const invitation = await invitationsService.cancelInvitation(
      req.params.projectId,
      req.params.invitationId
    );
    return res.status(200).json(invitation);
  } catch (err) {
    const handled = handleDomainErrors(err, res);
    if (handled) return handled;
    throw err;
  }
}

/** POST /projects/:projectId/invitations/:invitationId/resend */
async function resendInvitationController(req, res) {
  try {
    const invitation = await invitationsService.resendInvitation(
      req.params.projectId,
      req.params.invitationId
    );
    return res.status(200).json(invitation);
  } catch (err) {
    const handled = handleDomainErrors(err, res);
    if (handled) return handled;
    throw err;
  }
}

// --- Del lado del invitado ---

/** GET /invitations - mis pendientes */
async function listMyInvitationsController(req, res) {
  const invitations = await invitationsService.listMyInvitations(req.user);
  return res.status(200).json(invitations);
}

/** POST /invitations/:invitationId/accept */
async function acceptInvitationController(req, res) {
  try {
    const invitation = await invitationsService.acceptInvitation(req.params.invitationId, req.user);
    return res.status(200).json(invitation);
  } catch (err) {
    const handled = handleDomainErrors(err, res);
    if (handled) return handled;
    throw err;
  }
}

/** POST /invitations/:invitationId/reject */
async function rejectInvitationController(req, res) {
  try {
    const invitation = await invitationsService.rejectInvitation(req.params.invitationId, req.user);
    return res.status(200).json(invitation);
  } catch (err) {
    const handled = handleDomainErrors(err, res);
    if (handled) return handled;
    throw err;
  }
}

module.exports = {
  sendInvitationController,
  listProjectInvitationsController,
  cancelInvitationController,
  resendInvitationController,
  listMyInvitationsController,
  acceptInvitationController,
  rejectInvitationController,
};
