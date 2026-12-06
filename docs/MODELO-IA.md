# Modelo de IA: eleccion, medicion y como cambiarlo

Este documento registra que modelo usa GENIAL, por que, y como repetir la
medicion cuando haya que cambiarlo. Los numeros salen de corridas reales
contra la API, no de documentacion de terceros.

## Decision actual

| | |
|---|---|
| Modelo (artefactos) | `gemini-3.8-flash` |
| Modelo (chat) | `gemini-3.5-flash` |
| Proveedor | **Vertex AI** si hay `GOOGLE_CLOUD_PROJECT` (recomendado: usa el credito de GCP y es ~2x mas rapido); si no, AI Studio |
| Razonamiento en artefactos | `medium` |
| Razonamiento en chat | `minimal` |
| Donde se define | `src/config/env.js` |
| Como se cambia | `GEMINI_MODEL_TASK`, `GEMINI_MODEL_CHAT`, `GEMINI_THINKING_LEVEL_TASK`, `GEMINI_THINKING_LEVEL_CHAT` |

El default anterior era `gemini-3.5-flash-lite`, el modelo chico de la
familia. Se cambio al `flash` completo buscando mejor razonamiento y mejor
seguimiento de JSON estricto.

## Medicion (2026-11-30)

Metodo: el prompt real de generacion del modelo de datos de este repo
(`src/modules/data-model/prompts.js`), con un dominio de courier y cuatro
tipos de usuario, validando la salida contra el schema de zod de la etapa
(`entity.schema.js`). Una muestra por caso.

| Modelo | Latencia | Resultado |
|---|---|---|
| `gemini-3.5-flash-lite` | 3.0 s | JSON valido |
| **`gemini-3.5-flash`** | **32.0 s** | **JSON valido (elegido)** |
| `gemini-3.6-flash` | 113.0 s | JSON valido, agoto un intento y reintento |
| `gemini-3.8-flash` | fallo | 503 "high demand" en los dos intentos |

Por que se descarto cada alternativa:

- **`gemini-3.5-flash-lite`**: rapidisimo, pero es el modelo chico. El
  objetivo del cambio era justamente subir capacidad de razonamiento.
- **`gemini-3.6-flash`**: entra dentro del timeout por intento (90 s) pero
  queda muy por encima del objetivo de 30-40 s por generacion.
- **`gemini-3.8-flash`**: fue el default dos iteraciones atras y ya habia
  dado problemas de cuota (429 `Quota exceeded... retry in 5h40m`). Hoy
  ademas devuelve 503 por demanda alta.
- **Familia `gemini-4-*`** (`argon`, `carbon`, `hydrogen`, `neon`): existen
  en la API, pero no son de la linea "flash" ni tienen equivalencia
  documentada de latencia, asi que quedan fuera del criterio pedido.

## Razonamiento ("thinking")

El knob real de este modelo es **`thinkingLevel`**, con cuatro valores:
`minimal`, `low`, `medium`, `high`.

**No es `thinkingBudget` en tokens.** La API acepta
`thinkingConfig.thinkingBudget: 512` sin error, pero lo ignora: la respuesta
no trae `thoughtsTokenCount`. Con `thinkingLevel` si cambia el trabajo real
del modelo (`low` -> 330 thought tokens, `high` -> 1030). Un valor fuera de
esos cuatro lo rechaza con un 400.

Medicion con `gemini-3.5-flash`:

| Caso | Nivel | Latencia |
|---|---|---|
| Generacion del modelo de datos | `medium` | 18.8 s |
| Generacion del modelo de datos | sin nivel (default del modelo) | 32.0 s |
| Turno de wizard | `minimal` | 5.3 s (respuesta de 607 chars) |
| Turno de wizard | `low` | 31.5 s y 73.6 s en dos corridas |

Dos conclusiones:

1. **`medium` en artefactos es mas rapido que no configurar nada** y a la vez
   acota el razonamiento. Gana por los dos lados.
2. **El chat necesita `minimal`.** Con `low` la latencia es inaceptable para
   alguien esperando en pantalla, y encima inestable. Con `minimal` responde
   en ~5 s y con respuestas mas largas que las del modelo `-lite`.

De ahi que haya dos variables separadas y no una.

### Advertencia sobre estos numeros

