# Mesa Final — contrato de arquitectura

Dashboard de póker Texas Hold'em No-Limit para jugar torneos (Sit & Go de una mesa) contra bots, con coach
matemático que calcula el EV de cada opción, informe final de rendimiento y estadísticas globales que se
guardan en la cuenta del usuario. Se publica como **un solo fichero HTML** (claude.ai artifact) generado con
`node build.js` → `dist/mesa-final.html` (y `dist/preview.html`, con esqueleto completo, para abrir en local).

Raíz del proyecto: la carpeta del repo (`build.js`, `src/`, `test/`).

## Reglas globales

- JavaScript de navegador plano (ES2020), **sin módulos ni librerías**: cada fichero es un IIFE que se cuelga de
  `globalThis.PK` (patrón de `src/engine.js`): `(function(root){ const PK = (root.PK = root.PK || {}); ... })(typeof window !== 'undefined' ? window : globalThis);`
  y, si `module` existe, `module.exports = PK.<Nombre>` para poder testear en Node (`require('../src/engine.js')`).
- Los ficheros lógicos (`engine.js`, `game.js`, `ai.js`, `coach.js`) **no tocan el DOM** y deben funcionar en Node.
- Orden de carga (build.js): engine → ai → game → coach → store → ui-kit → views → app. Nunca uses en tiempo de
  carga un módulo que vaya después; dentro de funciones sí (resuelve `PK.X` al llamar).
- Todo el texto visible en **español de España**, tuteando, sin emojis. Números con formato es-ES (usa `PK.UI.fmtChips`, `fmtBB`, `pct`, `signed`).
- Términos de póker habituales en español de mesa: ciega pequeña/grande (SB/BB), bote, subir, pagar, pasar, apostar, retirarse, all-in, flop/turn/river, proyecto, outs, equity, EV, rango, botón.
- Cartas: entero 0..51, `rango = c >> 2` (0='2'..12='A'), `palo = c & 3` (0♣ 1♦ 2♥ 3♠). Usa siempre `PK.Engine`.
- Aleatoriedad: nada de `Math.random()` en `game.js` (RNG con semilla y estado serializable). `ai.js` recibe `rng` por parámetro.
- No existen `alert/confirm/prompt` (el visor los bloquea): usa `PK.UI.modal`.
- Prohibido que un bot o el coach lean las cartas tapadas de otro jugador: solo reciben `getView(seat)`.

## Ya escrito (no reescribir; si encuentras un bug, corrígelo con cuidado y dilo en tu respuesta)

- `src/engine.js` → `PK.Engine`: `evaluate(cards)` (puntuación, mayor=mejor; categoría = score>>20, 0 carta alta … 8 escalera de color),
  `handName(score)` (español), `bestFive(cards)`, `cardStr`, `parseCard(s)`/`parseCards('As Kd')`, `makeRng(seed)`, `shuffle(arr,rng)`,
  `classOf(c1,c2)` ('AKs','QQ','T9o'), `gridClass(i,j)` (13×13, A arriba-izquierda, suited encima de la diagonal), `CLASSES`, `combosOfClass`,
  `PREFLOP_EQ[cls]` (equity vs 1 mano aleatoria), `PREFLOP_EQ3[cls]` (vs 3), `TOP_PCT[cls]`/`topPct(c1,c2)` (percentil de fuerza 0..1, AA≈0.005, 72o≈0.97),
  `PREFLOP_ORDER`, `rangeClasses(maxPct, minPct)`, `strengthInfo(hole, board)` → `{score, cat, made 0..5, draw 0..3, flushDraw, oesd, gutshot, name}`,
  `drawInfo`, `outs(hole, board)` → `{count, cards, byCategory}`, `outsProbability(nOuts, boardLen, toRiver)`,
  `equity({hero, board, opps:[{min?,max?,weight?(hole,board)=>0..1}|null], iters, rng, dead})` → `{win, tie, lose, equity}` (3000 iters ≈ 5 ms),
  `headsUp(h1,h2,board)` (exacto en turn/river), `computePots(contributions, folded)` → `[{amount, eligible}]`,
  `awardPots(pots, scores, oddOrder)` → `{won[], results[{amount, winners, score}]}`.
