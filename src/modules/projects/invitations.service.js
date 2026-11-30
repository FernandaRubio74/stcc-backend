/**
 * Invitaciones a un proyecto, con consentimiento del invitado (US-045).
 *
 * El problema que resuelve: `inviteMember` creaba el ProjectMember directo,
 * asi que un owner podia meter a cualquiera en su proyecto sin que esa
 * persona aceptara nada - le aparecia en el portal sin haber dicho que si.
 * Ahora el owner envia una invitacion y la membresia se crea RECIEN al
 * aceptar.
 *
 * Se invita por EMAIL y no por usuario, para poder invitar a alguien que
 * todavia no tiene cuenta: la invitacion queda atada al email normalizado y
 * se resuelve cuando se registra o entra por SSO con ese mismo email.
 *
 * Sobre el indice unico parcial: la idea era impedir por base dos
 * invitaciones PENDING al mismo email y proyecto. Prisma no soporta indices
 * parciales en el schema, y agregarlo como SQL crudo en la migracion hace
 * que `prisma migrate dev` lo reporte como drift y pida resetear la base -
 * un costo diario para el equipo. Se eligio entonces la regla de servicio
 * (que el enunciado permitia), aplicada DENTRO de una transaccion con la
 * creacion, para que la ventana de carrera sea minima. Queda anotado como
 * pendiente conocido: dos envios exactamente simultaneos podrian crear dos
 * PENDING, y el peor efecto es que el invitado vea la invitacion repetida.
 */
const crypto = require('crypto');
const defaultPrisma = require('../../database/client');
const env = require('../../config/env');
const { defaultNotifier } = require('./invitationNotifier');

/** Vigencia de una invitacion. */
const EXPIRY_DAYS = 7;

class InvitationNotFoundError extends Error {}
class InvitationNotPendingError extends Error {}
class InvitationExpiredError extends Error {}
class NotInvitationRecipientError extends Error {}
class AlreadyMemberError extends Error {}

/**
 * Ojo con `project.name`: NO se puede traer con un select anidado.
 *
 * El cifrado de datos en reposo (database/fieldEncryption.js) es una
 * extension de Prisma que descifra solo cuando el modelo de PRIMER NIVEL de
 * la consulta esta en FIELD_CONFIG. `Project` lo esta, pero al consultar
 * `projectInvitation` con un `project: { select: { name: true } }` anidado,
 * el modelo de primer nivel es ProjectInvitation - que no esta en
 * FIELD_CONFIG - asi que el nombre vuelve como el sobre JSON cifrado y se
 * le serviria asi al cliente.
 *
 * Por eso aca solo se trae el id del proyecto, y los nombres se resuelven
 * con una consulta de primer nivel a `project` (ver attachProjectNames),
 * que si pasa por el descifrado.
 *
 * `invitedBy` si se puede anidar: User no tiene campos cifrados.
 */
const INVITATION_SELECT = {
  id: true,
  email: true,
  role: true,
  status: true,
  createdAt: true,
  respondedAt: true,
  expiresAt: true,
  projectId: true,
  invitedBy: { select: { id: true, email: true, fullName: true } },
};

/**
 * Completa `project: { id, name }` con una consulta de primer nivel, que es
 * la unica que descifra el nombre. Se hace en lote para no pagar una
 * consulta por invitacion.
 */
async function attachProjectNames(invitations, prisma) {
  const lista = Array.isArray(invitations) ? invitations : [invitations];
  const ids = [...new Set(lista.map((invitation) => invitation.projectId))];

  const projects = await prisma.project.findMany({
    where: { id: { in: ids } },
    select: { id: true, name: true },
  });
  const porId = new Map(projects.map((project) => [project.id, project.name]));

  const completadas = lista.map(({ projectId, ...invitation }) => ({
    ...invitation,
    project: { id: projectId, name: porId.get(projectId) ?? '' },
  }));

  return Array.isArray(invitations) ? completadas : completadas[0];
}

/**
 * El email es la clave de la invitacion, asi que se normaliza siempre:
 * "Ana@X.com " tiene que encontrar la invitacion de "ana@x.com".
 */
function normalizeEmail(email) {
  return String(email || '')
    .trim()
    .toLowerCase();
}

/**
 * Token de invitacion: 32 bytes de aleatoriedad criptografica.
 *
 * Se devuelve el token en claro (para el enlace) pero se guarda solo su
 * SHA-256, igual que una contraseña: si se filtra la tabla, nadie puede
 * aceptar invitaciones ajenas con lo que leyo.
 */
