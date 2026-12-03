import { B, BUILDINGS, type BuildingDef, DX, DY, opposite } from '../content/buildings';
import { ITEMS, I } from '../content/items';
import { EXTRACT_PER_TILE, PURITY, RECIPES, type RecipeDef, recipesFor } from '../content/recipes';
import {
  BOONS,
  computeModifiers,
  type Modifiers,
  PHASES,
  resonanceReqs,
  TECH,
  type TechDef,
} from '../content/progression';
import {
  Belt,
  createEntity,
  EngineCore,
  type Entity,
  Extractor,
  Generator,
  Junction,
  Machine,
  Router,
  Solar,
} from './entities';
import { Market, Orders, Stats } from './economy';
import { updateTutorial } from './tutorial';
import {
  ENGINE_X,
  ENGINE_Y,
  generateWorld,
  inMap,
  MAP,
  Rng,
  SECTOR,
  SECTORS,
  sectorOf,
  TICK,
  TPS,
  tileIndex,
  type WorldMap,
} from './world';

export type SimEvent =
  | { type: 'built'; id: number }
  | { type: 'removed'; id: number; def: BuildingDef; x: number; y: number; w: number; h: number }
  | { type: 'rotated'; id: number }
  | { type: 'crafted'; id: number }
  | { type: 'launch'; id: number; items: number; value: number }
  | { type: 'delivered'; item: number }
  | { type: 'phase'; phase: number; resonance: number }
  | { type: 'boons'; options: string[] }
  | { type: 'research'; key: string }
  | { type: 'sector'; sx: number; sy: number }
  | { type: 'market'; text: string; item?: number; good?: boolean }
  | { type: 'order_new'; item: number; qty: number; reward: number }
  | { type: 'order_done'; item: number; reward: number }
  | { type: 'order_expired'; item: number }
  | { type: 'tutorial'; key: string; title: string; reward: number }
  | { type: 'power'; ok: boolean };

export interface PlaceCheck {
  ok: boolean;
  reason?: string;
  /** Extractor preview. */
  resource?: number;
  rate?: number;
  tiles?: number;
  /** Conveyors in the footprint will be replaced. */
  replaces?: boolean;
}

export const START_CREDITS = 600;

export class Sim {
  world: WorldMap;
  rng: Rng;
  grid = new Int32Array(MAP * MAP);
  entities = new Map<number, Entity>();
  nextId = 1;
  /** Belts in downstream-first processing order. */
  belts: Belt[] = [];
  /** Every non-belt entity. */
  others: Entity[] = [];
  generators: Generator[] = [];
  solarCount = 0;
  topologyDirty = true;
  /** Bumped whenever the set of entities changes, for renderers. */
  revision = 0;

  owned = new Uint8Array(SECTORS * SECTORS);
  sectorsBought = 0;
  credits = START_CREDITS;
  earned = 0;
  time = 0;
  tickCount = 0;

  techs = new Set<string>();
  boons: string[] = [];
  mods: Modifiers;

  /** Completed phases (0..5). Tier of content available. */
  phase = 0;
  resonance = 0;
  progress: number[] = [];
  pendingBoons: string[] | null = null;
  engineReceived = 0;

  market = new Market();
  orders = new Orders();
  stats = new Stats();

  powerSupply = 0;
  powerDemand = 0;
  powerSat = 1;
  private demandAccum = 0;
  private lastDemand = 0;
  private powerWasOk = true;

  tutorialStep = 0;
  events: SimEvent[] = [];
  engine!: EngineCore;

  constructor(seed: number) {
    this.world = generateWorld(seed);
    this.rng = new Rng(seed ^ 0x9e3779b9);
    this.mods = computeModifiers(this.techs, this.boons);
    for (const [sx, sy] of [
      [3, 3],
      [4, 3],
      [3, 4],
      [4, 4],
    ])
      this.owned[sy * SECTORS + sx] = 1;
    this.engine = this.spawn(B.engine, ENGINE_X, ENGINE_Y, 0) as EngineCore;
    this.progress = this.currentReqs().map(() => 0);
  }

  // -------------------------------------------------------------------------
  // Queries
  // -------------------------------------------------------------------------

  emit(e: SimEvent) {
    this.events.push(e);
  }

  entityAt(x: number, y: number): Entity | undefined {
    if (!inMap(x, y)) return undefined;
    const id = this.grid[tileIndex(x, y)];
    return id ? this.entities.get(id) : undefined;
  }

