/**
 * T-027.2 - Generacion deterministica del grafo de navegacion entre
 * pantallas, como diagrama Mermaid flowchart (igual espiritu que
 * mermaid.js del modulo data-model: el diagrama nunca lo genera la IA
 * directamente, para reducir la superficie de fallo).
 */
function sanitizeIdentifier(name) {
  return name.replace(/[^a-zA-Z0-9]/g, '_');
}

/**
 * El nombre de pantalla va entre comillas dentro de `["..."]`, asi que
 * tolera parentesis y demas (ver sanitizeIdentifier, que solo sanea el
 * ID). La etiqueta de navegacion en cambio va SIN comillas dentro de
 * `|...|`: en ese contexto Mermaid interpreta un parentesis como el
 * inicio de otra forma de nodo y el parseo explota (visto en pruebas
 * manuales reales: "Ver etiquetas (envio cerrado)" rompia el diagrama).
 * La correccion documentada por Mermaid para esto es citar tambien el
 * texto dentro del pipe (`|"texto (con parentesis)"|`), que si soporta
 * caracteres especiales. Las comillas dobles internas se escapan
 * reemplazandolas, porque cerrarian el label antes de tiempo.
 */
function sanitizeEdgeLabel(label) {
  return label.replace(/"/g, "'").replace(/\r?\n/g, ' ').trim();
}

/**
 * Etiqueta del nodo: nombre y, debajo, los roles de dominio que usan esa
 * pantalla.
 *
 * Los roles se muestran porque son la pregunta mas frecuente mirando un
 * mapa de navegacion ("quien ve esto?") y sin ellos hay que abrir pantalla
 * por pantalla. Van en una segunda linea con <br/>, que Mermaid soporta
 * dentro de una etiqueta entre comillas.
 *
 * Son los roles de DOMINIO del producto (Repartidor, Administrador), que
 * viven en `layout.roles` y son distintos de `visibleToRoles`, que son los
 * tres roles de permisos de la plataforma.
 */
function nodeLabel(screen) {
  const nombre = sanitizeEdgeLabel(screen.name);
  const roles = (screen.layout?.roles || []).map(sanitizeEdgeLabel).filter(Boolean);
  if (roles.length === 0) return nombre;
  return `${nombre}<br/>${roles.join(', ')}`;
}

/**
 * Agrupa por `layout.navSection`, que es la seccion del menu en la que vive
 * la pantalla: es la agrupacion que ya decidio el maquetado, asi que el
 * diagrama refleja la estructura real del producto en vez de inventar una.
 *
 * Las pantallas sin seccion quedan FUERA de todo subgraph, no en un grupo
 * "Otros": un grupo con nombre inventado se lee como si fuera parte del
 * diseño, y no lo es.
 */
function groupBySection(screens) {
  const grupos = new Map();
  const sueltas = [];

  screens.forEach((screen) => {
    const seccion = screen.layout?.navSection;
    if (!seccion) {
      sueltas.push(screen);
      return;
    }
    if (!grupos.has(seccion)) grupos.set(seccion, []);
    grupos.get(seccion).push(screen);
  });

  return { grupos, sueltas };
}

function generateNavigationFlowchart(screens, navigation) {
  const lines = ['flowchart TD'];

  // El nombre va entre comillas dobles: una comilla doble dentro del nombre
  // cerraria la etiqueta antes de tiempo y romperia el diagrama completo
  // (mismo motivo por el que ya se escapaban las etiquetas de navegacion).
  const declarar = (screen, indent) =>
    lines.push(`${indent}${sanitizeIdentifier(screen.name)}["${nodeLabel(screen)}"]`);

  const { grupos, sueltas } = groupBySection(screens);

  sueltas.forEach((screen) => declarar(screen, '  '));

  // Un solo grupo que contiene todo no aporta nada visual y agrega ruido.
  const agrupar = grupos.size > 1;
  grupos.forEach((delGrupo, seccion) => {
    if (!agrupar) {
      delGrupo.forEach((screen) => declarar(screen, '  '));
      return;
    }
    lines.push(`  subgraph ${sanitizeIdentifier(seccion)}["${sanitizeEdgeLabel(seccion)}"]`);
    delGrupo.forEach((screen) => declarar(screen, '    '));
    lines.push('  end');
  });

  navigation.forEach((edge) => {
    const fromId = sanitizeIdentifier(edge.from);
    const toId = sanitizeIdentifier(edge.to);
    const label = edge.label ? `|"${sanitizeEdgeLabel(edge.label)}"|` : '';
    lines.push(`  ${fromId} -->${label} ${toId}`);
  });

  return lines.join('\n');
}

module.exports = { generateNavigationFlowchart, sanitizeIdentifier, sanitizeEdgeLabel, nodeLabel, groupBySection };
