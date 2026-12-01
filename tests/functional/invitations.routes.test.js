/**
 * Tests funcionales del flujo de invitaciones sobre HTTP real (US-045).
 *
 * La propiedad central que se verifica: NADIE obtiene acceso a un proyecto
 * sin aceptar. Antes POST /members creaba el ProjectMember directo y el
 * invitado quedaba dentro sin haber dicho que si.
 */
const request = require('supertest');
const { generateSessionToken } = require('../../src/modules/auth/token.service');
const app = require('../../src/app');
const prisma = require('../../src/database/client');

function tokenDe(user) {
  return generateSessionToken({ id: user.id, email: user.email });
}

async function cleanDatabase() {
  await prisma.projectInvitation.deleteMany({});
  await prisma.projectMember.deleteMany({});
  await prisma.project.deleteMany({});
  await prisma.user.deleteMany({});
}

function crearUsuario(email, fullName = 'Usuario') {
  return prisma.user.create({ data: { email, fullName } });
}

async function crearProyecto(user, name = 'Courier Urbano') {
  const res = await request(app).post('/projects').set('Authorization', `Bearer ${tokenDe(user)}`).send({ name });
  return res.body;
}

async function invitar(project, owner, email, role = 'editor') {
  return request(app)
    .post(`/projects/${project.id}/invitations`)
    .set('Authorization', `Bearer ${tokenDe(owner)}`)
    .send({ email, role });
}

function esMiembro(projectId, userId) {
  return prisma.projectMember.findUnique({ where: { userId_projectId: { userId, projectId } } });
}

beforeEach(cleanDatabase);

afterAll(async () => {
  await cleanDatabase();
  await prisma.$disconnect();
});