  oreAt(x: number, y: number): number {
    if (!inMap(x, y)) return -1;
    return this.world.ore[tileIndex(x, y)] - 1;
  }

  /** Items per second a tile yields at 1x. */
  tileRate(x: number, y: number): number {
    const res = this.oreAt(x, y);
    if (res < 0) return 0;
    const per = EXTRACT_PER_TILE[res] ?? 0;
    return (per / 60) * PURITY[this.world.purity[tileIndex(x, y)]].mult;
  }

  canMine(def: BuildingDef, res: number): boolean {
    if (def.kind === 'pumpjack') return res === I.crude;
    if (def.kind === 'extractor') return res !== I.crude;
    return false;
  }

  isOwnedTile(x: number, y: number): boolean {
    return inMap(x, y) && this.owned[sectorOf(x, y)] === 1;
  }

  isUnlocked(def: BuildingDef): boolean {
    return def.buildable && def.unlock.tier <= this.phase && (!def.unlock.tech || this.techs.has(def.unlock.tech));
  }

  recipeUnlocked(r: RecipeDef): boolean {
    return r.tier <= this.phase;
  }

  availableRecipes(def: BuildingDef): RecipeDef[] {
    return recipesFor(def.key).filter((r) => this.recipeUnlocked(r));
  }

  currentReqs(): [number, number][] {
    return this.phase < PHASES.length ? PHASES[this.phase].reqs : resonanceReqs(this.resonance + 1);
  }

  phaseFraction(): number {
    const reqs = this.currentReqs();
    let have = 0;
    let need = 0;
    reqs.forEach(([, n], i) => {
      have += Math.min(n, this.progress[i] ?? 0);
      need += n;
    });
    return need ? have / need : 0;
  }

  // -------------------------------------------------------------------------
  // Building
  // -------------------------------------------------------------------------

  canPlace(def: BuildingDef, x: number, y: number, rot: number, ignoreCost = false): PlaceCheck {
    if (!this.isUnlocked(def)) return { ok: false, reason: 'Locked' };
    const w = rot & 1 ? def.h : def.w;
    const h = rot & 1 ? def.w : def.h;
    // Conveyors under a new building are replaced (and refunded), so a
    // machine can be dropped straight into an existing line.
    let refund = 0;
    for (let ty = y; ty < y + h; ty++)
      for (let tx = x; tx < x + w; tx++) {
        if (!inMap(tx, ty)) return { ok: false, reason: 'Out of bounds' };
        if (!this.isOwnedTile(tx, ty)) return { ok: false, reason: 'Land not owned' };
        const id = this.grid[tileIndex(tx, ty)];
        if (id) {
          if (def.kind === 'belt' || !(this.entities.get(id) instanceof Belt)) return { ok: false, reason: 'Blocked' };
          refund += B.belt.cost;
        }
      }
    const res: PlaceCheck = { ok: true, replaces: refund > 0 };
    if (def.kind === 'extractor' || def.kind === 'pumpjack') {
      const best = this.previewExtraction(def, x, y, w, h);
      if (best.resource < 0) return { ok: false, reason: def.kind === 'pumpjack' ? 'Needs an oil well' : 'Needs ore underneath' };
      if (best.resource === I.lumenite && !this.mods.lumeniteDrill) return { ok: false, reason: 'Research Lumenite Drilling' };
      res.resource = best.resource;
      res.rate = best.rate * this.mods.drillMult * 60;
      res.tiles = best.tiles;
    }
    if (!ignoreCost && this.credits + refund < def.cost) return { ...res, ok: false, reason: 'Not enough credits' };
    return res;
  }

  /** Remove the conveyors inside a footprint, refunding them. Items on them are lost. */
  private clearBelts(x: number, y: number, w: number, h: number) {
    for (let ty = y; ty < y + h; ty++)
      for (let tx = x; tx < x + w; tx++) {
        const e = this.entityAt(tx, ty);
        if (e instanceof Belt) this.remove(e.id);
      }
  }

  previewExtraction(def: BuildingDef, x: number, y: number, w: number, h: number) {
    const counts = new Map<number, { tiles: number; rate: number }>();
    for (let ty = y; ty < y + h; ty++)
      for (let tx = x; tx < x + w; tx++) {
        const r = this.oreAt(tx, ty);
        if (r < 0 || !this.canMine(def, r)) continue;
        const c = counts.get(r) ?? { tiles: 0, rate: 0 };
        c.tiles++;
        c.rate += this.tileRate(tx, ty);
        counts.set(r, c);
      }
    let resource = -1;
    let tiles = 0;
    let rate = 0;
    for (const [r, c] of counts)
      if (c.tiles > tiles) {
        resource = r;
        tiles = c.tiles;
        rate = c.rate;
      }
    return { resource, tiles, rate };
  }