Son mediciones de **una sola muestra por caso** y la varianza del proveedor
es alta: el mismo nivel `low` en chat dio 31.5 s en una corrida y 73.6 s en
la siguiente. Sirven para elegir entre opciones que difieren en un orden de
magnitud, no como garantia de latencia. Por eso se mantienen holgados el
timeout por intento (`AI_TIMEOUT_MS`, 90 s) y el reintento
(`AI_MAX_RETRIES`, 1).

## Por que son DOS modelos (medicion del 2026-12-01)

Al pasar a Vertex el criterio cambio: con credito de GCP el costo por token
deja de ser el factor limitante, asi que se re-midio buscando calidad.

Metodo: el prompt real de generacion del modelo de datos (dominio courier,
4 tipos de usuario) y un turno real del wizard, **dos muestras de cada
caso**, validando con el schema de zod de la etapa. La calidad se mide por
cuan bien queda modelado el dominio - entidades, atributos y claves
foraneas - no por "se siente mejor".

### Generar un artefacto

| Modelo | Latencia | Entidades | Atributos | Claves foraneas |
|---|---|---|---|---|
| **gemini-3.8-flash** | 16-29 s | **4-5** | **29-34** | **3** |
| gemini-3.5-flash | 9-11 s | 3 | 21-23 | 1 |
| gemini-3.1-pro-preview | 20 s | 3 | 19 | 1 |

`gemini-3.8-flash` gana con claridad y de forma consistente en las dos
muestras. La diferencia no es cosmetica: `gemini-3.5-flash` devolvia 3
entidades con **una sola clave foranea** para un dominio de courier, que
esta sub-modelado - un envio necesita referencias al comercio, al
repartidor y al cliente. El de 3.8 separa `User`, `CommerceProfile`,
`DriverProfile`, `Shipment` y `Rating`.

**`pro` no implica mejor.** `gemini-3.1-pro-preview` fue el MAS LENTO (20 s)
y a la vez el mas pobre (3 entidades, 19 atributos). Para generacion
estructurada contra un schema estricto, la familia flash rinde mejor.

### Turno de wizard

| Modelo | Nivel | Latencia |
|---|---|---|
| **gemini-3.5-flash** | `minimal` | **2.4 s** |
| gemini-3.8-flash | `medium` (su mejor caso) | 7.2 s |
| gemini-3.8-flash | `minimal` | **no soportado** |

Aca gana el otro, y no por poco. Peor: `gemini-3.8-flash` **rechaza** el
nivel `minimal` con `Thinking level is unsupported:
THINKING_LEVEL_MINIMAL`. Si se usara como modelo unico, **cada mensaje del
wizard fallaria**. Es justo el tipo de cosa que una comparacion de un solo
camino no detecta.

### Conclusion

Ninguno gana en las dos clases, asi que hay un modelo por clase:

| Clase | Modelo | Nivel |
|---|---|---|
| Artefactos (modelo de datos, API, pantallas, arquitectura, pruebas) | `gemini-3.8-flash` | `medium` |
| Chat (wizard y sugerencias) | `gemini-3.5-flash` | `minimal` |

Los 16-29 s del artefacto son aceptables porque es una accion puntual con
indicador de progreso; los 2.4 s del chat importan porque hay alguien
mirando la pantalla.

**Ojo al fijar `GEMINI_MODEL`** (que pisa los dos): si el modelo elegido no
soporta el nivel del chat, hay que ajustar tambien
`GEMINI_THINKING_LEVEL_CHAT`. Un modelo y un nivel incompatibles fallan en
**cada** llamada.

### Descartados

| Modelo | Motivo |
|---|---|
| `gemini-4-neon`, `-argon`, `-carbon`, `-hydrogen` | 429 `Resource exhausted` (capacidad, no cuota) |
| `gemini-3.6-flash`, `gemini-3-pro-preview` | No disponibles en este proyecto de Vertex |
| `gemini-3.7-flash` | 14 s y solo 3 entidades: ni lo mas rapido ni lo mejor |

La familia `gemini-4` conviene volver a probarla cuando haya capacidad: es
la unica que no se pudo evaluar.

## Vertex AI vs AI Studio: cual conviene

Son dos formas de llegar al MISMO modelo, con facturacion y velocidad
distintas.

| | AI Studio (API key) | Vertex AI (GCP) |
|---|---|---|
| Se factura a | Cuota gratuita: **20 requests por dia** | El credito del proyecto de GCP |
| Credencial | `GEMINI_API_KEY` | Service account (ADC) |
| Generacion del modelo de datos | 18.8 s | **9.2 s** |
| Turno de wizard | 5.3 s | **2.7 s** |

