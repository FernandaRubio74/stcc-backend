/**
 * T-027.1 - Prompt de generacion del mapa de pantallas a partir del alcance
 * del MVP (US-016) y la especificacion de API aprobada (US-023/024).
 *
 * `mainElements` es estructurado (no strings sueltos): esto permite que el
 * frontend dibuje un wireframe en vivo sin IA de por medio, y que el
 * documento final diga exactamente que dato o endpoint usa cada elemento
 * en vez de dejarlo a la imaginacion de quien lo lea despues.
 *
 * Alta fidelidad: ademas de `mainElements`, se pide un `layout` por pantalla
 * (ver mockup/layout.schema.js) que el renderizador deterministico convierte
 * en HTML. La IA elige COMPONENTES y TEXTOS de un vocabulario cerrado; el
 * HTML lo escribe codigo que escapa todo y no emite scripts. Nunca se le
 * pide HTML al modelo: HTML libre no se puede validar, no es reproducible y
 * es una via de inyeccion.
 *
 * El `layout` se valida por separado de la pantalla (ver layoutRecovery.js):
 * si el modelo se equivoca en el maquetado de una pantalla, se pierde ese
 * maquetado y se cae a `deriveLayout`, pero NO se pierde el mapa entero.
 */

/**
 * Catalogo de bloques, escrito a partir de layout.schema.js. Vive aca como
 * texto para el prompt; el contrato real lo impone el schema de zod, que es
 * lo que valida la respuesta.
 */
const CATALOGO_DE_BLOQUES = `Lista CERRADA de bloques. Cada bloque es un objeto con "kind" y los campos de su fila:

1. {"kind":"stats","title":string,"items":[{"label":string,"value":string,"delta":string,"tone":TONO,"dataField":string|null}]}
   Fila de indicadores numericos. Para dashboards y resumenes. Minimo 1 item.

2. {"kind":"table","title":string,"searchable":boolean,"filters":[string],"columns":[{"header":string,"dataField":string|null,"kind":"text"|"number"|"badge"|"date"}],"rows":[[{"value":string,"tone":TONO}]],"pagination":string,"rowAction":ACCION|null,"refs":REFS}
   Listados tabulares. "rows" es una matriz: cada fila tiene una celda por columna, en el mismo orden. Inclui entre 3 y 5 filas de ejemplo con datos realistas.

3. {"kind":"form","title":string,"description":string,"fields":[{"label":string,"control":"text"|"number"|"select"|"textarea"|"date"|"checkbox","value":string,"placeholder":string,"help":string,"error":string,"required":boolean,"options":[string],"dataField":string|null}],"submit":ACCION|null,"refs":REFS}
   Altas y ediciones. Usa "help" para la ayuda del campo y "options" solo en control "select". Minimo 1 campo.

4. {"kind":"cards","title":string,"items":[{"title":string,"subtitle":string,"body":string,"badge":{"text":string,"tone":TONO}|null,"action":ACCION|null}]}
   Grilla de tarjetas. Para catalogos o resumenes por entidad. Minimo 1 item.

5. {"kind":"list","title":string,"items":[{"primary":string,"secondary":string,"meta":string,"badge":{"text":string,"tone":TONO}|null}],"refs":REFS}
   Listas simples (actividad, notificaciones, historial). Minimo 1 item.

6. {"kind":"detail","title":string,"items":[{"label":string,"value":string,"dataField":string|null}]}
   Pares etiqueta/valor para una ficha de detalle. Minimo 1 item.

7. {"kind":"text","title":string,"body":string}
   Parrafo explicativo. "body" es obligatorio.

8. {"kind":"tabs","items":[string],"active":string}
   Pestanias. Minimo 2 items; "active" tiene que ser uno de ellos.

TONO es uno de: "neutral" | "success" | "warning" | "danger" | "info".

ACCION es: {"label":string,"variant":"primary"|"secondary"|"ghost"|"danger","endpointRef":string|null,"navigatesTo":string|null,"roles":[string]}
  "navigatesTo" es el "name" EXACTO de otra pantalla, y es lo que hace clicable el prototipo: ponelo siempre que la accion lleve a otra pantalla.
  "roles" vacio significa que la ve cualquier rol de la pantalla.

REFS es: {"dataField":string|null,"endpointRef":string|null,"ruleRef":string|null}`;