- `src/ui-kit.js` → `PK.UI`: `h(tag, props, ...children)`, `s()` (SVG), `clear`, `delay`, `fmtChips`, `fmtBB(chips, bb)`, `pct(x,d)`, `signed(x,d)`,
  `fmtDate`, `fmtDuration`, `cardEl(c, {size:'xs'|'sm'|'md'|'lg', back, ghost, dim, hl, anim:'deal'|'flip', delay})`, `cardsEl(cards, {size, slots, hlSet, dimUnused, stagger, tight})`,
  `cardText(c)` ('A♥'), `cardInline(c)` (span coloreado), `chipStackEl(amount, bb)`, `toast(msg, kind)`, `modal({title, body, actions:[{label, kind, onClick}]})`,
  `lineChart(points, {height, yFmt, xFmt, ref, refLabel, endLabel, label})` → SVG, `lsGet/lsSet` (localStorage seguro), `ICONS`, `icon(name)`.
- `src/tokens.css`: tokens (`--night --booth --panel --raise --edge --line --ink --ink-2 --ink-3 --felt --felt-hi --felt-lo --rail --rail-hi --brass --brass-hi --brass-lo --brass-wash --on-brass --good --bad --warn --info` + `-wash`, fuentes `--f-display` (Big Shoulders Display), `--f-body` (Barlow), `--f-cond` (Barlow Condensed), `--f-mono`), y componentes:
  `.panel`, `.btn` (`--primary --ghost --fold --lg --sm`), `.pill` (`--good --bad --warn --brass`), `.seg` (botones con `aria-pressed`), `.field`, `.input`, `.eyebrow`, `.num`, `.big-num`,
  `.pk-card` (cartas), `.pk-chip`/`.pk-stack`, `.chart`, `.toast`, `.modal`, estructura `.app/.rail/.rail__item/.stage/.view/.view-head`. Responsive: <760px la barra lateral pasa a barra inferior.
- `src/index.html`: plantilla con `<nav id="rail">`, `<main id="stage">` y las secciones `#view-lobby #view-table #view-report #view-stats #view-tools`, `#toast-root`, `#modal-root`.
- `build.js`: concatena `tokens.css, table.css, views.css` y los JS en el orden de arriba.

## Dirección visual (obligatoria)

Retransmisión nocturna de una mesa final de TV (EPT/WSOP): cabina casi negra, tapete verde profundo con foco cenital y
vignette, baranda de cuero oscuro con un filo de latón, placas de jugador tipo rótulo de TV (vidrio oscuro, nombre en
condensada, stack en cifras grandes), porcentajes de equity estilo "hole cam". **Un solo acento: latón (`--brass`)**.
Verde/rojo solo como semántica (EV positivo/negativo). Títulos en `--f-display` en mayúsculas; datos en `--f-cond` con
cifras tabulares. Nada de emojis, nada de degradados morado/azul, nada de tarjetas iguales con sombra por todas partes.
Movimiento con intención: reparto de cartas, fichas que viajan al bote, brillo del ganador; respeta `prefers-reduced-motion`.
Tema oscuro único (ya fijado en tokens). Debe funcionar a 390 px de ancho sin scroll horizontal (gutter ≥16 px).

---

## game.js → `PK.Game`

```js
PK.Game = {
  BLIND_SPEEDS: { turbo:{label:'Turbo', hands:6}, rapido:{label:'Rápido', hands:10}, normal:{label:'Normal', hands:15}, sin:{label:'Sin subida', hands:0} },
  buildLevels(startBB) → [{level:1, sb, bb, ante}, …]   // 30 niveles; bb ×~1.4–1.5 redondeado a cifras "bonitas"; sb = bb/2; ante (por jugador) = 0 hasta el nivel 4, después ≈ bb/8 redondeado (mín. 1)
  positionName(state, seat) → 'BTN'|'SB'|'BB'|'UTG'|'UTG+1'|'MP'|'HJ'|'CO'  // heads-up: el botón es 'BTN' (y pone la SB), el otro 'BB'
  prizeTable(numPlayers) → fracciones del premio por puesto: 2–3 jugadores [1], 4–5 [0.65,0.35], 6–9 [0.5,0.3,0.2]
  Tournament,               // clase
}
```

