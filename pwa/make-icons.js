// node pwa/make-icons.js -> pwa/icon-*.png (iconos de la app instalable, dibujados con el logo de la mesa)
const path = require('path');
const { chromium } = require('playwright-core');
const EXE = process.env.CHROMIUM_PATH || process.env.HOME + '/Library/Caches/ms-playwright/chromium_headless_shell-1223/chrome-headless-shell-mac-arm64/chrome-headless-shell';
const MARK = (pad) => `<svg viewBox="0 0 40 40" style="width:${100 - pad * 2}%;height:${100 - pad * 2}%">
  <circle cx="20" cy="20" r="18" fill="none" stroke="#eef1f3" stroke-width="1.5" opacity=".35"/>
  <circle cx="20" cy="20" r="13.5" fill="none" stroke="#e2b354" stroke-width="3" stroke-dasharray="5.3 5.3"/>
  <path d="M20 11.5c3.6 4.2 7 6.6 7 10a4 4 0 0 1-6 3.4l1 3.6h-4l1-3.6a4 4 0 0 1-6-3.4c0-3.4 3.4-5.8 7-10z" fill="#e2b354"/></svg>`;
const page = (pad, round) => `<html><body style="margin:0"><div style="width:100vw;height:100vh;display:grid;place-items:center;
  background:radial-gradient(ellipse 70% 60% at 50% 40%, #13241e, #06080a 75%);${round ? 'border-radius:22%;' : ''}">${MARK(pad)}</div></body></html>`;
(async () => {
  const b = await chromium.launch({ executablePath: EXE });
  for (const [name, size, pad] of [['icon-192', 192, 10], ['icon-512', 512, 10], ['icon-maskable-512', 512, 20], ['apple-touch-icon', 180, 12]]) {
    const p = await b.newPage({ viewport: { width: size, height: size } });
    await p.setContent(page(pad));
    await p.screenshot({ path: path.join(__dirname, name + '.png') });
    await p.close();
  }
  await b.close();
  console.log('iconos en pwa/');
})();