function createToken() {
  const token = crypto.randomBytes(32).toString('base64url');
  return { token, tokenHash: hashToken(token) };
}

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function expiryFromNow(now = new Date()) {
  return new Date(now.getTime() + EXPIRY_DAYS * 24 * 60 * 60 * 1000);
}

/**
 * Estado efectivo: una invitacion PENDING cuya fecha ya paso esta vencida,
 * aunque la columna todavia diga PENDING.
 *
 * Se deriva al leer en vez de tener un proceso que barra la tabla: sin eso,
 * el estado guardado contradeciria la fecha durante todo el tiempo que
 * pasara entre el vencimiento y la pasada del barrido.
 */
function effectiveStatus(invitation, now = new Date()) {
  if (invitation.status === 'PENDING' && invitation.expiresAt <= now) return 'EXPIRED';
  return invitation.status;
}

function serialize(invitation, now = new Date()) {
  return { ...invitation, status: effectiveStatus(invitation, now) };
}

function isPendingAndValid(invitation, now = new Date()) {
  return effectiveStatus(invitation, now) === 'PENDING';
}

/** Enlace del frontend para abrir la invitacion desde el correo. */
function buildAcceptUrl(invitationId, token) {
  const base = env.frontendUrl.replace(/\/+$/, '');
  return `${base}/invitations/${invitationId}?token=${encodeURIComponent(token)}`;
}

/**
 * Envia una invitacion. Solo el owner (lo impone la ruta).
 *
 * Respuesta NEUTRA a proposito: no dice si el email tiene cuenta ni si ya
 * fue invitado antes. Un owner podria usar este endpoint como oraculo de
 * "existe un usuario con este email?" y enumerar la base de usuarios.
 * Siempre responde lo mismo, y la diferencia se ve solo en la lista de
 * invitaciones del proyecto, que ya es informacion de ese proyecto.
 *
 * La unica excepcion es "ya es miembro": eso NO es informacion sobre la
 * base de usuarios sino sobre el propio proyecto, que el owner ya puede ver
 * en la lista de miembros, y callarlo haria que invitar a un miembro actual
 * pareciera funcionar.
 */
async function sendInvitation({ projectId, email, role, invitedById }, deps = {}) {
  const prisma = deps.prisma || defaultPrisma;
  const notifier = deps.notifier || defaultNotifier;
  const now = deps.now || new Date();

  const normalizedEmail = normalizeEmail(email);

  const invitedUser = await prisma.user.findUnique({
    where: { email: normalizedEmail },
    select: { id: true },
  });

  if (invitedUser) {
    const member = await prisma.projectMember.findUnique({
      where: { userId_projectId: { userId: invitedUser.id, projectId } },
      select: { id: true },
    });
    if (member) {
      throw new AlreadyMemberError('Esa persona ya es miembro del proyecto');
    }
  }

  const { token, tokenHash } = createToken();

  // La transaccion cubre "no hay otra PENDING vigente" + el alta, para que
  // dos envios casi simultaneos no creen dos invitaciones (ver la nota del
  // encabezado sobre el indice parcial).
  const invitation = await prisma.$transaction(async (tx) => {
    const existing = await tx.projectInvitation.findFirst({
      where: { projectId, email: normalizedEmail, status: 'PENDING', expiresAt: { gt: now } },
      select: { id: true },
    });

    // Reenviar una invitacion ya vigente no es un error para quien invita:
    // se devuelve la que ya existe, sin crear una segunda.
    if (existing) {
      return tx.projectInvitation.findUnique({ where: { id: existing.id }, select: INVITATION_SELECT });
    }

    return tx.projectInvitation.create({
      data: {
        projectId,
        email: normalizedEmail,
        invitedUserId: invitedUser?.id ?? null,
        role,
        tokenHash,
        invitedById,
        expiresAt: expiryFromNow(now),
      },
      select: INVITATION_SELECT,
    });
  });

  const completa = await attachProjectNames(invitation, prisma);

  await notifier({
    email: normalizedEmail,
    projectName: completa.project.name,
    inviterName: completa.invitedBy?.fullName || 'Un miembro del proyecto',
    role: completa.role,
    acceptUrl: buildAcceptUrl(completa.id, token),
    expiresAt: completa.expiresAt,
  });

  return serialize(completa, now);
}