  spawn(def: BuildingDef, x: number, y: number, rot: number): Entity {
    const e = createEntity(this.nextId++, def, x, y, rot);
    this.entities.set(e.id, e);
    for (let ty = e.y; ty < e.y + e.h; ty++) for (let tx = e.x; tx < e.x + e.w; tx++) this.grid[tileIndex(tx, ty)] = e.id;
    if (e instanceof Extractor) e.computeResource(this);
    this.topologyDirty = true;
    this.revision++;
    return e;
  }

  place(def: BuildingDef, x: number, y: number, rot: number, recipe?: RecipeDef | null): Entity | null {
    if (def.kind === 'belt') return this.placeBelt(x, y, rot);
    const check = this.canPlace(def, x, y, rot);
    if (!check.ok) return null;
    if (check.replaces) this.clearBelts(x, y, rot & 1 ? def.h : def.w, rot & 1 ? def.w : def.h);
    this.credits -= def.cost;
    const e = this.spawn(def, x, y, rot);
    if (e instanceof Machine) {
      const options = this.availableRecipes(def);
      const r = recipe && options.includes(recipe) ? recipe : (options[0] ?? null);
      e.setRecipe(r);
    }
    this.emit({ type: 'built', id: e.id });
    return e;
  }

  canPlaceBelt(x: number, y: number): PlaceCheck {
    if (!this.isOwnedTile(x, y)) return { ok: false, reason: 'Land not owned' };
    const id = this.grid[tileIndex(x, y)];
    if (id) {
      const e = this.entities.get(id);
      if (!(e instanceof Belt)) return { ok: false, reason: 'Blocked' };
    }
    return { ok: true };
  }

  /** Place or re-orient a conveyor. */
  placeBelt(x: number, y: number, dir: number): Belt | null {
    if (!this.canPlaceBelt(x, y).ok) return null;
    const existing = this.entityAt(x, y);
    if (existing instanceof Belt) {
      if (existing.dir !== (dir & 3)) {
        existing.dir = dir & 3;
        this.topologyDirty = true;
        this.revision++;
        this.emit({ type: 'rotated', id: existing.id });
      }
      return existing;
    }
    if (this.credits < B.belt.cost) return null;
    this.credits -= B.belt.cost;
    const b = this.spawn(B.belt, x, y, dir) as Belt;
    this.emit({ type: 'built', id: b.id });
    return b;
  }

  remove(id: number): boolean {
    const e = this.entities.get(id);
    if (!e || !e.def.buildable) return false;
    for (let ty = e.y; ty < e.y + e.h; ty++) for (let tx = e.x; tx < e.x + e.w; tx++) this.grid[tileIndex(tx, ty)] = 0;
    this.entities.delete(id);
    this.credits += e.def.cost;
    this.topologyDirty = true;
    this.revision++;
    this.emit({ type: 'removed', id, def: e.def, x: e.x, y: e.y, w: e.w, h: e.h });
    return true;
  }

  rotate(id: number): boolean {
    const e = this.entities.get(id);
    if (!e || !e.def.buildable) return false;
    if (e instanceof Belt) e.dir = (e.dir + 1) & 3;
    else {
      e.rot = (e.rot + 1) & 3;
      e.updatePorts();
    }
    this.topologyDirty = true;
    this.revision++;
    this.emit({ type: 'rotated', id });
    return true;
  }

  setRecipe(id: number, recipe: RecipeDef | null) {
    const e = this.entities.get(id);
    if (!(e instanceof Machine)) return;
    if (recipe && (recipe.machine !== e.def.key || !this.recipeUnlocked(recipe))) return;
    if (e.recipe === recipe) return;
    e.setRecipe(recipe);
    this.revision++;
  }

  // -------------------------------------------------------------------------
  // Land and research
  // -------------------------------------------------------------------------

  sectorCost(): number {
    return Math.round((600 * Math.pow(1.3, this.sectorsBought)) / 10) * 10;
  }

  canBuySector(sx: number, sy: number): boolean {
    if (sx < 0 || sy < 0 || sx >= SECTORS || sy >= SECTORS) return false;
    if (this.owned[sy * SECTORS + sx]) return false;
    for (let d = 0; d < 4; d++) {
      const nx = sx + DX[d];
      const ny = sy + DY[d];
      if (nx >= 0 && ny >= 0 && nx < SECTORS && ny < SECTORS && this.owned[ny * SECTORS + nx]) return true;
    }
    return false;
  }

