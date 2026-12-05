// node build.js  ->  dist/mesa-final.html (artifact de claude.ai), dist/preview.html e index.html (página completa, todo en línea)
const fs = require('fs');
const path = require('path');
const src = (f) => fs.readFileSync(path.join(__dirname, 'src', f), 'utf8');
const CSS = ['tokens.css', 'table.css', 'views.css', 'train.css', 'replay.css'];
const JS = ['engine.js', 'ai.js', 'game.js', 'coach.js', 'train.js', 'replay.js', 'store.js', 'ui-kit.js', 'views.js', 'app.js', 'train-ui.js', 'replay-ui.js'];
const css = CSS.filter((f) => fs.existsSync(path.join(__dirname, 'src', f))).map((f) => `/* ==== ${f} ==== */\n` + src(f)).join('\n');
const js = JS.filter((f) => fs.existsSync(path.join(__dirname, 'src', f))).map((f) => `/* ==== ${f} ==== */\n` + src(f)).join('\n;\n').replace(/<\/script/gi, '<\\/script');
let html = src('index.html').replace('/*@@CSS@@*/', () => css).replace('/*@@JS@@*/', () => js);
fs.mkdirSync(path.join(__dirname, 'dist'), { recursive: true });
fs.writeFileSync(path.join(__dirname, 'dist', 'mesa-final.html'), html);
// Versión para abrir en un navegador local (file://) con el esqueleto que añade el artifact al publicar
const full = '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"></head><body>' + html + '</body></html>';
fs.writeFileSync(path.join(__dirname, 'dist', 'preview.html'), full);
// index.html en la raíz: es lo que sirve GitHub Pages. Lleva además lo de la app instalable (PWA):
// manifiesto, iconos, metadatos de iOS y el service worker (sw.js, con la versión del build para que se actualice)
const version = require('crypto').createHash('sha1').update(html).digest('hex').slice(0, 10);
const pwaHead = [
  '<link rel="manifest" href="manifest.webmanifest">',
  '<link rel="icon" type="image/png" sizes="192x192" href="pwa/icon-192-v2.png">',
  '<link rel="apple-touch-icon" href="pwa/apple-touch-icon-v2.png">',
  '<meta name="theme-color" content="#06080a">',
  '<meta name="mobile-web-app-capable" content="yes">',
  '<meta name="apple-mobile-web-app-capable" content="yes">',
  '<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">',
  '<meta name="apple-mobile-web-app-title" content="Mesa Final">',
  // Instalada, la página ocupa toda la pantalla (también bajo la muesca y la barra de estado): respetar las zonas seguras
  '<style>@media (display-mode: standalone), (display-mode: fullscreen) { body { padding: env(safe-area-inset-top, 0px) env(safe-area-inset-right, 0px) 0 env(safe-area-inset-left, 0px); } }',
  '@media (display-mode: standalone) and (orientation: landscape) and (max-height: 560px), (display-mode: fullscreen) and (orientation: landscape) and (max-height: 560px) { body[data-view="table"] { padding: 0; } }</style>',
].join('');
const swReg = "<script>if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));</script>";
const pwa = full.replace('</head>', pwaHead + '</head>').replace('</body>', swReg + '</body>');
fs.writeFileSync(path.join(__dirname, 'index.html'), pwa);
fs.writeFileSync(path.join(__dirname, 'sw.js'), src('sw.js').replace('/*@@VERSION@@*/', version));
console.log('dist/mesa-final.html', (html.length / 1024).toFixed(1) + ' KB');
