/**
 * Renderizador de maquetas: determinismo, los tipos de bloque del catalogo,
 * y las dos propiedades de seguridad.
 *
 * Los snapshots fijan el HTML completo, y tiene sentido justamente porque el
 * renderizador es deterministico: no hay fechas, ni aleatoriedad, ni orden
 * de objeto variable. Un snapshot que cambia significa que cambio el
 * renderizador, no ruido.
 */
const {
  renderScreenMockup,
  renderScreenVariants,
  deriveLayout,
} = require('../../src/modules/screens/mockup/renderer');

const OPCIONES = { projectName: 'Courier Urbano', sections: ['Operacion', 'Reportes'] };

/** Una pantalla que ejercita varios tipos de bloque a la vez. */
const PANTALLA_COMPLETA = {
  name: 'Envios del dia',
  purpose: 'Seguimiento de los envios asignados',
  mainElements: [{ type: 'list', label: 'Envios', dataField: null, endpointRef: null }],
  visibleToRoles: ['owner'],
  layout: {
    pageTitle: 'Envios del dia',
    subtitle: 'Asignados a tu zona',
    navSection: 'Operacion',
    breadcrumbs: ['Operacion', 'Envios'],
    primaryAction: { label: 'Crear envio', variant: 'primary', navigatesTo: 'Alta de envio', roles: [] },
    secondaryActions: [{ label: 'Exportar', variant: 'secondary', roles: ['Administrador'] }],
    blocks: [
      { kind: 'stats', title: 'Resumen', items: [{ label: 'En reparto', value: '12', delta: '+3', tone: 'info' }] },
      { kind: 'tabs', items: ['Hoy', 'Semana'], active: 'Hoy' },
      {
        kind: 'table',
        title: 'Envios',
        searchable: true,
        filters: ['Estado'],
        columns: [{ header: 'Codigo' }, { header: 'Estado', kind: 'badge' }],
        rows: [[{ value: 'ENV-1042' }, { value: 'En reparto', tone: 'info' }]],
        pagination: '1 de 3',
        rowAction: { label: 'Ver', variant: 'ghost', roles: [] },
      },
      { kind: 'detail', title: 'Ficha', items: [{ label: 'Repartidor', value: 'Ana Perez' }] },
    ],
    states: {
      loadingLabel: 'Buscando envios',
      emptyTitle: 'Todavia no hay envios hoy',
      emptyBody: 'Crea el primero con el boton de arriba.',
      errorTitle: 'No pudimos traer los envios',
      errorBody: 'Reintenta en unos segundos.',
      successMessage: 'Envio creado',
    },
    annotations: [{ target: 'Envios', note: 'La tabla pagina de a 20.' }],
    roles: ['Repartidor', 'Administrador'],
  },
};

const PANTALLA_SIN_LAYOUT = {
  name: 'Alta de envio',
  purpose: 'Crear un envio nuevo',
  mainElements: [
    { type: 'form', label: 'Datos del envio', dataField: 'Envio.codigo', endpointRef: 'POST /envios' },
    { type: 'button', label: 'Guardar', dataField: null, endpointRef: 'POST /envios' },
  ],
  visibleToRoles: ['owner'],
};

describe('determinismo', () => {
  test('la misma entrada produce exactamente el mismo HTML', () => {
    expect(renderScreenMockup(PANTALLA_COMPLETA, OPCIONES)).toBe(renderScreenMockup(PANTALLA_COMPLETA, OPCIONES));
  });

  // El acento sale de un hash del nombre del proyecto (tokens.js): dos
  // proyectos se ven distintos, pero cada uno siempre igual.
  test('el acento depende del nombre del proyecto, de forma estable', () => {
    const uno = renderScreenMockup(PANTALLA_COMPLETA, { ...OPCIONES, projectName: 'Alfa' });
    const otro = renderScreenMockup(PANTALLA_COMPLETA, { ...OPCIONES, projectName: 'Beta' });

    expect(uno).not.toBe(otro);
    expect(uno).toBe(renderScreenMockup(PANTALLA_COMPLETA, { ...OPCIONES, projectName: 'Alfa' }));
  });
});

describe('snapshots', () => {
  test('pantalla completa en escritorio', () => {
    expect(renderScreenMockup(PANTALLA_COMPLETA, OPCIONES)).toMatchSnapshot();
  });

  test('pantalla completa en movil', () => {
    expect(renderScreenMockup(PANTALLA_COMPLETA, { ...OPCIONES, viewport: 'mobile' })).toMatchSnapshot();
  });

  test.each(['loading', 'empty', 'error', 'success'])('estado %s', (state) => {
    expect(renderScreenMockup(PANTALLA_COMPLETA, { ...OPCIONES, state })).toMatchSnapshot();
  });

  // Compatibilidad: las versiones guardadas antes del maquetado de alta
  // fidelidad se siguen viendo, derivadas de mainElements.
  test('pantalla sin layout, derivada de mainElements', () => {
    expect(renderScreenMockup(PANTALLA_SIN_LAYOUT, OPCIONES)).toMatchSnapshot();
  });
});

