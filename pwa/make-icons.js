// node pwa/make-icons.js -> pwa/*-v2.png: iconos de la app instalable, iguales a la marca del panel lateral
// (ficha dorada con la pica y «MESA FINAL» en Big Shoulders Display). El sufijo -v2 obliga al móvil a descargarlos de nuevo.
const path = require('path');
const { chromium } = require('playwright-core');
const EXE = process.env.CHROMIUM_PATH || process.env.HOME + '/Library/Caches/ms-playwright/chromium_headless_shell-1223/chrome-headless-shell-mac-arm64/chrome-headless-shell';
const MARK = `<svg viewBox="0 0 40 40" style="width:100%;height:100%;display:block">
  <circle cx="20" cy="20" r="18" fill="none" stroke="#eef1f3" stroke-width="1.5" opacity=".35"/>
  <circle cx="20" cy="20" r="13.5" fill="none" stroke="#e2b354" stroke-width="3" stroke-dasharray="5.3 5.3"/>
  <path d="M20 11.5c3.6 4.2 7 6.6 7 10a4 4 0 0 1-6 3.4l1 3.6h-4l1-3.6a4 4 0 0 1-6-3.4c0-3.4 3.4-5.8 7-10z" fill="#e2b354"/></svg>`;
// safe: fracción del lado que ocupa el conjunto (los iconos «maskable» de Android recortan los bordes)
const page = (safe) => `<html><head><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Big+Shoulders+Display:wght@800&display=block"></head>
<body style="margin:0"><div style="width:100vw;height:100vh;display:grid;place-items:center;
  background:radial-gradient(ellipse 75% 65% at 50% 38%, #122a22, #0b0f12 62%, #06080a)">
  <div style="width:${safe * 100}vw;display:grid;justify-items:center;gap:${safe * 5}vw">
    <div style="width:${safe * 62}vw;height:${safe * 62}vw">${MARK}</div>
    <div style="font:800 ${safe * 17.5}vw/1 'Big Shoulders Display',sans-serif;letter-spacing:.06em;color:#eef1f3;text-transform:uppercase;white-space:nowrap">Mesa Final</div>
  </div></div></body></html>`;
(async () => {
  const b = await chromium.launch({ executablePath: EXE });
  for (const [name, size, safe] of [['icon-192-v2', 192, 0.8], ['icon-512-v2', 512, 0.8], ['icon-maskable-512-v2', 512, 0.62], ['apple-touch-icon-v2', 180, 0.8]]) {
    const p = await b.newPage({ viewport: { width: size, height: size } });
    await p.setContent(page(safe));
    await p.evaluate(() => document.fonts.ready);
    await p.waitForTimeout(300);
    await p.screenshot({ path: path.join(__dirname, name + '.png') });
    await p.close();
  }
  await b.close();
  console.log('iconos en pwa/');
})();