  buySector(sx: number, sy: number): boolean {
    if (!this.canBuySector(sx, sy)) return false;
    const cost = this.sectorCost();
    if (this.credits < cost) return false;
    this.credits -= cost;
    this.owned[sy * SECTORS + sx] = 1;
    this.sectorsBought++;
    this.emit({ type: 'sector', sx, sy });
    return true;
  }

  techState(t: TechDef): 'done' | 'available' | 'locked' {
    if (this.techs.has(t.key)) return 'done';
    if (t.tier > this.phase) return 'locked';
    if (t.requires && !t.requires.every((k) => this.techs.has(k))) return 'locked';
    return 'available';
  }

  research(key: string): boolean {
    const t = TECH[key];
    if (!t || this.techState(t) !== 'available' || this.credits < t.cost) return false;
    this.credits -= t.cost;
    this.techs.add(key);
    this.refreshMods();
    this.emit({ type: 'research', key });
    return true;
  }

  refreshMods() {
    this.mods = computeModifiers(this.techs, this.boons);
    // Extraction rates depend on research (lumenite) - recompute.
    for (const e of this.entities.values()) if (e instanceof Extractor) e.computeResource(this);
  }

  chooseBoon(key: string): boolean {
    if (!this.pendingBoons || !this.pendingBoons.includes(key)) return false;
    this.boons.push(key);
    this.pendingBoons = null;
    this.refreshMods();
    return true;
  }

  // -------------------------------------------------------------------------
  // Economy sinks
  // -------------------------------------------------------------------------

  sell(item: number, source: Entity): number {
    const value = this.market.sell(this, item, 1);
    this.credits += value;
    this.earned += value;
    this.stats.sold(item, 1, value);
    this.orders.onSold(this, item, 1);
    source.saleAccum += value;
    return value;
  }

  engineReceive(item: number, engine: Entity) {
    this.engineReceived++;
    const reqs = this.currentReqs();
    const idx = reqs.findIndex(([it]) => it === item);
    if (idx >= 0 && this.progress[idx] < reqs[idx][1]) {
      this.progress[idx]++;
      this.emit({ type: 'delivered', item });
      if (reqs.every(([, n], i) => this.progress[i] >= n)) this.completePhase();
    } else {
      this.sell(item, engine);
    }
  }

  private completePhase() {
    if (this.phase < PHASES.length) {
      this.phase++;
    } else {
      this.resonance++;
      const pool = this.rng.shuffle(BOONS.map((b) => b.key));
      this.pendingBoons = pool.slice(0, 3);
      this.emit({ type: 'boons', options: this.pendingBoons });
    }
    this.progress = this.currentReqs().map(() => 0);
    this.refreshMods();
    this.emit({ type: 'phase', phase: this.phase, resonance: this.resonance });
  }

  // -------------------------------------------------------------------------
  // Simulation
  // -------------------------------------------------------------------------