### `new Tournament(config, hooks)`
- `config`: `{seed, heroName:'Tú', numBots:1..8, startStack, startBB, blindSpeed:'turbo'|'rapido'|'normal'|'sin', bots:[{name, profile, skill}], hiddenProfiles:bool, difficulty}`.
- `hooks`: `{ decide(view, seat) → action }` — la llama el torneo para cada turno de bot, pasándole `this.getView(seat)`.
- El héroe es siempre el asiento 0. Asientos 0..numBots en círculo (sentido horario = orden de acción).
- RNG propio con estado entero serializable (mulberry32 inline sobre `this.rngState`), barajado nuevo cada mano.

### Métodos
- `advance()` → siguiente **Event** (uno por llamada, para que la UI anime cada paso). Si le toca al héroe devuelve
  `{type:'heroTurn', seat:0, legal}` cada vez que se llame hasta que la UI llame a `act()`. Tras `tournamentEnd` devuelve `null`.
- `act(seat, action)` → Event `action`. Lanza `Error` si es ilegal. `action = {type:'fold'|'check'|'call'|'bet'|'raise'|'allin', to?}`;
  `to` = apuesta total del jugador en esta calle tras subir (bet y raise son equivalentes). Se ajusta: `to ≥ stack+bet` ⇒ all-in.
- `legalActions(seat)` → **Legal** `{seat, toCall, canFold, canCheck, canCall, canRaise, minRaiseTo, maxRaiseTo, isBet, pot, currentBet, myBet, stack}`.
  `toCall` ya limitado al stack; `canFold = toCall > 0`; si el stack no llega al mínimo de subida, `minRaiseTo = maxRaiseTo = all-in`.
- `getState()` → **State** (copia profunda, con todas las cartas: solo para tests/depuración).
- `getView(seat)` → State en el que las cartas de los demás son `[]` salvo que estén `revealed`, y con `profile = null` en los rivales si `hiddenProfiles`.
- `isOver()`, `toJSON()` (objeto plano serializable) y `static fromJSON(obj, hooks)` (para reanudar un torneo).

### Reglas
- Botón rota cada mano al siguiente jugador vivo. Heads-up: el botón pone la SB, actúa primero preflop y último postflop.
- Antes (desde el nivel 4) → SB → BB. Quien no cubre la ciega va all-in por lo que tenga.
- Preflop empieza el jugador a la izquierda de la BB; postflop el primero activo a la izquierda del botón.
- Subida mínima: incremento ≥ máx(última subida completa, BB). Un all-in por menos de una subida completa **no reabre** la acción
  a quien ya había actuado (solo puede pagar o retirarse).
- La ronda termina cuando todos los no retirados y no all-in han actuado desde la última subida completa e igualado la apuesta.
- Si queda uno sin retirarse, gana sin showdown (no se enseñan cartas). Apuesta no igualada → se devuelve (evento `return`).
- Si ya no puede haber más apuestas (todos all-in, o todos menos uno y ese ha igualado), se giran las cartas (evento `reveal`) y se reparte el resto del tablero calle a calle.
- Showdown con `computePots` + `awardPots` (fichas impares al primer ganador a la izquierda del botón).
- Fin de mano: jugadores con 0 fichas quedan eliminados; si caen varios a la vez, mejor puesto para quien empezó la mano con más fichas.
- El torneo termina cuando el héroe queda eliminado o cuando es el único con fichas. Subida de nivel cada `hands` manos (si `hands > 0`).
- Conservación de fichas: la suma de stacks + bote es constante en todo momento (los tests lo comprobarán tras cada evento).

