const {
  sanitizeScreensLayout,
  shouldRetryForLayout,
  bestOf,
  sanitizeScreens,
  sanitizeNavigation,
  normalizeElementType,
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

describe('sanitizeScreens', () => {
  it('descarta solo la pantalla invalida y conserva las demas', () => {
    // El caso real que motiva esto: una pantalla con un rol de DOMINIO en
    // visibleToRoles hacia fallar el parse de las 14 y el usuario perdia la
    // generacion entera, despues de esperar ~100 s.
    const mala = { ...pantalla('Agenda del profesional'), visibleToRoles: ['Profesional'] };
    const resultado = sanitizeScreens([pantalla('Turnos del dia'), mala, pantalla('Pacientes')]);

    expect(resultado.screens.map((s) => s.name)).toEqual(['Turnos del dia', 'Pacientes']);
    expect(resultado.discarded).toHaveLength(1);
    expect(resultado.discarded[0].screen).toBe('Agenda del profesional');
  });

  it('descarta una pantalla con mainElements vacio', () => {
    const mala = { ...pantalla('Panel'), mainElements: [] };

    const resultado = sanitizeScreens([pantalla('Turnos'), mala]);

    expect(resultado.screens).toHaveLength(1);
    expect(resultado.discarded[0].issues[0].path).toContain('mainElements');
  });

  it('nombra la pantalla por su posicion cuando el campo invalido es el nombre', () => {
    // Sin esto el aviso diria "pantalla undefined", que no ayuda a nadie.
    const resultado = sanitizeScreens([{ ...pantalla('x'), name: '' }]);

    expect(resultado.discarded[0].screen).toBe('(pantalla 1)');
  });

  it('conserva el layout crudo para que lo valide sanitizeScreensLayout', () => {
    const conLayout = pantalla('Turnos', LAYOUT_VALIDO);

    const resultado = sanitizeScreens([conLayout]);

    expect(resultado.screens[0].layout).toEqual(LAYOUT_VALIDO);
  });

  it('no explota con una entrada que no es array', () => {
    expect(sanitizeScreens(undefined)).toEqual({ screens: [], discarded: [] });
  });
});

describe('sanitizeNavigation', () => {
  it('descarta las aristas mal formadas y conserva las validas', () => {
    const resultado = sanitizeNavigation([
      { from: 'Turnos', to: 'Detalle', label: 'ver' },
      { from: '', to: 'Detalle' },
      { to: 'Detalle' },
    ]);

    expect(resultado.navigation).toEqual([{ from: 'Turnos', to: 'Detalle', label: 'ver' }]);
    expect(resultado.descartadas).toBe(2);
  });
});

describe('shouldRetryForLayout con pantallas descartadas', () => {
  it('reintenta cuando se descarto una pantalla, aunque el maquetado este bien', () => {
    // Una pantalla de menos es un pedazo del mapa que falta, no un detalle
    // cosmetico: vale otra llamada.
    expect(shouldRetryForLayout({ failures: [], withLayout: 5, discarded: [{ screen: 'X' }] })).toBe(true);
  });

  it('no reintenta si no se descarto ninguna y el maquetado salio bien', () => {
    expect(shouldRetryForLayout({ failures: [], withLayout: 5, discarded: [] })).toBe(false);
  });
});

describe('bestOf prioriza pantallas sobre maquetado', () => {
  it('prefiere el intento con mas pantallas aunque traiga menos maquetado', () => {
    const primero = { screens: [1, 2], withLayout: 2, marca: 'primero' };
    const reintento = { screens: [1, 2, 3], withLayout: 0, marca: 'reintento' };

    expect(bestOf(primero, reintento).marca).toBe('reintento');
  });

  it('con la misma cantidad de pantallas desempata por maquetado', () => {
    const primero = { screens: [1, 2], withLayout: 0, marca: 'primero' };
    const reintento = { screens: [1, 2], withLayout: 2, marca: 'reintento' };

    expect(bestOf(primero, reintento).marca).toBe('reintento');
  });
});

describe('normalizeElementType', () => {
  // El prompt tiene dos vocabularios que comparten tres palabras (list,
  // form, text), y el modelo los mezcla: medido contra Vertex el 2026-12-06,
  // en 4 de 6 generaciones aparecio "table" o "detail" en
  // mainElements[].type. Antes eso tiraba abajo el mapa completo.
  it.each([
    ['table', 'list'],
    ['cards', 'list'],
    ['stats', 'text'],
    ['detail', 'text'],
    ['tabs', 'nav'],
  ])('traduce el kind de bloque %s al tipo de elemento %s', (kind, esperado) => {
    expect(normalizeElementType(kind)).toBe(esperado);
  });

  it.each(['list', 'form', 'field', 'button', 'text', 'image', 'nav'])('deja intacto el tipo valido %s', (tipo) => {
    expect(normalizeElementType(tipo)).toBe(tipo);
  });

  it('deja pasar un valor desconocido para que lo rechace el schema', () => {
    // Traducir a ciegas esconderia un desajuste nuevo entre prompt y schema.
    expect(normalizeElementType('inventado')).toBe('inventado');
  });
});

describe('sanitizeScreens traduce en vez de descartar', () => {
  it('recupera la pantalla cuyo unico problema es un kind de bloque en mainElements', () => {
    const conTabla = {
      ...pantalla('Turnos del dia'),
      mainElements: [
        { type: 'table', label: 'Turnos de hoy', dataField: 'Turno.hora', endpointRef: 'GET /turnos' },
        { type: 'detail', label: 'Datos del paciente' },
      ],
    };

    const resultado = sanitizeScreens([conTabla]);

    expect(resultado.discarded).toEqual([]);
    expect(resultado.screens[0].mainElements.map((e) => e.type)).toEqual(['list', 'text']);
  });

  it('conserva dataField y endpointRef al traducir, que es lo que validan las etapas siguientes', () => {
    const conTabla = {
      ...pantalla('Pagos'),
      mainElements: [{ type: 'table', label: 'Pagos', dataField: 'Pago.importe', endpointRef: 'GET /pagos' }],
    };

    const [elemento] = sanitizeScreens([conTabla]).screens[0].mainElements;

    expect(elemento.dataField).toBe('Pago.importe');
    expect(elemento.endpointRef).toBe('GET /pagos');
  });

  it('sigue descartando la pantalla cuando el problema no es traducible', () => {
    // visibleToRoles define permisos: ahi inventar un valor seria mentir.
    const mala = { ...pantalla('Agenda'), visibleToRoles: ['Profesional'] };

    expect(sanitizeScreens([mala]).discarded).toHaveLength(1);
  });
});