/**
 * Invitaciones pendientes dirigidas al usuario autenticado.
 *
 * Busca por email Y por invitedUserId: el email es la fuente de verdad (una
 * invitacion puede haberse creado antes de que la cuenta existiera), y el id
 * cubre el caso de alguien que cambio su email despues de ser invitado.
 */
async function listMyInvitations(user, deps = {}) {
  const prisma = deps.prisma || defaultPrisma;
  const now = deps.now || new Date();

  const invitations = await prisma.projectInvitation.findMany({
    where: {
      status: 'PENDING',
      expiresAt: { gt: now },
      OR: [{ email: normalizeEmail(user.email) }, { invitedUserId: user.id }],
    },
    select: INVITATION_SELECT,
    orderBy: { createdAt: 'desc' },
  });

  const completas = await attachProjectNames(invitations, prisma);
  return completas.map((invitation) => serialize(invitation, now));
}

/** Invitaciones de un proyecto, para que el owner vea el estado de cada una. */
async function listProjectInvitations(projectId, deps = {}) {
  const prisma = deps.prisma || defaultPrisma;
  const now = deps.now || new Date();

  const invitations = await prisma.projectInvitation.findMany({
    where: { projectId },
    select: INVITATION_SELECT,
    orderBy: { createdAt: 'desc' },
  });

  const completas = await attachProjectNames(invitations, prisma);
  return completas.map((invitation) => serialize(invitation, now));
}

/**
 * Busca una invitacion verificando que el usuario autenticado sea el
 * destinatario.
 *
 * El 404 es UNIFORME: tanto si la invitacion no existe como si es de otra
 * persona. Un 403 le confirmaria a un tercero que ese id corresponde a una
 * invitacion real, y los ids son enumerables.
 */
async function findForRecipientOrThrow(invitationId, user, deps = {}) {
  const prisma = deps.prisma || defaultPrisma;

  const invitation = await prisma.projectInvitation.findUnique({
    where: { id: invitationId },
    select: { ...INVITATION_SELECT, invitedUserId: true },
  });

  if (!invitation) {
    throw new InvitationNotFoundError('Invitacion no encontrada');
  }

  const esDestinatario =
    invitation.email === normalizeEmail(user.email) || invitation.invitedUserId === user.id;
  if (!esDestinatario) {
    throw new InvitationNotFoundError('Invitacion no encontrada');
  }

  return invitation;
}

/** Valida que se pueda responder, y persiste EXPIRED si ya vencio. */
async function assertRespondableOrThrow(invitation, deps = {}, now = new Date()) {
  const prisma = deps.prisma || defaultPrisma;
  const estado = effectiveStatus(invitation, now);

  if (estado === 'EXPIRED') {
    // Se escribe recien aca: el estado guardado deja de contradecir la fecha
    // en el momento en que alguien intenta usar la invitacion.
    if (invitation.status === 'PENDING') {
      await prisma.projectInvitation.update({
        where: { id: invitation.id },
        data: { status: 'EXPIRED' },
      });
    }
    throw new InvitationExpiredError('La invitacion vencio - pedile al owner que te invite de nuevo');
  }

  if (estado !== 'PENDING') {
    throw new InvitationNotPendingError('Esa invitacion ya fue respondida');
  }
}

/**
 * Acepta la invitacion: crea la membresia y marca ACCEPTED, en una sola
 * transaccion.
 *
 * Las dos escrituras van juntas a proposito. Si se crearan por separado y
 * fallara la segunda, quedaria una membresia con la invitacion todavia
 * PENDING, y aceptar de nuevo chocaria con el unique de ProjectMember: el
 * usuario quedaria con acceso pero sin poder cerrar la invitacion.
 *
 * El doble clic tambien queda cubierto: la segunda transaccion encuentra la
 * invitacion en ACCEPTED y falla con InvitationNotPendingError.
 */
async function acceptInvitation(invitationId, user, deps = {}) {
  const prisma = deps.prisma || defaultPrisma;
  const now = deps.now || new Date();

  const invitation = await findForRecipientOrThrow(invitationId, user, deps);
  await assertRespondableOrThrow(invitation, deps, now);

  return prisma.$transaction(async (tx) => {
    // Se vuelve a leer DENTRO de la transaccion: entre la validacion y este
    // punto pudo entrar otro intento (doble clic).
    const fresca = await tx.projectInvitation.findUnique({
      where: { id: invitationId },
      select: { status: true },
    });
    if (!fresca || fresca.status !== 'PENDING') {
      throw new InvitationNotPendingError('Esa invitacion ya fue respondida');
    }

    const existente = await tx.projectMember.findUnique({
      where: { userId_projectId: { userId: user.id, projectId: invitation.projectId } },
      select: { id: true },
    });

    if (!existente) {
      await tx.projectMember.create({
        data: {
          projectId: invitation.projectId,
          userId: user.id,
          role: invitation.role,
          createdById: user.id,
        },
      });
    }

    const actualizada = await tx.projectInvitation.update({
      where: { id: invitationId },
      data: { status: 'ACCEPTED', respondedAt: now, invitedUserId: user.id },
      select: INVITATION_SELECT,
    });

    return serialize(await attachProjectNames(actualizada, tx), now);
  });
}