### Events (todos llevan `handNo`)
```
{type:'handStart', level, sb, bb, ante, button, sbSeat, bbSeat, levelUp:bool, nextLevelIn}
{type:'antes', perPlayer, total}                      // solo si ante > 0
{type:'post', seat, kind:'sb'|'bb', amount, allIn}
{type:'deal'}                                          // cartas propias repartidas (la UI las lee de getView(0))
{type:'heroTurn', seat:0, legal}
{type:'action', seat, action:{type:'fold'|'check'|'call'|'bet'|'raise', amount /*fichas añadidas*/, to /*apuesta total en la calle*/, allIn}, pot}
{type:'return', seat, amount}                          // apuesta no igualada devuelta
{type:'street', street:'flop'|'turn'|'river', board /*completo*/, newCards}
{type:'reveal', seats:[…]}                             // cartas boca arriba antes del run-out por all-in
{type:'showdown', hands:[{seat, hole, score, handName, best5}]}
{type:'pot', index, amount, winners:[seat], handName /*null si sin showdown*/, uncontested:bool}
{type:'handEnd', eliminated:[{seat, place}], net:{[seat]: delta}, heroStack}
{type:'tournamentEnd', heroPlace, reason:'heroWon'|'heroOut'}
```

### State
```
{
  handNo, level, sb, bb, ante, handsPerLevel, nextLevelIn,
  street: 'idle'|'preflop'|'flop'|'turn'|'river'|'showdown',
  board:[], button, sbSeat, bbSeat, toAct /*-1 si nadie*/, currentBet, minRaiseTo, lastRaiseSize,
  pot /* todas las fichas de la mano en el centro, incluidas las apuestas de la calle actual */,
  players: [{ seat, name, isHero, profile /*'solido'|'agresivo'|'pasivo'|null*/, skill, stack, bet /*en esta calle*/, totalIn /*en la mano*/,
              hole:[], revealed:bool, folded, allIn, out /*eliminado*/, inHand /*repartido esta mano*/, startStack /*al empezar la mano*/,
              lastAction:{type, amount, to}|null, place:null|n,
              stats:{ hands, vpip, pfr, sawFlop, wtsd, wsd, postBets, postCalls, postChecks, postFolds, handsWon, allIns } }],
  actions: [{seat, street, type, amount, to, pot /*antes de la acción*/, toCall /*antes*/}],   // de la mano actual
  heroSeat: 0, numPlayers, remaining,
  heroStackHistory: [{handNo, stack}],                 // un punto por mano terminada (+ el inicial con handNo 0)
  handHistory: [{handNo, level, bb, heroHole, board, heroStart, heroEnd, winners:[{seat, amount, handName}], showdown:[{seat, hole, handName}], actions:[…]}], // últimas 50
  over: bool, heroPlace: null|n, config
}
```
Estadísticas: `vpip` y `pfr` cuentan una vez por mano (pagar/subir voluntario preflop; las ciegas y pasar en la BB no cuentan);
`postBets` = apuestas+subidas postflop, `postCalls` = pagos postflop (AF = postBets/postCalls), `wtsd` llegó a showdown, `wsd` ganó en showdown.

---

## ai.js → `PK.AI`

```js
PK.AI = {
  PROFILES: { solido:{key:'solido', letter:'S', label:'Sólido', desc}, agresivo:{letter:'A', label:'Agresivo', desc}, pasivo:{letter:'P', label:'Pasivo', desc} },
  DIFFICULTIES: {
    principiante:{label:'Principiante', desc, skill:[0.10,0.30], mix:{pasivo:.55, agresivo:.30, solido:.15}},
    normal:      {label:'Normal',       desc, skill:[0.40,0.60], mix:{pasivo:.35, agresivo:.30, solido:.35}},
    dificil:     {label:'Difícil',      desc, skill:[0.65,0.80], mix:{pasivo:.15, agresivo:.40, solido:.45}},
    pro:         {label:'Pro',          desc, skill:[0.85,1.00], mix:{pasivo:.05, agresivo:.45, solido:.50}},
  },
  makeBots(numBots, difficulty, rng, mixOverride?) → [{name, profile, skill}],   // nombres variados de jugador online (apodos), sin repetir
  decide(view, seat, ctx) → action                                               // ctx: {rng, difficulty}
  analyze(view, seat, opts) → Analysis                                           // opts: {iters:3000, rng, useProfiles}
  evOfAction(analysis, action) → {ev, evBB}                                      // EV de cualquier acción (también tamaños libres)
  observedProfile(stats) → {vpip, pfr, af, hands, guess:'solido'|'agresivo'|'pasivo'|null}
}
```

