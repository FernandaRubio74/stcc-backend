# Modelo de IA: eleccion, medicion y como cambiarlo

Este documento registra que modelo usa GENIAL, por que, y como repetir la
medicion cuando haya que cambiarlo. Los numeros salen de corridas reales
contra la API, no de documentacion de terceros.

## Decision actual

| | |
|---|---|
| Modelo | `gemini-3.5-flash` |
| Proveedor | **Vertex AI** si hay `GOOGLE_CLOUD_PROJECT` (recomendado: usa el credito de GCP y es ~2x mas rapido); si no, AI Studio |
| Razonamiento en artefactos | `medium` |
| Razonamiento en chat | `minimal` |
| Donde se define | `src/config/env.js` |
| Como se cambia | `GEMINI_MODEL`, `GEMINI_THINKING_LEVEL_TASK`, `GEMINI_THINKING_LEVEL_CHAT` |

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