/** Rechaza la invitacion. No crea ninguna membresia: no se obtiene acceso. */
async function rejectInvitation(invitationId, user, deps = {}) {
  const prisma = deps.prisma || defaultPrisma;
  const now = deps.now || new Date();

  const invitation = await findForRecipientOrThrow(invitationId, user, deps);
  await assertRespondableOrThrow(invitation, deps, now);

  const actualizada = await prisma.projectInvitation.update({
    where: { id: invitationId },
    data: { status: 'REJECTED', respondedAt: now, invitedUserId: user.id },
    select: INVITATION_SELECT,
  });

  return serialize(await attachProjectNames(actualizada, prisma), now);
}

/** Busca una invitacion del proyecto. 404 uniforme si es de otro proyecto. */
async function findInProjectOrThrow(projectId, invitationId, deps = {}) {
  const prisma = deps.prisma || defaultPrisma;

  const invitation = await prisma.projectInvitation.findUnique({
    where: { id: invitationId },
    select: { ...INVITATION_SELECT, projectId: true },
  });

  if (!invitation || invitation.projectId !== projectId) {
    throw new InvitationNotFoundError('Invitacion no encontrada');
  }

  return invitation;
}

/** Cancela una invitacion pendiente. Solo el owner (lo impone la ruta). */
async function cancelInvitation(projectId, invitationId, deps = {}) {
  const prisma = deps.prisma || defaultPrisma;
  const now = deps.now || new Date();

  const invitation = await findInProjectOrThrow(projectId, invitationId, deps);

  if (!isPendingAndValid(invitation, now)) {
    throw new InvitationNotPendingError('Solo se puede cancelar una invitacion pendiente');
  }

  const actualizada = await prisma.projectInvitation.update({
    where: { id: invitationId },
    data: { status: 'CANCELED', respondedAt: now },
    select: INVITATION_SELECT,
  });

  return serialize(await attachProjectNames(actualizada, prisma), now);
}

/**
 * Reenvia una invitacion pendiente: token nuevo y vigencia renovada.
 *
 * El token se rota a proposito. Si se reenviara el mismo, el enlace viejo
 * (que pudo quedar en un correo reenviado o en un historial) seguiria
 * sirviendo; rotarlo hace que reenviar invalide lo anterior.
 */
async function resendInvitation(projectId, invitationId, deps = {}) {
  const prisma = deps.prisma || defaultPrisma;
  const notifier = deps.notifier || defaultNotifier;
  const now = deps.now || new Date();

  const invitation = await findInProjectOrThrow(projectId, invitationId, deps);

  if (!isPendingAndValid(invitation, now)) {
    throw new InvitationNotPendingError('Solo se puede reenviar una invitacion pendiente');
  }

  const { token, tokenHash } = createToken();

  const actualizada = await attachProjectNames(
    await prisma.projectInvitation.update({
      where: { id: invitationId },
      data: { tokenHash, expiresAt: expiryFromNow(now) },
      select: INVITATION_SELECT,
    }),
    prisma
  );

  await notifier({
    email: actualizada.email,
    projectName: actualizada.project.name,
    inviterName: actualizada.invitedBy?.fullName || 'Un miembro del proyecto',
    role: actualizada.role,
    acceptUrl: buildAcceptUrl(actualizada.id, token),
    expiresAt: actualizada.expiresAt,
  });

  return serialize(actualizada, now);
}

module.exports = {
  sendInvitation,
  listMyInvitations,
  listProjectInvitations,
  acceptInvitation,
  rejectInvitation,
  cancelInvitation,
  resendInvitation,
  normalizeEmail,
  effectiveStatus,
  hashToken,
  buildAcceptUrl,
  EXPIRY_DAYS,
  InvitationNotFoundError,
  InvitationNotPendingError,
  InvitationExpiredError,
  NotInvitationRecipientError,
  AlreadyMemberError,
};
