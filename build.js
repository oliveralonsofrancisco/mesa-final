// node build.js  ->  dist/mesa-final.html (artifact de claude.ai), dist/preview.html e index.html (página completa, todo en línea)
const fs = require('fs');
const path = require('path');
const src = (f) => fs.readFileSync(path.join(__dirname, 'src', f), 'utf8');
const CSS = ['tokens.css', 'table.css', 'views.css'];
const JS = ['engine.js', 'ai.js', 'game.js', 'coach.js', 'store.js', 'ui-kit.js', 'views.js', 'app.js'];
const css = CSS.filter((f) => fs.existsSync(path.join(__dirname, 'src', f))).map((f) => `/* ==== ${f} ==== */\n` + src(f)).join('\n');
const js = JS.filter((f) => fs.existsSync(path.join(__dirname, 'src', f))).map((f) => `/* ==== ${f} ==== */\n` + src(f)).join('\n;\n').replace(/<\/script/gi, '<\\/script');
let html = src('index.html').replace('/*@@CSS@@*/', () => css).replace('/*@@JS@@*/', () => js);
fs.mkdirSync(path.join(__dirname, 'dist'), { recursive: true });
fs.writeFileSync(path.join(__dirname, 'dist', 'mesa-final.html'), html);
// Versión para abrir en un navegador local (file://) con el esqueleto que añade el artifact al publicar
const full = '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"></head><body>' + html + '</body></html>';
fs.writeFileSync(path.join(__dirname, 'dist', 'preview.html'), full);
// index.html en la raíz: es lo que sirve GitHub Pages
fs.writeFileSync(path.join(__dirname, 'index.html'), full);
console.log('dist/mesa-final.html', (html.length / 1024).toFixed(1) + ' KB');