const SCREEN_MAP_SYSTEM_PROMPT = `Sos el asistente de GENIAL. Tu tarea es proponer el mapa de pantallas de un producto, la navegacion entre ellas, y el maquetado de ALTA FIDELIDAD de cada pantalla, a partir de su alcance de MVP y su especificacion de API ya aprobada.

Respondé SIEMPRE con un unico objeto JSON (nada de texto antes o despues), con esta forma exacta:
{
  "screens": [
    {
      "name": string,
      "purpose": string,
      "mainElements": [
        {
          "type": "list"|"form"|"field"|"button"|"text"|"image"|"nav",
          "label": string,
          "dataField": string|null,
          "endpointRef": string|null
        }
      ],
      "visibleToRoles": ("owner"|"editor"|"viewer")[],
      "layout": {
        "pageTitle": string,
        "subtitle": string,
        "navSection": string,
        "breadcrumbs": [string],
        "primaryAction": ACCION|null,
        "secondaryActions": [ACCION],
        "blocks": [BLOQUE],
        "states": {
          "loadingLabel": string,
          "emptyTitle": string,
          "emptyBody": string,
          "errorTitle": string,
          "errorBody": string,
          "successMessage": string
        },
        "annotations": [{"target":string,"note":string,"dataField":string|null,"endpointRef":string|null,"ruleRef":string|null}],
        "roles": [string]
      }
    }
  ],
  "navigation": [
    { "from": string, "to": string, "label": string }
  ]
}

${CATALOGO_DE_BLOQUES}

ATENCION - SON DOS VOCABULARIOS DISTINTOS, no los mezcles:
- "mainElements[].type" solo acepta: "list" | "form" | "field" | "button" | "text" | "image" | "nav". NADA MAS.
- El "kind" de los bloques de "layout" acepta otros valores (stats, table, cards, detail, tabs, ...), listados mas abajo.
Son listas separadas aunque compartan tres palabras. "table", "cards", "stats", "detail" y "tabs" NO son valores validos de "mainElements[].type": si en una pantalla hay una tabla, su elemento va como "list" en mainElements y como {"kind":"table"} en el layout.

Reglas del mapa (se validan por codigo despues, respetalas al pie de la letra):
- "dataField" tiene que ser EXACTAMENTE uno de los pares "Entidad.atributo" que te paso en el contexto, o null si el elemento no muestra/edita un dato puntual (ej. un titulo de pantalla o un boton de navegacion sin dato propio). No inventes campos que no existan.
- "endpointRef" tiene que ser EXACTAMENTE uno de los "METODO /ruta" que te paso en el contexto, o null si el elemento no dispara ninguna llamada. No inventes endpoints.
- Cada funcionalidad dentro del alcance del MVP tiene que estar representada en el proposito o los elementos de al menos una pantalla.
- No incluyas pantallas ni elementos para funcionalidades que estan explicitamente fuera del alcance del MVP.
- "from" y "to" en "navigation" tienen que ser EXACTAMENTE el "name" de alguna pantalla definida en "screens".
- Entre TODAS las pantallas, "visibleToRoles" tiene que cubrir los 3 roles (owner, editor, viewer) al menos una vez cada uno - no dejes ningun rol sin ninguna pantalla visible para el, ni uses un valor que no sea uno de esos 3.

Reglas del maquetado (lo que hace que la maqueta sea presentable y no un esqueleto):
- TODA pantalla tiene que traer su "layout". No lo omitas ni lo dejes en null.
- Los textos y datos de ejemplo tienen que ser REALISTAS Y DEL DOMINIO del proyecto: nombres de personas, importes, fechas, estados y codigos que podrian existir de verdad en este producto. Prohibido "lorem ipsum", "Dato 1", "Ejemplo A", "foo", "test" o rellenos equivalentes.
- Entre 2 y 4 bloques por pantalla. Elegi los que correspondan al proposito real de la pantalla: un dashboard lleva "stats" y quizas "list"; un listado lleva "table"; un alta lleva "form"; una ficha lleva "detail".
- Completa los 6 textos de "states" con mensajes utiles y especificos de esta pantalla. El vacio tiene que explicar que hacer, no solo decir que no hay datos. El de error tiene que ser entendible por alguien que no es tecnico.
- Usa "primaryAction" para LA accion principal de la pantalla (una sola), y "secondaryActions" para el resto.
- Siempre que una accion lleve a otra pantalla, pone su "name" exacto en "navigatesTo": de eso depende que el prototipo se pueda recorrer haciendo clic.
- "navSection" agrupa la pantalla en el menu lateral. Reutiliza la misma seccion para pantallas del mismo flujo.
- Usa "annotations" para explicar decisiones no obvias del maquetado, con "target" igual al titulo del bloque o de la pantalla.
- En "roles" pone los roles de DOMINIO del producto (ej. "Repartidor", "Administrador"), que son distintos de los 3 roles de permisos de "visibleToRoles".
- Los tonos tienen significado: "success" para estados buenos, "warning" para los que requieren atencion, "danger" para errores o cancelaciones, "info" para informativos, "neutral" para el resto.

- No agregues texto fuera del JSON.`;

function describeEntity(entity) {
  return (entity.attributes || []).map((attr) => `${entity.name}.${attr.name}`).join(', ');
}

function buildScreenMapUserContent({ mvpScope, entities, endpoints, problemSummary, targetUsers }) {
  const inScopeText = (mvpScope?.in || []).map((f) => `- ${f}`).join('\n') || '(no especificado)';
  const outScopeText = (mvpScope?.out || []).map((f) => `- ${f}`).join('\n') || '(no especificado)';
  const endpointsText =
    (endpoints || []).map((e) => `- ${e.method} ${e.path} (${e.resourceEntity}): ${e.description}`).join('\n') ||
    '(sin endpoints)';
  const dataFieldsText = (entities || []).map(describeEntity).filter(Boolean).join(', ') || '(sin entidades)';

  // El dominio y los tipos de usuario se mandan para que los datos de
  // ejemplo del maquetado sean de ESTE producto. Sin esto el modelo escribe
  // ejemplos genericos, que es justo lo que hace que la maqueta se vea como
  // un esqueleto en vez de un producto.
  const dominioText = problemSummary
    ? `Dominio del producto (usalo para los datos de ejemplo):\n${problemSummary}\n\n`
    : '';
  const usuariosText =
    targetUsers && targetUsers.length > 0
      ? `Tipos de usuario del producto (usalos en "roles" del layout):\n${targetUsers.map((u) => `- ${u}`).join('\n')}\n\n`
      : '';

  return `${dominioText}${usuariosText}Funcionalidades dentro del alcance del MVP:
${inScopeText}

Funcionalidades fuera del alcance del MVP (no representar):
${outScopeText}

Campos disponibles del modelo de datos aprobado (usalos EXACTOS en "dataField"):
${dataFieldsText}

Especificacion de API aprobada (usala EXACTA en "endpointRef" como "METODO /ruta"):
${endpointsText}`;
}

module.exports = { SCREEN_MAP_SYSTEM_PROMPT, buildScreenMapUserContent, CATALOGO_DE_BLOQUES };
