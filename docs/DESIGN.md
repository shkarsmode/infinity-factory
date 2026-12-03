# Infinity Factory - Design Document

> Build the machine that builds the Engine.

This is the living design reference for the game. Numbers here are the source of
truth that `src/game/content/*` implements; when they change in code, they change here.

## 1. Fantasy and pillars

You are the operator of an automated outpost on a remote desert mesa. At the heart of
the mesa stands the foundation of the **Infinity Engine**, a megastructure that grows,
phase by phase, as your factory feeds it. Every phase you complete is visible from
anywhere on the map: new rings, a lattice tower, a core of light, and finally a beam
that pierces the sky.

Pillars:

1. **Readable machinery.** Every machine shows what it is doing: status lamps, moving
   parts, glow, smoke, items flowing on belts. Problems are visible in the world.
2. **Natural complexity.** Depth comes from ratios, shared intermediates, power,
   space and a reactive market, not from menus.
3. **Every action feels good.** Buildings drop in with dust and a thud, money pops,
   phases complete with a show.
4. **Worth watching.** A day-night cycle, a living market and a growing megastructure
   make an idle factory still beautiful.

## 2. Core loop

```
extract raw -> move on belts -> process in machines -> combine into higher tiers
      -> sell at Trade Ports / the Engine (credits)  -> build, research, buy land
      -> deliver to the Engine (phases)              -> unlock tiers, bigger chains
```

Short-term goals: tutorial objectives, contracts (orders), market surges.
Mid-term: Engine phases, research, sector purchases, power.
Long-term: Ignition, then endless Resonance levels with a choice of boon each level.

## 3. World

- Grid of 128 x 128 tiles (1 tile = 1 world unit), split into 8 x 8 **sectors** of 16 x 16.
- The 4 central sectors are owned at start. A sector can be bought if it touches an
  owned sector. Cost grows with the number of sectors already bought.
- The Engine sits at the exact center (6 x 6 footprint).
- **Deposits** are blobs of 7 to 14 ore tiles with a purity (impure 0.5x, normal 1x,
  pure 2x). Deposits never deplete. An extractor (2 x 2) mines every ore tile of one
  resource under its footprint: 15 items/min per tile at normal purity, so a fully
  covered normal deposit gives 60/min.
- Layout is generated from a seed with guarantees: the start area has iron, copper
  and limestone; coal and quartz appear in ring 1; oil in ring 2; lumenite in rings 2-3.

## 4. Logistics

- **Conveyor** (1 x 1): items move in a single lane, spacing 0.5 tile (2 items/tile).
  Global tiers via research: Mk1 60/min, Mk2 120/min, Mk3 240/min, Mk4 420/min.
- A belt feeds the tile in front of it. A belt fed from behind is straight; fed from
  exactly one side and not from behind it curves; extra side feeds side-load at mid tile.
- **Router** (1 x 1): accepts from any belt pointing into it, outputs round-robin to
  every belt pointing away from it. Works as splitter and merger.
- **Junction** (1 x 1): two independent straight passages that cross.
- **Storage Silo** (2 x 2): FIFO buffer of 300 items, one output.
- Machines accept their ingredients from a belt pointing into **any** side and output
  from a **fixed output port** shown with an arrow.
- A building placed over conveyors replaces them (refunded), so a machine can be
  dropped straight into a running line. Conveyors never replace buildings.
- A machine that has never worked adapts its recipe to the first item it is fed.

## 5. Production

| Machine | Size | Power | Cost | Unlock |
|---|---|---|---|---|
| Extractor | 2x2 | 3 MW | 150 | start |
| Smelter | 2x2 | 4 MW | 200 | start |
| Constructor | 2x2 | 4 MW | 300 | start |
| Foundry | 3x3 | 12 MW | 2,500 | Phase I |
| Assembler | 3x3 | 10 MW | 3,000 | Phase I |
| Pumpjack | 3x3 | 8 MW | 4,000 | Phase II |
| Refinery | 3x3 | 15 MW | 6,000 | Phase II |
| Quantum Fabricator | 4x4 | 40 MW | 25,000 | Phase IV |

### Items (base price in credits)

Raw: Iron Ore 2, Copper Ore 2, Limestone 1.5, Coal 3, Quartz 4, Crude Oil 5, Lumenite 18.

| Product | Machine | Recipe | Time | Price |
|---|---|---|---|---|
| Iron Ingot | Smelter | 1 Iron Ore | 2 s | 6 |
| Copper Ingot | Smelter | 1 Copper Ore | 2 s | 6 |
| Glass | Smelter | 2 Quartz | 3 s | 18 |
| Concrete | Constructor | 3 Limestone | 3 s | 9 |
| Iron Plate | Constructor | 2 Iron Ingot | 3 s | 16 |
| Iron Gear | Constructor | 2 Iron Ingot | 4 s | 16 |
| Copper Wire x2 | Constructor | 1 Copper Ingot | 2 s | 4 each |
| Steel Beam | Constructor | 2 Steel | 4 s | 50 |
| Steel | Foundry | 1 Iron Ingot + 1 Coal | 2 s | 18 |
| Silicon | Foundry | 2 Quartz + 1 Coal | 4 s | 30 |
| Circuit Board | Assembler | 1 Iron Plate + 3 Copper Wire | 6 s | 48 |
| Motor | Assembler | 2 Iron Gear + 3 Copper Wire | 8 s | 60 |
| Reinforced Frame | Assembler | 1 Steel Beam + 2 Concrete | 8 s | 95 |
| Processor | Assembler | 2 Circuit Board + 1 Silicon | 12 s | 180 |
| Plastic | Refinery | 1 Crude Oil | 3 s | 14 |
| Lumen Cell | Refinery | 2 Lumenite + 1 Glass | 8 s | 110 |
| Quantum Core | Fabricator | 1 Processor + 1 Lumen Cell + 1 Frame | 15 s | 650 |
| Infinity Module | Fabricator | 1 Quantum Core + 2 Motor + 4 Plastic | 20 s | 1,500 |

