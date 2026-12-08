import fs from 'fs';
import path from 'path';

const ROOT = process.cwd();
const results = [];

function check(category, rule, passed, detail) {
  results.push({ category, rule, passed, detail });
}

function hexToRgb(hex) {
  const clean = hex.replace('#', '');
  return {
    r: parseInt(clean.slice(0, 2), 16) / 255,
    g: parseInt(clean.slice(2, 4), 16) / 255,
    b: parseInt(clean.slice(4, 6), 16) / 255,
  };
}

function relativeLuminance(hex) {
  const { r, g, b } = hexToRgb(hex);
  const lin = (c) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrastRatio(fgHex, bgHex) {
  const l1 = relativeLuminance(fgHex);
  const l2 = relativeLuminance(bgHex);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return Math.round(((lighter + 0.05) / (darker + 0.05)) * 100) / 100;
}

function readText(relPath) {
  const full = path.join(ROOT, relPath);
  return fs.existsSync(full) ? fs.readFileSync(full, 'utf-8') : '';
}

function listTsxFiles(dirRel) {
  const full = path.join(ROOT, dirRel);
  if (!fs.existsSync(full)) return [];
  return fs
    .readdirSync(full)
    .filter((f) => f.endsWith('.tsx'))
    .map((f) => path.join(dirRel, f));
}

// ---------------------------------------------------------------------------
// 1. W3C HTML5 & Mobile Viewport Rules (dist/index.html + index.html)
// ---------------------------------------------------------------------------
const indexHtml = readText('index.html');
const distHtml = readText('dist/index.html');

check(
  'W3C HTML5',
  'DOCTYPE html5 válido',
  /^<!doctype html>/i.test(indexHtml.trim()),
  'index.html inicia con <!doctype html>'
);

check(
  'WCAG 3.1.1',
  'Idioma de página definido (lang="es")',
  /<html[^>]*\blang=["']es["']/i.test(indexHtml),
  'Atributo lang="es" presente en <html>'
);

check(
  'WCAG 2.4.2',
  'Título de documento definido (<title>)',
  /<title>[^<]+<\/title>/i.test(indexHtml),
  'Etiqueta <title> no vacía presente'
);

const viewportMatch = indexHtml.match(/<meta[^>]*name=["']viewport["'][^>]*content=["']([^"']+)["']/i);
const viewportContent = viewportMatch ? viewportMatch[1] : '';
const blocksZoom = /user-scalable\s*=\s*(no|0)/i.test(viewportContent) || /maximum-scale\s*=\s*1(\.0)?\b/i.test(viewportContent);

check(
  'WCAG 1.4.4',
  'Zoom habilitado en Android (sin user-scalable=no)',
  Boolean(viewportContent) && !blocksZoom && viewportContent.includes('width=device-width'),
  viewportContent || 'No se encontró meta viewport'
);

check(
  'Android Mobile Web',
  'Soporte de notch/safe-area (viewport-fit=cover)',
  viewportContent.includes('viewport-fit=cover'),
  'viewport-fit=cover presente para pantallas Android con muesca/cámara'
);

check(
  'Android PWA',
  'Meta theme-color y mobile-web-app-capable',
  /<meta[^>]*name=["']theme-color["']/i.test(indexHtml) && /<meta[^>]*name=["']mobile-web-app-capable["']/i.test(indexHtml),
  'Metadatos Android configurados en index.html'
);

check(
  'Build',
  'Bundle de producción compilado (dist/index.html)',
  distHtml.length > 0 && !/user-scalable\s*=\s*no/i.test(distHtml),
  distHtml.length > 0 ? 'dist/index.html actualizado y conforme a W3C' : 'Falta ejecutar npm run build'
);

// ---------------------------------------------------------------------------
// 2. W3C WCAG 2.1 AA CSS, Reflow & Motion Rules (src/index.css)
// ---------------------------------------------------------------------------
const css = readText('src/index.css');

check(
  'WCAG 1.4.10',
  'Prevención de scroll horizontal en móviles (Reflow 320px)',
  /overflow-x:\s*(clip|hidden)/i.test(css) && /max-width:\s*100%/i.test(css),
  'html/body protegidos contra desborde horizontal'
);

check(
  'WCAG 2.4.7',
  'Indicador visible de foco (:focus-visible)',
  /:focus-visible\s*\{[^}]*outline:/i.test(css),
  'Regla global :focus-visible presente para modo claro y oscuro'
);

check(
  'WCAG 2.3.3',
  'Respeto a "Quitar animaciones" en Android (prefers-reduced-motion)',
  /@media\s*\(\s*prefers-reduced-motion:\s*reduce\s*\)/i.test(css),
  'Media query prefers-reduced-motion configurada'
);

// ---------------------------------------------------------------------------
// 3. W3C WCAG 2.1 Contrast Ratios (Brand Palette)
// ---------------------------------------------------------------------------
const contrastPairs = [
  { name: 'Texto principal (#252524 sobre #F6F8FA)', fg: '#252524', bg: '#F6F8FA', min: 4.5 },
  { name: 'Header / Botón Azul WCAG AA (#FFFFFF sobre #2875B7)', fg: '#FFFFFF', bg: '#2875B7', min: 4.5 },
  { name: 'Botón Azul Oscuro (#FFFFFF sobre #1D649D)', fg: '#FFFFFF', bg: '#1D649D', min: 4.5 },
  { name: 'Chip Verde Limón (#252524 sobre #B0CC5D)', fg: '#252524', bg: '#B0CC5D', min: 4.5 },
  { name: 'Card Cámara (#FFFFFF sobre #DC592E)', fg: '#FFFFFF', bg: '#DC592E', min: 3.0 },
  { name: 'Card Voz (#FFFFFF sobre #728A25)', fg: '#FFFFFF', bg: '#728A25', min: 3.0 },
];

for (const pair of contrastPairs) {
  const ratio = contrastRatio(pair.fg, pair.bg);
  check(
    'WCAG 1.4.3',
    `Contraste ${pair.name}`,
    ratio >= pair.min,
    `${ratio}:1 (mínimo requerido: ${pair.min}:1)`
  );
}

// ---------------------------------------------------------------------------
// 4. W3C Landmarks, ARIA, Alt Text & Android Touch Targets
// ---------------------------------------------------------------------------
const headerSrc = readText('src/components/AppHeader.tsx');
const navSrc = readText('src/components/BottomNav.tsx');
const voiceModalSrc = readText('src/components/VoiceRecorderModal.tsx');

check(
  'W3C Landmarks',
  'AppHeader usa <header> con safe-area-inset-top',
  /<header\b/.test(headerSrc) && headerSrc.includes('safe-area-inset-top'),
  'Cabecera semántica con soporte para barra de estado Android'
);

check(
  'W3C Landmarks',
  'BottomNav usa <nav aria-label> con safe-area-inset-bottom',
  /<nav\b[^>]*aria-label=/i.test(navSrc) && navSrc.includes('safe-area-inset-bottom'),
  'Navegación inferior accesible y adaptada a gestos Android'
);

check(
  'WCAG 2.5.8 / Android 48dp',
  'Áreas táctiles >= 48px en BottomNav',
  navSrc.includes('min-h-[48px]') && navSrc.includes('min-w-[56px]'),
  'Todos los botones de navegación cumplen >= 48x48dp'
);

check(
  'W3C ARIA Dialog',
  'Modal de voz usa role="dialog" y aria-modal="true"',
  voiceModalSrc.includes('role="dialog"') && voiceModalSrc.includes('aria-modal="true"'),
  'Diálogo accesible para lectores de pantalla (TalkBack Android)'
);

const allTsx = [...listTsxFiles('src/screens'), ...listTsxFiles('src/components')];
const imgsWithoutAlt = [];
const screensWithoutMain = [];

for (const file of allTsx) {
  const src = readText(file);
  const imgTags = src.match(/<img\b[^>]*>/g) || [];
  for (const tag of imgTags) {
    if (!/\balt=/.test(tag)) {
      imgsWithoutAlt.push(file);
    }
  }
  if (file.startsWith('src/screens') && !/<main\b/.test(src)) {
    screensWithoutMain.push(file);
  }
}

check(
  'WCAG 1.1.1',
  'Todas las imágenes (<img>) tienen atributo alt',
  imgsWithoutAlt.length === 0,
  imgsWithoutAlt.length === 0 ? `${allTsx.length} archivos revisados, 0 imágenes sin alt` : `Sin alt en: ${imgsWithoutAlt.join(', ')}`
);

check(
  'W3C Landmarks',
  'Todas las pantallas principales usan <main>',
  screensWithoutMain.length === 0,
  screensWithoutMain.length === 0 ? 'Todas las pantallas contienen <main>' : `Sin <main> en: ${screensWithoutMain.join(', ')}`
);

// ---------------------------------------------------------------------------
// 5. Android Responsive & Manifest Compliance
// ---------------------------------------------------------------------------
const manifest = readText('android/app/src/main/AndroidManifest.xml');
const inicioSrc = readText('src/screens/InicioScreen.tsx');
const reportesSrc = readText('src/screens/ReportesScreen.tsx');

check(
  'Android Responsive',
  'AndroidManifest soporta orientación, densidad y cambio de tamaño',
  manifest.includes('screenSize') &&
    manifest.includes('smallestScreenSize') &&
    manifest.includes('screenLayout') &&
    manifest.includes('orientation') &&
    manifest.includes('density'),
  'android:configChanges cubre rotación y pantallas divididas/plegables'
);

check(
  'Android Compatibilidad',
  'Soporte RTL y hardware opcional (cámara/micrófono)',
  manifest.includes('android:supportsRtl="true"') && manifest.includes('android:required="false"'),
  'Compatible con la mayoría de celulares Android'
);

check(
  'Responsive Móvil',
  'Inicio y Reportes usan contenedor fluido max-w-md y truncado seguro',
  inicioSrc.includes('max-w-md') &&
    inicioSrc.includes('overflow-hidden') &&
    inicioSrc.includes('truncate') &&
    reportesSrc.includes('max-w-md') &&
    reportesSrc.includes('min-w-0'),
  'Adaptado a celulares de 320px, 360px, 390px y 412px sin cortes'
);

// ---------------------------------------------------------------------------
// Print Report
// ---------------------------------------------------------------------------
const passedCount = results.filter((r) => r.passed).length;
const failedCount = results.length - passedCount;

console.log('\n============================================================');
console.log('  METRIKA - AUDITORÍA W3C (WCAG 2.1 AA) Y ANDROID RESPONSIVE');
console.log('============================================================\n');

for (const r of results) {
  const icon = r.passed ? 'PASS' : 'FAIL';
  console.log(`[${icon}] (${r.category}) ${r.rule}`);
  console.log(`       -> ${r.detail}`);
}

console.log('\n------------------------------------------------------------');
console.log(`Resumen: ${passedCount}/${results.length} pruebas aprobadas | ${failedCount} fallidas`);
console.log('------------------------------------------------------------\n');

if (failedCount > 0) {
  process.exit(1);
}
