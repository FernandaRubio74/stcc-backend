/**
 * Limite de tasa para los endpoints que gastan creditos de IA.
 *
 * El problema concreto: cada llamada a generar o ajustar una etapa consume
 * cuota del proveedor y tarda decenas de segundos. Un usuario con sesion
 * valida podia dispararlas sin ningun tope mas alla del timeout, y agotar la
 * cuota del proyecto entero - propia o ajena - sin hacer nada que pareciera
 * un ataque. Era el pendiente mas concreto de la lista de "antes de llamarlo
 * produccion".
 *
 * Implementacion en memoria, sin dependencias. Eso trae una limitacion que
 * conviene tener clara, no esconder:
 *
 *   El contador vive en el proceso. Con VARIAS INSTANCIAS, cada una lleva su
 *   propia cuenta, asi que el limite efectivo se multiplica por la cantidad
 *   de instancias. Hoy el backend corre en una sola (plan gratuito de
 *   Render), asi que el limite se cumple; si alguna vez se escala
 *   horizontalmente, esto hay que mover a un almacen compartido (Redis) o a
 *   una libreria que lo soporte.
 *
 * Tampoco pretende frenar un ataque distribuido: para eso hace falta algo
 * delante de la app. Lo que si evita es el caso real y cotidiano - el doble
 * clic, el script de prueba, el bucle accidental.
 */
const env = require('../../config/env');

/**
 * A partir de cuantas claves conviene barrer las vencidas. Sin barrido el
 * Map crece con una entrada por usuario y nunca se vacia: una fuga lenta
 * pero real en un proceso de larga vida.
 */
const PRUNE_THRESHOLD = 500;

/** Ventana y tope por defecto, ajustables por variable de entorno. */
const DEFAULT_WINDOW_MS = 60 * 1000;
const DEFAULT_MAX = 10;

/**
 * Clave del contador: usuario + grupo de rutas.
 *
 * Se cuenta por USUARIO y no por IP a proposito. Estos endpoints exigen
 * sesion, y la IP es mala identidad: todo un equipo detras de un NAT
 * compartiria el cupo, y en Render la IP que ve la app es la del proxy.
 */
function keyFor(req, scope) {
  return `${scope}:${req.user?.id ?? 'anonimo'}`;
}

/**
 * @param {{windowMs?: number, max?: number, scope?: string, now?: () => number}} options
 */
function createRateLimit(options = {}) {
  const windowMs = options.windowMs ?? (Number(process.env.AI_RATE_LIMIT_WINDOW_MS) || DEFAULT_WINDOW_MS);
  const max = options.max ?? (Number(process.env.AI_RATE_LIMIT_MAX) || DEFAULT_MAX);
  const scope = options.scope ?? 'ai';
  const now = options.now ?? (() => Date.now());

  /** @type {Map<string, {count: number, resetAt: number}>} */
  const buckets = new Map();

  return function rateLimit(req, res, next) {
    // En tests queda desactivado: 584 tests que hacen requests reales
    // chocarian contra el tope y fallarian por una razon que no es la que
    // cada uno prueba.
    if (env.nodeEnv === 'test') return next();

    const key = keyFor(req, scope);
    const ahora = now();

    // Limpieza oportunista, en vez de un setInterval: un intervalo
    // mantendria el proceso vivo y haria que Jest no termine. Se corre solo
    // cuando el Map crecio, asi que no cuesta nada en el caso normal.
    if (buckets.size > PRUNE_THRESHOLD) pruneExpired(buckets, ahora);

    const bucket = buckets.get(key);

    if (!bucket || bucket.resetAt <= ahora) {
      buckets.set(key, { count: 1, resetAt: ahora + windowMs });
      return next();
    }

    bucket.count += 1;

    if (bucket.count > max) {
      const retryAfter = Math.ceil((bucket.resetAt - ahora) / 1000);
      res.setHeader('Retry-After', String(retryAfter));
      return res.status(429).json({
        error: `Demasiadas generaciones seguidas. Esperá ${retryAfter} segundos e intentá de nuevo.`,
      });
    }

    return next();
  };
}

/** Borra las claves cuya ventana ya vencio. La llama el middleware. */
function pruneExpired(buckets, now = Date.now()) {
  buckets.forEach((bucket, key) => {
    if (bucket.resetAt <= now) buckets.delete(key);
  });
  return buckets;
}

module.exports = { createRateLimit, pruneExpired, DEFAULT_WINDOW_MS, DEFAULT_MAX, PRUNE_THRESHOLD };
