# Revision transversal del proyecto (frontend + backend)

Auditoria completa del flujo de Ideator, con hallazgos, severidad, ubicacion
y correccion aplicada o justificacion de por que queda pendiente.

Fecha: 2026-11-30. Alcance: los dos repos (`stcc-backend`, `stcc-frontend`),
no solo lo tocado en los bloques anteriores.

> Nota sobre el nombre: ya existia `docs/revision-transversal.md`, que es una
> auditoria anterior y mas acotada (el motor de consistencia y los cuatro
> sintomas de validacion prematura). Se renombro a
> [`docs/revision-motor-consistencia.md`](./revision-motor-consistencia.md),
> que describe mejor su contenido, porque en Windows los dos nombres son el
> mismo archivo y habrian colisionado.

## Resumen

| Severidad | Hallazgos | Corregidos | Pendientes |
|---|---|---|---|
| Alta | 3 | 3 | 0 |
| Media | 5 | 5 | 0 |
| Baja | 4 | 4 | 0 |
| Decisiones documentadas (sin cambio) | 4 | — | — |

Estado de la verificacion automatica al cierre:

| | |
|---|---|
| Backend | 630 tests, 69 suites, lint sin errores |
| Frontend | 224 tests, 34 suites, lint y `tsc --noEmit` sin errores, build OK |
| Cobertura backend | 94.06% sentencias, 77.39% ramas, 96.23% funciones, 94.84% lineas |

---

## 1. Hallazgos de severidad alta

### A-01 - El cifrado en reposo no descifraba relaciones anidadas

**Donde:** `src/database/fieldEncryption.js`, funcion `withFieldEncryption`.

**Que pasaba:** la extension de Prisma descifraba solo cuando el modelo de
**primer nivel** de la consulta estaba en `FIELD_CONFIG`. Un select anidado
devolvia el sobre JSON cifrado tal cual:

```js
// Devolvia project.name como '{"__enc":1,"k":"hf1wfjtk0pL/...","iv":...}'
prisma.projectInvitation.findUnique({
  where: { id },
  select: { project: { select: { name: true } } },
});
```

**Por que importa:** no era un bug vivo - se verifico que ningun codigo
existente hacia lecturas anidadas de modelos cifrados. Pero el sintoma es de
los peores para diagnosticar: un campo que "a veces" viene cifrado segun
desde donde se lo consulte. Aparecio justamente al escribir las
invitaciones, que necesitaban ese select.

**Correccion:** el descifrado ahora recorre tambien las relaciones. El
recorrido va guiado por el **sobre** y no por el modelo, porque la extension
de Prisma no expone a que modelo corresponde cada relacion y el sobre es
autodescriptivo (`__enc`). No se recorren los campos que ya figuran en
`FIELD_CONFIG`: esos ya los descifro `decryptRecord`, y volver a entrar
significaria recorrer datos del usuario intentando interpretar cada string
como un sobre - costoso y propenso a reinterpretaciones.

**Tests:** `tests/unit/fieldEncryption.nested.test.js` (5), incluido uno que
comprueba que los campos que NO son sobres vuelven intactos.

### A-02 - Sin limite de tasa en los endpoints que gastan IA

**Donde:** las 12 rutas de generacion y ajuste de las 6 etapas.

**Que pasaba:** un usuario con sesion valida podia disparar generaciones sin
ningun tope mas alla del timeout, y agotar la cuota del proveedor sin hacer
nada que pareciera un ataque. Era el pendiente mas concreto de la lista de
"antes de llamarlo produccion" de `docs/DESPLIEGUE.md`.

**Correccion:** `src/common/middlewares/rate-limit.middleware.js`, en memoria
y sin dependencias nuevas. Decisiones:

- **Por usuario y no por IP.** Estos endpoints exigen sesion, y la IP es mala
  identidad: un equipo detras de un NAT compartiria el cupo, y en Render la
  IP que ve la app es la del proxy.
- **Un unico limitador compartido** por las 6 etapas
  (`src/modules/ai/aiRateLimit.js`). Con un contador por ruta se podria rotar
  entre etapas y multiplicar el gasto real sin pasarse de ningun limite
  individual. La cuota del proveedor es una sola.
- **Despues de `requireRole`.** Una request rechazada por rol nunca llega a
  la IA, asi que contarla seria un falso positivo.
- **Barrido oportunista** de claves vencidas: sin eso el `Map` crece con una
  entrada por usuario y nunca se vacia. Se barre cuando el `Map` supera un
  umbral, en vez de con un `setInterval` que mantendria el proceso vivo y
  haria que Jest no termine.