Pumpjack: 30 Crude Oil/min on an oil well (purity scales it).

## 6. Power

One global grid. The Engine supplies 30 MW. Machines draw power only while working.
If demand exceeds supply, every machine runs at supply/demand speed.

- Coal Generator (3x3, 1,500): 40 MW, burns 15 coal/min at full load (scaled by load).
- Solar Array (2x2, 5,000): 10 MW, no fuel.
- Fusion Reactor (4x4, 60,000): 400 MW, burns 2 Lumen Cells/min at full load.

## 7. Economy

- **Market saturation.** Every sale adds to an item's saturation `s`, which decays with
  a time constant of 120 s. Price = base x 1 / (1 + s / depth). A steady stream of one
  product reaches an equilibrium price; flooding a single product hits diminishing
  returns, so diversifying and climbing tiers pays.
- **Market events** every 3 to 6 minutes: a surge (x1.8) or a glut (x0.6) on one item
  for 3 minutes.
- **Contracts**: up to 3 at once. Deliver N of an item within a time limit for a bonus
  of about 2x its base value. Deliveries still sell normally. No penalty for expiry.
- **Demolish refunds 100%**, so rebuilding and experimenting is free.
- **Offline earnings**: on return you receive 50% of your recent income rate for up to
  2 hours away (research raises both).

## 8. The Infinity Engine (milestones)

Items delivered to the Engine count towards the active phase; anything else delivered
to it is sold at market price, so its inputs never jam.

| Phase | Name | Requirements | Unlocks |
|---|---|---|---|
| I | Foundation | 150 Iron Ingot, 80 Concrete | Tier 2: Foundry, Assembler, Steel, Circuits |
| II | Lattice | 200 Steel Beam, 120 Circuit Board | Tier 3: Pumpjack, Refinery, Motor, Glass, Silicon |
| III | Conduction | 150 Motor, 120 Reinforced Frame, 300 Glass | Processor, Lumen Cell, tier 3 research |
| IV | Cognition | 150 Processor, 400 Plastic, 80 Lumen Cell | Quantum Fabricator, Quantum Core, Infinity Module |
| V | Ignition | 100 Quantum Core, 25 Infinity Module | Resonance |
| R n | Resonance | Infinity Modules, growing x1.5 per level | choose 1 of 3 boons |

Each phase visibly extends the Engine. The next segment is shown as a hologram that
fills in as deliveries arrive.

## 9. Research (credits)

Tier 0 (start): Trade Port, Coal Power, Engine Capacitors, Drill Mk2, Conveyor Mk2,
Storage Silo.
Tier I (after Phase I): Machining I, Trade Network I, Market Analytics, Contract Desk,
Drill Mk3.
Tier II (after Phase II): Conveyor Mk3, Solar Power, Engine Capacitors II, Machining II,
Trade Network II, Night Shift (offline).
Tier III (after Phase III): Lumenite Drilling, Fusion Power, Conveyor Mk4, Machining III,
Trade Network III.

Upgrades are global: researching Conveyor Mk2 upgrades every belt at once.

## 10. Onboarding

A short chain of objectives, each with a world marker, a highlighted button and a small
reward: build an extractor on iron, belt it to the Engine, add a smelter, deliver
ingots, research the Trade Port, make concrete, complete Phase I, buy land, build
coal power. After that the Engine phases and contracts carry the player.

## 11. Controls

| Action | Input |
|---|---|
| Pan | WASD / arrows (Shift faster), left drag on empty ground, middle drag |
| Orbit | right drag, Q / E |
| Zoom | wheel (toward the cursor) |
| Place / select | left click (drag for belts) |
| Rotate | R |
| Cancel | right click without dragging / Esc |
| Copy hovered building with its recipe | C |
| Demolish tool | X (drag for an area), Delete removes the selection |
| Build hotkeys | 1 - 0 |
| Research / Market / Contracts / Stats / Land | T / M / K / G / L |
| Help | H / F1 |
| Fly to the Engine | F |
| Pause / game speed | Space / [ and ] |

## 12. Technical architecture

- **Simulation** is pure TypeScript with no rendering dependencies, stepped at a fixed
  20 ticks per second from an accumulator. Rendering interpolates. Frame rate never
  changes production; game speed only changes how many ticks run.
- **Belts** store items per tile and are updated downstream first (topological order),
  which gives perfect compression without gaps.
- **Rendering**: Three.js WebGL2, everything instanced (buildings by material group,
  animated parts, belts, items), PBR materials, procedural sky and environment map,
  soft shadows that follow the camera, N8AO ambient occlusion, HDR bloom, AgX tone
  mapping, SMAA, GPU-driven particles.
- **Models** are generated procedurally at load time by a small modeling toolkit
  (bevelled boxes, lathes, tubes, extrusions) and merged per material.
- **UI**: Preact + signals, updated at a throttled rate from the game.
- **Audio**: Web Audio synthesis only (no samples): spatial machine sounds, ambience,
  generative music.
- **Saves**: IndexedDB autosave + export/import, versioned format, offline earnings.
