/**
 * Notificacion de invitaciones.
 *
 * El repo NO tiene servicio de correo, y no se inventa uno: montar SMTP de
 * verdad (credenciales, dominio verificado, reintentos, rebotes) es un
 * proyecto en si mismo, y una implementacion a medias daria la falsa
 * sensacion de que el correo llega cuando no.
 *
 * Decision de producto que esto refleja: la experiencia principal vive
 * DENTRO de la app. El invitado ve sus invitaciones pendientes en su portal
 * y decide ahi. El correo es un atajo opcional, no el camino critico - asi
 * que el flujo funciona completo sin ningun proveedor configurado.
 *
 * Esta interfaz existe para que conectar un proveedor despues sea cambiar
 * una implementacion, sin tocar el servicio de invitaciones.
 *
 * Como conectar un proveedor SMTP:
 *
 * 1. Agregar la dependencia (ej. nodemailer) y las variables de entorno
 *    SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD, MAIL_FROM a
 *    .env.example (el test env-example.test.js exige que esten
 *    documentadas).
 * 2. Escribir un modulo que exporte `notifyInvitation(payload)` con la misma
 *    firma que `consoleNotifier` y que devuelva una promesa.
 * 3. Inyectarlo donde se usa el servicio, o cambiar `defaultNotifier` aca.
 *
 * El `payload` ya trae el enlace de aceptacion armado, que es lo unico que
 * el correo necesita ademas del destinatario.
 */
const { logger } = require('../../common/utils/logger');

/**
 * @typedef {object} InvitationNotification
 * @property {string} email destinatario
 * @property {string} projectName
 * @property {string} inviterName quien invita
 * @property {string} role rol ofrecido
 * @property {string} acceptUrl enlace directo a la invitacion en el frontend
 * @property {Date} expiresAt
 */

/**
 * Implementacion por defecto: deja constancia en el log del servidor.
 *
 * El enlace SI se loguea, a proposito: es la unica forma de probar el flujo
 * del correo en desarrollo. No es un secreto de los que el logger redacta
 * por nombre de clave, pero conviene saber que quien lee los logs del
 * servidor puede usar ese enlace - en produccion con un proveedor real
 * conectado, esta implementacion no deberia estar activa.
 */
async function consoleNotifier(notification) {
  logger.info('invitation_notification', {
    email: notification.email,
    projectName: notification.projectName,
    role: notification.role,
    acceptUrl: notification.acceptUrl,
    expiresAt: notification.expiresAt?.toISOString?.() ?? null,
    nota: 'sin proveedor de correo configurado: la invitacion se ve en el portal del invitado',
  });
}

module.exports = { consoleNotifier, defaultNotifier: consoleNotifier };
