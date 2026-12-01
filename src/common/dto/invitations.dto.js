const { z } = require('zod');
const { PROJECT_ROLES } = require('./members.dto');

const sendInvitationSchema = z.object({
  // .trim() ANTES de .email(): zod no recorta, asi que "  a@b.com " seria
  // rechazado como invalido en vez de aceptado. El servicio normaliza
  // ademas a minusculas.
  email: z.string().trim().email('Email invalido'),
  role: z.enum(PROJECT_ROLES).default('viewer'),
});

module.exports = { sendInvitationSchema };
