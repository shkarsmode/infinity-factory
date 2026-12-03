# Infinity Factory

**Build the machine that builds the Engine.** A 3D industrial automation game that runs
in the browser: drill a desert mesa, belt ore into smelters and assembly lines, balance a
power grid and a living market, and feed the Infinity Engine until it pierces the sky.

**Play now: [infinity-factory.vercel.app](https://infinity-factory.vercel.app)** (desktop
browser with WebGL 2, no install, progress saves automatically)

![A factory around the Infinity Engine at golden hour](docs/screenshots/hero.jpg)

## The game

At the center of the map stands the foundation of the **Infinity Engine**. Everything you
deliver to it either counts towards its next phase or is sold. Each completed phase
visibly raises a new segment of the megastructure, unlocks new machines and recipes and
opens the next tier of research. After the fifth phase, Ignition, the Engine keeps
asking for more in endless Resonance levels, and each level lets you pick one of three
permanent boons.

The loop: **extract** raw resources, **move** them on conveyors, **process** them in
machines, **combine** intermediates into higher tiers, then **sell** them or **deliver**
them to the Engine. Credits buy buildings, research and land.

What keeps it interesting:

- **Production chains** from 7 raw resources to 18 products over 5 tiers: iron and
  copper ingots, concrete, plates, gears and wire, then steel beams and circuit boards,
  motors, glass, silicon and plastic, processors and lumen cells, up to quantum cores and
  infinity modules.
- **Ratios and bottlenecks.** An extractor on four normal ore tiles makes 60 ore/min, a
  smelter eats 30. Conveyors cap at 60 items/min until researched. Routers split and
  merge, junctions cross lines, silos buffer peaks.
- **Power.** The Engine feeds a shared 30 MW grid. Machines draw power while working; if
  demand exceeds supply, the whole factory slows down. Coal generators, solar arrays and
  fusion reactors add capacity, each with its own supply chain.
- **A market that reacts.** Every sale saturates its market and lowers the price, which
  recovers over time, so a single product flooded into the market stops paying. Market
  events (demand surges and gluts) and timed contracts reward a diverse factory.
- **Land.** The map is 128 x 128 tiles in 8 x 8 sectors. Coal, quartz, oil wells and the
  glowing lumenite crystals lie further out, behind land you have to buy.
- **22 research upgrades** in four tiers: faster conveyors (in place, every belt at once),
  better drills, faster machines, better prices, extra contracts, more power, offline
  production.
- **Onboarding.** Ten short objectives with world markers and rewards walk a new player
  from the first drill to a working factory, then the Engine phases and contracts take
  over.
- **Day and night.** A full cycle every 20 minutes (or a fixed time of day, in Settings):
  long shadows at dawn, glowing windows, lamps and light pools at night.
- **Offline progress.** Close the tab and come back later: the factory earns a share of
  its recent income while you are away.

## Look and feel

![The same factory at night: furnace glow, lamps and status lights](docs/screenshots/night.jpg)

- Every building is a procedural, animated PBR model built in code: drills spin and
  plunge, presses stamp, furnaces glow and smoke, rockets launch from trade ports, the
  Engine rises with every phase. Status lamps show what each machine is doing.
- Buildings drop in with a thud and a dust ring and collapse when demolished. Belts
  scroll, items ride them smoothly at 60 fps or more while the simulation runs at a fixed
  20 ticks per second.
- Rendering: three.js WebGL 2 with soft shadows that follow the camera, N8AO ambient
  occlusion, HDR bloom, AgX tone mapping, color grading, SMAA, a procedural sky with fog
  and a GPU particle system for smoke, sparks, dust and exhaust.
- Audio is synthesized live with the Web Audio API: a generative soundtrack that follows
  the factory, wind and desert ambience, spatial machine loops and sound effects for
  every action. No sample files.
- The interface is a game HUD, not a web page: chamfered translucent panels, a build bar
  with rendered 3D icons, a live inspector, tooltips that show costs, rates and why a
  placement is blocked, floating income numbers and toast notifications.

<p>
  <img src="docs/screenshots/closeup.jpg" width="49%" alt="A refinery, a pumpjack and solar arrays next to the Engine">
  <img src="docs/screenshots/buildings.jpg" width="49%" alt="Every building in the game, with the Engine at Ignition">
</p>

![The research tree](docs/screenshots/research.jpg)

## Controls

| Action | Input |
|---|---|
| Pan | WASD or arrows (Shift: faster), left drag on empty ground, middle drag |
| Orbit | right drag, Q / E |
| Zoom | mouse wheel |
| Build | pick a card or press 1 - 0, left click to place, drag to lay conveyors |
| Rotate | R |
| Copy a building with its recipe | C over a building |
| Demolish | X, then click or drag an area (full refund) |
| Select and inspect | left click a building |
| Research, Market, Contracts, Stats, Land | T, M, K, G, L |
| Fly to the Engine | F |
| Pause, game speed | Space, [ and ] |
| Help | H or F1 |
| Cancel, close | Esc or right click |

## Run it locally

Requirements: Node.js 20.19 or newer (22 LTS recommended).

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # simulation, content, balance and model tests
npm run build      # type check and production build into dist/
npm run preview    # serve the production build
```

## How it is built

| Layer | Technology |
|---|---|
| Language and tooling | TypeScript, Vite, Vitest |
| Rendering | three.js (WebGL 2), postprocessing, n8ao |
| Interface | Preact with signals, plain CSS, Barlow fonts |
| Audio | Web Audio API (synthesis only) |
| Saves | IndexedDB via idb-keyval, with a localStorage backup |
| Hosting | Vercel (static) |

```
src/
  game/
    content/     items, recipes, buildings, research, phases, boons (pure data)
    sim/         the simulation: world generation, entities, belts, power, market,
                 contracts, statistics, tutorial, saves (no rendering code)
    Game.ts      main loop: fixed-step simulation, interpolation, events, autosave
    Input.ts     camera, picking, building, belt dragging, demolition, hotkeys
  render/        renderer, terrain, sky and lighting, building/belt/item instancing,
                 Engine, particles, overlays, icon rendering
    models/      procedural models for every building and item
  audio/         synthesized music, ambience and sound effects
  ui/            HUD, build bar, inspector, windows, title screen
tests/           simulation, balance, model and item tests
docs/DESIGN.md   game design document with all numbers
```

Design notes:

- **Simulation first.** The game state is a pure TypeScript simulation stepped at 20
  ticks per second from an accumulator; rendering only interpolates between ticks, so
  frame rate never changes production. It is covered by unit tests (belt throughput and
  compression, routing, side-loading, power brownouts, save round trips, Phase I pacing,
  content reachability).
- **Belts** store items per tile and update downstream first, which keeps lines fully
  compressed without gaps.
- **Rendering at scale.** Every building, animated part, belt and item is drawn with
  instancing (one draw call per material and part), with per-instance frustum culling,
  growable buffers and particle emitters that only run near the camera. Shadows, ambient
  occlusion, resolution and particle density follow the graphics quality setting.
- **Saves** are versioned JSON in IndexedDB, written every 30 seconds and whenever the
  tab is hidden, with export and import of save files in Settings.

## Credits and licenses

The code is released under the [MIT License](LICENSE).

All models, textures, sounds and music are generated by the game's own code; the
project contains no third-party art or audio. Bundled libraries and fonts (three.js,
postprocessing, n8ao, Preact, idb-keyval, Barlow) keep their own permissive licenses,
listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

Infinity Factory is an original game in the factory-building genre. It is not affiliated
with, and uses no assets from, Factorio, Satisfactory, Dyson Sphere Program or shapez.
