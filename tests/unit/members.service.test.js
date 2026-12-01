/**
 * Tests del servicio de miembros de proyecto.
 *
 * El foco esta en la invariante "todo proyecto necesita al menos un owner":
 * sin ella, remover o degradar al ultimo owner dejaria el proyecto sin nadie
 * con permisos para gestionarlo (ni siquiera para agregar otro owner).
 *
 * Corre contra Postgres real, siguiendo el patron de tests/unit/schema.test.js.
 */

const { PrismaClient } = require('@prisma/client');
const { withFieldEncryption } = require('../../src/database/fieldEncryption');
const projectsService = require('../../src/modules/projects/projects.service');
const membersService = require('../../src/modules/projects/members.service');
const invitationsService = require('../../src/modules/projects/invitations.service');

const TEST_DB_URL = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL;
const UUID_INEXISTENTE = '00000000-0000-4000-8000-000000000000';

const prisma = withFieldEncryption(new PrismaClient({
  datasources: { db: { url: TEST_DB_URL } },
}));

async function cleanDatabase() {
  await prisma.projectInvitation.deleteMany({});
  await prisma.projectMember.deleteMany({});
  await prisma.project.deleteMany({});
  await prisma.user.deleteMany({});
}

beforeEach(async () => {
  await cleanDatabase();
});

afterAll(async () => {
  await cleanDatabase();
  await prisma.$disconnect();
});

function crearUsuario(email) {
  return prisma.user.create({ data: { email, fullName: 'Usuario' } });
}

async function crearProyectoConOwner(email = 'owner@ideator.com') {
  const owner = await crearUsuario(email);
  const project = await projectsService.createProject({ name: 'Proyecto', userId: owner.id });
  return { owner, project };
}

/**
 * Alta directa de membresia para preparar datos.
 *
 * Antes estos tests usaban `inviteMember` como setup, pero desde US-045 ese
 * metodo ya NO crea la membresia: envia una invitacion, y la membresia nace
 * recien cuando el invitado acepta. El flujo completo de invitaciones se
 * prueba en tests/functional/invitations.routes.test.js; aca solo hace falta
 * un miembro existente.
 */
async function agregarMiembro(projectId, email, role = 'viewer') {
  const user = await crearUsuario(email);
  return prisma.projectMember.create({
    data: { projectId, userId: user.id, role },
    select: { id: true, role: true, user: { select: { id: true, email: true } } },
  });
}

describe('listMembers', () => {
  test('devuelve los miembros del proyecto con los datos del usuario', async () => {
    const { owner, project } = await crearProyectoConOwner();

    const members = await membersService.listMembers(project.id);

    expect(members).toHaveLength(1);
    expect(members[0]).toMatchObject({
      role: 'owner',
      user: { id: owner.id, email: owner.email, fullName: owner.fullName },
    });
  });
});

describe('inviteMember (delega en invitaciones)', () => {
  // Cambio de contrato deliberado de US-045: el comportamiento anterior
  // (alta inmediata) era el bug - el invitado quedaba dentro del proyecto
  // sin haber aceptado nada.
  test('NO crea la membresia: devuelve una invitacion pendiente', async () => {
    const { project } = await crearProyectoConOwner();
    const invitado = await crearUsuario('invitado@ideator.com');

    const invitacion = await membersService.inviteMember({
      projectId: project.id,
      email: invitado.email,
      role: 'editor',
      invitedById: undefined,
    });

    expect(invitacion).toMatchObject({ email: invitado.email, role: 'editor', status: 'PENDING' });

    // El proyecto sigue teniendo solo al owner.
    const members = await membersService.listMembers(project.id);
    expect(members).toHaveLength(1);
  });

  // Ya no tira UserNotFoundError: se puede invitar a un email sin cuenta, y
  // responder distinto segun si existe convertiria el endpoint en un oraculo
  // para enumerar usuarios.
  test('acepta un email sin cuenta en vez de fallar', async () => {
    const { project } = await crearProyectoConOwner();

    const invitacion = await membersService.inviteMember({
      projectId: project.id,
      email: 'no-existe@ideator.com',
      role: 'viewer',
    });

    expect(invitacion.status).toBe('PENDING');
  });

  test('tira AlreadyMemberError si esa persona ya es miembro', async () => {
    const { owner, project } = await crearProyectoConOwner();

    await expect(
      membersService.inviteMember({
        projectId: project.id,
        email: owner.email,
        role: 'viewer',
      })
    ).rejects.toBeInstanceOf(invitationsService.AlreadyMemberError);
  });
});