### Bots (`decide`)
- Solo usan `view` (sus cartas, el tablero, apuestas, stacks, acciones y estadísticas observadas). Deciden en < 30 ms (equity con 300–800 iteraciones).
- Perfil = estilo (objetivos aproximados con skill media: **pasivo** VPIP 40–55 %, PFR 5–12 %, AF < 1; **agresivo** VPIP 30–42 %, PFR 22–32 %, AF > 2.5, farolea;
  **sólido** VPIP 17–25 %, PFR 13–20 %, AF ≈ 2, juega por posición). Los tests medirán estos rangos en simulaciones.
- `skill` = calidad: ruido en su estimación de equity (hasta ±18 % con skill bajo), respeto de pot odds, conciencia de posición, tamaños de apuesta
  legibles con skill bajo (apuesta grande = mano fuerte), push/fold correcto con ≤12 BB a skill alto, y con skill ≥ 0.85 explotan al héroe según
  sus estadísticas observadas (si el héroe se retira mucho, roban y farolean más; si paga mucho, apuestan por valor y farolean menos).
- Con dificultad mayor deben ganar más: en simulación bots `pro` vs bots `principiante` ganan claramente más torneos.
- Devuelven siempre una acción legal (comprobada con `view` + reglas del contrato; si dudas, `call`/`check`).

### Coach (`analyze`) — EV aproximado en fichas
- Estima el rango de cada rival vivo por sus acciones en la mano (subió preflop → estrecho; pagó → medio; limp → ancho) y por su perfil
  **solo si `useProfiles`** (perfiles visibles); si están ocultos usa `observedProfile(stats)` cuando hay ≥ 12 manos, si no una población media.
  Postflop afina con `weight(hole, board)` (quien apuesta/sube tiene manos hechas o proyectos más a menudo).
- Opciones (máx. 6, sin duplicados, ninguna mayor que all-in):
  - con apuesta delante: Retirarse, Pagar, Subir (preflop 2,5× y 3×; postflop 2,5× y 3,5× la apuesta), All-in;
  - sin apuesta: Pasar, Apostar 33 %, 66 %, 100 % del bote, All-in (preflop en la BB: Pasar, Subir 3 BB, 4 BB, All-in);
  - con ≤ 15 BB preflop: Retirarse, Pagar/Pasar, All-in (+ una subida si es < 40 % del stack).
- Modelo: `P` = bote (incluye apuestas de la calle), `C` = a pagar, `eq` = equity vs rangos, `R` = realización (1 en el river o si la acción deja al héroe all-in;
  0,9 en posición y 0,8 fuera de posición en flop/turn; preflop 0,85/0,75).
  - Retirarse: 0. Pasar: `eq·R·P`. Pagar: `eq·R·(P+C) − C`.
  - Apostar/subir a `T` (añade `A`): `fe = Π fold_i` (probabilidad de que todos se retiren, según tamaño relativo `A/P`, rango y perfil del rival; los pasivos se retiran poco,
    quien ya subió en esta calle se retira menos). `EV = fe·P + (1−fe)·(eqC·R'·(P + A + call) − A)`, con `eqC` = equity contra el rango que paga (más fuerte) y `call` lo que añade un rival al pagar.
- La mejor opción es la de mayor EV. Una decisión es **correcta** si su EV ≥ EV óptimo − máx(0,1 BB, 2 % del bote).
- Debe tardar < 150 ms con 3000 iteraciones (calcula la equity contra rango una vez y la equity contra rango de pago una vez por tamaño o con una aproximación).
- **Analysis**:
```
{ seat, street, hole, board, pot, toCall, stack, bb, position, oppCount,
  equity, win, tie, potOdds /* C/(P+C) o 0 */, requiredEquity,
  handName /* mano hecha actual o, preflop, 'AKs · top 3 %' */, strength /* strengthInfo */,
  outs:{count, cards, probRiver, probNext} | null, draws:{flushDraw, oesd, gutshot},
  options:[{key, type:'fold'|'check'|'call'|'bet'|'raise'|'allin', to, amount /*fichas añadidas*/, label /*'Subir a 450 · 66 % bote'*/, ev, evBB}],
  bestKey, bestEV,
  ranges:[{seat, name, desc /*'Top 18 % · sube preflop'*/, width}],
  notes:[ '…' ],         // 2–4 frases cortas en español: pot odds vs equity, outs (regla del 2 y del 4), por qué la mejor opción gana
  model:{…}              // parámetros internos para evOfAction
}
```