describe('filtrado por rol', () => {
  test('una accion reservada a un rol no aparece para otro', () => {
    const sinFiltro = renderScreenMockup(PANTALLA_COMPLETA, OPCIONES);
    const comoRepartidor = renderScreenMockup(PANTALLA_COMPLETA, { ...OPCIONES, role: 'Repartidor' });

    // "Exportar" esta reservada a Administrador.
    expect(sinFiltro).toContain('Exportar');
    expect(comoRepartidor).not.toContain('Exportar');
  });

  test('una accion sin roles la ve cualquiera', () => {
    expect(renderScreenMockup(PANTALLA_COMPLETA, { ...OPCIONES, role: 'Repartidor' })).toContain('Crear envio');
  });
});

describe('seguridad del HTML', () => {
  test('nunca emite scripts ni atributos de evento, con cualquier entrada', () => {
    const malicioso = {
      ...PANTALLA_COMPLETA,
      layout: {
        ...PANTALLA_COMPLETA.layout,
        pageTitle: '<script>alert(1)</script>',
        subtitle: '" onload="alert(2)',
        blocks: [{ kind: 'text', body: '<img src=x onerror=alert(3)>' }],
      },
    };

    const html = renderScreenMockup(malicioso, OPCIONES);

    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/\son\w+\s*=/i);
    expect(html).toContain('&lt;script&gt;');
  });

  test('declara la CSP que bloquea scripts y recursos externos', () => {
    const html = renderScreenMockup(PANTALLA_COMPLETA, OPCIONES);

    expect(html).toContain('Content-Security-Policy');
    expect(html).toContain('default-src');
  });
});

describe('tema', () => {
  // Los colores viven en variables CSS justamente para poder redefinirlos
  // en modo oscuro sin duplicar una sola regla.
  test('define los colores como variables y los redefine para modo oscuro', () => {
    const html = renderScreenMockup(PANTALLA_COMPLETA, OPCIONES);

    expect(html).toContain(':root {');
    expect(html).toContain('--n-surface:');
    expect(html).toContain('@media (prefers-color-scheme: dark)');
    // color-scheme hace que el navegador dibuje controles y scrollbars
    // acordes al tema.
    expect(html).toContain('color-scheme: light dark');
  });

  test('el CSS usa las variables, no valores de color sueltos en las reglas', () => {
    const html = renderScreenMockup(PANTALLA_COMPLETA, OPCIONES);
    const css = html.slice(html.indexOf('<style>'), html.indexOf('</style>'));
    // Fuera del bloque :root y del override oscuro no deberia haber hex.
    const reglas = css.slice(css.indexOf('*, *::before'));

    expect(reglas).toContain('var(--n-text)');
    expect(reglas).not.toMatch(/color:\s*#[0-9a-f]{6}/i);
  });

  test('sigue sin cargar ningun recurso externo', () => {
    expect(renderScreenMockup(PANTALLA_COMPLETA, OPCIONES)).not.toMatch(/https?:\/\//);
  });
});

describe('renderScreenVariants', () => {
  test('devuelve los 4 estados en los 2 viewports', () => {
    const variantes = renderScreenVariants(PANTALLA_COMPLETA, OPCIONES);

    expect(Object.keys(variantes).sort()).toEqual(['desktop', 'mobile']);
    expect(Object.keys(variantes.desktop).sort()).toEqual(['empty', 'error', 'loading', 'normal']);
    expect(variantes.mobile.normal).toContain('width=390');
  });
});

describe('deriveLayout', () => {
  test('respeta lo que declara la pantalla, sin inventar bloques', () => {
    const layout = deriveLayout(PANTALLA_SIN_LAYOUT);

    expect(layout.pageTitle).toBe('Alta de envio');
    expect(layout.blocks.some((block) => block.kind === 'form')).toBe(true);
    // No habia listas: no se inventan.
    expect(layout.blocks.some((block) => block.kind === 'table')).toBe(false);
  });

  test('una pantalla sin elementos utiles cae en un texto con su proposito', () => {
    const layout = deriveLayout({ name: 'Vacia', purpose: 'Un proposito', mainElements: [] });

    expect(layout.blocks).toEqual([{ kind: 'text', title: '', body: 'Un proposito' }]);
  });
});