describe('updateMemberRole', () => {
  test('actualiza el rol del miembro', async () => {
    const { project } = await crearProyectoConOwner();
    const member = await agregarMiembro(project.id, 'cambia-rol@ideator.com');

    const actualizado = await membersService.updateMemberRole(project.id, member.id, 'editor');

    expect(actualizado.role).toBe('editor');
  });

  test('tira MemberNotFoundError si el miembro no existe', async () => {
    const { project } = await crearProyectoConOwner();

    await expect(
      membersService.updateMemberRole(project.id, UUID_INEXISTENTE, 'editor')
    ).rejects.toBeInstanceOf(membersService.MemberNotFoundError);
  });

  test('tira MemberNotFoundError si el miembro pertenece a otro proyecto', async () => {
    const { project: proyectoA } = await crearProyectoConOwner('owner-a@ideator.com');
    const { project: proyectoB } = await crearProyectoConOwner('owner-b@ideator.com');
    const member = await agregarMiembro(proyectoA.id, 'cruzado@ideator.com');

    await expect(
      membersService.updateMemberRole(proyectoB.id, member.id, 'editor')
    ).rejects.toBeInstanceOf(membersService.MemberNotFoundError);
  });

  test('tira LastOwnerError si degrada al unico owner', async () => {
    const { owner, project } = await crearProyectoConOwner();
    const membership = await prisma.projectMember.findUnique({
      where: { userId_projectId: { userId: owner.id, projectId: project.id } },
    });

    await expect(
      membersService.updateMemberRole(project.id, membership.id, 'editor')
    ).rejects.toBeInstanceOf(membersService.LastOwnerError);
  });

  test('permite degradar a un owner si hay otro owner', async () => {
    const { owner, project } = await crearProyectoConOwner();
    await agregarMiembro(project.id, 'segundo-owner@ideator.com', 'owner');

    const membership = await prisma.projectMember.findUnique({
      where: { userId_projectId: { userId: owner.id, projectId: project.id } },
    });
    const actualizado = await membersService.updateMemberRole(project.id, membership.id, 'editor');

    expect(actualizado.role).toBe('editor');
  });
});

describe('removeMember', () => {
  test('elimina al miembro', async () => {
    const { project } = await crearProyectoConOwner();
    const member = await agregarMiembro(project.id, 'a-eliminar@ideator.com');

    await membersService.removeMember(project.id, member.id);

    const members = await membersService.listMembers(project.id);
    expect(members.map((m) => m.id)).not.toContain(member.id);
  });

  test('tira LastOwnerError si elimina al unico owner', async () => {
    const { owner, project } = await crearProyectoConOwner();
    const membership = await prisma.projectMember.findUnique({
      where: { userId_projectId: { userId: owner.id, projectId: project.id } },
    });

    await expect(membersService.removeMember(project.id, membership.id)).rejects.toBeInstanceOf(
      membersService.LastOwnerError
    );
  });

  test('tira MemberNotFoundError si el miembro no existe', async () => {
    const { project } = await crearProyectoConOwner();

    await expect(
      membersService.removeMember(project.id, UUID_INEXISTENTE)
    ).rejects.toBeInstanceOf(membersService.MemberNotFoundError);
  });
});