---

## coach.js → `PK.Coach`

```js
PK.Coach = {
  Session,                                   // class: new Session({difficulty, coachMode, hiddenProfiles, numPlayers, startStack, startBB, blindSpeed, startedAt})
  buildReport(finalState, session, meta) → Report,   // meta: {endedAt, abandoned, guesses:{[seat]: 'solido'|'agresivo'|'pasivo'|null}}
  aggregate(reports) → Global,
  LEAKS,                                     // diccionario de fugas {key:{label, tip}}
  grade(score) → {letter:'A+'|'A'|'B'|'C'|'D'|'E', verdict:'…'},
}
```
- `session.recordDecision(analysis, action, state)` → **Decision** `{handNo, level, bb, street, position, hole, board, pot, toCall, stackBB, equity, potOdds,
  chosen:{type, to, label}, chosenEV, bestEV, bestLabel, bestType, evLoss /*≥0 fichas*/, evLossBB, correct, leak /*clave de LEAKS o null*/, hintUsed}`.
  Usa `PK.AI.evOfAction` para el EV de la acción real. `session.markHint()` marca que se pidió consejo en la decisión actual.
- Fugas (`leak`): `fold_too_much` (retirarse con EV de pagar/subir > 0), `call_too_loose` (pagar sin equity suficiente), `missed_value` (pasar/pagar cuando apostar/subir era mejor con mano fuerte),
  `over_bluff` (apostar/subir con −EV), `passive_draw` (proyecto jugado pasivo cuando la agresión era mejor), `bad_sizing` (tipo correcto, tamaño malo), `preflop_loose`, `preflop_tight`.
- **Report** (JSON plano < 60 KB):
```
{ id, version:1, startedAt, endedAt, durationSec, difficulty, coachMode, hiddenProfiles, numPlayers, startStack, startBB, blindSpeed,
  place, won, itm, prizeShare /* fracción de premio según prizeTable */, abandoned, handsPlayed,
  decisions, correct, accuracy, evLossTotal, evLossBB, evLossPer100 /* BB perdidos por cada 100 decisiones */,
  score /*0..100*/, grade, verdict,
  byStreet:{preflop|flop|turn|river:{n, correct, evLossBB}}, byAction:{fold|check|call|bet|raise|allin:{n, correct, evLossBB}},
  leaks:[{key, label, tip, count, evLossBB}],              // ordenadas por evLossBB
  topMistakes:[Decision × 5 como mucho, con options resumidas {label, evBB}],
  bestPlays:[Decision × 3: aciertos difíciles, p. ej. folds o hero calls correctos con mucho EV en juego],
  style:{vpip, pfr, af, wtsd, wsd, hands},
  chipHistory:[{handNo, stack}], bb history no hace falta,
  opponents:[{seat, name, profile, skill, place, vpip, pfr, af, hands}],
  reading: hiddenProfiles ? {guesses, correct, total} : null,
  hintsUsed }
```
- Puntuación: `score = round(100 · (0.5·accuracy + 0.5·exp(−evLossPer100/90)))` ajustada a [0,100] (el puesto no cuenta: mide decisiones, no suerte).
  Notas: A+ ≥ 90, A ≥ 80, B ≥ 70, C ≥ 60, D ≥ 50, E < 50, con un veredicto de una frase.
- **Global** (`aggregate`): `{tournaments, wins, itm, itmRate, avgPlace, avgPlacePct /*puesto relativo*/, roi /*buy-in ficticio 100: Σ(premio) / Σ(100)−1*/,
  avgScore, bestScore, totalDecisions, accuracy, evLossPer100, handsPlayed, byDifficulty:{[d]:{n, wins, avgScore, avgPlace}},
  trend:[{i, date, score, evLossPer100, place, numPlayers}], leaks:[{key,label,tip,count,evLossBB}], style:{vpip,pfr,af,wtsd}, streaks:{currentWin…}}`.

