/**
 * Cabeceras de seguridad de la API.
 *
 * Hallazgo de la revision transversal: la API no mandaba ninguna. Se
 * implementaron a mano en vez de con helmet porque de las ~15 cabeceras de
 * helmet la mayoria apunta a una app que sirve HTML, y esta API devuelve
 * JSON; agregar la dependencia por cuatro cabeceras no se justificaba.
 */
const { securityHeaders, HEADERS } = require('../../src/common/middlewares/security-headers.middleware');

function resFalso() {
  const res = {
    headers: {},
    removed: [],
    setHeader(name, value) {
      res.headers[name] = value;
    },
    removeHeader(name) {
      res.removed.push(name);
      delete res.headers[name];
    },
  };
  return res;
}

describe('securityHeaders', () => {
  test('manda nosniff, DENY, no-referrer y Permissions-Policy', () => {
    const res = resFalso();

    securityHeaders({}, res, () => {});

    expect(res.headers['X-Content-Type-Options']).toBe('nosniff');
    expect(res.headers['X-Frame-Options']).toBe('DENY');
    expect(res.headers['Referrer-Policy']).toBe('no-referrer');
    expect(res.headers['Permissions-Policy']).toContain('camera=()');
  });

  // X-Powered-By: Express es informacion gratuita para quien busca
  // vulnerabilidades conocidas del stack.
  test('saca X-Powered-By', () => {
    const res = resFalso();

    securityHeaders({}, res, () => {});

    expect(res.removed).toContain('X-Powered-By');
  });

  test('sigue la cadena de middlewares', () => {
    const next = jest.fn();

    securityHeaders({}, resFalso(), next);

    expect(next).toHaveBeenCalledTimes(1);
  });

  /**
   * No se emite CSP global (no hace nada en una respuesta JSON; el unico
   * endpoint que devuelve HTML declara la suya, mas estricta) ni HSTS (la
   * termina el proxy de la plataforma, y emitirla sobre http://localhost en
   * desarrollo deja el dominio clavado en HTTPS en el navegador del equipo).
   */
  test('no emite CSP global ni HSTS', () => {
    expect(Object.keys(HEADERS)).not.toContain('Content-Security-Policy');
    expect(Object.keys(HEADERS)).not.toContain('Strict-Transport-Security');
  });
});
