/**
 * Cabeceras de seguridad de las respuestas de la API.
 *
 * Por que a mano y no con helmet: helmet trae ~15 cabeceras pensadas para
 * una app que sirve HTML, y esta API devuelve JSON (con una sola excepcion,
 * el HTML de las maquetas, que define su propia CSP mas estricta). De ese
 * conjunto, la mayoria no aplica o ya esta cubierta, asi que agregar la
 * dependencia por cuatro cabeceras no se justifica. Lo que si importa es que
 * esten estas, y que esten documentadas.
 *
 * Lo que NO se pone, a proposito:
 *
 * - `Content-Security-Policy` global: una CSP para respuestas JSON no hace
 *   nada. El unico endpoint que devuelve HTML (las maquetas) ya manda su
 *   propia CSP, mas restrictiva que cualquier default razonable.
 * - `Strict-Transport-Security`: la termina el proxy de la plataforma
 *   (Render), que es quien habla TLS. Emitirla desde la app en desarrollo
 *   sobre http://localhost puede dejar el dominio clavado en HTTPS en el
 *   navegador del equipo, que es un dolor de cabeza evitable.
 */

/**
 * `X-Frame-Options: DENY` protege la API de clickjacking, no la app. Es
 * barato y correcto: no hay ninguna respuesta de esta API que tenga sentido
 * dentro de un iframe.
 */
const HEADERS = {
  // Evita que el navegador adivine el tipo de contenido y, por ejemplo,
  // interprete como HTML un JSON con texto controlado por el usuario.
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  // Que no se filtre la URL completa de la API (con ids de proyecto) al
  // navegar a un sitio externo.
  'Referrer-Policy': 'no-referrer',
  // La API no necesita camara, microfono ni geolocalizacion.
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};

function securityHeaders(req, res, next) {
  Object.entries(HEADERS).forEach(([name, value]) => res.setHeader(name, value));

  // Express anuncia "X-Powered-By: Express" por defecto: es informacion
  // gratuita para quien busca vulnerabilidades conocidas del stack.
  res.removeHeader('X-Powered-By');

  return next();
}

module.exports = { securityHeaders, HEADERS };
