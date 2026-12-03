import type { Sim } from './Sim';
import { type BuildingDef, DX, DY, opposite, worldPorts, type WorldPort, rotatedSize } from '../content/buildings';
import type { RecipeDef } from '../content/recipes';
import { BELT_SPACING } from '../content/progression';
import { I } from '../content/items';

export const Status = {
  Idle: 0,
  Working: 1,
  Blocked: 2,
  NoRecipe: 3,
  NoResource: 4,
  Locked: 5,
  NoFuel: 6,
} as const;
export type Status = (typeof Status)[keyof typeof Status];

export const STATUS_LABEL: Record<Status, string> = {
  0: 'Waiting for input',
  1: 'Working',
  2: 'Output blocked',
  3: 'No recipe',
  4: 'No resource',
  5: 'Needs research',
  6: 'No fuel',
};

export interface BeltItem {
  item: number;
  pos: number;
  prev: number;
}

const EPS = 1e-7;

export abstract class Entity {
  readonly id: number;
  readonly def: BuildingDef;
  x: number;
  y: number;
  rot: number;
  w: number;
  h: number;
  ports: WorldPort[] = [];
  status: Status = Status.Idle;
  /** Drawing power this tick. */
  drawing = false;
  /** Sim time of the last completed cycle, for animation. */
  lastCycle = -100;
  /** Credits earned here since last report, for floating text. */
  saleAccum = 0;

  constructor(id: number, def: BuildingDef, x: number, y: number, rot: number) {
    this.id = id;
    this.def = def;
    this.x = x;
    this.y = y;
    this.rot = rot & 3;
    const [w, h] = rotatedSize(def, rot);
    this.w = w;
    this.h = h;
    this.updatePorts();
  }

  updatePorts() {
    this.ports = worldPorts(this.def, this.x, this.y, this.rot);
  }

  /** Called by belts or neighbours delivering an item travelling in direction `dir`. */
  accept(_sim: Sim, _item: number, _dir: number): boolean {
    return false;
  }

  tick(_sim: Sim, _dt: number): void {}

  /** 0..1 progress of the current cycle, for animation. */
  cycleProgress(): number {
    return 0;
  }

  /** Push one item out of a port. */
  protected pushTo(sim: Sim, port: WorldPort, item: number): boolean {
    const target = sim.entityAt(port.tx, port.ty);
    if (!target || target === this) return false;
    if (target instanceof Belt) {
      if (target.dir === opposite(port.dir)) return false;
      return target.mainFeeder === this ? target.insertEntry(item, 0, 0) : target.insertSide(item);
    }
    return target.accept(sim, item, port.dir);
  }

  get cx() {
    return this.x + this.w / 2;
  }
  get cy() {
    return this.y + this.h / 2;
  }
}

// ---------------------------------------------------------------------------
// Conveyor
// ---------------------------------------------------------------------------

export const BeltShape = { Straight: 0, CurveLeft: 1, CurveRight: 2 } as const;

export class Belt extends Entity {
  dir: number;
  items: BeltItem[] = [];
  /** Entity feeding the entry of this belt (behind, or the single side feeder of a curve). */
  mainFeeder: Entity | null = null;
  /** Absolute direction from this tile towards the main feed, -1 if none. */
  inSide = -1;
  shape: number = BeltShape.Straight;
  target: Entity | null = null;
  /** 0 none, 1 belt entry, 2 belt side, 3 accept(), 4 router pulls */
  targetMode = 0;
  feeders: Belt[] = [];

  constructor(id: number, def: BuildingDef, x: number, y: number, dir: number) {
    super(id, def, x, y, 0);
    this.dir = dir & 3;
  }

  insertEntry(item: number, pos: number, prev: number): boolean {
    const items = this.items;
    if (items.length) {
      const room = items[0].pos - BELT_SPACING;
      if (room < -EPS) return false;
      if (pos > room) pos = room;
      if (pos < 0) pos = 0;
    }
    items.unshift({ item, pos, prev: Math.min(prev, pos) });
    return true;
  }

  insertSide(item: number): boolean {
    const items = this.items;
    const S = BELT_SPACING;
    for (let k = 0; k <= items.length; k++) {
      const a = k === 0 ? -Infinity : items[k - 1].pos;
      const b = k === items.length ? Infinity : items[k].pos;
      const lo = Math.max(0.25, a + S);
      const hi = Math.min(0.75, b - S);
      if (lo <= hi + EPS) {
        const p = Math.min(Math.max(0.5, lo), Math.max(lo, hi));
        items.splice(k, 0, { item, pos: p, prev: p });
        return true;
      }
    }
    return false;
  }

