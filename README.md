# Mesa Final

Torneos de Texas Hold'em No-Limit contra bots, directamente en el navegador. Mientras juegas, un coach calcula el EV
de cada jugada; al terminar, un informe evalúa tus decisiones y las suma a tus estadísticas.

**Jugar:** https://oliveralonsofrancisco.github.io/mesa-final/

## Qué incluye

- **Torneos de una mesa** contra 1–8 bots, en cuatro niveles (Principiante, Normal, Difícil, Pro) o con una mesa
  personalizada. Los bots tienen tres estilos: pasivo, agresivo y sólido. Hay además un modo lectura con los perfiles
  ocultos, en el que tienes que adivinar cómo juega cada rival.
- **Coach de EV.** En cada decisión muestra tu equity contra los rangos estimados de los rivales, las pot odds, las outs
  y el EV de retirarte, pagar o subir, con la opción óptima marcada. Tiene tres modos: siempre visible, a petición o
  examen (sin ayuda durante la partida).
- **Entrenar (gimnasio de póker).** Ejercicios sacados de manos reales: la app simula torneos con los bots, elige
  decisiones con una respuesta clara y el coach corrige la tuya con el EV de cada opción. Incluye:
  - **reto diario**: las mismas 10 manos para todos cada día, con racha y puntos extra;
  - **plan personalizado** con tus fugas;
  - **temas**: preflop, push/fold, pagar o retirarse, proyectos, valor y river;
  - **repaso de los errores** más caros de tus torneos;
  - **nivel** de Novato a Leyenda, que sube con los aciertos y baja con los errores.
- **Modo repetición.** Desde el informe, «Ver la partida» devuelve el torneo mano a mano. Puedes ir paso a paso o en
  reproducción automática y ver:
  - las cartas de los rivales, oscurecidas si en la partida estaban ocultas;
  - la equity real de cada jugador en su placa, como en una retransmisión de TV;
  - el coach desglosando cada decisión, con tu equity estimada frente a la real;
  - las manos con error, los bad beats y las remontadas marcados.
- **Informe final.** Nota de A+ a E, precisión, BB perdidas frente al juego óptimo, gráfico de fichas, fugas, tus
  errores más caros con el porqué de cada uno y tu estilo (VPIP, PFR, AF). La nota mide tus decisiones, no la suerte.
- **Estadísticas globales.** Torneos, victorias, ITM, ROI, nota media, tendencias e historial.
- **Herramientas.** Calculadora de equity, outs y pot odds, mano contra mano, rangos por posición y sizing.

**Como app en el móvil:** abre la web y, en Safari, pulsa Compartir → «Añadir a pantalla de inicio» (en Chrome,
menú ⋮ → «Instalar aplicación»). Se abre a pantalla completa, sin barras del navegador, y funciona sin conexión.
Con el móvil en horizontal la mesa ocupa toda la pantalla y las acciones quedan en una columna a la derecha.

Las estadísticas se guardan en el navegador de cada jugador (localStorage). Publicada como artifact de claude.ai, la
misma página las guarda además en la cuenta del usuario.

## Cómo está hecho

JavaScript sin dependencias ni frameworks. `node build.js` lo junta todo en un único HTML:

| Fichero | Qué hace |
|---|---|
| `src/engine.js` | Cartas, evaluador de manos, equity Monte Carlo con rangos, outs, botes laterales |
| `src/game.js` | Reglas del torneo: ciegas y antes, orden de acción, subidas mínimas, all-in, eliminaciones |
| `src/ai.js` | Bots (perfil = estilo, skill = calidad) y el análisis de EV del coach |
| `src/coach.js` | Registro de decisiones, informe final, fugas y estadísticas agregadas |
| `src/train.js`, `src/train-ui.js` | Modo entrenamiento: generador de ejercicios, corrección, nivel, reto diario, plan y repaso |
| `src/replay.js`, `src/replay-ui.js` | Modo repetición: grabación de cada mano con todas las cartas, reconstrucción paso a paso, equity real y momentos clave |
| `src/store.js` | Guardado (localStorage, o la base de datos del artifact en claude.ai) |
| `src/ui-kit.js`, `src/views.js`, `src/app.js` | Interfaz: mesa, lobby, coach, informe, estadísticas, herramientas |
| `src/sw.js`, `manifest.webmanifest`, `pwa/` | App instalable (PWA): service worker sin conexión, manifiesto e iconos (`node pwa/make-icons.js`) |
| `SPEC.md` | Contrato entre módulos |

```sh
npm install        # solo hace falta para las pruebas de interfaz (playwright-core)
npm run build      # genera index.html, sw.js y dist/
npm test           # 22 baterías: motor, reglas, bots, coach, simulación de 150 torneos e interfaz
```

Las pruebas de interfaz usan Chromium headless. Si no está en la ruta por defecto de Playwright, indícala con
`CHROMIUM_PATH=/ruta/al/chrome-headless-shell npm test`.

## Limitaciones conocidas

- El EV se calcula en fichas, sin ICM, así que con pocas ciegas el coach es algo más conservador que el equilibrio.
- El nivel Pro se distingue de Difícil en el puesto medio, pero poco en número de victorias.
