/**
 * Descifrado de campos cifrados que llegan en RELACIONES anidadas.
 *
 * Hallazgo de la revision transversal: la extension descifraba solo cuando
 * el modelo de PRIMER NIVEL de la consulta estaba en FIELD_CONFIG. Un select
 * anidado - por ejemplo `projectInvitation` con `project: { select: { name:
 * true } }` - devolvia el nombre como el sobre JSON cifrado y se le serviria
 * asi al cliente.
 *
 * No era un bug vivo (ningun codigo hacia esas lecturas), pero el sintoma
 * habria sido muy confuso: un campo que "a veces" viene cifrado segun desde
 * donde se lo consulte.
 */
const { PrismaClient } = require('@prisma/client');
const { withFieldEncryption } = require('../../src/database/fieldEncryption');

const prisma = withFieldEncryption(new PrismaClient());

let usuario;
let proyecto;

beforeAll(async () => {
  usuario = await prisma.user.create({
    data: { email: `enc-nested-${Date.now()}@ideator.com`, fullName: 'Usuario' },
  });
  proyecto = await prisma.project.create({
    data: { name: 'Nombre Secreto', description: 'Descripcion secreta', createdById: usuario.id },
  });
});

afterAll(async () => {
  await prisma.projectInvitation.deleteMany({ where: { projectId: proyecto.id } });
  await prisma.project.delete({ where: { id: proyecto.id } });
  await prisma.user.delete({ where: { id: usuario.id } });
  await prisma.$disconnect();
});

let contador = 0;

function crearInvitacion() {
  // tokenHash es UNIQUE: tiene que ser distinto en cada invitacion.
  contador += 1;
  return prisma.projectInvitation.create({
    data: {
      projectId: proyecto.id,
      email: 'invitado@ideator.com',
      tokenHash: String(contador).padStart(64, '0'),
      expiresAt: new Date(Date.now() + 60000),
      invitedById: usuario.id,
    },
  });
}

describe('lectura de primer nivel (ya funcionaba)', () => {
  test('descifra los campos del modelo consultado', async () => {
    const leido = await prisma.project.findUnique({ where: { id: proyecto.id } });

    expect(leido.name).toBe('Nombre Secreto');
    expect(leido.description).toBe('Descripcion secreta');
  });
});

describe('lectura anidada (lo que se corrigio)', () => {
  test('descifra un campo cifrado traido por una relacion', async () => {
    const invitacion = await crearInvitacion();

    const leida = await prisma.projectInvitation.findUnique({
      where: { id: invitacion.id },
      select: { id: true, project: { select: { name: true, description: true } } },
    });

    expect(leida.project.name).toBe('Nombre Secreto');
    expect(leida.project.description).toBe('Descripcion secreta');
    // Lo que fallaba: llegaba el sobre serializado.
    expect(leida.project.name).not.toContain('__enc');
  });

  test('tambien en un listado', async () => {
    await crearInvitacion();

    const lista = await prisma.projectInvitation.findMany({
      where: { projectId: proyecto.id },
      select: { id: true, project: { select: { name: true } } },
    });

    expect(lista.length).toBeGreaterThan(0);
    lista.forEach((invitacion) => {
      expect(invitacion.project.name).toBe('Nombre Secreto');
    });
  });

  test('tambien con include en vez de select', async () => {
    const invitacion = await crearInvitacion();

    const leida = await prisma.projectInvitation.findUnique({
      where: { id: invitacion.id },
      include: { project: true },
    });

    expect(leida.project.name).toBe('Nombre Secreto');
  });

  test('no toca los campos que no son sobres', async () => {
    const invitacion = await crearInvitacion();

    const leida = await prisma.projectInvitation.findUnique({
      where: { id: invitacion.id },
      include: { project: true, invitedBy: true },
    });

    // El email del invitado NO esta cifrado (User no esta en FIELD_CONFIG):
    // tiene que volver intacto, no alterado por el recorrido.
    expect(leida.email).toBe('invitado@ideator.com');
    expect(leida.invitedBy.email).toBe(usuario.email);
    expect(leida.tokenHash).toMatch(/^0*\d$/);
    expect(leida.expiresAt).toBeInstanceOf(Date);
  });
});
