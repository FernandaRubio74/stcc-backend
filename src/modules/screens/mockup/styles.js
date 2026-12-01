/**
 * CSS del maquetado, derivado ENTERAMENTE de los tokens (ver tokens.js).
 * Se embute en cada maqueta: sin hojas externas, sin fuentes remotas, sin
 * CDN - una maqueta tiene que abrirse sola desde el zip, sin red.
 *
 * `viewport` cambia la DISTRIBUCION, no la escala: en escritorio el menu es
 * una columna lateral fija y las tablas van completas; en movil el menu pasa
 * a una barra inferior, el contenido es de una sola columna y las tablas se
 * reorganizan como fichas (cada celda con su encabezado), que es lo que hace
 * un producto real en vez de achicar la tabla.
 */

function buildStyles(tokens, viewport) {
  const { accent, neutral, semantic, spacing, radius, shadow, typography } = tokens;
  const isMobile = viewport === 'mobile';

  return `
/*
 * Los colores viven en variables para poder redefinirlos en modo oscuro sin
 * duplicar una sola regla. El resto de los tokens (espaciado, radios,
 * tipografia) se interpola directo: no cambian con el tema.
 */
:root {
  --n-surface: ${neutral.surface};
  --n-surfaceSubtle: ${neutral.surfaceSubtle};
  --n-surfaceSunken: ${neutral.surfaceSunken};
  --n-border: ${neutral.border};
  --n-borderStrong: ${neutral.borderStrong};
  --n-text: ${neutral.text};
  --n-textMuted: ${neutral.textMuted};
  --n-textFaint: ${neutral.textFaint};
  --n-overlay: ${neutral.overlay};
  --a-base: ${accent.base};
  --a-strong: ${accent.strong};
  --a-surface: ${accent.surface};
  --a-onBase: ${accent.onBase};
  --s-successText: ${semantic.successText};
  --s-successSurface: ${semantic.successSurface};
  --s-warningText: ${semantic.warningText};
  --s-warningSurface: ${semantic.warningSurface};
  --s-dangerText: ${semantic.dangerText};
  --s-dangerSurface: ${semantic.dangerSurface};
  --s-infoText: ${semantic.infoText};
  --s-infoSurface: ${semantic.infoSurface};
}

/*
 * Modo oscuro. No es el tema claro invertido: las superficies suben de
 * luminosidad con la jerarquia (hundido < base < elevado, al reves que en
 * claro), y los colores semanticos usan el texto claro sobre un fondo
 * tenue del mismo tono, porque los surfaces claros sobre fondo oscuro
 * encandilan.
 *
 * El acento se aclara: el tono elegido para texto blanco sobre el en tema
 * claro queda demasiado apagado sobre un fondo oscuro.
 */
@media (prefers-color-scheme: dark) {
  :root {
    --n-surface: #1b1f27;
    --n-surfaceSubtle: #212630;
    --n-surfaceSunken: #141820;
    --n-border: #2d333f;
    --n-borderStrong: #3d4552;
    --n-text: #e7e9ee;
    --n-textMuted: #a3abba;
    --n-textFaint: #78808f;
    --n-overlay: rgba(0, 0, 0, 0.6);
    --a-base: ${accent.surface};
    --a-strong: #ffffff;
    --a-surface: ${accent.strong};
    --a-onBase: ${accent.strong};
    --s-successText: #6ee7b7;
    --s-successSurface: #10311f;
    --s-warningText: #fcd34d;
    --s-warningSurface: #3a2a08;
    --s-dangerText: #fca5a5;
    --s-dangerSurface: #3d1618;
    --s-infoText: #93c5fd;
    --s-infoSurface: #14263f;
  }
}

*, *::before, *::after { box-sizing: border-box; }
html { color-scheme: light dark; }
html, body { margin: 0; padding: 0; }
body {
  font-family: ${typography.fontFamily};
  font-size: ${typography.bodySize};
  line-height: ${typography.lineHeight};
  color: var(--n-text);
  background: var(--n-surfaceSunken);
  -webkit-font-smoothing: antialiased;
}
.app { display: ${isMobile ? 'block' : 'grid'}; ${isMobile ? '' : 'grid-template-columns: 236px 1fr;'} min-height: 100vh; }

/* Encabezado */
.topbar {
  grid-column: 1 / -1;
  display: flex; align-items: center; justify-content: space-between; gap: ${spacing.md};
  padding: ${spacing.sm} ${isMobile ? spacing.md : spacing.lg};
  background: var(--n-surface);
  border-bottom: 1px solid var(--n-border);
  position: sticky; top: 0; z-index: 5;
}
.brand { display: flex; align-items: center; gap: ${spacing.sm}; font-weight: ${typography.titleWeight}; }
.brand-mark { width: 28px; height: 28px; border-radius: ${radius.md}; background: var(--a-base); color: var(--a-onBase);
  display: inline-flex; align-items: center; justify-content: center; flex: none; }
.brand-name { font-size: ${typography.bodySize}; letter-spacing: -0.01em; }
.user-menu { display: flex; align-items: center; gap: ${spacing.sm}; }
.user-role { font-size: ${typography.captionSize}; color: var(--n-textMuted); background: var(--n-surfaceSubtle);
  border: 1px solid var(--n-border); border-radius: ${radius.pill}; padding: 2px ${spacing.sm}; white-space: nowrap; }
.avatar { width: 32px; height: 32px; border-radius: ${radius.pill}; background: var(--a-surface); color: var(--a-strong);
  display: inline-flex; align-items: center; justify-content: center; font-size: ${typography.captionSize};
  font-weight: ${typography.labelWeight}; flex: none; }

/* Navegacion */
.sidenav {
  background: var(--n-surface);
  ${isMobile
    ? `position: fixed; left: 0; right: 0; bottom: 0; display: flex; justify-content: space-around;
       border-top: 1px solid var(--n-border); padding: ${spacing.xs} ${spacing.xs}; z-index: 6;`
    : `border-right: 1px solid var(--n-border); padding: ${spacing.md} ${spacing.sm}; display: flex;
       flex-direction: column; gap: 2px;`}
}
.nav-item {
  display: flex; align-items: center; gap: ${spacing.sm};
  ${isMobile
    ? `flex-direction: column; gap: 2px; font-size: ${typography.captionSize}; padding: ${spacing.sm} ${spacing.xs};
       min-width: 56px; min-height: 48px; justify-content: center; text-align: center;`
    : `padding: ${spacing.sm} ${spacing.sm}; font-size: ${typography.labelSize}; border-radius: ${radius.md};`}
  color: var(--n-textMuted); text-decoration: none; font-weight: ${typography.labelWeight};
}
.nav-item.is-active { color: var(--a-strong); background: ${isMobile ? 'transparent' : accent.surface}; }
.nav-item.is-active .nav-icon { color: var(--a-base); }
.nav-icon { display: inline-flex; flex: none; }
.nav-group-label { font-size: ${typography.captionSize}; text-transform: uppercase; letter-spacing: 0.04em;
  color: var(--n-textFaint); padding: ${spacing.sm} ${spacing.sm} ${spacing.xs}; }

/* Contenido */
.main { padding: ${isMobile ? spacing.md : spacing.lg}; padding-bottom: ${isMobile ? '80px' : spacing.xl};
  max-width: 100%; overflow-x: hidden; }
.breadcrumbs { display: flex; flex-wrap: wrap; align-items: center; gap: ${spacing.xs};
  font-size: ${typography.captionSize}; color: var(--n-textMuted); margin-bottom: ${spacing.sm}; }
.breadcrumbs .sep { color: var(--n-textFaint); }
.page-head { display: flex; align-items: flex-start; justify-content: space-between; gap: ${spacing.md};
  flex-wrap: wrap; margin-bottom: ${spacing.lg}; }
.page-title { font-size: ${typography.displaySize}; font-weight: ${typography.displayWeight};
  letter-spacing: -0.02em; margin: 0; }
.page-subtitle { margin: ${spacing.xs} 0 0; color: var(--n-textMuted); font-size: ${typography.bodySize}; max-width: 62ch; }
.page-actions { display: flex; align-items: center; gap: ${spacing.sm}; flex-wrap: wrap; }
.stack { display: flex; flex-direction: column; gap: ${spacing.lg}; }

/* Botones */
.btn { display: inline-flex; align-items: center; justify-content: center; gap: ${spacing.xs};
  font-family: inherit; font-size: ${typography.labelSize}; font-weight: ${typography.labelWeight};
  border-radius: ${radius.md}; padding: ${isMobile ? '12px 16px' : '9px 14px'};
  ${isMobile ? 'min-height: 44px;' : ''} border: 1px solid transparent; cursor: default; text-decoration: none;
  white-space: nowrap; }
.btn-primary { background: var(--a-base); color: var(--a-onBase); box-shadow: ${shadow.sm}; }
.btn-secondary { background: var(--n-surface); color: var(--n-text); border-color: var(--n-borderStrong);
  box-shadow: ${shadow.sm}; }
.btn-ghost { background: transparent; color: var(--a-strong); }
.btn-danger { background: var(--s-dangerSurface); color: var(--s-dangerText); border-color: var(--s-dangerText)33; }

/* Tarjeta / panel */
.card { background: var(--n-surface); border: 1px solid var(--n-border); border-radius: ${radius.lg};
  box-shadow: ${shadow.sm}; overflow: hidden; }
.card-head { display: flex; align-items: center; justify-content: space-between; gap: ${spacing.sm};
  padding: ${spacing.md}; border-bottom: 1px solid var(--n-border); }
.card-title { font-size: ${typography.titleSize}; font-weight: ${typography.titleWeight}; margin: 0; }
.card-body { padding: ${spacing.md}; }
.card-grid { display: grid; gap: ${spacing.md}; grid-template-columns: ${isMobile ? '1fr' : 'repeat(auto-fit, minmax(240px, 1fr))'}; }

/* Resumenes numericos */
.stats { display: grid; gap: ${spacing.md}; grid-template-columns: ${isMobile ? 'repeat(2, 1fr)' : 'repeat(auto-fit, minmax(180px, 1fr))'}; }
.stat { background: var(--n-surface); border: 1px solid var(--n-border); border-radius: ${radius.lg};
  padding: ${spacing.md}; box-shadow: ${shadow.sm}; }
.stat-label { font-size: ${typography.captionSize}; color: var(--n-textMuted); margin: 0 0 ${spacing.xs}; }
.stat-value { font-size: ${typography.displaySize}; font-weight: ${typography.displayWeight}; letter-spacing: -0.02em; }
.stat-delta { font-size: ${typography.captionSize}; margin-top: 2px; }

/* Barra de herramientas de tabla */
.toolbar { display: flex; align-items: center; gap: ${spacing.sm}; flex-wrap: wrap; padding: ${spacing.md};
  border-bottom: 1px solid var(--n-border); }
.search { display: flex; align-items: center; gap: ${spacing.xs}; flex: 1 1 200px; min-width: 0;
  border: 1px solid var(--n-borderStrong); border-radius: ${radius.md}; padding: ${isMobile ? '10px' : '8px'} ${spacing.sm};
  color: var(--n-textFaint); background: var(--n-surface); ${isMobile ? 'min-height: 44px;' : ''} }
.search-text { font-size: ${typography.labelSize}; }
.chip { font-size: ${typography.captionSize}; color: var(--n-textMuted); background: var(--n-surfaceSubtle);
  border: 1px solid var(--n-border); border-radius: ${radius.pill}; padding: ${isMobile ? '8px 12px' : '4px 10px'};
  ${isMobile ? 'min-height: 36px; display: inline-flex; align-items: center;' : ''} }

/* Tabla (escritorio) / fichas (movil) */
.table-wrap { width: 100%; overflow-x: auto; }
table.data { width: 100%; border-collapse: collapse; font-size: ${typography.bodySize}; }
table.data th { text-align: left; font-size: ${typography.captionSize}; text-transform: uppercase;
  letter-spacing: 0.04em; color: var(--n-textMuted); font-weight: ${typography.labelWeight};
  padding: ${spacing.sm} ${spacing.md}; background: var(--n-surfaceSubtle); border-bottom: 1px solid var(--n-border);
  white-space: nowrap; }
table.data td { padding: ${spacing.sm} ${spacing.md}; border-bottom: 1px solid var(--n-border); vertical-align: middle; }
table.data tr:last-child td { border-bottom: 0; }
table.data .num { text-align: right; font-variant-numeric: tabular-nums; }
${isMobile
    ? `table.data thead { display: none; }
table.data, table.data tbody, table.data tr, table.data td { display: block; width: 100%; }
table.data tr { border: 1px solid var(--n-border); border-radius: ${radius.md}; padding: ${spacing.sm};
  margin-bottom: ${spacing.sm}; background: var(--n-surface); }
table.data td { border: 0; display: flex; justify-content: space-between; gap: ${spacing.md};
  padding: ${spacing.xs} ${spacing.xs}; text-align: right; }
table.data td::before { content: attr(data-label); font-size: ${typography.captionSize};
  color: var(--n-textMuted); text-align: left; font-weight: ${typography.labelWeight}; }
table.data .num { text-align: right; }`
    : ''}
.pagination { display: flex; align-items: center; justify-content: space-between; gap: ${spacing.sm};
  padding: ${spacing.sm} ${spacing.md}; border-top: 1px solid var(--n-border);
  font-size: ${typography.captionSize}; color: var(--n-textMuted); }
.pager { display: flex; gap: ${spacing.xs}; }
.pager span { border: 1px solid var(--n-border); border-radius: ${radius.sm}; padding: 2px ${spacing.sm};
  background: var(--n-surface); }
.pager span.is-active { background: var(--a-surface); color: var(--a-strong); border-color: var(--a-base)33; }

/* Badges */
.badge { display: inline-flex; align-items: center; gap: ${spacing.xs}; font-size: ${typography.captionSize};
  font-weight: ${typography.labelWeight}; border-radius: ${radius.pill}; padding: 2px ${spacing.sm}; white-space: nowrap; }
.badge-neutral { background: var(--n-surfaceSubtle); color: var(--n-textMuted); border: 1px solid var(--n-border); }
.badge-success { background: var(--s-successSurface); color: var(--s-successText); }
.badge-warning { background: var(--s-warningSurface); color: var(--s-warningText); }
.badge-danger { background: var(--s-dangerSurface); color: var(--s-dangerText); }
.badge-info { background: var(--s-infoSurface); color: var(--s-infoText); }

/* Formularios */
.form-grid { display: grid; gap: ${spacing.md}; grid-template-columns: ${isMobile ? '1fr' : 'repeat(auto-fit, minmax(240px, 1fr))'}; }
.field { display: flex; flex-direction: column; gap: ${spacing.xs}; min-width: 0; }
.field-label { font-size: ${typography.labelSize}; font-weight: ${typography.labelWeight}; color: var(--n-text); }
.field-required { color: var(--s-dangerText); }
.input { border: 1px solid var(--n-borderStrong); border-radius: ${radius.md}; background: var(--n-surface);
  padding: ${isMobile ? '12px' : '9px'} ${spacing.sm}; font-size: ${typography.bodySize}; color: var(--n-text);
  ${isMobile ? 'min-height: 44px;' : ''} display: flex; align-items: center; justify-content: space-between; gap: ${spacing.sm}; }
.input.is-placeholder { color: var(--n-textFaint); }
.input.is-error { border-color: var(--s-dangerText); }
.input-area { min-height: 76px; align-items: flex-start; }
.field-help { font-size: ${typography.captionSize}; color: var(--n-textMuted); }
.field-error { font-size: ${typography.captionSize}; color: var(--s-dangerText); }
.checkbox-row { display: flex; align-items: center; gap: ${spacing.sm}; }
.checkbox { width: 18px; height: 18px; border: 1px solid var(--n-borderStrong); border-radius: ${radius.sm};
  background: var(--n-surface); flex: none; display: inline-flex; align-items: center; justify-content: center;
  color: var(--a-base); }
.form-foot { display: flex; justify-content: flex-end; gap: ${spacing.sm}; padding-top: ${spacing.md};
  border-top: 1px solid var(--n-border); margin-top: ${spacing.md}; }

/* Listas y detalle */
.rows { display: flex; flex-direction: column; }
.row-item { display: flex; align-items: center; gap: ${spacing.md}; padding: ${spacing.md};
  border-bottom: 1px solid var(--n-border); }
.row-item:last-child { border-bottom: 0; }
.row-main { min-width: 0; flex: 1; }
.row-primary { font-weight: ${typography.labelWeight}; }
.row-secondary { font-size: ${typography.captionSize}; color: var(--n-textMuted); }
.row-meta { font-size: ${typography.captionSize}; color: var(--n-textFaint); font-variant-numeric: tabular-nums;
  white-space: nowrap; }
dl.detail { display: grid; grid-template-columns: ${isMobile ? '1fr' : 'minmax(140px, 220px) 1fr'};
  gap: ${spacing.sm} ${spacing.md}; margin: 0; }
dl.detail dt { font-size: ${typography.captionSize}; color: var(--n-textMuted); }
dl.detail dd { margin: 0; }

/* Pestanas */
.tabs { display: flex; gap: ${spacing.xs}; border-bottom: 1px solid var(--n-border); overflow-x: auto; }
.tab { font-size: ${typography.labelSize}; font-weight: ${typography.labelWeight}; color: var(--n-textMuted);
  padding: ${spacing.sm} ${spacing.md}; border-bottom: 2px solid transparent; white-space: nowrap;
  ${isMobile ? 'min-height: 44px; display: inline-flex; align-items: center;' : ''} }
.tab.is-active { color: var(--a-strong); border-bottom-color: var(--a-base); }

/* Estados */
.state-banner { display: flex; align-items: flex-start; gap: ${spacing.sm}; border-radius: ${radius.lg};
  padding: ${spacing.md}; font-size: ${typography.bodySize}; }
.state-banner.is-error { background: var(--s-dangerSurface); color: var(--s-dangerText); }
.state-banner.is-success { background: var(--s-successSurface); color: var(--s-successText); }
.state-title { font-weight: ${typography.labelWeight}; }
.empty { text-align: center; padding: ${spacing.xxl} ${spacing.md}; color: var(--n-textMuted); }
.empty-mark { width: 44px; height: 44px; border-radius: ${radius.pill}; background: var(--n-surfaceSubtle);
  color: var(--n-textFaint); display: inline-flex; align-items: center; justify-content: center;
  margin-bottom: ${spacing.sm}; }
.empty-title { font-size: ${typography.titleSize}; font-weight: ${typography.titleWeight}; color: var(--n-text);
  margin: 0 0 ${spacing.xs}; }
.skeleton { background: var(--n-surfaceSunken); border-radius: ${radius.sm}; height: 12px; }
.skeleton.is-wide { width: 100%; }
.skeleton.is-half { width: 50%; }
.skeleton.is-short { width: 28%; }
.skeleton-rows { display: flex; flex-direction: column; gap: ${spacing.md}; }
.skeleton-row { display: flex; gap: ${spacing.md}; align-items: center; }
.skeleton-chip { width: 32px; height: 32px; border-radius: ${radius.pill}; background: var(--n-surfaceSunken); flex: none; }

/* Anotaciones */
.ann { display: inline-flex; align-items: center; justify-content: center; min-width: 18px; height: 18px;
  border-radius: ${radius.pill}; background: var(--a-base); color: var(--a-onBase);
  font-size: 11px; font-weight: 600; margin-left: ${spacing.xs}; padding: 0 5px; vertical-align: middle; }
.ann-list { margin-top: ${spacing.lg}; }
.ann-list ol { margin: 0; padding-left: ${spacing.lg}; display: flex; flex-direction: column; gap: ${spacing.sm}; }
.ann-list li { font-size: ${typography.captionSize}; color: var(--n-textMuted); }
.ann-ref { font-family: ${typography.fontMono}; font-size: 11px; color: var(--a-strong);
  background: var(--a-surface); border-radius: ${radius.sm}; padding: 1px 5px; margin-left: ${spacing.xs}; }
`.trim();
}

module.exports = { buildStyles };