Vertex no solo usa el credito en vez de la cuota gratuita: con el mismo
modelo y el mismo nivel de razonamiento resulto **aproximadamente el doble
de rapido** (medido el 2026-12-01 contra el proyecto real).

Los 20 requests por dia del plan gratuito se agotan en una tarde de
pruebas, y el error que deja es claro pero tardio:

```
Quota exceeded for metric: generativelanguage.googleapis.com/
generate_content_free_tier_requests, limit: 20
Please retry in 16h59m
```

### Las dos trampas de configurar Vertex

**1. `GOOGLE_CLOUD_PROJECT` es la variable que lo activa.** `selectModel`
decide por presencia de credenciales, y la que mira primero es esa. Tener
`GOOGLE_APPLICATION_CREDENTIALS` y `GOOGLE_CLOUD_LOCATION` puestas **no
alcanza**: sin el project, el codigo sigue usando la API key de AI Studio y
gastando cuota gratuita mientras el credito de GCP queda sin tocar. Es un
fallo silencioso: no hay ningun error, simplemente no es el proveedor que
se creia.

**2. `GOOGLE_CLOUD_LOCATION` tiene que ser `global`, no una region.** Los
modelos Gemini se sirven desde el endpoint global. Pedirlos a una region
devuelve 404 **aunque el listado de publisher models los muestre para esa
region**:

```
location=global       gemini-3.5-flash -> 200 OK en 3.1 s
location=us-central1  gemini-3.5-flash -> 404 NOT_FOUND
```

Y el mensaje del 404 desorienta, porque habla de permisos:

```
Publisher model `projects/.../locations/us-central1/.../gemini-3.5-flash`
was not found or your project does not have access to it.
```

Eso manda a revisar el IAM del service account, cuando el problema es la
region. El default del codigo es `global` justamente por esto.

### Configuracion de Vertex

Local (`.env`):

```bash
GOOGLE_CLOUD_PROJECT=tu-proyecto
GOOGLE_CLOUD_LOCATION=global
GOOGLE_APPLICATION_CREDENTIALS=/ruta/al/service-account.json
```

En GCP hace falta: habilitar la API de Vertex AI, crear un service account
con el rol **Vertex AI User**, y descargar su JSON.

En Render el JSON no puede ir como variable de entorno porque ADC espera un
**archivo**. Va como **Secret File**, que Render monta en `/etc/secrets/`:

```bash
GOOGLE_CLOUD_PROJECT=tu-proyecto
GOOGLE_CLOUD_LOCATION=global
GOOGLE_APPLICATION_CREDENTIALS=/etc/secrets/service-account.json
```

`GEMINI_API_KEY` puede quedarse: Vertex tiene precedencia, asi que sirve de
respaldo si algun dia se saca el project.

## Timeouts: por que GENERAR tiene su propio reloj

No todas las llamadas tardan parecido, y lo que decide no es el promedio sino
la **varianza**. Medido contra Vertex el **2026-12-06**, siempre el mismo
proyecto (7 entidades, 21 endpoints, 9 pantallas) y el mismo prompt:

| Etapa | Tiempos medidos | Salida |
|---|---|---|
| Turno de wizard | 2-4 s | una respuesta |
| `architecture` | 7 s | ~180 tokens |
| `api-spec` | 34 s | ~6.100 tokens |
| `data-model` | 41 s | ~3.500 tokens |
| `testing` | **47 / 51 / 52 / 83 s** | ~6.100-6.500 tokens |
| `screens` | **72 / 94 / 99 / 102 / 104 / 120 / 120 s** | ~11.600 tokens |

Dos lecturas importantes:

1. **La varianza es del orden del margen.** `testing` varia 1,8x sobre
   entrada identica y su pico queda a 7 s de los 90 s de `AI_TIMEOUT_MS`.
   Un proyecto un poco mas grande cruza el borde, y la etapa falla **a
   veces** - el sintoma mas caro de diagnosticar.
2. **Los tokens de salida son estables** (37-40% del tope en `testing` en las
   cuatro corridas). La varianza esta en la velocidad de generacion, no en el
   tamanio de la respuesta. Por eso el arreglo es el timeout y **no**
   `maxOutputTokens`: subir el tope no habria cambiado nada.

