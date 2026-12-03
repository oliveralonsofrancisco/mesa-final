// Comprobaciones de interfaz de la revisión adversarial (Chromium headless sobre dist/preview.html).
//   node build.js && node test/ui-review.js
// Cada bloque reproduce un hallazgo de la revisión y comprueba que está corregido: Intro sin preparar, atajos dentro del campo de importe,
// importe tecleado en vivo, pista gratuita preflop, notación de manos, salto de maquetación, veredicto frente al rótulo del ganador,
// orden y altura de la cabina del coach, HUD con teclado, formato de porcentajes y plurales, cuenta atrás del fin de torneo y ritmo.
const H = require('./ui-helpers.js');
const { chromium, EXE, open, check, noHScroll, waitState, textOf, goTo } = H;

const pressed = (page, group, text) => page.click(`[aria-label="${group}"] button:has-text("${text}")`);

// Arranca un torneo rápido (animación mínima) con los ajustes dados
async function start(page, o = {}) {
  await page.click('.diff[data-d="' + (o.diff || 'normal') + '"]');
  await pressed(page, 'Número de rivales', String(o.bots || 3));
  await pressed(page, 'Velocidad de ciegas', o.blinds || 'Turbo');
  await pressed(page, 'Velocidad de animación', 'Mínima');
  if (o.coach) await pressed(page, 'Ayuda del coach', o.coach);
  await page.click('.lobby__go');
  await page.waitForSelector('#view-table .seat', { timeout: 8000 });
}

// Pasa (retirándose o pagando lo mínimo) hasta que el turno cumple `pred(estado)` o se acaban los intentos
async function untilTurn(page, pred, max = 60) {
  for (let i = 0; i < max; i++) {
    const st = await waitState(page, 60000);
    if (st === 'end') return null;
    if (st === 'watch') { await page.click('.abar__advance:not([hidden])').catch(() => {}); await page.waitForTimeout(60); continue; }
    await page.waitForTimeout(120);
    const s = await page.evaluate(() => {
      const q = (sel) => document.querySelector(sel);
      return {
        fold: !q('.abar__act:nth-child(1)').disabled, raise: !q('.abar__raise').disabled, street: document.querySelectorAll('#view-table .tbl__board .pk-card:not(.is-ghost)').length,
        call: (q('.abar__call') || {}).textContent || '', hasQuick: document.querySelectorAll('.abar__q').length,
      };
    });
    if (pred(s)) return s;
    await page.click(s.fold ? '.abar__act:nth-child(1)' : '.abar__call');
    await page.waitForTimeout(60);
  }
  return null;
}

const rowTop = (page) => page.evaluate(() => Math.round(document.querySelector('.abar__row').getBoundingClientRect().top));