  move(sim: Sim, step: number) {
    const items = this.items;
    let i = items.length - 1;
    if (i < 0) return;
    let limit = 1;
    while (i >= 0) {
      const it = items[i];
      it.prev = it.pos;
      let np = it.pos + step;
      if (np > limit) np = limit;
      if (np < it.pos) np = it.pos;
      if (i === items.length - 1 && it.pos + step >= 1 - EPS && np >= 1 - EPS) {
        const overflow = it.pos + step - 1;
        if (this.handoff(sim, it, overflow, step)) {
          items.pop();
          i--;
          limit = 1;
          continue;
        }
        np = 1;
      }
      it.pos = np;
      limit = np - BELT_SPACING;
      i--;
    }
  }

  private handoff(sim: Sim, it: BeltItem, overflow: number, step: number): boolean {
    switch (this.targetMode) {
      case 1: {
        const t = this.target as Belt;
        const pos = Math.max(0, overflow);
        return t.insertEntry(it.item, pos, pos - step);
      }
      case 2:
        return (this.target as Belt).insertSide(it.item);
      case 3:
        return this.target!.accept(sim, it.item, this.dir);
      default:
        return false;
    }
  }

  /** Front item waiting at the end of the belt, if any. */
  waitingItem(): BeltItem | null {
    const n = this.items.length;
    if (!n) return null;
    const it = this.items[n - 1];
    return it.pos >= 1 - EPS ? it : null;
  }
}

// ---------------------------------------------------------------------------
// Router and junction
// ---------------------------------------------------------------------------

export class Router extends Entity {
  buf = -1;
  inputs: Belt[] = [];
  outputs: Belt[] = [];
  private inIdx = 0;
  private outIdx = 0;
  /** Direction of the last output, for animation. */
  lastOut = 0;

  accept(_sim: Sim, item: number): boolean {
    if (this.buf >= 0) return false;
    this.buf = item;
    return true;
  }

  tick(sim: Sim) {
    if (this.buf >= 0 && this.outputs.length) {
      const n = this.outputs.length;
      for (let k = 0; k < n; k++) {
        const idx = (this.outIdx + k) % n;
        const o = this.outputs[idx];
        if (o.insertEntry(this.buf, 0, 0)) {
          this.buf = -1;
          this.outIdx = (idx + 1) % n;
          this.lastOut = o.dir;
          this.lastCycle = sim.time;
          break;
        }
      }
    }
    if (this.buf < 0 && this.inputs.length) {
      const m = this.inputs.length;
      for (let k = 0; k < m; k++) {
        const idx = (this.inIdx + k) % m;
        const b = this.inputs[idx];
        const it = b.waitingItem();
        if (it) {
          this.buf = it.item;
          b.items.pop();
          this.inIdx = (idx + 1) % m;
          break;
        }
      }
    }
    this.status = this.buf >= 0 ? Status.Working : Status.Idle;
  }
}

export class Junction extends Entity {
  /** Per axis (0 vertical, 1 horizontal): item or -1, and travel direction. */
  bufItem = [-1, -1];
  bufDir = [0, 1];

  accept(_sim: Sim, item: number, dir: number): boolean {
    const axis = dir & 1;
    if (this.bufItem[axis] >= 0) return false;
    this.bufItem[axis] = item;
    this.bufDir[axis] = dir;
    return true;
  }

