/**
 * Servicio de miembros de proyecto.
 *
 * Los controllers nunca tocan Prisma directo: este servicio es la unica
 * puerta de entrada, para que la regla "todo proyecto necesita al menos un
 * owner" (ver `assertNotLastOwner`) no se pueda saltear desde otro camino.
 */
const prisma = require('../../database/client');
const invitationsService = require('./invitations.service');

class MemberNotFoundError extends Error {}
class UserNotFoundError extends Error {}
class MemberAlreadyExistsError extends Error {}
class LastOwnerError extends Error {}

const MEMBER_SELECT = {
  id: true,
  role: true,
  createdAt: true,
  user: { select: { id: true, email: true, fullName: true } },
};

async function listMembers(projectId) {
  return prisma.projectMember.findMany({
    where: { projectId },
    select: MEMBER_SELECT,
    orderBy: { createdAt: 'asc' },
  });
}

/**
 * Compatibilidad: POST /:projectId/members ya NO crea la membresia.
 *
 * Antes daba de alta el ProjectMember directo, asi que el invitado quedaba
 * dentro del proyecto sin haber aceptado nada. Ahora delega en
 * sendInvitation y la membresia se crea recien cuando esa persona acepta
 * (US-045).
 *
 * Se mantiene la ruta porque habia clientes usandola, pero cambia lo que
 * devuelve: una invitacion, no un miembro. Es un cambio de contrato
 * deliberado - el comportamiento anterior era el bug.
 *
 * Tambien desaparece el 404 "no existe un usuario con ese email": ahora se
 * puede invitar a alguien sin cuenta, y responder distinto segun si el email
 * existe convertia el endpoint en un oraculo para enumerar usuarios.
 */
async function inviteMember({ projectId, email, role, invitedById }, deps = {}) {
  return invitationsService.sendInvitation({ projectId, email, role, invitedById }, deps);
}

async function findMemberOrThrow(projectId, memberId) {
  const member = await prisma.projectMember.findUnique({ where: { id: memberId } });
  if (!member || member.projectId !== projectId) {
    throw new MemberNotFoundError('Miembro no encontrado');
  }
  return member;
}

// Si el miembro es owner y la operacion lo dejaria de serlo (cambio de rol o
// baja), hay que asegurarse de que quede al menos otro owner: sin esta
// validacion un proyecto podria quedar sin nadie con permisos para
// gestionarlo.
async function assertNotLastOwner(projectId, member) {
  if (member.role !== 'owner') return;

  const owners = await prisma.projectMember.count({ where: { projectId, role: 'owner' } });
  if (owners <= 1) {
    throw new LastOwnerError('El proyecto debe tener al menos un owner');
  }
}

async function updateMemberRole(projectId, memberId, role) {
  const member = await findMemberOrThrow(projectId, memberId);

  if (role !== 'owner') {
    await assertNotLastOwner(projectId, member);
  }

  return prisma.projectMember.update({
    where: { id: memberId },
    data: { role },
    select: MEMBER_SELECT,
  });
}

async function removeMember(projectId, memberId) {
  const member = await findMemberOrThrow(projectId, memberId);
  await assertNotLastOwner(projectId, member);
  await prisma.projectMember.delete({ where: { id: memberId } });
}

module.exports = {
  listMembers,
  inviteMember,
  updateMemberRole,
  removeMember,
  MemberNotFoundError,
  UserNotFoundError,
  MemberAlreadyExistsError,
  LastOwnerError,
};