(async () => {
  const browser = await chromium.launch({ executablePath: EXE });
  const t0 = Date.now();

  // ---------- Formatos puros (ui-kit) ----------
  {
    const { page, ctx } = await open(browser, { width: 1280, height: 800 });
    const f = await page.evaluate(() => ({
      pct: PK.UI.pct(0.55), pct1: PK.UI.pct(0.2074, 1), s0: PK.UI.signed(-0.01, 1), s1: PK.UI.signed(0.04, 1), s2: PK.UI.signed(-1.84, 1), s3: PK.UI.signed(0, 1),
    }));
    check(f.pct === '55 %' && f.pct1 === '20,7 %', 'PK.UI.pct separa el % con un espacio duro (' + JSON.stringify([f.pct, f.pct1]) + ')');
    check(f.s0 === '±0,0' && f.s1 === '±0,0' && f.s2 === '−1,8' && f.s3 === '±0,0', 'PK.UI.signed no pinta «−0,0» (' + JSON.stringify([f.s0, f.s1, f.s2, f.s3]) + ')');
    // Plurales e insignias del informe
    const html = await page.evaluate(() => {
      const box = document.createElement('div'); document.body.appendChild(box);
      const rep = { id: 'x', startedAt: '2026-12-01T10:00:00Z', endedAt: '2026-12-01T10:05:00Z', place: 4, numPlayers: 6, won: false, itm: false, handsPlayed: 1, decisions: 1, correct: 1, accuracy: 1, score: 100, grade: { letter: '—', verdict: 'Muestra corta' }, provisional: true,
        difficulty: 'normal', evLossBB: 0, evLossPer100: 0, byStreet: {}, byAction: {}, leaks: [], topMistakes: [], bestPlays: [], style: { vpip: 1, pfr: 0, af: 0, wtsd: 0, hands: 1 }, chipHistory: [], opponents: [{ seat: 1, name: 'Rival', profile: 'solido', skill: 0.5, place: 1, vpip: 0.2, pfr: 0.1, af: 2, hands: 1 }] };
      PK.Views.renderReport(box, rep, {});
      const a = box.innerText;
      const stats = document.createElement('div'); document.body.appendChild(stats);
      PK.Views.renderStats(stats, [rep], {});
      return { report: a, stats: stats.innerText };
    });
    check(!/\b1 manos\b/.test(html.report) && /\b1 mano\b/.test(html.report), 'informe: «1 mano» en singular');
    check(!/\b1 manos\b/.test(html.stats) && !/\b1 decisiones\b/.test(html.stats) && /1 mano\b/.test(html.stats), 'estadísticas: plurales correctos con 1 mano y 1 decisión');
    check(/Muestra corta/.test(html.report), 'informe provisional: avisa de la muestra corta');
    check(!/Tú\s*\n\s*Tú/.test(html.report), 'la fila del héroe no repite «Tú»');
    check(!/\d+,\dº/.test(html.stats), 'el puesto medio no lleva ordinal sobre un decimal');
    await ctx.close();
  }

  // ---------- Mesa: teclado, importe, pistas y maquetación (1440x900) ----------
  {
    const { page, errors, ctx } = await open(browser, { width: 1440, height: 900 });
    await start(page, { bots: 3, coach: 'Siempre' });
    const s1 = await untilTurn(page, (s) => s.fold && s.raise);
    check(!!s1, 'llega un turno con retirarse y subir disponibles');
    if (s1) {
      await page.waitForSelector('.cam', { timeout: 8000 });
      // Intro sin preparar nada no hace nada
      const before = await page.evaluate(() => document.querySelector('.abar').className);
      await page.keyboard.press('Enter');
      await page.waitForTimeout(300);
      const after = await page.evaluate(() => document.querySelector('.abar').className);
      check(!/is-wait/.test(before) && !/is-wait/.test(after), 'Intro sin preparar una subida no ejecuta nada (' + after + ')');
      // Letra de la mano del héroe: sin mayúsculas forzadas
      const hand = await page.evaluate(() => { const el = document.querySelector('#view-table .seat.is-hero .seat__hand'); return { txt: el.textContent, tt: getComputedStyle(el).textTransform }; });
      // Preflop la notación es la clase de la mano ('A8o'): sin mayúsculas forzadas no se confunde con 'A80'
      check(hand.tt === 'none' && (s1.street > 0 || /^[2-9TJQKA]{2}[so]?\b/.test(hand.txt)), 'la mano del héroe conserva la notación (' + hand.txt + ', text-transform ' + hand.tt + ')');
      // Importe tecleado: se aplica en vivo y avisa del mínimo
      await page.keyboard.press('r');
      check(await page.evaluate(() => document.activeElement === document.querySelector('.abar .input')), 'R enfoca el campo de importe');
      await page.keyboard.type('1');
      const typed = await page.evaluate(() => ({ note: document.querySelector('.abar__note').textContent, clamped: document.querySelector('.abar .input').classList.contains('is-clamped'), val: document.querySelector('.abar .input').value }));
      check(typed.val === '1' && typed.clamped && /Mínimo/.test(typed.note), 'un importe por debajo del mínimo se avisa («' + typed.note + '»)');
      await page.keyboard.type('x');
      check(await page.evaluate(() => document.querySelector('.abar .input').value) === '1', 'el campo de importe solo admite cifras');
      // F dentro del campo es el atajo de retirarse
      const n0 = await page.evaluate(() => PK.App.state.run.session.decisions.length);
      await page.keyboard.press('f');
      const decided = await page.waitForFunction((n) => { const d = PK.App.state.run.session.decisions; return d.length > n ? d[d.length - 1].chosen.type : false; }, n0, { timeout: 3000 }).then((h) => h.jsonValue()).catch(() => null);
      check(decided === 'fold', 'tras pulsar R, la tecla F retira al héroe en vez de escribir una «f» (decisión: ' + decided + ')');
      const info = await page.waitForFunction(() => { const i = document.querySelector('.abar__info').textContent; return /^Tu jugada: /.test(i) ? i : false; }, null, { timeout: 3000 }).then((h) => h.jsonValue()).catch(() => null);
      check(!!info && !/\(.*\(/.test(info), 'el veredicto de la jugada aparece en la barra de acciones, sin paréntesis anidados («' + info + '»)');
    }
    // El aviso de la jugada ya no se pinta sobre la mesa (tapaba el rótulo del ganador y las fichas): va en la línea de la barra de acciones
    check(await page.evaluate(() => !document.querySelector('#view-table .verdict')), 'la mesa no lleva ningún aviso flotante encima del rótulo del ganador');
    const sawBanner = await page.waitForFunction(() => !!document.querySelector('.banner:not([hidden])'), null, { timeout: 60000 }).then(() => true).catch(() => false);
    check(sawBanner, 'sale el rótulo del ganador de la mano');
    check(errors.length === 0, 'mesa: 0 errores de consola (' + errors.join(' | ') + ')');
    await ctx.close();
  }

  // ---------- A petición: pista preflop y salto de maquetación ----------
  {
    const { page, errors, ctx } = await open(browser, { width: 1280, height: 800 });
    await start(page, { bots: 2, coach: 'A petición' });
    const s = await untilTurn(page, (x) => x.street === 0);
    check(!!s, 'a petición: llega un turno preflop');
    if (s) {
      const hand = (await textOf(page, '#view-table .seat.is-hero .seat__hand')).trim();
      check(hand.length > 0 && !/top/i.test(hand), 'a petición, sin pedir consejo, la placa no enseña el percentil de la mano (' + hand + ')');
      const y0 = await rowTop(page);
      await page.keyboard.press('h');
      await page.waitForSelector('.cam', { timeout: 8000 });
      await page.waitForTimeout(150);
      const y1 = await rowTop(page);
      check(y0 === y1, 'los botones no bajan al aparecer la línea de equity (' + y0 + ' → ' + y1 + ')');
      const hand2 = (await textOf(page, '#view-table .seat.is-hero .seat__hand')).trim();
      check(/top \d+\s?%/i.test(hand2), 'tras pedir consejo sí aparece el percentil (' + hand2 + ')');
      // La cabina enseña "Por qué" y el EV sin desplazarse hasta el fondo
      const geo = await page.evaluate(() => {
        const c = document.querySelector('.coach'), why = [...document.querySelectorAll('.coach h4')].find((h) => /Por qué/.test(h.textContent));
        const cr = c.getBoundingClientRect(), wr = why && why.getBoundingClientRect();
        return { ok: !!why, whyTop: wr && Math.round(wr.top), coachBottom: Math.round(cr.bottom), order: [...document.querySelectorAll('.coach h4')].map((h) => h.textContent) };
      });
      check(geo.ok && geo.whyTop < geo.coachBottom - 40, '«Por qué» queda dentro de la cabina a 1280x800 (' + JSON.stringify(geo) + ')');
      check(geo.order.indexOf('EV de cada opción') < geo.order.indexOf('Por qué') && (geo.order.indexOf('Rangos estimados') < 0 || geo.order.indexOf('Por qué') < geo.order.indexOf('Rangos estimados')), 'el EV y «Por qué» van antes que los rangos (' + geo.order.join(' > ') + ')');
      check(await page.evaluate(() => document.querySelector('.coach').getAttribute('tabindex') === '0'), 'la cabina se puede desplazar con el teclado (tabindex)');
      // Tamaños rápidos: el % de la nota coincide con el del botón
      const q = await page.evaluate(() => [...document.querySelectorAll('.abar__q')].map((b) => b.textContent));
      if (q.some((t) => /⅔|½/.test(t))) {
        const lab = q.find((t) => /⅔/.test(t)) || q.find((t) => /½/.test(t));
        await page.click('.abar__q:has-text("' + lab + '")');
        const note = await textOf(page, '.abar__note');
        const want = /⅔/.test(lab) ? '67' : '50';
        check(new RegExp(want + '\\s%\\sdel bote', 'i').test(note), '«' + lab + '» muestra ' + want + ' % del bote en la nota («' + note + '»)');
      }
    }
    // HUD del rival con teclado
    const focusable = await page.evaluate(() => document.querySelectorAll('.seat:not(.is-hero) .seat__plate[tabindex="0"]').length);
    check(focusable >= 1, 'las placas de los rivales son enfocables con Tab (' + focusable + ')');
    await page.focus('.seat:not(.is-hero) .seat__plate[tabindex="0"]');
    check(await page.evaluate(() => !!document.querySelector('.seat.show-hud')), 'al enfocar una placa con el teclado se abre su HUD');
    check(errors.length === 0, 'a petición: 0 errores de consola (' + errors.join(' | ') + ')');
    await ctx.close();
  }

  // ---------- Altura de la cabina a varias resoluciones ----------
  for (const vp of [{ width: 1920, height: 1080 }, { width: 1440, height: 900 }, { width: 1366, height: 768 }]) {
    const { page, ctx } = await open(browser, vp);
    await start(page, { bots: 3, coach: 'Siempre' });
    const s = await untilTurn(page, (x) => x.fold);
    if (s) {
      await page.waitForSelector('.cam', { timeout: 8000 });
      const g = await page.evaluate(() => {
        const c = document.querySelector('.coach'), why = [...c.querySelectorAll('h4')].find((h) => /Por qué/.test(h.textContent)), ev = [...c.querySelectorAll('h4')].find((h) => /EV de cada/.test(h.textContent));
        const cr = c.getBoundingClientRect();
        return { why: Math.round(why.getBoundingClientRect().top - cr.top), ev: Math.round(ev.getBoundingClientRect().top - cr.top), h: Math.round(cr.height), scroll: c.scrollHeight - c.clientHeight };
      });
      check(g.ev < g.h - 120, vp.width + 'x' + vp.height + ': las barras de EV empiezan dentro de la cabina (' + JSON.stringify(g) + ')');
      check(g.why < g.h - 40, vp.width + 'x' + vp.height + ': «Por qué» empieza dentro de la cabina, sin desplazarse hasta el fondo (' + JSON.stringify(g) + ')');
    } else check(false, vp.width + 'x' + vp.height + ': no se llegó a un turno del héroe');
    await ctx.close();
  }

  // ---------- Fin de torneo: la tarjeta no salta sola a los pocos segundos ----------
  {
    const { page, ctx } = await open(browser, { width: 1280, height: 800 });
    await page.click('.diff[data-d="principiante"]');
    await pressed(page, 'Número de rivales', '1');
    await pressed(page, 'Velocidad de ciegas', 'Turbo');
    await pressed(page, 'Velocidad de animación', 'Mínima');
    await page.click('.lobby__go');
    await page.waitForSelector('#view-table .seat', { timeout: 8000 });
    let ended = false;
    for (let i = 0; i < 80 && !ended; i++) {
      const st = await waitState(page, 60000);
      if (st === 'end') { ended = true; break; }
      if (st === 'watch') { await page.click('.abar__advance:not([hidden])').catch(() => {}); continue; }
      await page.waitForTimeout(100);
      try { if (await page.evaluate(() => !document.querySelector('.abar__raise').disabled)) { await page.click('.abar__q.is-allin').catch(() => {}); await page.click('.abar__raise'); } else await page.click('.abar__call'); } catch (e) { /* el torneo puede acabar mientras se pulsa */ }
    }
    check(ended, 'el torneo de un rival termina');
    if (ended) {
      await page.waitForTimeout(5200);
      check((await page.evaluate(() => location.hash)) !== '#informe' && await page.evaluate(() => !!document.querySelector('.endcard')), 'a los 5 s la tarjeta de fin sigue ahí (antes saltaba a los 4,2 s)');
      check(await page.evaluate(() => !!document.querySelector('.endcard__count')), 'la tarjeta enseña la cuenta atrás');
      await page.hover('.endcard');
      check(await page.evaluate(() => !document.querySelector('.endcard__count')), 'pasar el ratón por la tarjeta cancela la cuenta atrás');
      await page.waitForTimeout(500);
    }
    await ctx.close();
  }

  // ---------- Lobby: «Reanudar» arriba y 9 jugadores en móvil ----------
  {
    const { page, ctx } = await open(browser, { width: 390, height: 844 });
    const order = await page.evaluate(() => { const l = document.querySelector('.lobby'); return [...l.children].map((c) => c.className.split(' ')[0]); });
    check(order[0] === 'lobby__resume' && order[1] === 'lobby__hero', 'la tarjeta «Reanudar» va antes del hero (' + order.slice(0, 3).join(', ') + ')');
    await ctx.close();
  }
  {
    const { page, ctx } = await open(browser, { width: 390, height: 844 });
    await page.click('.diff[data-d="normal"]');
    await pressed(page, 'Número de rivales', '8');
    await pressed(page, 'Velocidad de animación', 'Mínima');
    await page.click('.lobby__go');
    await page.waitForSelector('#view-table .seat', { timeout: 8000 });
    await waitState(page, 60000);
    check(await noHScroll(page), '9 jugadores en móvil sin scroll horizontal');
    const names = await page.evaluate(() => [...document.querySelectorAll('#view-table .seat:not(.is-hero) .seat__name')].map((n) => n.clientWidth));
    check(names.every((w) => w >= 30), '9 jugadores en móvil: los nombres no se quedan en una sola letra (' + names.join(',') + ')');
    await ctx.close();
  }

  await browser.close();
  console.log('\n' + (H.failures() ? H.failures() + ' comprobación(es) fallida(s)' : 'ui-review OK: todo correcto') + ' (' + ((Date.now() - t0) / 1000).toFixed(0) + ' s)');
  process.exit(H.failures() ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
