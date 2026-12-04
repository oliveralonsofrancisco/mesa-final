/* Mesa Final — engine.js
 * Cartas, evaluador de manos, equity Monte Carlo con rangos, outs y proyectos.
 * Carta = entero 0..51: rango = c >> 2 (0 = '2' … 12 = 'A'), palo = c & 3 (0 ♣, 1 ♦, 2 ♥, 3 ♠).
 * Puntuación de mano = (categoría << 20) | kickers (4 bits cada uno). Mayor = mejor.
 */
(function (root) {
  'use strict';
  const PK = (root.PK = root.PK || {});

  const RANKS = '23456789TJQKA';
  const SUITS = 'cdhs';
  const SUIT_SYMBOLS = ['\u2663\uFE0E', '\u2666\uFE0E', '\u2665\uFE0E', '\u2660\uFE0E']; // U+FE0E: como texto, nunca como emoji
  const RANK_NAMES = ['Doses', 'Treses', 'Cuatros', 'Cincos', 'Seises', 'Sietes', 'Ochos', 'Nueves', 'Dieces', 'Jotas', 'Damas', 'Reyes', 'Ases'];
  const RANK_NAME_ONE = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
  const CATEGORY_NAMES = ['Carta alta', 'Pareja', 'Doble pareja', 'Trío', 'Escalera', 'Color', 'Full', 'Póker', 'Escalera de color'];

  // ---------- Cartas ----------
  const rankOf = (c) => c >> 2;
  const suitOf = (c) => c & 3;
  const makeCard = (rank, suit) => (rank << 2) | suit;
  const cardStr = (c) => RANKS[c >> 2] + SUITS[c & 3];
  function parseCard(s) {
    const r = RANKS.indexOf(s[0].toUpperCase());
    const u = SUITS.indexOf(s[1].toLowerCase());
    if (r < 0 || u < 0) throw new Error('Carta no válida: ' + s);
    return makeCard(r, u);
  }
  const parseCards = (s) => (s.trim() ? s.trim().split(/\s+/).map(parseCard) : []);
  const newDeck = () => Array.from({ length: 52 }, (_, i) => i);

  // ---------- RNG (mulberry32) ----------
  function makeRng(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function shuffle(arr, rng) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const t = arr[i]; arr[i] = arr[j]; arr[j] = t;
    }
    return arr;
  }

  // ---------- Evaluador (5 a 7 cartas; acepta menos para comparar tableros parciales) ----------
  const CNT = new Int8Array(13);
  function popcount13(m) { let n = 0; while (m) { m &= m - 1; n++; } return n; }
  // Rango (0..12) de la carta alta de la mejor escalera en la máscara, o -1. La rueda A-5 devuelve 3.
  function straightHigh(mask) {
    const m = (mask << 1) | ((mask >> 12) & 1);
    for (let hi = 13; hi >= 4; hi--) if (((m >> (hi - 4)) & 31) === 31) return hi - 1;
    return -1;
  }
  function topBits(mask, n, exclude) {
    let out = 0, got = 0;
    for (let r = 12; r >= 0 && got < n; r--) {
      if ((mask >> r) & 1 && r !== exclude[0] && r !== exclude[1]) { out = (out << 4) | r; got++; }
    }
    while (got < n) { out <<= 4; got++; }
    return out;
  }
  const NOEX = [-1, -1];

  function evaluate(cards, n) {
    if (n === undefined) n = cards.length;
    CNT.fill(0);
    let s0 = 0, s1 = 0, s2 = 0, s3 = 0, all = 0;
    for (let i = 0; i < n; i++) {
      const c = cards[i], r = c >> 2, bit = 1 << r;
      CNT[r]++; all |= bit;
      switch (c & 3) { case 0: s0 |= bit; break; case 1: s1 |= bit; break; case 2: s2 |= bit; break; default: s3 |= bit; }
    }
    let fm = 0;
    if (popcount13(s0) >= 5) fm = s0; else if (popcount13(s1) >= 5) fm = s1;
    else if (popcount13(s2) >= 5) fm = s2; else if (popcount13(s3) >= 5) fm = s3;
    if (fm) {
      const sh = straightHigh(fm);
      if (sh >= 0) return (8 << 20) | (sh << 16);
    }
    let q = -1, t1 = -1, t2 = -1, p1 = -1, p2 = -1;
    for (let r = 12; r >= 0; r--) {
      const k = CNT[r];
      if (k === 4) q = r;
      else if (k === 3) { if (t1 < 0) t1 = r; else if (t2 < 0) t2 = r; }
      else if (k === 2) { if (p1 < 0) p1 = r; else if (p2 < 0) p2 = r; }
    }
    if (q >= 0) return (7 << 20) | (q << 16) | (topBits(all, 1, [q, -1]) << 12);
    if (t1 >= 0 && (t2 >= 0 || p1 >= 0)) return (6 << 20) | (t1 << 16) | (Math.max(t2, p1) << 12);
    if (fm) return (5 << 20) | topBits(fm, 5, NOEX);
    const sh = straightHigh(all);
    if (sh >= 0) return (4 << 20) | (sh << 16);
    if (t1 >= 0) return (3 << 20) | (t1 << 16) | (topBits(all, 2, [t1, -1]) << 8);
    if (p2 >= 0) return (2 << 20) | (p1 << 16) | (p2 << 12) | (topBits(all, 1, [p1, p2]) << 8);
    if (p1 >= 0) return (1 << 20) | (p1 << 16) | (topBits(all, 3, [p1, -1]) << 4);
    return topBits(all, 5, NOEX);
  }
  const categoryOf = (score) => score >> 20;

  function handName(score) {
    const cat = score >> 20;
    const a = (score >> 16) & 15, b = (score >> 12) & 15;
    switch (cat) {
      case 8: return a === 12 ? 'Escalera real' : 'Escalera de color al ' + RANK_NAME_ONE[a];
      case 7: return 'Póker de ' + RANK_NAMES[a];
      case 6: return 'Full de ' + RANK_NAMES[a] + ' y ' + RANK_NAMES[b];
      case 5: return 'Color al ' + RANK_NAME_ONE[a];
      case 4: return 'Escalera al ' + RANK_NAME_ONE[a];
      case 3: return 'Trío de ' + RANK_NAMES[a];
      case 2: return 'Doble pareja, ' + RANK_NAMES[a] + ' y ' + RANK_NAMES[b];
      case 1: return 'Pareja de ' + RANK_NAMES[a];
      default: return 'Carta alta: ' + RANK_NAME_ONE[(score >> 16) & 15];
    }
  }

  // Las 5 cartas que forman la mejor mano (para resaltarlas en la mesa).
  function bestFive(cards) {
    if (cards.length <= 5) return cards.slice();
    let best = -1, bestSet = null;
    const n = cards.length, pick = [0, 0, 0, 0, 0];
    for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) for (let c = b + 1; c < n; c++)
      for (let d = c + 1; d < n; d++) for (let e = d + 1; e < n; e++) {
        pick[0] = cards[a]; pick[1] = cards[b]; pick[2] = cards[c]; pick[3] = cards[d]; pick[4] = cards[e];
        const s = evaluate(pick, 5);
        if (s > best) { best = s; bestSet = pick.slice(); }
      }
    return bestSet;
  }

  // ---------- Clases de mano preflop (169) ----------
  // classOf(As, Kd) -> 'AKo'; pares 'QQ'; el rango alto siempre primero.
  function classOf(c1, c2) {
    let r1 = c1 >> 2, r2 = c2 >> 2;
    if (r1 < r2) { const t = r1; r1 = r2; r2 = t; }
    if (r1 === r2) return RANKS[r1] + RANKS[r2];
    return RANKS[r1] + RANKS[r2] + ((c1 & 3) === (c2 & 3) ? 's' : 'o');
  }
  // Cuadrícula 13x13 estándar (A arriba a la izquierda): fila i, columna j con índice de rango 12-i / 12-j.
  // Diagonal = parejas, por encima = suited, por debajo = offsuit.
  function gridClass(i, j) {
    const ri = 12 - i, rj = 12 - j;
    if (i === j) return RANKS[ri] + RANKS[rj];
    if (i < j) return RANKS[ri] + RANKS[rj] + 's';
    return RANKS[rj] + RANKS[ri] + 'o';
  }
  const CLASSES = [];
  for (let i = 0; i < 13; i++) for (let j = 0; j < 13; j++) CLASSES.push(gridClass(i, j));
  const combosOfClass = (cls) => (cls.length === 2 ? 6 : cls[2] === 's' ? 4 : 12);

  // Equity de cada clase contra 1 mano aleatoria (PREFLOP_EQ, Monte Carlo 60k) y contra 3 (PREFLOP_EQ3, 40k).
  // El orden de fuerza mezcla ambas (normalizadas a 50% y 25%), así los suited conectores y las parejas
  // medias quedan por delante de las manos offsuit débiles con as, como en los rangos reales.
  // topPct(cls) = fracción de combos iguales o mejores (AA ≈ 0.0045).
  const PREFLOP_EQ = {}, PREFLOP_EQ3 = {};
  Object.assign(PREFLOP_EQ, {'22':0.5011,'33':0.5397,'44':0.5696,'55':0.6021,'66':0.6337,'77':0.6664,'88':0.6929,'99':0.7192,'AA':0.8534,'AKs':0.6714,'AQs':0.6643,'AJs':0.6573,'ATs':0.6456,'A9s':0.6295,'A8s':0.6178,'A7s':0.6114,'A6s':0.5963,'A5s':0.6014,'A4s':0.5892,'A3s':0.5843,'A2s':0.5754,'AKo':0.6522,'KK':0.8216,'KQs':0.634,'KJs':0.6257,'KTs':0.6191,'K9s':0.5993,'K8s':0.5822,'K7s':0.5778,'K6s':0.5661,'K5s':0.5564,'K4s':0.5475,'K3s':0.5428,'K2s':0.5313,'AQo':0.6415,'KQo':0.6132,'QQ':0.7995,'QJs':0.6008,'QTs':0.5978,'Q9s':0.5796,'Q8s':0.5604,'Q7s':0.5428,'Q6s':0.5332,'Q5s':0.524,'Q4s':0.5197,'Q3s':0.5111,'Q2s':0.5014,'AJo':0.6371,'KJo':0.6027,'QJo':0.5796,'JJ':0.7721,'JTs':0.574,'J9s':0.5549,'J8s':0.5389,'J7s':0.5226,'J6s':0.5061,'J5s':0.499,'J4s':0.4899,'J3s':0.479,'J2s':0.4731,'ATo':0.6294,'KTo':0.5968,'QTo':0.5714,'JTo':0.555,'TT':0.7513,'T9s':0.539,'T8s':0.5219,'T7s':0.5069,'T6s':0.4911,'T5s':0.4734,'T4s':0.4654,'T3s':0.4579,'T2s':0.4481,'A9o':0.6069,'K9o':0.5803,'Q9o':0.5544,'J9o':0.5314,'T9o':0.5196,'98s':0.5086,'97s':0.4909,'96s':0.4737,'95s':0.4586,'94s':0.4423,'93s':0.4315,'92s':0.4224,'A8o':0.6005,'K8o':0.5585,'Q8o':0.5372,'J8o':0.5108,'T8o':0.4968,'98o':0.4801,'87s':0.4805,'86s':0.4652,'85s':0.4444,'84s':0.4244,'83s':0.4073,'82s':0.4044,'A7o':0.5893,'K7o':0.5531,'Q7o':0.5122,'J7o':0.4958,'T7o':0.4779,'97o':0.4676,'87o':0.4507,'76s':0.4569,'75s':0.4367,'74s':0.4194,'73s':0.4038,'72s':0.3854,'A6o':0.5766,'K6o':0.5428,'Q6o':0.5059,'J6o':0.4772,'T6o':0.4612,'96o':0.4443,'86o':0.4322,'76o':0.4223,'65s':0.4305,'64s':0.4093,'63s':0.3927,'62s':0.3769,'A5o':0.5746,'K5o':0.5359,'Q5o':0.5043,'J5o':0.475,'T5o':0.441,'95o':0.4255,'85o':0.4156,'75o':0.4071,'65o':0.4007,'54s':0.4198,'53s':0.3992,'52s':0.3765,'A4o':0.566,'K4o':0.5186,'Q4o':0.4906,'J4o':0.4595,'T4o':0.4348,'94o':0.4069,'84o':0.3924,'74o':0.3868,'64o':0.3785,'54o':0.3808,'43s':0.3866,'42s':0.3698,'A3o':0.5588,'K3o':0.5148,'Q3o':0.4844,'J3o':0.4537,'T3o':0.4259,'93o':0.4027,'83o':0.3756,'73o':0.3683,'63o':0.3572,'53o':0.3646,'43o':0.3527,'32s':0.3604,'A2o':0.5474,'K2o':0.5074,'Q2o':0.4744,'J2o':0.4433,'T2o':0.4173,'92o':0.3888,'82o':0.3676,'72o':0.3451,'62o':0.3416,'52o':0.3428,'42o':0.3356,'32o':0.3247});
  Object.assign(PREFLOP_EQ3, {'22':0.2213,'33':0.2379,'44':0.2636,'55':0.291,'66':0.3142,'77':0.3392,'88':0.374,'99':0.4129,'AA':0.6384,'AKs':0.4167,'AQs':0.4018,'AJs':0.3869,'ATs':0.3718,'A9s':0.3422,'A8s':0.3329,'A7s':0.3208,'A6s':0.3115,'A5s':0.3157,'A4s':0.3048,'A3s':0.2973,'A2s':0.2943,'AKo':0.386,'KK':0.5804,'KQs':0.3814,'KJs':0.3696,'KTs':0.3532,'K9s':0.3322,'K8s':0.3074,'K7s':0.3012,'K6s':0.2914,'K5s':0.281,'K4s':0.2767,'K3s':0.2661,'K2s':0.2644,'AQo':0.3641,'KQo':0.3491,'QQ':0.5275,'QJs':0.3576,'QTs':0.3459,'Q9s':0.3209,'Q8s':0.3003,'Q7s':0.2761,'Q6s':0.2712,'Q5s':0.2607,'Q4s':0.253,'Q3s':0.2488,'Q2s':0.2428,'AJo':0.351,'KJo':0.3368,'QJo':0.3256,'JJ':0.4971,'JTs':0.3393,'J9s':0.3101,'J8s':0.2918,'J7s':0.2676,'J6s':0.2511,'J5s':0.246,'J4s':0.2386,'J3s':0.235,'J2s':0.2232,'ATo':0.3416,'KTo':0.3214,'QTo':0.3161,'JTo':0.305,'TT':0.4469,'T9s':0.3113,'T8s':0.2897,'T7s':0.2692,'T6s':0.2505,'T5s':0.2361,'T4s':0.2263,'T3s':0.2168,'T2s':0.2162,'A9o':0.3083,'K9o':0.2967,'Q9o':0.2824,'J9o':0.2825,'T9o':0.2806,'98s':0.2843,'97s':0.2685,'96s':0.2467,'95s':0.2293,'94s':0.2111,'93s':0.2089,'92s':0.201,'A8o':0.2969,'K8o':0.2736,'Q8o':0.2644,'J8o':0.2582,'T8o':0.2574,'98o':0.2493,'87s':0.2662,'86s':0.2509,'85s':0.2307,'84s':0.2156,'83s':0.1995,'82s':0.1953,'A7o':0.289,'K7o':0.2618,'Q7o':0.2378,'J7o':0.2351,'T7o':0.2346,'97o':0.2311,'87o':0.2301,'76s':0.2519,'75s':0.2334,'74s':0.2178,'73s':0.2011,'72s':0.1839,'A6o':0.2749,'K6o':0.2518,'Q6o':0.2341,'J6o':0.2117,'T6o':0.2128,'96o':0.2072,'86o':0.2124,'76o':0.2148,'65s':0.2382,'64s':0.223,'63s':0.2033,'62s':0.1876,'A5o':0.2828,'K5o':0.2457,'Q5o':0.2239,'J5o':0.2032,'T5o':0.195,'95o':0.1904,'85o':0.1921,'75o':0.1966,'65o':0.2029,'54s':0.2254,'53s':0.2123,'52s':0.1945,'A4o':0.2735,'K4o':0.2403,'Q4o':0.2151,'J4o':0.198,'T4o':0.1882,'94o':0.1738,'84o':0.1751,'74o':0.1771,'64o':0.1814,'54o':0.1901,'43s':0.2007,'42s':0.1896,'A3o':0.2637,'K3o':0.2292,'Q3o':0.2112,'J3o':0.1944,'T3o':0.1787,'93o':0.1683,'83o':0.1611,'73o':0.1571,'63o':0.1628,'53o':0.1731,'43o':0.1639,'32s':0.1784,'A2o':0.2554,'K2o':0.2204,'Q2o':0.1985,'J2o':0.1841,'T2o':0.1722,'92o':0.16,'82o':0.1505,'72o':0.1464,'62o':0.1436,'52o':0.1539,'42o':0.1489,'32o':0.138});
  const RANK_SCORE = {};
  for (const c of CLASSES) {
    // Bonus de jugabilidad (implied odds): parejas por set-mining y suited/conectores por proyectos.
    const hi = RANKS.indexOf(c[0]), lo = RANKS.indexOf(c[1]), gap = hi - lo;
    let bonus = 0;
    if (gap === 0) bonus = 0.22 - hi * 0.008;
    else if (c[2] === 's') bonus = 0.05 + (gap === 1 ? 0.07 : gap === 2 ? 0.04 : gap === 3 ? 0.015 : 0);
    else if (gap === 1 && lo >= 3) bonus = 0.03;
    RANK_SCORE[c] = PREFLOP_EQ[c] / 0.5 + PREFLOP_EQ3[c] / 0.25 + bonus;
  }
  const TOP_PCT = {};
  const PREFLOP_ORDER = [];
  (function buildTop() {
    const list = CLASSES.slice().sort((a, b) => RANK_SCORE[b] - RANK_SCORE[a]);
    let acc = 0;
    for (const cls of list) { acc += combosOfClass(cls); TOP_PCT[cls] = acc / 1326; PREFLOP_ORDER.push(cls); }
  })();
  const topPct = (c1, c2) => TOP_PCT[classOf(c1, c2)];
  // Clases dentro del top X (0..1) de manos, para pintar rangos.
  const rangeClasses = (maxPct, minPct = 0) => PREFLOP_ORDER.filter((c) => TOP_PCT[c] <= maxPct + 1e-9 && TOP_PCT[c] > minPct + 1e-9);

  // ---------- Fuerza de mano postflop ----------
  // made: 0 aire, 1 pareja débil (bajo tablero / pareja del tablero con carta alta), 2 pareja media,
  //       3 top pair / overpair débil, 4 overpair o doble pareja buena, 5 trío o mejor (usando cartas propias)
  // draw: 0 nada, 1 gutshot o backdoor fuerte, 2 proyecto de color o escalera abierta, 3 combo (color + escalera o + pareja)
  function strengthInfo(hole, board) {
    const all = hole.concat(board);
    const score = evaluate(all);
    const cat = score >> 20;
    const boardScore = board.length ? evaluate(board) : 0;
    const boardCat = boardScore >> 20;
    const hr = [hole[0] >> 2, hole[1] >> 2];
    const boardRanks = board.map(rankOf).sort((a, b) => b - a);
    const topBoard = boardRanks.length ? boardRanks[0] : -1;
    let made = 0;
    if (board.length === 0) {
      made = hr[0] === hr[1] ? (hr[0] >= 9 ? 4 : hr[0] >= 5 ? 3 : 2) : 0;
    } else if (cat >= 4 && cat > boardCat) made = 5;
    else if (cat === 3) made = boardCat === 3 ? 1 : 5;
    else if (cat === 2) {
      // Doble pareja que usa nuestras cartas
      if (boardCat === 2) made = Math.max(hr[0], hr[1]) > ((score >> 8) & 15) ? 1 : 0;
      else if (boardCat === 1) {
        const pairR = (score >> 16) & 15;
        made = hr.includes(pairR) || hr.includes((score >> 12) & 15) ? (pairR >= topBoard ? 3 : 2) : 1;
      } else made = 4;
    } else if (cat === 1) {
      if (boardCat === 1) made = Math.max(hr[0], hr[1]) >= 11 ? 1 : 0;
      else {
        const pr = (score >> 16) & 15;
        if (hr[0] === hr[1]) made = pr > topBoard ? 4 : pr > boardRanks[Math.min(1, boardRanks.length - 1)] ? 2 : 1;
        else if (pr === topBoard) {
          const kicker = hr[0] === pr ? hr[1] : hr[0];
          made = kicker >= 9 ? 3 : 2;
          if (made === 2 && topBoard >= 10) made = 3;
        } else made = pr >= boardRanks[Math.min(1, boardRanks.length - 1)] ? 2 : 1;
      }
    } else if (cat >= 4) made = 1; // el tablero juega
    const dr = board.length >= 3 && board.length < 5 ? drawInfo(hole, board) : { flushDraw: false, oesd: false, gutshot: false };
    let draw = 0;
    if (dr.flushDraw && (dr.oesd || dr.gutshot)) draw = 3;
    else if (dr.flushDraw || dr.oesd) draw = made >= 2 ? 3 : 2;
    else if (dr.gutshot) draw = 1;
    return { score, cat, made, draw, flushDraw: dr.flushDraw, oesd: dr.oesd, gutshot: dr.gutshot, name: handName(score) };
  }

  // Proyectos: color (4 del mismo palo con al menos una propia), escalera abierta (8 outs) o gutshot (4 outs).
  function drawInfo(hole, board) {
    const all = hole.concat(board);
    const res = { flushDraw: false, oesd: false, gutshot: false, straightOuts: 0 };
    if (all.length >= 7) return res;
    for (let s = 0; s < 4; s++) {
      const n = all.filter((c) => (c & 3) === s).length;
      const mine = hole.filter((c) => (c & 3) === s).length;
      if (n === 4 && mine >= 1) res.flushDraw = true;
    }
    let mask = 0;
    for (const c of all) mask |= 1 << (c >> 2);
    if (straightHigh(mask) >= 0) return res;
    const holeMask = (1 << (hole[0] >> 2)) | (1 << (hole[1] >> 2));
    let ranksThatComplete = 0;
    for (let r = 0; r < 13; r++) {
      if ((mask >> r) & 1) continue;
      const m2 = mask | (1 << r);
      const sh = straightHigh(m2);
      if (sh < 0) continue;
      // La escalera debe usar al menos una carta propia
      const low = sh - 4;
      let used = 0;
      for (let k = low; k <= sh; k++) used |= 1 << (k < 0 ? 12 : k);
      if (used & holeMask) ranksThatComplete++;
    }
    res.straightOuts = ranksThatComplete * 4;
    if (ranksThatComplete >= 2) res.oesd = true;
    else if (ranksThatComplete === 1) res.gutshot = true;
    return res;
  }

  // Outs: cartas no vistas que suben la categoría de la mano por encima de la actual y de lo que da el tablero solo.
  // No cuenta la doble pareja (con el tablero emparejado casi siempre es una mejora pequeña, no un out de verdad), así que un color
  // son 9 outs y una escalera abierta 8 aunque el tablero tenga pareja. `byCategory` desglosa los outs por la mano que forman.
  function outs(hole, board, dead = []) {
    if (board.length < 3 || board.length >= 5) return { count: 0, cards: [], byCategory: {} };
    const seen = new Set(hole.concat(board, dead));
    const curCat = categoryOf(evaluate(hole.concat(board)));
    const cards = [], byCategory = {};
    for (let c = 0; c < 52; c++) {
      if (seen.has(c)) continue;
      const nb = board.concat([c]);
      const cat = categoryOf(evaluate(hole.concat(nb)));
      const bcat = categoryOf(evaluate(nb));
      if (cat <= curCat || cat <= bcat || cat === 2) continue;
      // Una carta que solo da pareja cuenta si empareja una carta propia por encima de todo el tablero
      if (cat === 1) {
        const r = c >> 2, top = Math.max(...board.map(rankOf));
        if (!((r === hole[0] >> 2 || r === hole[1] >> 2) && r > top)) continue;
      }
      {
        cards.push(c);
        byCategory[cat] = (byCategory[cat] || 0) + 1;
      }
    }
    return { count: cards.length, cards, byCategory };
  }
  // Probabilidad exacta de ligar al menos una out (desde flop hasta river, o solo la siguiente carta).
  function outsProbability(nOuts, boardLen, toRiver = true) {
    const unseen = 52 - 2 - boardLen;
    if (boardLen === 3 && toRiver) return 1 - ((unseen - nOuts) / unseen) * ((unseen - 1 - nOuts) / (unseen - 1));
    return nOuts / unseen;
  }

  // Los 1326 pares de cartas con su percentil de fuerza preflop (se crea la primera vez que hace falta).
  let PAIRS = null;
  function pairTable() {
    if (PAIRS) return PAIRS;
    const A = [], B = [], T = [];
    for (let a = 0; a < 52; a++) for (let b = a + 1; b < 52; b++) { A.push(a); B.push(b); T.push(TOP_PCT[classOf(a, b)]); }
    return (PAIRS = { A, B, T });
  }
  // Combos (a << 6 | b) cuyo percentil cae en (min, max] y que no usan cartas ya vistas; null si no queda ninguno.
  function rangeCombos(R, used) {
    const { A, B, T } = pairTable();
    const lo = R.min === undefined ? -1 : R.min + 1e-9, hi = R.max === undefined ? 2 : R.max + 1e-9;
    const out = [];
    for (let i = 0; i < T.length; i++) {
      if (T[i] > lo && T[i] <= hi && !used[A[i]] && !used[B[i]]) out.push((A[i] << 6) | B[i]);
    }
    return out.length ? Int32Array.from(out) : null;
  }

  // ---------- Equity Monte Carlo con rangos ----------
  // opts: { hero:[c,c], board:[], opps: [ { min?:0, max?:1, weight?: (hole, board)=>0..1 } | null ], iters, rng, dead }
  // Un oponente null = mano aleatoria. min/max filtran por topPct preflop. weight acepta por rechazo (afinar postflop).
  function equity(opts) {
    const hero = opts.hero, board = opts.board || [], opps = opts.opps || [null];
    const iters = opts.iters || 2000, rng = opts.rng || Math.random;
    const dead = opts.dead || [];
    const used = new Uint8Array(52);
    for (const c of hero) used[c] = 1;
    for (const c of board) used[c] = 1;
    for (const c of dead) used[c] = 1;
    const pool = [];
    for (let c = 0; c < 52; c++) if (!used[c]) pool.push(c);
    const P = pool.length, need = 5 - board.length, nOpp = opps.length;
    const work = new Int32Array(P);
    const heroCards = new Int32Array(7), oppCards = new Int32Array(7);
    const oppHoles = new Int32Array(nOpp * 2);
    const fullBoard = new Int32Array(5);
    for (let i = 0; i < board.length; i++) fullBoard[i] = board[i];
    heroCards[0] = hero[0]; heroCards[1] = hero[1];
    let win = 0, tie = 0, lose = 0, eqSum = 0;
    const taken = new Uint8Array(52);
    const cand = opps.map((R) => (R && (R.max !== undefined || R.min !== undefined) ? rangeCombos(R, used) : null));
    for (let it = 0; it < iters; it++) {
      taken.fill(0);
      // Manos de los rivales: con min/max se muestrea de la lista exacta de combos del rango (sin rechazo por
      // percentil, que contaminaba los rangos estrechos); weight afina por rechazo.
      for (let o = 0; o < nOpp; o++) {
        const R = opps[o], L = cand[o];
        let a = -1, b = -1;
        for (let tries = 0; tries < 60; tries++) {
          if (L) { const k = L[Math.floor(rng() * L.length)]; a = k >> 6; b = k & 63; }
          else { a = pool[Math.floor(rng() * P)]; b = pool[Math.floor(rng() * P)]; }
          if (a === b || taken[a] || taken[b]) { a = -1; continue; }
          if (!R) break;
          if (R.weight && board.length >= 3 && tries < 59) {
            const w = R.weight([a, b], board);
            if (w < 1 && rng() > w) { a = -1; continue; }
          }
          break;
        }
        if (a < 0) { // último recurso: cualquier par libre
          do { a = pool[Math.floor(rng() * P)]; } while (taken[a]);
          do { b = pool[Math.floor(rng() * P)]; } while (taken[b] || b === a);
        }
        taken[a] = 1; taken[b] = 1;
        oppHoles[o * 2] = a; oppHoles[o * 2 + 1] = b;
      }
      // Completar el tablero
      let k = 0;
      for (let i = 0; i < P; i++) if (!taken[pool[i]]) work[k++] = pool[i];
      for (let i = 0; i < need; i++) {
        const j = i + Math.floor(rng() * (k - i));
        const t = work[i]; work[i] = work[j]; work[j] = t;
        fullBoard[board.length + i] = work[i];
      }
      for (let i = 0; i < 5; i++) heroCards[2 + i] = fullBoard[i];
      const hs = evaluate(heroCards, 7);
      let best = hs, nBest = 1, heroBest = true;
      for (let o = 0; o < nOpp; o++) {
        oppCards[0] = oppHoles[o * 2]; oppCards[1] = oppHoles[o * 2 + 1];
        for (let i = 0; i < 5; i++) oppCards[2 + i] = fullBoard[i];
        const s = evaluate(oppCards, 7);
        if (s > best) { best = s; nBest = 1; heroBest = false; }
        else if (s === best) { nBest++; }
      }
      if (heroBest && best === hs) {
        if (nBest === 1) { win++; eqSum += 1; } else { tie++; eqSum += 1 / nBest; }
      } else lose++;
    }
    return { win: win / iters, tie: tie / iters, lose: lose / iters, equity: eqSum / iters, iters };
  }

  // Equity exacta mano contra mano (enumera todos los tableros si quedan pocos; si no, Monte Carlo).
  function headsUp(h1, h2, board = [], iters = 20000, rng = Math.random) {
    const used = new Set(h1.concat(h2, board));
    const pool = [];
    for (let c = 0; c < 52; c++) if (!used.has(c)) pool.push(c);
    const need = 5 - board.length;
    let w1 = 0, w2 = 0, t = 0, n = 0;
    const a = new Int32Array(7), b = new Int32Array(7);
    a[0] = h1[0]; a[1] = h1[1]; b[0] = h2[0]; b[1] = h2[1];
    const run = (full) => {
      for (let i = 0; i < 5; i++) { a[2 + i] = full[i]; b[2 + i] = full[i]; }
      const s1 = evaluate(a, 7), s2 = evaluate(b, 7);
      if (s1 > s2) w1++; else if (s2 > s1) w2++; else t++;
      n++;
    };
    if (need <= 2) {
      const full = board.slice();
      if (need === 0) run(full);
      else if (need === 1) for (const c of pool) run(full.concat([c]));
      else for (let i = 0; i < pool.length; i++) for (let j = i + 1; j < pool.length; j++) run(full.concat([pool[i], pool[j]]));
    } else {
      const work = pool.slice();
      for (let it = 0; it < iters; it++) {
        for (let i = 0; i < need; i++) {
          const j = i + Math.floor(rng() * (work.length - i));
          const tt = work[i]; work[i] = work[j]; work[j] = tt;
        }
        run(board.concat(work.slice(0, need)));
      }
    }
    return { p1: w1 / n, p2: w2 / n, tie: t / n, eq1: (w1 + t / 2) / n, eq2: (w2 + t / 2) / n, n };
  }

  // ---------- Botes ----------
  // contributions[i] = fichas totales puestas en la mano por el jugador i; folded[i] = se retiró.
  // Devuelve botes [{amount, eligible:[i...]}] del principal al último lateral.
  // Las fichas de jugadores retirados cuentan como dinero muerto en el nivel donde las pusieron.
  function computePots(contributions, folded) {
    const n = contributions.length;
    const levels = [...new Set(contributions.filter((c, i) => c > 0 && !folded[i]))].sort((a, b) => a - b);
    const pots = [];
    let prev = 0;
    for (const lvl of levels) {
      let amount = 0;
      const eligible = [];
      for (let i = 0; i < n; i++) {
        const c = contributions[i];
        amount += Math.max(0, Math.min(c, lvl) - prev);
        if (!folded[i] && c >= lvl) eligible.push(i);
      }
      if (amount > 0) pots.push({ amount, eligible });
      prev = lvl;
    }
    // Dinero de retirados por encima del mayor nivel vivo (caso raro): al último bote
    let extra = 0;
    for (let i = 0; i < n; i++) if (contributions[i] > prev) extra += contributions[i] - prev;
    if (extra > 0) {
      if (pots.length) pots[pots.length - 1].amount += extra;
      else pots.push({ amount: extra, eligible: contributions.map((_, i) => i).filter((i) => !folded[i]) });
    }
    // Unir botes consecutivos con el mismo grupo de elegibles
    const merged = [];
    for (const p of pots) {
      const last = merged[merged.length - 1];
      if (last && last.eligible.length === p.eligible.length && last.eligible.every((v, k) => v === p.eligible[k])) last.amount += p.amount;
      else merged.push({ amount: p.amount, eligible: p.eligible.slice() });
    }
    return merged;
  }

  // Reparte cada bote entre los ganadores (scores[i] = puntuación o -1 si no llega al showdown).
  // Las fichas impares van al primer ganador en orden de asiento desde la izquierda del botón (oddOrder).
  function awardPots(pots, scores, oddOrder) {
    const won = new Array(scores.length).fill(0);
    const results = [];
    for (const p of pots) {
      let best = -1;
      for (const i of p.eligible) if (scores[i] > best) best = scores[i];
      let winners = p.eligible.filter((i) => scores[i] === best);
      if (oddOrder) winners.sort((a, b) => oddOrder.indexOf(a) - oddOrder.indexOf(b));
      const share = Math.floor(p.amount / winners.length);
      let rem = p.amount - share * winners.length;
      for (const w of winners) { won[w] += share + (rem > 0 ? 1 : 0); if (rem > 0) rem--; }
      results.push({ amount: p.amount, winners, score: best });
    }
    return { won, results };
  }

  PK.Engine = {
    RANKS, SUITS, SUIT_SYMBOLS, CATEGORY_NAMES, RANK_NAMES,
    rankOf, suitOf, makeCard, cardStr, parseCard, parseCards, newDeck, makeRng, shuffle,
    evaluate, categoryOf, handName, bestFive, straightHigh,
    classOf, gridClass, CLASSES, combosOfClass, PREFLOP_EQ, PREFLOP_EQ3, TOP_PCT, PREFLOP_ORDER, topPct, rangeClasses,
    strengthInfo, drawInfo, outs, outsProbability,
    equity, rangeCombos, headsUp, computePots, awardPots,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = PK.Engine;
})(typeof window !== 'undefined' ? window : globalThis);