## store.js → `PK.Store`

Persistencia de informes en la cuenta del usuario con la capacidad `db` del artifact (declarada al publicar como `capabilities: {db:{}, user:{}}`).
```js
PK.Store = {
  init() → Promise<{mode:'cloud'|'local'}>,   // await window.claude?.use?.('db') y ('user'); id = await user.id(); si algo es null → 'local'
  mode,                                        // 'cloud' | 'local'
  saveReport(report) → Promise,               // cloud: db.doc('data/users/'+uid+'/profile').collection('tournaments').doc(report.id).set(report) — y copia en localStorage
  listReports() → Promise<Report[]>,          // más recientes primero; fusiona nube + local por id; sube a la nube los que solo estén en local
  deleteReport(id), clearAll(),
  getSettings(), saveSettings(obj),            // localStorage ('mf.settings')
  saveProgress(obj), loadProgress(), clearProgress(),   // torneo en curso (localStorage 'mf.progress')
}
```
- `window.claude` puede no existir (vista previa local): todo debe funcionar en modo local. `claude.use()` puede tardar hasta 10 s en resolver null: no bloquees el primer pintado, carga en segundo plano y vuelve a pintar.
- Envuelve cada llamada a db en try/catch; ante `unavailable` reintenta una vez; ante `quota_exceeded` avisa con `PK.UI.toast`.
- Documento ≤ 256 KiB: recorta `topMistakes`/`chipHistory` si hiciera falta.

## views.js → `PK.Views` (DOM)

```js
PK.Views = {
  renderReport(container, report, {onPlayAgain, onStats, global /*opcional, para comparar con tu media*/}),
  renderStats(container, reports, {onOpenReport(report), onNewTournament, onClear, storeMode}),
  renderTools(container),
}
```
- **Informe**: cabecera tipo rótulo de TV con el puesto ("3º de 6"), nota (letra grande en latón) y puntuación, veredicto; KPIs: precisión, EV perdido (BB y por 100 decisiones), manos, duración, premio;
  gráfico de fichas por mano (`PK.UI.lineChart`, referencia = stack inicial); desglose por calle y por tipo de acción (barras horizontales); fugas con consejo;
  "Errores más caros" (tarjeta por error: cartas con `PK.UI.cardsEl`, tablero, lo que hiciste vs la óptima, EV de cada opción en barras divergentes);
  "Mejores jugadas"; estilo (VPIP/PFR/AF/WTSD con rangos de referencia de un regular sólido: VPIP 18–25, PFR 14–20, AF 2–3.5);
  rivales con su perfil real revelado y, si había modo lectura, tus aciertos; botones "Jugar otro" y "Ver estadísticas".
- **Estadísticas globales**: KPIs (torneos, victorias, ITM %, ROI, puesto medio, nota media, precisión, EV/100), tendencia de nota y de EV/100 por torneo (lineChart), tabla por dificultad,
  fugas acumuladas, estilo acumulado, historial (lista clicable → abre su informe). Estado vacío diseñado (explica que al terminar el primer torneo aparecerán aquí). Indicador de dónde se guardan (nube/navegador).
- **Herramientas** (inspiradas en simulador.com): pestañas internas:
  1. *Equity*: selector de cartas (baraja 4×13 clicable) para tu mano y tablero (0–5), nº de rivales (1–8) y rango del rival (aleatorio / top X % con deslizador); resultado ganar/empatar/perder + mano actual.
  2. *Outs y pot odds*: bote, apuesta a pagar, outs (presets: color 9, escalera abierta 8, gutshot 4, dos overcards 6, color+escalera 15), calle; equity necesaria vs equity por outs (regla del 2 y del 4 y exacta), EV de pagar.
  3. *Mano contra mano*: dos manos + tablero opcional → `Engine.headsUp`.
  4. *Rangos*: cuadrícula 13×13 coloreada por `TOP_PCT`, con deslizador de % y presets por posición (UTG 12 %, MP 16 %, CO 26 %, BTN 42 %, SB 36 %), tooltip con equity.
  5. *Sizing*: bote y stack efectivo → tamaños 33/50/66/75/100/150 % con pot odds que das y SPR resultante.

