/**
 * Tests funcionales de los endpoints de maquetas sobre HTTP real.
 *
 * El renderizador (mockup/renderer.js) ya existia y era seguro, pero no
 * estaba conectado a ningun endpoint. Estos tests cubren el puente: que la
 * maqueta se sirva, que respete permisos, y sobre todo que el HTML servido
 * siga siendo seguro (sin scripts, con CSP declarada) - esa es la propiedad
 * que permite inyectarlo en un iframe de la app y abrirlo a mano del zip.
 */
const request = require('supertest');
const { generateSessionToken } = require('../../src/modules/auth/token.service');
const app = require('../../src/app');
const prisma = require('../../src/database/client');

function tokenDe(userId, email = 'x@ideator.com') {
  return generateSessionToken({ id: userId, email });
}

async function cleanDatabase() {
  await prisma.screenMapVersion.deleteMany({});
  await prisma.projectMember.deleteMany({});
  await prisma.project.deleteMany({});
  await prisma.user.deleteMany({});
}

function crearUsuario(email) {
  return prisma.user.create({ data: { email, fullName: 'Usuario' } });
}

async function crearProyecto(token, name = 'Courier Urbano') {
  const res = await request(app).post('/projects').set('Authorization', `Bearer ${token}`).send({ name });
  return res.body;
}

const PANTALLA_CON_LAYOUT = {
  name: 'Envios del dia',
  purpose: 'Seguimiento de los envios asignados',
  mainElements: [{ type: 'list', label: 'Lista de envios', dataField: null, endpointRef: null }],
  visibleToRoles: ['owner', 'editor', 'viewer'],
  layout: {
    pageTitle: 'Envios del dia',
    subtitle: 'Asignados a tu zona',
    navSection: 'Operacion',
    primaryAction: { label: 'Crear envio', variant: 'primary', navigatesTo: 'Alta de envio' },
    blocks: [
      {
        kind: 'stats',
        title: 'Resumen',
        items: [{ label: 'En reparto', value: '12', tone: 'info' }],
      },
      {
        kind: 'table',
        title: 'Envios',
        columns: [{ header: 'Codigo' }, { header: 'Estado', kind: 'badge' }],
        rows: [[{ value: 'ENV-1042' }, { value: 'En reparto', tone: 'info' }]],
      },
    ],
    roles: ['Repartidor', 'Administrador'],
  },
};

const PANTALLA_SIN_LAYOUT = {
  name: 'Alta de envio',
  purpose: 'Crear un envio nuevo',
  mainElements: [{ type: 'form', label: 'Datos del envio', dataField: null, endpointRef: null }],
  visibleToRoles: ['owner'],
  layout: null,
};

async function crearMapa(projectId, ownerId, screens = [PANTALLA_CON_LAYOUT, PANTALLA_SIN_LAYOUT]) {
  return prisma.screenMapVersion.create({
    // `diagram` es NOT NULL en el schema; el service lo re-deriva al leer
    // (serializeVersion), asi que el valor guardado no importa para estos
    // tests, pero la columna tiene que existir.
    data: {
      projectId,
      versionNumber: 1,
      status: 'DRAFT',
      screens,
      navigation: [],
      diagram: 'flowchart TD',
      createdById: ownerId,
    },
  });
}

beforeEach(cleanDatabase);

afterAll(async () => {
  await cleanDatabase();
  await prisma.$disconnect();
});