  rebuild() {
    this.topologyDirty = false;
    const belts: Belt[] = [];
    const others: Entity[] = [];
    this.generators = [];
    this.solarCount = 0;
    for (const e of this.entities.values()) {
      if (e instanceof Belt) {
        belts.push(e);
        e.feeders = [];
      } else {
        others.push(e);
        if (e instanceof Generator) this.generators.push(e);
        if (e instanceof Solar) this.solarCount++;
      }
    }

    // Feeders, curve shapes.
    for (const b of belts) {
      b.mainFeeder = null;
      b.inSide = -1;
      b.shape = 0;
      const backDir = opposite(b.dir);
      let back: Entity | null = null;
      const sides: [Entity, number][] = [];
      for (const s of [backDir, (b.dir + 1) & 3, (b.dir + 3) & 3]) {
        const e = this.entityAt(b.x + DX[s], b.y + DY[s]);
        if (!e) continue;
        let feeds = false;
        let canCurve = false;
        if (e instanceof Belt) {
          feeds = e.dir === opposite(s);
          canCurve = true;
        } else if (e instanceof Router || e instanceof Junction) {
          feeds = s === backDir;
        } else {
          feeds = e.ports.some((p) => p.tx === b.x && p.ty === b.y);
          canCurve = true;
        }
        if (!feeds) continue;
        if (s === backDir) back = e;
        else if (canCurve) sides.push([e, s]);
      }
      if (back) {
        b.mainFeeder = back;
        b.inSide = backDir;
      } else if (sides.length === 1) {
        b.mainFeeder = sides[0][0];
        b.inSide = sides[0][1];
        b.shape = sides[0][1] === ((b.dir + 3) & 3) ? 1 : 2;
      }
    }

    // Targets.
    for (const b of belts) {
      const t = this.entityAt(b.x + DX[b.dir], b.y + DY[b.dir]);
      b.target = null;
      b.targetMode = 0;
      if (!t) continue;
      if (t instanceof Belt) {
        if (t.dir === opposite(b.dir)) continue;
        b.target = t;
        b.targetMode = t.mainFeeder === b ? 1 : 2;
        t.feeders.push(b);
      } else if (t instanceof Router) {
        b.target = t;
        b.targetMode = 4;
      } else {
        b.target = t;
        b.targetMode = 3;
      }
    }

    // Routers.
    for (const e of others) {
      if (!(e instanceof Router)) continue;
      e.inputs = [];
      e.outputs = [];
      for (let d = 0; d < 4; d++) {
        const n = this.entityAt(e.x + DX[d], e.y + DY[d]);
        if (!(n instanceof Belt)) continue;
        if (n.dir === opposite(d)) e.inputs.push(n);
        else if (n.dir === d) e.outputs.push(n);
      }
    }

    // Downstream-first order.
    const visited = new Set<Belt>();
    const order: Belt[] = [];
    const bfs = (start: Belt) => {
      const queue = [start];
      visited.add(start);
      for (let qi = 0; qi < queue.length; qi++) {
        const b = queue[qi];
        order.push(b);
        for (const f of b.feeders)
          if (!visited.has(f)) {
            visited.add(f);
            queue.push(f);
          }
      }
    };
    for (const b of belts) if (b.targetMode !== 1 && b.targetMode !== 2 && !visited.has(b)) bfs(b);
    for (const b of belts) {
      if (visited.has(b)) continue;
      // Walk downstream to a loop member, then sweep upstream from it.
      let cur = b;
      const seen = new Set<Belt>();
      while (!seen.has(cur) && cur.target instanceof Belt && !visited.has(cur.target)) {
        seen.add(cur);
        cur = cur.target;
      }
      if (!visited.has(cur)) bfs(cur);
    }
    this.belts = order;
    this.others = others;
  }

  private updatePower(dt: number) {
    let supply = this.mods.engineBasePower + this.solarCount * B.solar.powerGen;
    for (const g of this.generators) if (g.hasFuel()) supply += g.def.powerGen;
    supply *= this.mods.powerMult;
    const demand = this.lastDemand;
    this.powerSat = demand > 0 ? Math.min(1, supply / demand) : 1;
    const load = supply > 0 ? Math.min(1, demand / supply) : 0;
    for (const g of this.generators) g.burnFuel(this, dt, load);
    this.powerSupply = supply;
    this.powerDemand = demand;
    const ok = this.powerSat >= 0.999;
    if (ok !== this.powerWasOk && (ok || this.powerSat < 0.95)) {
      this.powerWasOk = ok;
      this.emit({ type: 'power', ok });
    }
  }

  tick() {
    if (this.topologyDirty) this.rebuild();
    const dt = TICK;
    this.time += dt;
    this.tickCount++;
    this.updatePower(dt);
    let demand = 0;
    for (const e of this.others) {
      e.tick(this, dt);
      if (e.drawing) demand += e.def.power;
    }
    this.demandAccum = demand;
    this.lastDemand = this.demandAccum;
    const step = this.mods.beltSpeed * dt;
    for (const b of this.belts) b.move(this, step);
    this.market.tick(this, dt);
    if (this.tickCount % TPS === 0) {
      this.stats.roll(this);
      this.market.secondTick(this);
      this.orders.update(this);
      updateTutorial(this);
    }
  }

  /** Advance the simulation by whole ticks. */
  advance(ticks: number) {
    for (let i = 0; i < ticks; i++) this.tick();
  }

  // -------------------------------------------------------------------------
  // Helpers for UI
  // -------------------------------------------------------------------------

  countBuildings(key: string): number {
    let n = 0;
    for (const e of this.entities.values()) if (e.def.key === key) n++;
    return n;
  }

  itemName(id: number): string {
    return ITEMS[id]?.name ?? '?';
  }

  static recipeById(id: number): RecipeDef | null {
    return RECIPES[id] ?? null;
  }

  static buildingById(id: number): BuildingDef {
    return BUILDINGS[id];
  }

  static readonly SECTOR = SECTOR;
}