## app.js → `PK.App` (DOM, arranque y bucle de juego)

- Construye la barra lateral (`#rail`): marca (`PK.UI.ICONS.mark` + "Mesa Final"), Jugar, Informe, Estadísticas, Herramientas; abajo indicador del almacenamiento (`.rail__store`, `is-cloud`).
  Enrutado por `location.hash` simple (`#jugar`, `#informe`, `#estadisticas`, `#herramientas`), mostrando/ocultando las secciones con `hidden`.
- **Lobby** (`#view-lobby`): el primer pantallazo debe enseñar ya lo que hace la app: cabecera con el nombre y una mesa en miniatura/escena decorativa,
  modos de dificultad como 4 tarjetas seleccionables (Principiante, Normal, Difícil, Pro, con descripción y composición de la mesa) + "Personalizado" (mezcla manual de perfiles y skill),
  ajustes: rivales (1–8), stack inicial (1.000/1.500/3.000/5.000), ciega grande inicial (20/50/100), velocidad de ciegas, **ayuda IA** (`siempre` = panel visible / `peticion` = botón Consejo / `examen` = sin ayuda, todo se evalúa al final),
  perfiles ocultos (modo lectura), velocidad de animación, baraja de 4 colores. Botón grande "Empezar torneo". Si hay un torneo guardado, tarjeta "Reanudar".
  Debajo, un resumen de tus estadísticas globales (3–4 cifras) si existen.
- **Mesa** (`#view-table`): tapete ovalado (vertical en móvil) con asientos colocados en elipse (héroe abajo en el centro), placa por jugador (nombre, stack en fichas y BB, perfil si visible o selector A/P/S/? en modo lectura,
  última acción, ficha de botón D, brillo latón cuando le toca, atenuado si se retiró, "ELIMINADO" con puesto), apuestas delante de cada asiento con `chipStackEl`, bote y tablero en el centro,
  HUD del rival al tocar/pasar el ratón (VPIP/PFR/AF/manos con `PK.AI.observedProfile`). Barra superior: nivel, ciegas/ante, manos hasta subir, jugadores restantes, tu puesto provisional, botón Abandonar.
- **Acciones del héroe**: Retirarse / Pasar o Pagar X / Subir (deslizador + campo + atajos ½ bote, ⅔, bote, all-in; en preflop 2,5×, 3×, 4×) con teclado (F, C, R, Enter, A) — siempre desde `legalActions`.
- **Coach** (panel "Cabina del coach", derecha en ≥1180 px, debajo en pantallas menores): equity (número grande + barra), pot odds y equity necesaria, mano/outs, rangos estimados,
  EV de cada opción en barras divergentes (verde +, rojo −) con la óptima marcada "ÓPTIMA", y las notas. En modo `peticion` aparece tras pulsar "Consejo (H)" (cuenta como pista); en `examen` no aparece.
  Tras actuar (salvo examen) un aviso breve: "Óptima" o "−1,8 BB respecto a la óptima (Subir a 450)".
- **Bucle**: `t.advance()` con pausas según la velocidad (y animaciones de reparto, fichas al bote y ganador). Ante `heroTurn` calcula `PK.AI.analyze(t.getView(0), 0, {iters:3000, useProfiles: !hiddenProfiles})`
  en un `setTimeout(0)` para no congelar el pintado, y lo guarda; al actuar `session.recordDecision(analysis, action, state)`.
  Si el héroe se retiró, botón "Avanzar" (acelera ×4 el resto de la mano). Historial de la mano (panel plegable) con cartas en línea.
  Guarda el progreso (`Store.saveProgress`) al final de cada mano y registra `window.claude?.hot?.snapshot`.
- **Fin**: overlay de resultado ("Ganas el torneo" / "Eliminado en 4º lugar"), `PK.Coach.buildReport`, `Store.saveReport`, `Store.clearProgress`, y abre el informe.
- Abandonar → modal de confirmación → informe con `abandoned:true` (puesto = jugadores que quedaban).
- Arranque: `PK.App.boot()` al final de app.js (`document.readyState` loading → DOMContentLoaded). `Store.init()` en segundo plano.