describe('GET /projects/:projectId/screens/:screenRef/mockup', () => {
  test('sirve el HTML de la maqueta buscando la pantalla por indice', async () => {
    const owner = await crearUsuario('owner1@ideator.com');
    const project = await crearProyecto(tokenDe(owner.id));
    await crearMapa(project.id, owner.id);

    const res = await request(app)
      .get(`/projects/${project.id}/screens/0/mockup`)
      .set('Authorization', `Bearer ${tokenDe(owner.id)}`);

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/html/);
    expect(res.text).toContain('<!doctype html>');
    expect(res.text).toContain('Envios del dia');
    // Datos del layout de alta fidelidad, no del wireframe derivado.
    expect(res.text).toContain('ENV-1042');
    expect(res.text).toContain('En reparto');
  });

  test('tambien la encuentra por el slug del nombre', async () => {
    const owner = await crearUsuario('owner2@ideator.com');
    const project = await crearProyecto(tokenDe(owner.id));
    await crearMapa(project.id, owner.id);

    const res = await request(app)
      .get(`/projects/${project.id}/screens/envios-del-dia/mockup`)
      .set('Authorization', `Bearer ${tokenDe(owner.id)}`);

    expect(res.status).toBe(200);
    expect(res.text).toContain('Envios del dia');
  });

  test('el viewport movil cambia el meta viewport', async () => {
    const owner = await crearUsuario('owner3@ideator.com');
    const project = await crearProyecto(tokenDe(owner.id));
    await crearMapa(project.id, owner.id);

    const escritorio = await request(app)
      .get(`/projects/${project.id}/screens/0/mockup?viewport=desktop`)
      .set('Authorization', `Bearer ${tokenDe(owner.id)}`);
    const movil = await request(app)
      .get(`/projects/${project.id}/screens/0/mockup?viewport=mobile`)
      .set('Authorization', `Bearer ${tokenDe(owner.id)}`);

    expect(escritorio.text).toContain('width=1280');
    expect(movil.text).toContain('width=390');
  });

  test('renderiza los estados vacio, carga y error con sus textos', async () => {
    const owner = await crearUsuario('owner4@ideator.com');
    const project = await crearProyecto(tokenDe(owner.id));
    await crearMapa(project.id, owner.id);
    const token = tokenDe(owner.id);

    const carga = await request(app)
      .get(`/projects/${project.id}/screens/0/mockup?state=loading`)
      .set('Authorization', `Bearer ${token}`);
    const vacio = await request(app)
      .get(`/projects/${project.id}/screens/0/mockup?state=empty`)
      .set('Authorization', `Bearer ${token}`);
    const error = await request(app)
      .get(`/projects/${project.id}/screens/0/mockup?state=error`)
      .set('Authorization', `Bearer ${token}`);

    // Los textos por defecto del schema: antes salian vacios (bug de
    // statesSchema con .default({}), que no aplicaba los defaults internos).
    expect(carga.text).toContain('Cargando');
    expect(vacio.text).toContain('Todav');
    expect(error.text).toContain('No se pudo cargar');
  });

  test('un viewport o estado invalido cae al valor por defecto en vez de fallar', async () => {
    const owner = await crearUsuario('owner5@ideator.com');
    const project = await crearProyecto(tokenDe(owner.id));
    await crearMapa(project.id, owner.id);

    const res = await request(app)
      .get(`/projects/${project.id}/screens/0/mockup?viewport=tablet&state=explotado`)
      .set('Authorization', `Bearer ${tokenDe(owner.id)}`);

    expect(res.status).toBe(200);
    expect(res.text).toContain('width=1280');
  });

  test('una pantalla sin layout se renderiza igual, derivada de mainElements', async () => {
    const owner = await crearUsuario('owner6@ideator.com');
    const project = await crearProyecto(tokenDe(owner.id));
    await crearMapa(project.id, owner.id);

    const res = await request(app)
      .get(`/projects/${project.id}/screens/1/mockup`)
      .set('Authorization', `Bearer ${tokenDe(owner.id)}`);

    expect(res.status).toBe(200);
    expect(res.text).toContain('Alta de envio');
  });

  test('404 si la pantalla no existe en el mapa vigente', async () => {
    const owner = await crearUsuario('owner7@ideator.com');
    const project = await crearProyecto(tokenDe(owner.id));
    await crearMapa(project.id, owner.id);

    const res = await request(app)
      .get(`/projects/${project.id}/screens/99/mockup`)
      .set('Authorization', `Bearer ${tokenDe(owner.id)}`);

    expect(res.status).toBe(404);
  });

  test('409 si todavia no hay mapa de pantallas generado', async () => {
    const owner = await crearUsuario('owner8@ideator.com');
    const project = await crearProyecto(tokenDe(owner.id));

    const res = await request(app)
      .get(`/projects/${project.id}/screens/0/mockup`)
      .set('Authorization', `Bearer ${tokenDe(owner.id)}`);

    expect(res.status).toBe(409);
  });

  test('401 sin token y 404 para quien no es miembro', async () => {
    const owner = await crearUsuario('owner9@ideator.com');
    const ajeno = await crearUsuario('ajeno@ideator.com');
    const project = await crearProyecto(tokenDe(owner.id));
    await crearMapa(project.id, owner.id);

    const sinToken = await request(app).get(`/projects/${project.id}/screens/0/mockup`);
    const noMiembro = await request(app)
      .get(`/projects/${project.id}/screens/0/mockup`)
      .set('Authorization', `Bearer ${tokenDe(ajeno.id)}`);

    expect(sinToken.status).toBe(401);
    // 404 y no 403, a proposito y de forma consistente con el resto del
    // proyecto: un 403 le confirmaria a un tercero que ese proyecto existe.
    expect(noMiembro.status).toBe(404);
  });
});