describe('envio de invitaciones', () => {
  test('el owner invita y la invitacion queda PENDING, sin crear membresia', async () => {
    const owner = await crearUsuario('owner1@ideator.com');
    const invitado = await crearUsuario('invitado1@ideator.com');
    const project = await crearProyecto(owner);

    const res = await invitar(project, owner, invitado.email);

    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ email: 'invitado1@ideator.com', role: 'editor', status: 'PENDING' });
    expect(res.body.project).toMatchObject({ id: project.id });

    // La propiedad que importa: todavia no tiene acceso.
    expect(await esMiembro(project.id, invitado.id)).toBeNull();
  });

  test('quien no es owner no puede invitar', async () => {
    const owner = await crearUsuario('owner2@ideator.com');
    const editor = await crearUsuario('editor2@ideator.com');
    const project = await crearProyecto(owner);
    await prisma.projectMember.create({ data: { projectId: project.id, userId: editor.id, role: 'editor' } });

    const res = await request(app)
      .post(`/projects/${project.id}/invitations`)
      .set('Authorization', `Bearer ${tokenDe(editor)}`)
      .send({ email: 'otro@ideator.com', role: 'viewer' });

    expect(res.status).toBe(403);
  });

  test('se puede invitar a un email SIN cuenta', async () => {
    const owner = await crearUsuario('owner3@ideator.com');
    const project = await crearProyecto(owner);

    const res = await invitar(project, owner, 'todavia-no-existe@ideator.com');

    expect(res.status).toBe(201);
    expect(res.body.status).toBe('PENDING');
  });

  test('normaliza el email a minusculas, asi la invitacion se encuentra despues', async () => {
    const owner = await crearUsuario('owner4@ideator.com');
    const project = await crearProyecto(owner);

    const res = await invitar(project, owner, '  Mayusculas@Ideator.COM  ');

    expect(res.body.email).toBe('mayusculas@ideator.com');
  });

  test('invitar dos veces al mismo email no crea una segunda invitacion pendiente', async () => {
    const owner = await crearUsuario('owner5@ideator.com');
    const project = await crearProyecto(owner);

    const primera = await invitar(project, owner, 'repetido@ideator.com');
    const segunda = await invitar(project, owner, 'repetido@ideator.com');

    expect(primera.status).toBe(201);
    expect(segunda.status).toBe(201);
    expect(segunda.body.id).toBe(primera.body.id);

    const total = await prisma.projectInvitation.count({ where: { projectId: project.id } });
    expect(total).toBe(1);
  });

  test('409 al invitar a alguien que ya es miembro', async () => {
    const owner = await crearUsuario('owner6@ideator.com');
    const project = await crearProyecto(owner);

    const res = await invitar(project, owner, owner.email);

    expect(res.status).toBe(409);
  });

  /**
   * No se filtra si el email tiene cuenta: responder distinto convertiria el
   * endpoint en un oraculo para enumerar usuarios de la plataforma.
   */
  test('la respuesta es igual para un email con cuenta y uno sin cuenta', async () => {
    const owner = await crearUsuario('owner7@ideator.com');
    await crearUsuario('existe@ideator.com');
    const project = await crearProyecto(owner);

    const conCuenta = await invitar(project, owner, 'existe@ideator.com');
    const sinCuenta = await invitar(project, owner, 'no-existe@ideator.com');

    expect(conCuenta.status).toBe(sinCuenta.status);
    expect(Object.keys(conCuenta.body).sort()).toEqual(Object.keys(sinCuenta.body).sort());
  });

  test('el token en claro nunca viaja en la respuesta', async () => {
    const owner = await crearUsuario('owner8@ideator.com');
    const project = await crearProyecto(owner);

    const res = await invitar(project, owner, 'destinatario@ideator.com');

    expect(res.body).not.toHaveProperty('tokenHash');
    expect(res.body).not.toHaveProperty('token');
    expect(JSON.stringify(res.body)).not.toMatch(/token/i);
  });

  test('en la base se guarda el hash del token, no el token', async () => {
    const owner = await crearUsuario('owner9@ideator.com');
    const project = await crearProyecto(owner);
    await invitar(project, owner, 'hash@ideator.com');

    const guardada = await prisma.projectInvitation.findFirst({ where: { projectId: project.id } });

    // SHA-256 en hex: 64 caracteres.
    expect(guardada.tokenHash).toHaveLength(64);
    expect(guardada.tokenHash).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('mis invitaciones', () => {
  test('el invitado ve su invitacion pendiente', async () => {
    const owner = await crearUsuario('o1@ideator.com');
    const invitado = await crearUsuario('i1@ideator.com');
    const project = await crearProyecto(owner, 'Proyecto Visible');
    await invitar(project, owner, invitado.email);

    const res = await request(app).get('/invitations').set('Authorization', `Bearer ${tokenDe(invitado)}`);

    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
    expect(res.body[0].project.name).toBe('Proyecto Visible');
    expect(res.body[0].invitedBy.email).toBe('o1@ideator.com');
  });

  test('no ve invitaciones dirigidas a otra persona', async () => {
    const owner = await crearUsuario('o2@ideator.com');
    const invitado = await crearUsuario('i2@ideator.com');
    const tercero = await crearUsuario('t2@ideator.com');
    const project = await crearProyecto(owner);
    await invitar(project, owner, invitado.email);

    const res = await request(app).get('/invitations').set('Authorization', `Bearer ${tokenDe(tercero)}`);

    expect(res.body).toEqual([]);
  });

  /**
   * Caso explicito del enunciado: se invita a un email sin cuenta y la
   * persona se registra despues. La invitacion la espera, porque esta atada
   * al email y no a un usuario.
   */
  test('un email sin cuenta que luego se registra ve su invitacion', async () => {
    const owner = await crearUsuario('o3@ideator.com');
    const project = await crearProyecto(owner, 'Proyecto Esperando');
    await invitar(project, owner, 'futuro@ideator.com');

    const registro = await request(app)
      .post('/auth/register')
      .send({ email: 'futuro@ideator.com', password: 'Password123!', fullName: 'Futuro Usuario' });
    expect(registro.status).toBe(201);

    const login = await request(app)
      .post('/auth/login')
      .send({ email: 'futuro@ideator.com', password: 'Password123!' });

    const res = await request(app).get('/invitations').set('Authorization', `Bearer ${login.body.token}`);

    expect(res.body).toHaveLength(1);
    expect(res.body[0].project.name).toBe('Proyecto Esperando');
  });

  test('una invitacion vencida no aparece entre las pendientes', async () => {
    const owner = await crearUsuario('o4@ideator.com');
    const invitado = await crearUsuario('i4@ideator.com');
    const project = await crearProyecto(owner);
    await invitar(project, owner, invitado.email);
    await prisma.projectInvitation.updateMany({
      where: { projectId: project.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });

    const res = await request(app).get('/invitations').set('Authorization', `Bearer ${tokenDe(invitado)}`);

    expect(res.body).toEqual([]);
  });
});

describe('aceptar y rechazar', () => {
  test('el invitado acepta y obtiene acceso con el rol de la invitacion', async () => {
    const owner = await crearUsuario('a1@ideator.com');
    const invitado = await crearUsuario('b1@ideator.com');
    const project = await crearProyecto(owner);
    const invitacion = (await invitar(project, owner, invitado.email, 'editor')).body;

    const res = await request(app)
      .post(`/invitations/${invitacion.id}/accept`)
      .set('Authorization', `Bearer ${tokenDe(invitado)}`);

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ACCEPTED');
    expect(res.body.respondedAt).not.toBeNull();

    const membresia = await esMiembro(project.id, invitado.id);
    expect(membresia).not.toBeNull();
    expect(membresia.role).toBe('editor');

    // Y ahora si ve el proyecto en su portal.
    const proyectos = await request(app).get('/projects').set('Authorization', `Bearer ${tokenDe(invitado)}`);
    expect(proyectos.body.map((p) => p.id)).toContain(project.id);
  });

  test('el invitado rechaza y NO obtiene acceso', async () => {
    const owner = await crearUsuario('a2@ideator.com');
    const invitado = await crearUsuario('b2@ideator.com');
    const project = await crearProyecto(owner);
    const invitacion = (await invitar(project, owner, invitado.email)).body;

    const res = await request(app)
      .post(`/invitations/${invitacion.id}/reject`)
      .set('Authorization', `Bearer ${tokenDe(invitado)}`);

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('REJECTED');
    expect(await esMiembro(project.id, invitado.id)).toBeNull();

    const proyectos = await request(app).get('/projects').set('Authorization', `Bearer ${tokenDe(invitado)}`);
    expect(proyectos.body.map((p) => p.id)).not.toContain(project.id);
  });

  test('un tercero no puede aceptar una invitacion ajena, y recibe 404 (no 403)', async () => {
    const owner = await crearUsuario('a3@ideator.com');
    const invitado = await crearUsuario('b3@ideator.com');
    const tercero = await crearUsuario('c3@ideator.com');
    const project = await crearProyecto(owner);
    const invitacion = (await invitar(project, owner, invitado.email)).body;

    const res = await request(app)
      .post(`/invitations/${invitacion.id}/accept`)
      .set('Authorization', `Bearer ${tokenDe(tercero)}`);

    // 404 y no 403: un 403 confirmaria que ese id es una invitacion real.
    expect(res.status).toBe(404);
    expect(await esMiembro(project.id, tercero.id)).toBeNull();
    expect(await esMiembro(project.id, invitado.id)).toBeNull();
  });

  test('aceptar dos veces falla la segunda vez', async () => {
    const owner = await crearUsuario('a4@ideator.com');
    const invitado = await crearUsuario('b4@ideator.com');
    const project = await crearProyecto(owner);
    const invitacion = (await invitar(project, owner, invitado.email)).body;

    const primera = await request(app)
      .post(`/invitations/${invitacion.id}/accept`)
      .set('Authorization', `Bearer ${tokenDe(invitado)}`);
    const segunda = await request(app)
      .post(`/invitations/${invitacion.id}/accept`)
      .set('Authorization', `Bearer ${tokenDe(invitado)}`);

    expect(primera.status).toBe(200);
    expect(segunda.status).toBe(409);

    // Y no duplico la membresia.
    const total = await prisma.projectMember.count({ where: { projectId: project.id, userId: invitado.id } });
    expect(total).toBe(1);
  });

  test('no se puede aceptar una invitacion ya rechazada', async () => {
    const owner = await crearUsuario('a5@ideator.com');
    const invitado = await crearUsuario('b5@ideator.com');
    const project = await crearProyecto(owner);
    const invitacion = (await invitar(project, owner, invitado.email)).body;

    await request(app)
      .post(`/invitations/${invitacion.id}/reject`)
      .set('Authorization', `Bearer ${tokenDe(invitado)}`);
    const res = await request(app)
      .post(`/invitations/${invitacion.id}/accept`)
      .set('Authorization', `Bearer ${tokenDe(invitado)}`);

    expect(res.status).toBe(409);
    expect(await esMiembro(project.id, invitado.id)).toBeNull();
  });

  test('una invitacion vencida no se puede aceptar y queda marcada EXPIRED', async () => {
    const owner = await crearUsuario('a6@ideator.com');
    const invitado = await crearUsuario('b6@ideator.com');
    const project = await crearProyecto(owner);
    const invitacion = (await invitar(project, owner, invitado.email)).body;
    await prisma.projectInvitation.update({
      where: { id: invitacion.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });

    const res = await request(app)
      .post(`/invitations/${invitacion.id}/accept`)
      .set('Authorization', `Bearer ${tokenDe(invitado)}`);

    expect(res.status).toBe(410);
    expect(await esMiembro(project.id, invitado.id)).toBeNull();

    // El estado guardado se corrige al intentar usarla, para que no
    // contradiga la fecha.
    const guardada = await prisma.projectInvitation.findUnique({ where: { id: invitacion.id } });
    expect(guardada.status).toBe('EXPIRED');
  });

  test('una invitacion cancelada no se puede aceptar', async () => {
    const owner = await crearUsuario('a7@ideator.com');
    const invitado = await crearUsuario('b7@ideator.com');
    const project = await crearProyecto(owner);
    const invitacion = (await invitar(project, owner, invitado.email)).body;

    await request(app)
      .delete(`/projects/${project.id}/invitations/${invitacion.id}`)
      .set('Authorization', `Bearer ${tokenDe(owner)}`);
    const res = await request(app)
      .post(`/invitations/${invitacion.id}/accept`)
      .set('Authorization', `Bearer ${tokenDe(invitado)}`);

    expect(res.status).toBe(409);
    expect(await esMiembro(project.id, invitado.id)).toBeNull();
  });

  test('404 ante un id de invitacion inexistente', async () => {
    const invitado = await crearUsuario('b8@ideator.com');

    const res = await request(app)
      .post('/invitations/0b5b9c3e-0000-4000-8000-000000000000/accept')
      .set('Authorization', `Bearer ${tokenDe(invitado)}`);

    expect(res.status).toBe(404);
  });

  test('401 sin sesion', async () => {
    const res = await request(app).get('/invitations');

    expect(res.status).toBe(401);
  });
});

describe('cancelar y reenviar (owner)', () => {
  test('el owner cancela una invitacion pendiente', async () => {
    const owner = await crearUsuario('c1@ideator.com');
    const project = await crearProyecto(owner);
    const invitacion = (await invitar(project, owner, 'alguien@ideator.com')).body;

    const res = await request(app)
      .delete(`/projects/${project.id}/invitations/${invitacion.id}`)
      .set('Authorization', `Bearer ${tokenDe(owner)}`);

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('CANCELED');
  });

  test('quien no es owner no puede cancelar', async () => {
    const owner = await crearUsuario('c2@ideator.com');
    const editor = await crearUsuario('c2e@ideator.com');
    const project = await crearProyecto(owner);
    await prisma.projectMember.create({ data: { projectId: project.id, userId: editor.id, role: 'editor' } });
    const invitacion = (await invitar(project, owner, 'alguien2@ideator.com')).body;

    const res = await request(app)
      .delete(`/projects/${project.id}/invitations/${invitacion.id}`)
      .set('Authorization', `Bearer ${tokenDe(editor)}`);

    expect(res.status).toBe(403);
  });

  test('reenviar renueva la vigencia y rota el token', async () => {
    const owner = await crearUsuario('c3@ideator.com');
    const project = await crearProyecto(owner);
    const invitacion = (await invitar(project, owner, 'alguien3@ideator.com')).body;
    const antes = await prisma.projectInvitation.findUnique({ where: { id: invitacion.id } });

    await prisma.projectInvitation.update({
      where: { id: invitacion.id },
      data: { expiresAt: new Date(Date.now() + 1000) },
    });

    const res = await request(app)
      .post(`/projects/${project.id}/invitations/${invitacion.id}/resend`)
      .set('Authorization', `Bearer ${tokenDe(owner)}`);

    expect(res.status).toBe(200);

    const despues = await prisma.projectInvitation.findUnique({ where: { id: invitacion.id } });
    // El token se rota para que el enlace viejo deje de servir.
    expect(despues.tokenHash).not.toBe(antes.tokenHash);
    expect(despues.expiresAt.getTime()).toBeGreaterThan(Date.now() + 1000);
  });

  test('404 al cancelar una invitacion de otro proyecto', async () => {
    const owner = await crearUsuario('c4@ideator.com');
    const otroOwner = await crearUsuario('c4b@ideator.com');
    const project = await crearProyecto(owner);
    const otroProject = await crearProyecto(otroOwner, 'Otro');
    const invitacion = (await invitar(otroProject, otroOwner, 'ajeno@ideator.com')).body;

    const res = await request(app)
      .delete(`/projects/${project.id}/invitations/${invitacion.id}`)
      .set('Authorization', `Bearer ${tokenDe(owner)}`);

    expect(res.status).toBe(404);
  });

  test('cualquier miembro ve las invitaciones del proyecto', async () => {
    const owner = await crearUsuario('c5@ideator.com');
    const editor = await crearUsuario('c5e@ideator.com');
    const project = await crearProyecto(owner);
    await prisma.projectMember.create({ data: { projectId: project.id, userId: editor.id, role: 'editor' } });
    await invitar(project, owner, 'listado@ideator.com');

    const res = await request(app)
      .get(`/projects/${project.id}/invitations`)
      .set('Authorization', `Bearer ${tokenDe(editor)}`);

    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
    expect(res.body[0].email).toBe('listado@ideator.com');
  });
});

/**
 * Compatibilidad del endpoint viejo. Se mantiene la ruta, pero ya NO crea la
 * membresia: ese comportamiento era el bug que este bloque corrige.
 */
describe('POST /projects/:projectId/members (compatibilidad)', () => {
  test('ya no da de alta la membresia: delega en la invitacion', async () => {
    const owner = await crearUsuario('d1@ideator.com');
    const invitado = await crearUsuario('d1i@ideator.com');
    const project = await crearProyecto(owner);

    const res = await request(app)
      .post(`/projects/${project.id}/members`)
      .set('Authorization', `Bearer ${tokenDe(owner)}`)
      .send({ email: invitado.email, role: 'editor' });

    expect(res.status).toBe(201);
    expect(res.body.status).toBe('PENDING');
    expect(await esMiembro(project.id, invitado.id)).toBeNull();
  });

  test('ya no responde 404 para un email sin cuenta: ahora se puede invitar', async () => {
    const owner = await crearUsuario('d2@ideator.com');
    const project = await crearProyecto(owner);

    const res = await request(app)
      .post(`/projects/${project.id}/members`)
      .set('Authorization', `Bearer ${tokenDe(owner)}`)
      .send({ email: 'sin-cuenta@ideator.com', role: 'viewer' });

    expect(res.status).toBe(201);
  });

  test('se mantiene assertNotLastOwner: no se puede dejar el proyecto sin owner', async () => {
    const owner = await crearUsuario('d3@ideator.com');
    const project = await crearProyecto(owner);
    const miembros = await request(app)
      .get(`/projects/${project.id}/members`)
      .set('Authorization', `Bearer ${tokenDe(owner)}`);
    const membresiaOwner = miembros.body.find((m) => m.user.email === 'd3@ideator.com');

    const res = await request(app)
      .patch(`/projects/${project.id}/members/${membresiaOwner.id}`)
      .set('Authorization', `Bearer ${tokenDe(owner)}`)
      .send({ role: 'viewer' });

    expect(res.status).toBe(409);
  });
});
