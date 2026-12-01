/**
 * Limite de tasa de los endpoints que gastan creditos de IA.
 *
 * Hallazgo de la revision transversal: un usuario con sesion valida podia
 * disparar generaciones sin ningun tope mas alla del timeout, y agotar la
 * cuota del proveedor sin hacer nada que pareciera un ataque.
 *
 * Los tests fuerzan `nodeEnv` distinto de 'test' porque el middleware se
 * desactiva en tests a proposito (si no, los 584 tests de la suite
 * chocarian contra el tope y fallarian por una razon ajena a lo que prueban).
 */
jest.mock('../../src/config/env', () => ({ nodeEnv: 'production' }));

const {
  createRateLimit,
  pruneExpired,
  DEFAULT_MAX,
} = require('../../src/common/middlewares/rate-limit.middleware');

function reqDe(userId) {
  return { user: { id: userId } };
}

function resFalso() {
  const res = {
    statusCode: null,
    body: null,
    headers: {},
    setHeader(name, value) {
      res.headers[name.toLowerCase()] = value;
    },
    status(code) {
      res.statusCode = code;
      return res;
    },
    json(payload) {
      res.body = payload;
      return res;
    },
  };
  return res;
}

/** Corre el middleware n veces y devuelve cuantas pasaron. */
function correr(limit, req, veces) {
  let pasadas = 0;
  let ultimaRes = null;
  for (let i = 0; i < veces; i += 1) {
    const res = resFalso();
    limit(req, res, () => {
      pasadas += 1;
    });
    ultimaRes = res;
  }
  return { pasadas, ultimaRes };
}

describe('createRateLimit', () => {
  test('deja pasar hasta el tope y rechaza la siguiente con 429', () => {
    const limit = createRateLimit({ max: 3, windowMs: 60000 });

    const { pasadas, ultimaRes } = correr(limit, reqDe('u1'), 4);

    expect(pasadas).toBe(3);
    expect(ultimaRes.statusCode).toBe(429);
  });

  test('el mensaje dice cuanto esperar y manda Retry-After', () => {
    const limit = createRateLimit({ max: 1, windowMs: 30000 });
    const req = reqDe('u2');

    limit(req, resFalso(), () => {});
    const res = resFalso();
    limit(req, res, () => {});

    expect(res.statusCode).toBe(429);
    expect(res.body.error).toMatch(/Esperá \d+ segundos/);
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
  });

  // Se cuenta por usuario y no por IP: la IP es mala identidad (un equipo
  // detras de un NAT compartiria el cupo, y en Render la IP que ve la app es
  // la del proxy).
  test('el cupo es por usuario: uno no consume el del otro', () => {
    const limit = createRateLimit({ max: 2, windowMs: 60000 });

    const primero = correr(limit, reqDe('ana'), 3);
    const segundo = correr(limit, reqDe('beto'), 2);

    expect(primero.pasadas).toBe(2);
    expect(segundo.pasadas).toBe(2);
  });

  test('al vencer la ventana el cupo se renueva', () => {
    let ahora = 1000;
    const limit = createRateLimit({ max: 1, windowMs: 5000, now: () => ahora });
    const req = reqDe('u3');

    expect(correr(limit, req, 2).pasadas).toBe(1);

    ahora += 5001;

    expect(correr(limit, req, 1).pasadas).toBe(1);
  });

  test('el tope por defecto es el documentado', () => {
    const limit = createRateLimit({ windowMs: 60000 });

    expect(correr(limit, reqDe('u4'), DEFAULT_MAX + 1).pasadas).toBe(DEFAULT_MAX);
  });

  // Cada endpoint que gasta IA comparte el MISMO limitador a proposito: con
  // un contador por ruta se podria rotar entre etapas y multiplicar el gasto
  // sin pasarse de ningun limite individual.
  test('dos scopes distintos llevan cuentas separadas', () => {
    const uno = createRateLimit({ max: 1, windowMs: 60000, scope: 'a' });
    const otro = createRateLimit({ max: 1, windowMs: 60000, scope: 'b' });
    const req = reqDe('u5');

    expect(correr(uno, req, 1).pasadas).toBe(1);
    expect(correr(otro, req, 1).pasadas).toBe(1);
  });
});

describe('pruneExpired', () => {
  // Sin barrido el Map crece con una entrada por usuario y nunca se vacia:
  // una fuga lenta pero real en un proceso de larga vida.
  test('borra solo las claves cuya ventana ya vencio', () => {
    const buckets = new Map([
      ['vencida', { count: 5, resetAt: 500 }],
      ['vigente', { count: 1, resetAt: 5000 }],
    ]);

    pruneExpired(buckets, 1000);

    expect(buckets.has('vencida')).toBe(false);
    expect(buckets.has('vigente')).toBe(true);
  });
});

describe('desactivacion en tests', () => {
  test('con nodeEnv "test" no limita nada', () => {
    jest.resetModules();
    jest.doMock('../../src/config/env', () => ({ nodeEnv: 'test' }));
    const { createRateLimit: crear } = require('../../src/common/middlewares/rate-limit.middleware');

    const limit = crear({ max: 1, windowMs: 60000 });

    expect(correr(limit, reqDe('u6'), 50).pasadas).toBe(50);
  });
});