De ahi la decision: **no hay "etapas pesadas"**. La linea entre pesada y
liviana se mueve con cada prompt que crece y con cada proyecto mas grande,
asi que no se dibuja. `AI_TIMEOUT_GENERATION_MS` (180 s) aplica a TODA
generacion de artefacto - es el default de `requestStructuredJson` - y
`AI_TIMEOUT_MS` (90 s) queda para el chat del wizard, que mide 2-4 s y donde
fallar rapido si es lo correcto.

### Lo que un sintetico no reproduce: las reglas de negocio

Subi el timeout de la etapa de pruebas dos veces y el error volvio dos veces.
El motivo es que mi proyecto de prueba medía la escala equivocada.

`deriveBusinessRules` (en `documents/spec.template.js`, que la etapa de
pruebas reutiliza) genera una regla por **clave foranea**, una por **indice
unico**, y una por **endpoint restringido por rol**. Mi sintetico tenia
entidades con atributos sin `foreignKey` ni `indexes`, y endpoints sin
`responses`, asi que devolvia **28 reglas**. Un proyecto que de verdad paso
por las etapas de modelo de datos y API tiene **108**.

Y eso importa porque el prompt pide **un caso de aceptacion y una fila de
trazabilidad por cada regla**. Al corregir el sintetico, los mismos 51
endpoints y 13 pantallas pasaron de 9.800 tokens a 21.000, y de 61-84 s a
121-161 s:

| Reglas derivadas | Tokens de salida | Tiempo |
|---|---|---|
| 28 (sintetico pobre) | ~9.800 | 61-84 s |
| **108 (realista)** | **15.956 - 21.061** | **121-161 s** |

Contra el tope de 16384 que tenia la etapa, eso es entre el **97% y el 128%**:
a veces entraba raspando y a veces se truncaba. Una respuesta truncada no
parsea, asi que el sintoma era un fallo **intermitente** - el mismo proyecto
andaba o no segun la corrida.

**La leccion, para la proxima vez que haya que medir una etapa:** un
sintetico tiene que incluir las restricciones del modelo (claves foraneas,
indices unicos) y las respuestas de los endpoints (401/403), no solo la
cantidad de entidades y de endpoints. Lo que mueve el costo de esta etapa no
es cuantas cosas hay, es cuantas REGLAS se derivan de como se relacionan.

### La deuda que queda: 51 reglas redundantes

De las 108 reglas, **51 son la misma restriccion repetida**: "la operacion
METODO /ruta esta restringida por rol: responde 403...", una por endpoint. Y
cada una se lleva un caso de aceptacion y una fila de trazabilidad.

Pero el mismo prompt ya pide, por cada endpoint, un `endpointCases`
con su descripcion de **acceso no autorizado**. Son el mismo contenido
pedido dos veces, y duplican la salida de la etapa.

Colapsarlas en una sola regla agregada - como ya se hace con el 401, que
emite UNA regla global cuando todos los endpoints la tienen - bajaria la
salida casi a la mitad, y con ella el tiempo. **Ese es el arreglo correcto a
futuro: menos trabajo, no mas reloj.**

No se hizo junto con el arreglo del tope porque `deriveBusinessRules` lo
comparte el documento de especificacion, donde listar la restriccion endpoint
por endpoint si tiene sentido, y porque cambia lo que exige el gate de
cobertura. Es un cambio que necesita su propia medicion.

### El reintento condenado

Subir el timeout no alcanza, y esto costo dos arreglos encontrar.

`runAgentTurnWithRetries` trata `AiTimeoutError` como transitorio y reintenta.
Cuando la causa del timeout es que la tarea tarda mas que el reloj, el segundo
intento necesita exactamente el mismo tiempo que el primero, falla igual, y
encima consume el presupuesto del deadline global que al primero le faltaba.
**Reintentar un timeout causado por "la tarea tarda mas que el reloj" no puede
funcionar nunca.**

El primer arreglo lo resolvio con `agentMaxRetries: 0`. Evitaba el reintento
condenado, pero mataba tambien el que si sirve: Gemini devuelve `503 "high
demand"` en segundos y el segundo intento lo resuelve solo (esta documentado
en `runAgentTurn.js` como algo visto en pruebas reales).

La distincion correcta no es "reintentar o no", sino **cuanto presupuesto
queda**. Se consigue acotando el reloj global a un intento entero mas 20 s:

| Si el primer intento... | Que pasa |
|---|---|
| falla rapido (503 en segundos) | el reintento tiene ~198 s por delante y puede terminar |
| se come el timeout entero | el reloj corta a los 20 s, sin regalar un intento condenado |