  tick(sim: Sim) {
    for (let axis = 0; axis < 2; axis++) {
      const item = this.bufItem[axis];
      if (item < 0) continue;
      const dir = this.bufDir[axis];
      const tx = this.x + DX[dir];
      const ty = this.y + DY[dir];
      const t = sim.entityAt(tx, ty);
      if (!t) continue;
      let ok = false;
      if (t instanceof Belt) {
        if (t.dir !== opposite(dir)) ok = t.mainFeeder === this ? t.insertEntry(item, 0, 0) : t.insertSide(item);
      } else ok = t.accept(sim, item, dir);
      if (ok) {
        this.bufItem[axis] = -1;
        this.lastCycle = sim.time;
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Storage
// ---------------------------------------------------------------------------

export const STORAGE_CAP = 300;

export class Storage extends Entity {
  queue = new Int16Array(STORAGE_CAP);
  head = 0;
  count = 0;

  accept(_sim: Sim, item: number): boolean {
    if (this.count >= STORAGE_CAP) return false;
    this.queue[(this.head + this.count) % STORAGE_CAP] = item;
    this.count++;
    return true;
  }

  peek(): number {
    return this.count ? this.queue[this.head] : -1;
  }

  tick(sim: Sim) {
    for (const p of this.ports) {
      if (!this.count) break;
      if (this.pushTo(sim, p, this.queue[this.head])) {
        this.head = (this.head + 1) % STORAGE_CAP;
        this.count--;
      }
    }
    this.status = this.count ? Status.Working : Status.Idle;
  }

  contents(): Map<number, number> {
    const m = new Map<number, number>();
    for (let k = 0; k < this.count; k++) {
      const it = this.queue[(this.head + k) % STORAGE_CAP];
      m.set(it, (m.get(it) ?? 0) + 1);
    }
    return m;
  }
}

// ---------------------------------------------------------------------------
// Extraction
// ---------------------------------------------------------------------------

export class Extractor extends Entity {
  resource = -1;
  /** Items per second at 1x. */
  baseRate = 0;
  tiles = 0;
  out = 0;
  outCap = 6;
  acc = 0;

  computeResource(sim: Sim) {
    const counts = new Map<number, { tiles: number; rate: number }>();
    for (let y = this.y; y < this.y + this.h; y++)
      for (let x = this.x; x < this.x + this.w; x++) {
        const res = sim.oreAt(x, y);
        if (res < 0) continue;
        const c = counts.get(res) ?? { tiles: 0, rate: 0 };
        c.tiles++;
        c.rate += sim.tileRate(x, y);
        counts.set(res, c);
      }
    this.resource = -1;
    this.baseRate = 0;
    this.tiles = 0;
    for (const [res, c] of counts) {
      if (!sim.canMine(this.def, res)) continue;
      if (c.tiles > this.tiles) {
        this.resource = res;
        this.tiles = c.tiles;
        this.baseRate = c.rate;
      }
    }
  }

  rate(sim: Sim): number {
    return this.baseRate * sim.mods.drillMult;
  }

  cycleProgress(): number {
    return this.acc;
  }

  tick(sim: Sim, dt: number) {
    this.drawing = false;
    if (this.resource < 0) {
      this.status = Status.NoResource;
    } else if (this.resource === I.lumenite && !sim.mods.lumeniteDrill) {
      this.status = Status.Locked;
    } else if (this.out < this.outCap) {
      this.drawing = true;
      this.status = Status.Working;
      this.acc += this.rate(sim) * sim.powerSat * dt;
      while (this.acc >= 1 && this.out < this.outCap) {
        this.acc -= 1;
        this.out++;
        this.lastCycle = sim.time;
        sim.stats.produce(this.resource, 1);
      }
      if (this.out >= this.outCap) this.acc = Math.min(this.acc, 1);
    } else {
      this.status = Status.Blocked;
    }
    for (const p of this.ports) {
      if (this.out <= 0) break;
      if (this.pushTo(sim, p, this.resource)) this.out--;
    }
  }
}

// ---------------------------------------------------------------------------
// Production machines
// ---------------------------------------------------------------------------

export class Machine extends Entity {
  recipe: RecipeDef | null = null;
  inv: number[] = [];
  out = 0;
  progress = 0;
  active = false;
  /** Count of crafts for stats in inspector. */
  crafted = 0;

  setRecipe(recipe: RecipeDef | null) {
    this.recipe = recipe;
    this.inv = recipe ? recipe.inputs.map(() => 0) : [];
    this.out = 0;
    this.progress = 0;
    this.active = false;
  }

  inputCap(idx: number): number {
    const amt = this.recipe!.inputs[idx][1];
    return Math.max(4, amt * 3);
  }

  get outCap(): number {
    return this.recipe ? Math.max(4, this.recipe.output[1] * 3) : 0;
  }

  /** A machine that has never worked adapts its recipe to the first item it is fed. */
  private adapt(sim: Sim, item: number) {
    const r = this.recipe;
    if (r && (this.crafted > 0 || this.active || this.out > 0 || r.inputs.some(([it]) => it === item))) return;
    if (this.inv.some((v) => v > 0)) return;
    const alt = sim.availableRecipes(this.def).find((c) => c.inputs.some(([it]) => it === item));
    if (alt && alt !== r) this.setRecipe(alt);
  }

  accept(sim: Sim, item: number): boolean {
    this.adapt(sim, item);
    const r = this.recipe;
    if (!r) return false;
    for (let k = 0; k < r.inputs.length; k++) {
      if (r.inputs[k][0] === item) {
        if (this.inv[k] >= this.inputCap(k)) return false;
        this.inv[k]++;
        return true;
      }
    }
    return false;
  }

  cycleProgress(): number {
    return this.recipe && this.active ? Math.min(1, this.progress / this.recipe.time) : 0;
  }

  private tryStart(sim: Sim): boolean {
    const r = this.recipe!;
    for (let k = 0; k < r.inputs.length; k++) if (this.inv[k] < r.inputs[k][1]) return false;
    for (let k = 0; k < r.inputs.length; k++) {
      this.inv[k] -= r.inputs[k][1];
      sim.stats.consume(r.inputs[k][0], r.inputs[k][1]);
    }
    this.active = true;
    return true;
  }

  tick(sim: Sim, dt: number) {
    this.drawing = false;
    const r = this.recipe;
    if (!r) {
      this.status = Status.NoRecipe;
      return;
    }
    if (!this.active) this.tryStart(sim);
    if (this.active) {
      if (this.progress < r.time) {
        this.drawing = true;
        this.progress += dt * sim.mods.machineMult * sim.powerSat;
        this.status = Status.Working;
      }
      if (this.progress >= r.time) {
        if (this.out + r.output[1] <= this.outCap) {
          this.out += r.output[1];
          sim.stats.produce(r.output[0], r.output[1]);
          this.crafted++;
          this.lastCycle = sim.time;
          sim.emit({ type: 'crafted', id: this.id });
          const carry = this.progress - r.time;
          this.progress = 0;
          this.active = false;
          if (this.tryStart(sim)) this.progress = Math.min(carry, r.time * 0.5);
          this.status = Status.Working;
        } else {
          this.progress = r.time;
          this.status = Status.Blocked;
          this.drawing = false;
        }
      }
    } else {
      this.status = Status.Idle;
    }
    for (const p of this.ports) {
      if (this.out <= 0) break;
      if (this.pushTo(sim, p, r.output[0])) this.out--;
    }
  }
}

// ---------------------------------------------------------------------------
// Power
// ---------------------------------------------------------------------------

export class Generator extends Entity {
  fuelItem: number;
  /** Seconds per fuel unit at full load. */
  burnTime: number;
  fuelCap: number;
  fuel = 0;
  burn = 0;
  load = 0;

  constructor(id: number, def: BuildingDef, x: number, y: number, rot: number) {
    super(id, def, x, y, rot);
    const fusion = def.key === 'fusion';
    this.fuelItem = fusion ? I.lumen_cell : I.coal;
    this.burnTime = fusion ? 30 : 4;
    this.fuelCap = fusion ? 6 : 12;
  }

  accept(_sim: Sim, item: number): boolean {
    if (item !== this.fuelItem || this.fuel >= this.fuelCap) return false;
    this.fuel++;
    return true;
  }

  hasFuel(): boolean {
    return this.burn > 0 || this.fuel > 0;
  }

  burnFuel(sim: Sim, dt: number, load: number) {
    this.load = load;
    if (!this.hasFuel()) {
      this.status = Status.NoFuel;
      return;
    }
    if (load <= 0) {
      this.status = Status.Idle;
      return;
    }
    this.status = Status.Working;
    if (this.burn <= 0) {
      this.fuel--;
      this.burn += this.burnTime;
      sim.stats.consume(this.fuelItem, 1);
      this.lastCycle = sim.time;
    }
    this.burn -= dt * load;
  }

  cycleProgress(): number {
    return this.burn > 0 ? 1 - this.burn / this.burnTime : 0;
  }
}

export class Solar extends Entity {
  tick() {
    this.status = Status.Working;
  }
}

// ---------------------------------------------------------------------------
// Sinks
// ---------------------------------------------------------------------------

export class TradePort extends Entity {
  pending = 0;
  pendingValue = 0;
  sinceLaunch = 0;
  launches = 0;

  accept(sim: Sim, item: number): boolean {
    const v = sim.sell(item, this);
    this.pending++;
    this.pendingValue += v;
    this.drawing = true;
    return true;
  }

  tick(sim: Sim, dt: number) {
    this.sinceLaunch += dt;
    if (this.pending > 0 && ((this.pending >= 24 && this.sinceLaunch > 5.5) || this.sinceLaunch > 9)) {
      sim.emit({ type: 'launch', id: this.id, items: this.pending, value: this.pendingValue });
      this.pending = 0;
      this.pendingValue = 0;
      this.sinceLaunch = 0;
      this.launches++;
      this.lastCycle = sim.time;
    }
    this.status = this.sinceLaunch < 10 ? Status.Working : Status.Idle;
    this.drawing = this.status === Status.Working;
  }
}

export class EngineCore extends Entity {
  accept(sim: Sim, item: number): boolean {
    sim.engineReceive(item, this);
    return true;
  }
  tick() {
    this.status = Status.Working;
  }
}

export function createEntity(id: number, def: BuildingDef, x: number, y: number, rot: number): Entity {
  switch (def.kind) {
    case 'belt':
      return new Belt(id, def, x, y, rot);
    case 'router':
      return new Router(id, def, x, y, rot);
    case 'junction':
      return new Junction(id, def, x, y, rot);
    case 'storage':
      return new Storage(id, def, x, y, rot);
    case 'extractor':
    case 'pumpjack':
      return new Extractor(id, def, x, y, rot);
    case 'machine':
      return new Machine(id, def, x, y, rot);
    case 'generator':
      return new Generator(id, def, x, y, rot);
    case 'solar':
      return new Solar(id, def, x, y, rot);
    case 'port':
      return new TradePort(id, def, x, y, rot);
    case 'engine':
      return new EngineCore(id, def, x, y, rot);
  }
}