- **Desactivado en tests**, porque 605 tests que hacen requests reales
  chocarian contra el tope y fallarian por una razon ajena a lo que prueban.

**Limitacion documentada, no escondida:** el contador vive en el proceso. Con
**varias instancias** cada una lleva su cuenta, asi que el limite efectivo se
multiplica. Hoy el backend corre en una sola instancia (plan gratuito de
Render). Si se escala horizontalmente, esto hay que mover a un almacen
compartido. Tampoco frena un ataque distribuido: para eso hace falta algo
delante de la app.

**Tests:** `tests/unit/rate-limit.middleware.test.js` (8).

### A-03 - `POST /members` daba acceso sin consentimiento

**Donde:** `src/modules/projects/members.service.js`.

Corregido en el bloque 3. Se documenta aca porque es un hallazgo de
seguridad del flujo, no una funcionalidad nueva: `inviteMember` creaba el
`ProjectMember` directo, asi que un owner metia a cualquiera en su proyecto
sin que esa persona aceptara nada. Ver el commit de invitaciones y
`tests/functional/invitations.routes.test.js` (30).

---

## 2. Hallazgos de severidad media

### M-01 - La API no mandaba ninguna cabecera de seguridad

**Donde:** `src/app.js`.

**Correccion:** `src/common/middlewares/security-headers.middleware.js` con
`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`,
`Referrer-Policy: no-referrer` y `Permissions-Policy`, y se saca
`X-Powered-By` (informacion gratuita para quien busca vulnerabilidades
conocidas del stack).

**Por que a mano y no con helmet:** de las ~15 cabeceras de helmet la mayoria
apunta a una app que sirve HTML, y esta API devuelve JSON. Agregar la
dependencia por cuatro cabeceras no se justificaba, y el enunciado pedia
consultar antes de sumar librerias.

**Lo que NO se puso, a proposito:**

- **CSP global:** no hace nada en una respuesta JSON. El unico endpoint que
  devuelve HTML (las maquetas) declara su propia CSP, mas estricta que
  cualquier default razonable.
- **HSTS:** la termina el proxy de la plataforma, que es quien habla TLS.
  Emitirla desde la app sobre `http://localhost` en desarrollo puede dejar el
  dominio clavado en HTTPS en el navegador del equipo.

### M-02 - `stage-outdated` no cubria arquitectura ni plan de pruebas

**Donde:** `src/modules/consistency/consistency.service.js`,
`findStaleStages`.

**Que pasaba:** la cadena de dependencia era modelo -> API -> pantallas. La
arquitectura y el plan de pruebas tambien se derivan de las etapas anteriores
(la arquitectura del modelo y la API, el plan de pruebas de las pantallas y
la API), pero al re-aprobar una etapa previa **nunca avisaban nada**.

**Correccion:** se agregan las dos a la cadena. La arquitectura usa
`selectedAt`, que cumple el mismo rol que `approvedAt` (es el momento en que
quedo fijada).

**Tests:** 3 nuevos en `tests/unit/consistency.service.test.js`.

### M-03 - Las fallas de IA no dejaban rastro

**Donde:** los 8 puntos donde una etapa llama a la IA.