Techo total: **200 s**, contra los 190 s que ya habia con 90 s x 2 intentos.

## La trampa de los dos vocabularios

Si se agrega un vocabulario cerrado a un prompt que ya tiene otro, y comparten
palabras, el modelo los mezcla. Medido, no supuesto.

El prompt de pantallas pide dos cosas con listas cerradas distintas:

| Campo | Valores |
|---|---|
| `mainElements[].type` | `list` `form` `field` `button` `text` `image` `nav` |
| `kind` de bloque del `layout` | `stats` `table` `form` `cards` `list` `detail` `text` `tabs` |

Comparten tres palabras (`list`, `form`, `text`). Eso le alcanza al modelo
para leerlos como un vocabulario unico: medido contra Vertex el **2026-12-06**,
en **4 de 6 generaciones** aparecio `table` o `detail` dentro de
`mainElements[].type`, con 3 a 7 elementos afectados cada vez. Como el array
de pantallas se validaba entero, eso costaba la generacion completa.

El catalogo de bloques se agrego despues que `mainElements`, asi que la
colision no existia antes: es una regresion introducida al subir la fidelidad
del maquetado.

Se arregla en dos capas, y hacen falta las dos:

1. **El prompt** dice explicitamente que son dos listas separadas y que
   `table`/`cards`/`stats`/`detail`/`tabs` no valen en `mainElements`. Bajo
   la frecuencia a 1 de 4 corridas.
2. **`normalizeElementType`** traduce el residuo al tipo mas cercano
   (`table` -> `list`, `detail` -> `text`, ...). En la corrida donde el
   prompt no alcanzo, las 8 pantallas sobrevivieron igual.

Con solo el prompt, esa corrida habria perdido una pantalla. Con solo el
traductor, el prompt seguiria invitando al error.

**Si en el futuro se agrega otra lista cerrada al prompt, revisar primero si
alguno de sus valores ya existe en otra lista del mismo prompt.**

## Como repetir la medicion

Primero, que modelos existen hoy para una API key. Esta es la fuente
autoritativa, no un blog:

```bash
curl -s "https://generativelanguage.googleapis.com/v1beta/models?pageSize=200" \
  -H "x-goog-api-key: $GEMINI_API_KEY" |
  node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>{
    JSON.parse(d).models
      .filter(m=>(m.supportedGenerationMethods||[]).includes('generateContent'))
      .forEach(m=>console.log(m.name.replace('models/',''), m.outputTokenLimit));
  })"
```

Despues, medir un candidato con el prompt real. `runAgentTurn` acepta
`deps.geminiModel` y `deps.thinkingLevel`, asi que se puede probar sin tocar
la configuracion:

```js
const { runAgentTurn } = require('./src/modules/ai/adk/runAgentTurn');
const { DATA_MODEL_SYSTEM_PROMPT, buildDataModelUserContent } = require('./src/modules/data-model/prompts');

const t0 = Date.now();
const raw = await runAgentTurn(
  { name: 'bench', systemPrompt: DATA_MODEL_SYSTEM_PROMPT, messages: [{ role: 'user', content: userContent }], maxOutputTokens: 8192 },
  { geminiModel: 'modelo-a-probar', thinkingLevel: 'medium' }
);
console.log(Date.now() - t0, 'ms');
```

Validar siempre la salida contra el schema de zod de la etapa: un modelo
puede ser rapido y devolver JSON que no cumple el contrato, y eso en
produccion se ve como `AiResponseValidationError`.

## Como cambiar de modelo

Solo variables de entorno, sin tocar codigo:

```bash
GEMINI_MODEL=gemini-3.1-flash-lite
GEMINI_THINKING_LEVEL_TASK=high
GEMINI_THINKING_LEVEL_CHAT=minimal
```

Un nivel invalido **hace fallar el arranque a proposito**. Si se validara en
tiempo de uso, la API devolveria un 400 que el usuario veria como "el
asistente de IA no esta disponible en este momento", sin ninguna pista de que
la causa es un typo en una variable de entorno.

La eleccion de proveedor no tiene bandera: depende de que credenciales esten
presentes (`selectModel` en `src/modules/ai/adk/runAgentTurn.js`).

| Si existe | Usa |
|---|---|
| `GOOGLE_CLOUD_PROJECT` | Vertex AI |
| Si no, `GEMINI_API_KEY` | Gemini (AI Studio) |
| Ninguna | Azure AI Foundry (respaldo) |