/**
 * Propiedad de seguridad del HTML servido. Es lo que permite inyectarlo en
 * un iframe de la app y abrirlo a mano desde el zip: la IA elige componentes
 * y textos, nunca HTML, y todo texto se escapa.
 */
describe('seguridad del HTML de la maqueta', () => {
  test('no contiene ningun <script> y declara la CSP en meta y cabecera', async () => {
    const owner = await crearUsuario('sec1@ideator.com');
    const project = await crearProyecto(tokenDe(owner.id));
    await crearMapa(project.id, owner.id);

    const res = await request(app)
      .get(`/projects/${project.id}/screens/0/mockup`)
      .set('Authorization', `Bearer ${tokenDe(owner.id)}`);

    expect(res.text).not.toMatch(/<script/i);
    expect(res.text).not.toMatch(/\son\w+\s*=/i);
    expect(res.text).toContain('Content-Security-Policy');
    // En el atributo del <meta> las comillas simples van escapadas.
    expect(res.text).toContain('default-src &#39;none&#39;');
    expect(res.headers['content-security-policy']).toContain("default-src 'none'");
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });

  test('escapa el texto que viene del modelo en vez de inyectarlo como HTML', async () => {
    const owner = await crearUsuario('sec2@ideator.com');
    const project = await crearProyecto(tokenDe(owner.id));
    await crearMapa(project.id, owner.id, [
      {
        ...PANTALLA_CON_LAYOUT,
        layout: {
          ...PANTALLA_CON_LAYOUT.layout,
          pageTitle: '<script>alert(1)</script>',
          blocks: [{ kind: 'text', body: '<img src=x onerror=alert(2)>' }],
        },
      },
    ]);

    const res = await request(app)
      .get(`/projects/${project.id}/screens/0/mockup`)
      .set('Authorization', `Bearer ${tokenDe(owner.id)}`);

    expect(res.status).toBe(200);
    expect(res.text).not.toContain('<script>alert(1)</script>');
    expect(res.text).not.toContain('onerror=alert(2)');
    // El texto sigue visible, pero escapado.
    expect(res.text).toContain('&lt;script&gt;');
  });
});

