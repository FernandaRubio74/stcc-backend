/**
 * Limitador compartido por TODOS los endpoints que gastan creditos de IA.
 *
 * Se instancia una sola vez a proposito. Si cada etapa tuviera su propio
 * contador, un usuario podria rotar entre etapas (modelo de datos, API,
 * pantallas...) y multiplicar el gasto real por la cantidad de etapas sin
 * pasarse de ningun limite individual. La cuota del proveedor es una sola.
 */
const { createRateLimit } = require('../../common/middlewares/rate-limit.middleware');

const aiRateLimit = createRateLimit({ scope: 'ai' });

module.exports = { aiRateLimit };
