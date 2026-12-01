/**
 * Hallazgo B-04 de la revision transversal: zod no recorta espacios, asi que
 * `.email()` rechazaba "  a@b.com " como invalido y `.min(1)` dejaba pasar
 * un valor de solo espacios.
 *
 * El caso de la contrasena es el que importa distinguir: ahi NO se recorta,
 * y eso tambien se fija con un test para que nadie lo "arregle" despues.
 */
const { registerSchema, loginSchema } = require('../../src/common/dto/auth.dto');
const { inviteMemberSchema } = require('../../src/common/dto/members.dto');
const { sendInvitationSchema } = require('../../src/common/dto/invitations.dto');
const { createProjectSchema } = require('../../src/common/dto/projects.dto');
const { postDefinitionMessageSchema } = require('../../src/common/dto/definition.dto');

describe('emails con espacios alrededor', () => {
  test.each([
    ['registro', registerSchema, { email: '  Ana@Ideator.com  ', password: 'password123', fullName: 'Ana' }],
    ['login', loginSchema, { email: '  Ana@Ideator.com  ', password: 'x' }],
    ['invitar miembro', inviteMemberSchema, { email: '  Ana@Ideator.com  ' }],
    ['enviar invitacion', sendInvitationSchema, { email: '  Ana@Ideator.com  ' }],
  ])('%s acepta el email y lo recorta', (_nombre, schema, entrada) => {
    const result = schema.safeParse(entrada);

    expect(result.success).toBe(true);
    // Recortado pero NO pasado a minusculas: eso lo hace el servicio.
    expect(result.data.email).toBe('Ana@Ideator.com');
  });
});

describe('textos que eran solo espacios', () => {
  test('el nombre de proyecto "   " se rechaza en vez de guardarse vacio', () => {
    expect(createProjectSchema.safeParse({ name: '   ' }).success).toBe(false);
  });

  test('un mensaje del wizard con solo espacios se rechaza', () => {
    expect(postDefinitionMessageSchema.safeParse({ content: '   ' }).success).toBe(false);
  });

  test('un nombre valido con espacios alrededor se acepta recortado', () => {
    const result = createProjectSchema.safeParse({ name: '  Courier Urbano  ' });

    expect(result.success).toBe(true);
    expect(result.data.name).toBe('Courier Urbano');
  });
});

/**
 * La contrasena NO se recorta: un espacio al principio o al final es parte
 * de la credencial que la persona eligio. Recortarla la cambiaria en
 * silencio, y recortarla en el registro pero no en el login (o al reves)
 * dejaria esa cuenta inaccesible.
 */
describe('la contrasena se deja intacta', () => {
  test('conserva los espacios al registrarse', () => {
    const result = registerSchema.safeParse({
      email: 'a@b.com',
      password: '  clave con espacios  ',
      fullName: 'Ana',
    });

    expect(result.success).toBe(true);
    expect(result.data.password).toBe('  clave con espacios  ');
  });

  test('conserva los espacios al iniciar sesion', () => {
    const result = loginSchema.safeParse({ email: 'a@b.com', password: '  clave  ' });

    expect(result.data.password).toBe('  clave  ');
  });
});