describe('GET /projects/:projectId/screens/mockups', () => {
  test('devuelve el catalogo con slug, roles y si tiene maquetado de alta fidelidad', async () => {
    const owner = await crearUsuario('cat1@ideator.com');
    const project = await crearProyecto(tokenDe(owner.id));
    await crearMapa(project.id, owner.id);

    const res = await request(app)
      .get(`/projects/${project.id}/screens/mockups`)
      .set('Authorization', `Bearer ${tokenDe(owner.id)}`);

    expect(res.status).toBe(200);
    expect(res.body.versionNumber).toBe(1);
    expect(res.body.screens).toHaveLength(2);

    expect(res.body.screens[0]).toMatchObject({
      index: 0,
      slug: 'envios-del-dia',
      name: 'Envios del dia',
      hasLayout: true,
      roles: ['Repartidor', 'Administrador'],
    });
    // navigatesTo alimenta el prototipo clicable.
    expect(res.body.screens[0].navigatesTo).toEqual(['Alta de envio']);

    // La pantalla sin layout se marca, para poder ofrecer regenerarla.
    expect(res.body.screens[1].hasLayout).toBe(false);
  });

  test('no se confunde "mockups" con el identificador de una pantalla', async () => {
    const owner = await crearUsuario('cat2@ideator.com');
    const project = await crearProyecto(tokenDe(owner.id));
    await crearMapa(project.id, owner.id);

    const res = await request(app)
      .get(`/projects/${project.id}/screens/mockups`)
      .set('Authorization', `Bearer ${tokenDe(owner.id)}`);

    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.screens)).toBe(true);
  });
});

describe('GET /projects/:projectId/screens/mockups/download', () => {
  test('devuelve un zip', async () => {
    const owner = await crearUsuario('zip1@ideator.com');
    const project = await crearProyecto(tokenDe(owner.id));
    await crearMapa(project.id, owner.id);

    const res = await request(app)
      .get(`/projects/${project.id}/screens/mockups/download`)
      .set('Authorization', `Bearer ${tokenDe(owner.id)}`)
      .buffer()
      .parse((response, callback) => {
        const chunks = [];
        response.on('data', (chunk) => chunks.push(chunk));
        response.on('end', () => callback(null, Buffer.concat(chunks)));
      });

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/application\/zip/);
    expect(res.headers['content-disposition']).toContain('genial-maquetas.zip');
    // Firma de un zip ("PK").
    expect(res.body.slice(0, 2).toString()).toBe('PK');
  });

  test('el paquete incluye los 4 estados por viewport y un indice', async () => {
    const owner = await crearUsuario('zip3@ideator.com');
    const project = await crearProyecto(tokenDe(owner.id));
    await crearMapa(project.id, owner.id, [PANTALLA_CON_LAYOUT]);

    const { buildMockupBundle } = require('../../src/modules/screens/mockup.service');
    const entradas = await buildMockupBundle(project.id);
    const nombres = entradas.map((entrada) => entrada.name);

    // El estado normal en la raiz de su carpeta (es el que abre el indice) y
    // los otros tres en "estados/", para no llenar de ruido el nivel
    // principal.
    expect(nombres).toContain('desktop/envios-del-dia.html');
    expect(nombres).toContain('mobile/envios-del-dia.html');
    expect(nombres).toContain('desktop/estados/envios-del-dia-empty.html');
    expect(nombres).toContain('desktop/estados/envios-del-dia-error.html');
    expect(nombres).toContain('desktop/estados/envios-del-dia-loading.html');
    expect(nombres).toContain('indice.html');

    const indice = entradas.find((entrada) => entrada.name === 'indice.html');
    expect(indice.content).toContain('Envios del dia');
    expect(indice.content).toContain('desktop/envios-del-dia.html');
    // El indice tambien es HTML servido: sin scripts.
    expect(indice.content).not.toMatch(/<script/i);
  });

  test('409 antes de escribir el zip si todavia no hay mapa', async () => {
    const owner = await crearUsuario('zip2@ideator.com');
    const project = await crearProyecto(tokenDe(owner.id));

    const res = await request(app)
      .get(`/projects/${project.id}/screens/mockups/download`)
      .set('Authorization', `Bearer ${tokenDe(owner.id)}`);

    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/mapa de pantallas/i);
  });
});