Corregido antes de esta revision (PR #42, `src/modules/ai/aiFailure.js`). Se
documenta porque explica un sintoma que costo tiempo real de diagnostico: la
app decia "El asistente de IA no esta disponible" y en los logs del servidor
no quedaba mas que un 500 pelado, con las tres causas posibles
(`AiTimeoutError`, `AiProviderError`, `AiResponseValidationError`)
indistinguibles entre si.

### M-04 - `statesSchema` no aplicaba sus propios defaults

**Donde:** `src/modules/screens/mockup/layout.schema.js` y
`src/modules/screens/mockup/renderer.js`.

**Que pasaba:** con `.optional().default({})`, un layout sin `states` recibia
`{}` **sin pasar por los defaults de los campos de adentro**. El renderizador
hace `esc(states.loadingLabel)` sin respaldo, y `esc(undefined)` devuelve
cadena vacia: el estado de carga se dibujaba **sin ningun texto**, igual el
titulo del estado vacio y el de error. Era el caso mas probable, porque es
justo el que se da cuando la IA omite `states`.

**Segundo caso, distinto:** un layout leido de la base **nunca vuelve a pasar
por zod** - se guarda como JSON y se lee tal cual - asi que corregir el
schema no alcanzaba. El renderizador ahora rellena el mismo lo que da por
sentado, que es lo que mantiene vivas las versiones ya guardadas. Validar con
zod en cada lectura seria mas caro y, peor, haria fallar el render de un
layout viejo imperfecto en vez de mostrarlo.

### M-05 - Un error de maquetado perdia el mapa entero

**Donde:** `src/modules/screens/screens.service.js` y
`src/modules/screens/layoutRecovery.js`.

Corregido en el bloque 2. `layout` es la parte mas grande y compleja de la
respuesta de la IA, y validarlo junto con el resto hacia que un error en
**una** pantalla tirara abajo el parse de toda la respuesta: el usuario
perdia el mapa completo - pantallas, navegacion y referencias - por un
detalle cosmetico.

---

## 3. Hallazgos de severidad baja

### B-01 - Archivo que no pertenece al repo

`UserschrisAppDataLocalTempclauded8e3018547db9e67instr3.json` estaba
**commiteado en `develop`**, no solo presente en disco: la salida de una
herramienta que corrio con una ruta mal armada. Se saco del repo y se agrego
al `.gitignore` el patron que lo hubiera evitado.

### B-02 - `.gitignore` con un patron peligroso

El frontend tenia `.env*`, que tambien ignoraria **`.env.example`** - que si
va versionado, y el backend tiene un test (`env-example.test.js`) que falla
si el codigo lee una variable que no este documentada ahi. Se reemplazo por
`.env.local` y `.env.*.local`.

### B-03 - Codigo muerto en el maquetado

`renderScreenVariants` no lo usaba nadie ni estaba testeado. En vez de
borrarlo se le dio uso en el zip, que ahora incluye los 4 estados por
viewport (el normal en la raiz de su carpeta y los otros tres en `estados/`,
para no llenar de ruido el nivel principal).

Siguen exportados sin uso externo `layoutOf`, `withDefaults`, `pickAccent` y
`stableHash`. Son internos de su modulo y razonables como superficie de
prueba; no se tocan.

### B-04 - Los DTOs no recortaban espacios

`zod` no recorta, y eso daba dos sintomas distintos:

- `.email()` rechazaba `"  a@b.com "` como **invalido**. Pasaba en registro,
  login, invitar miembro y enviar invitacion.
- `.min(1)` dejaba pasar un valor de **solo espacios**, asi que se podia
  crear un proyecto llamado `"   "` o mandar un mensaje vacio al wizard.

**Correccion:** `.trim()` antes de validar en los 5 DTOs afectados
(`auth`, `members`, `invitations`, `projects`, `definition`, `architecture`).

**Excepcion deliberada: la contrasena NO se recorta.** Un espacio al
principio o al final es parte de la credencial que la persona eligio;
recortarla la cambiaria en silencio, y hacerlo en el registro pero no en el
login (o al reves) dejaria esa cuenta inaccesible. Hay un test que fija ese
comportamiento para que nadie lo "arregle" despues.

**Tests:** `tests/unit/dto-trim.test.js` (9).

---

## 4. Decisiones documentadas, sin cambio de codigo

### D-01 - El AAD de GCM no incluye el header del JWE

**Donde:** `src/modules/auth/jwe.service.js`, `src/modules/crypto/hybridCipher.js`.

En un JWE segun RFC 7516, el AAD del cifrado autenticado es el header
protegido. Aca no se usa AAD, asi que el header **no esta autenticado**.

**Por que hoy no es explotable:** `decryptPayload` **ignora el header por
completo** - destructura los 5 segmentos y saltea el primero:

```js
const [, encodedKey, encodedIv, encodedCiphertext, encodedTag] = parts;
```

No hay agilidad de algoritmo: el codigo siempre descifra con RSA-OAEP-256 +
A256GCM, sin consultar lo que diga el header. Alterarlo no cambia nada, asi
que no hay ataque de confusion de algoritmo disponible. Agregar el AAD es
correctitud y apego al estandar, no el cierre de un agujero.

**Por que no se hizo ahora:** agregarlo invalida **todos los tokens
vigentes** (dejan de descifrar), o sea que desloguea a todo el mundo.

**Cuando conviene hacerlo:** en la proxima rotacion de las claves RSA. Rotar
las claves ya invalida todos los tokens, asi que es el momento gratuito para
sumar el AAD sin un deslogueo extra. **Esa rotacion esta pendiente ahora
mismo** por otra razon (las claves de produccion quedaron expuestas), asi que
los dos cambios deberian ir juntos.

### D-02 - El token de sesion vive en `localStorage`

**Donde:** `stcc-frontend/src/store/AuthContext.tsx`.

El riesgo real: cualquier XSS en la app puede leer el token. Una cookie
`HttpOnly` lo evitaria, pero exige CSRF, dominio compartido o `SameSite=None`
con CORS con credenciales, y cambia el flujo de SSO (que hoy entrega la
sesion por querystring en el redirect).

Se documenta el canje en vez de hacerlo: es un cambio de arquitectura de
autenticacion, no un ajuste. Mitigacion parcial ya presente: el payload esta
**cifrado** (JWE, no un JWT firmado), asi que un atacante que roba el token
puede usarlo pero no leer su contenido, y el logout lo revoca por `jti`.

Ojo con un detalle que conviene saber: el objeto `user` (id, email, nombre) se
guarda **en claro al lado del token**, porque el frontend lo necesita para
mostrar el nombre sin pedirle nada al backend. Es decir, el email del usuario
**si** es visible en DevTools - pero no se obtiene del token.

### D-03 - Sin indice unico parcial para invitaciones pendientes

Prisma no soporta indices parciales en el schema, y agregarlo como SQL crudo
hace que `prisma migrate dev` lo reporte como **drift** y pida resetear la
base: un costo diario para el equipo. Se eligio la regla de servicio dentro
de la misma transaccion del alta.

**Pendiente conocido:** dos envios exactamente simultaneos podrian crear dos
`PENDING`. El peor efecto es que el invitado vea la invitacion repetida.

### D-04 - La definicion no participa de `stage-outdated`

`ProjectDefinition` no tiene ninguna fecha de aprobacion ni de seleccion. Lo
unico disponible seria `updatedAt`, que cambia **con cada mensaje del
wizard**: usarlo marcaria todas las etapas posteriores como desactualizadas
despues de cualquier charla, incluso una que no cambio nada.

Marcarla requeriria agregarle un momento de aprobacion explicito, que es un
cambio de modelo y de flujo, no de este chequeo.

---

## 5. Verificado sin hallazgos

| Que se verifico | Como | Resultado |
|---|---|---|
| Cada llamada del frontend tiene endpoint | Extraccion de las 47 llamadas de `src/services/*.ts` y cruce contra las rutas de los `*.routes.js` | 47/47 coinciden en metodo y ruta |
| Dependencias sin usar | `require` de cada una de las 9 declaradas | Las 9 se usan |
| Guards en las rutas por proyecto | Revision de los 6 `*.routes.js` de etapa mas miembros, invitaciones, consistencia, review y documentos | Todas pasan por `requireAuth` + `requireProjectMembership`; las de escritura ademas por `requireRole` |
| 404 uniforme ante ids ajenos | Tests de pertenencia cruzada en invitaciones, miembros y maquetas | Devuelve 404, nunca 403 (un 403 confirmaria que el recurso existe) |
| `package-lock.json` versionado | `git ls-files` | Presente |
| `/health` funcional | `src/modules/health/health.routes.js` y prueba contra el deploy | Responde `{status, db, uptimeSeconds}` |
| Reescritura SPA en Vercel | `vercel.json` en `main` y en `develop` | Presente en las dos |
| Migraciones aplicables | `prisma migrate deploy` en la base local | 12 migraciones, sin pendientes |
| Tipos del frontend | `tsc --noEmit` | Sin errores |

---

## 6. Cobertura y CI

Antes no habia configuracion de cobertura: `npm run test:coverage` existia
pero medía sobre los archivos que los tests importaban, sin piso ni techo.

**Ahora:**

- `collectCoverageFrom`: `src/**/*.js`, excluyendo `server.js` (solo levanta
  el servidor) y `migrations/`/`seeds/` (no son codigo de la app).
- `coverageReporters`: `text`, `lcov`, `json-summary`.
- `coverageThreshold` fijado segun lo **medido**, con margen para no fallar
  por ruido:

| Metrica | Medido | Umbral |
|---|---|---|
| Sentencias | 94.06% | 90% |
| Ramas | 77.39% | 72% |
| Funciones | 96.23% | 92% |
| Lineas | 94.84% | 90% |

- El job de CI pasa de `npm test` a `npm run test:coverage` y sube
  `coverage/` como artifact **tambien cuando los tests fallan**: justamente
  ahi es cuando mas sirve ver que quedo sin cubrir.

Donde esta la cobertura mas floja, y por que: las ramas de error de los
controllers y los tipos de bloque del renderizador de maquetas que ningun
test ejercita todavia. Son caminos de traduccion de error y de dibujo, no
logica de negocio; con el piso de ramas en 72% no pueden empeorar sin que CI
lo marque.

---

## 7. Comandos para correr a mano

```bash
# Backend
cd stcc-backend
npm run migrate          # aplica la migracion de invitaciones
npm run generate         # regenera el cliente de Prisma
npm run lint
npm run test:coverage    # falla si la cobertura baja de los umbrales
npm run test:e2e         # requiere Docker y base levantada

# Frontend
cd stcc-frontend
npm run lint
npx tsc --noEmit
npm test
npm run build
```
