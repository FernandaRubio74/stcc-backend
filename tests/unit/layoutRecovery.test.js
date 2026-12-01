const {
  sanitizeScreensLayout,
  shouldRetryForLayout,
  bestOf,
} = require('../../src/modules/screens/layoutRecovery');

const LAYOUT_VALIDO = {
  pageTitle: 'Envios del dia',
  navSection: 'Operacion',
  blocks: [{ kind: 'text', body: 'Resumen de los envios asignados hoy.' }],
};

function pantalla(name, layout) {
  return {
    name,
    purpose: `Proposito de ${name}`,
    mainElements: [{ type: 'text', label: 'Titulo' }],
    visibleToRoles: ['owner'],
    ...(layout === undefined ? {} : { layout }),
  };
}

describe('sanitizeScreensLayout', () => {
  it('conserva el maquetado valido y le aplica los defaults del schema', () => {
    const { screens, failures, withLayout } = sanitizeScreensLayout([pantalla('Envios', LAYOUT_VALIDO)]);

    expect(failures).toEqual([]);
    expect(withLayout).toBe(1);
    expect(screens[0].layout.pageTitle).toBe('Envios del dia');
    // Defaults de zod: el renderizador cuenta con que existan.
    expect(screens[0].layout.subtitle).toBe('');
    expect(screens[0].layout.states.loadingLabel).toBe('Cargando…');
    expect(screens[0].layout.breadcrumbs).toEqual([]);
  });

  it('normaliza a null la pantalla sin maquetado, sin contarla como falla', () => {
    const { screens, failures, withLayout } = sanitizeScreensLayout([pantalla('Vieja')]);

    expect(screens[0].layout).toBeNull();
    expect(failures).toEqual([]);
    expect(withLayout).toBe(0);
  });

  /**
   * El punto central de este modulo: una pantalla con maquetado roto no
   * puede arrastrar al resto. Antes, validar `layout` junto con la pantalla
   * hacia que un error asi tirara abajo el parse de toda la respuesta y se
   * perdiera el mapa completo.
   */
  it('descarta solo el maquetado invalido y deja intactas las demas pantallas', () => {
    const { screens, failures, withLayout } = sanitizeScreensLayout([
      pantalla('Buena', LAYOUT_VALIDO),
      pantalla('Rota', { pageTitle: 'Sin bloques', navSection: 'X', blocks: [] }),
      pantalla('Otra', LAYOUT_VALIDO),
    ]);

    expect(withLayout).toBe(2);
    expect(screens[0].layout).not.toBeNull();
    expect(screens[1].layout).toBeNull();
    expect(screens[2].layout).not.toBeNull();

    // La pantalla en si sobrevive completa: nombre, elementos y roles.
    expect(screens[1].name).toBe('Rota');
    expect(screens[1].mainElements).toHaveLength(1);
    expect(screens[1].visibleToRoles).toEqual(['owner']);

    expect(failures).toHaveLength(1);
    expect(failures[0].screen).toBe('Rota');
  });

  it('informa que campo del maquetado fallo, para poder diagnosticarlo', () => {
    const { failures } = sanitizeScreensLayout([
      pantalla('Rota', { navSection: 'X', blocks: [{ kind: 'text', body: 'ok' }] }),
    ]);

    expect(failures[0].issues.some((issue) => issue.path.includes('pageTitle'))).toBe(true);
  });

  it('rechaza un kind de bloque que no esta en el catalogo', () => {
    const { screens, failures } = sanitizeScreensLayout([
      pantalla('Inventada', { pageTitle: 'T', navSection: 'X', blocks: [{ kind: 'carrusel-3d' }] }),
    ]);

    expect(screens[0].layout).toBeNull();
    expect(failures).toHaveLength(1);
  });

  it('con la lista vacia no explota', () => {
    expect(sanitizeScreensLayout([])).toEqual({ screens: [], failures: [], withLayout: 0 });
    expect(sanitizeScreensLayout(undefined).screens).toEqual([]);
  });
});

describe('shouldRetryForLayout', () => {
  // Se reintenta solo cuando NINGUNA pantalla trajo maquetado valido: eso
  // sugiere que el modelo no entendio el formato. Si algunas si lo trajeron,
  // otra llamada completa no se justifica para casos aislados que
  // deriveLayout ya cubre.
  it('reintenta si fallaron todas', () => {
    expect(shouldRetryForLayout({ failures: [{ screen: 'A' }, { screen: 'B' }], withLayout: 0 })).toBe(true);
  });

  it('no reintenta si al menos una salio bien', () => {
    expect(shouldRetryForLayout({ failures: [{ screen: 'A' }], withLayout: 2 })).toBe(false);
  });

  it('no reintenta si no hubo fallas', () => {
    expect(shouldRetryForLayout({ failures: [], withLayout: 3 })).toBe(false);
    // Ni cuando ninguna pantalla trae maquetado porque es una version vieja.
    expect(shouldRetryForLayout({ failures: [], withLayout: 0 })).toBe(false);
  });
});

describe('bestOf', () => {
  it('se queda con el intento que logro mas maquetado', () => {
    const primero = { withLayout: 1, marca: 'primero' };
    const reintento = { withLayout: 3, marca: 'reintento' };

    expect(bestOf(primero, reintento).marca).toBe('reintento');
  });

  // Un reintento peor no puede empeorar el resultado.
  it('mantiene el primero si el reintento salio peor o igual', () => {
    expect(bestOf({ withLayout: 3, marca: 'primero' }, { withLayout: 1, marca: 'reintento' }).marca).toBe('primero');
    expect(bestOf({ withLayout: 2, marca: 'primero' }, { withLayout: 2, marca: 'reintento' }).marca).toBe('primero');
  });
});
