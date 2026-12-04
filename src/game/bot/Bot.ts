import { bName, boonDesc, boonName, count, itemName, t, techEffect, techName } from '../../i18n';
import { B, type BuildingDef, DX, DY, rotatedSize, rotateLocal, worldPorts, type WorldPort } from '../content/buildings';
import { I, ITEMS } from '../content/items';
import { BELT_SPACING, TECH } from '../content/progression';
import { type RecipeDef, recipeProducing } from '../content/recipes';
import { fmt } from '../format';
import { Belt, type Entity, Extractor, Generator, Junction, Router } from '../sim/entities';
import type { PathTile } from '../sim/paths';
import type { Sim } from '../sim/Sim';
import { inMap, MAP, SECTOR, SECTORS, sectorOf, tileIndex } from '../sim/world';

// ---------------------------------------------------------------------------
// Autoplay bot. It plans production lines the way a player would: a drill on
// a deposit, the machines a recipe chain needs right on the conveyor, and a
// belt to the Engine (or to a machine that needs more than one input). Each
// action is announced with a short caption before it happens.
// ---------------------------------------------------------------------------

export interface BotHost {
  readonly sim: Sim;
  say(text: string): void;
  /** Point the camera at a tile. */
  focus(tx: number, ty: number): void;
  research(key: string): boolean;
  chooseBoon(key: string): void;
}

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A conveyor tile of a planned path; `j` marks a junction crossing an existing line. */
type Tile = PathTile & { j?: boolean };

type Step =
  | { k: 'say'; text: string; at?: [number, number] }
  | { k: 'build'; def: BuildingDef; x: number; y: number; rot: number; recipe?: RecipeDef; got?: (e: Entity) => void }
  | { k: 'belts'; tiles: Tile[] }
  | { k: 'research'; key: string }
  | { k: 'land'; sx: number; sy: number }
  | { k: 'do'; fn: () => void };

interface Job {
  steps: Step[];
  cost: number;
  /** What the credits are for, shown while saving up. */
  what: string;
}

type Fail = { fail: 'deposit'; res: number } | { fail: 'room' } | { fail: 'locked' } | { fail: 'research'; key: string };
type Plan = Job | Fail;
const failed = (p: Plan): p is Fail => 'fail' in p;

interface Line {
  id: number;
  item: number;
  /** Entity the line delivers to. */
  sink: number;
  /** Extractor, or the machine at the head of the line. */
  src: number;
  /** Set when the source is a multi-input machine. */
  hub: number;
  stages: RecipeDef[];
  /** Every entity the line depends on. */
  parts: number[];
  path: Tile[];
  /** First and last path index covered by machines. */
  first: number;
  last: number;
  /** Share of the drill output this line receives (0.5 after a router split). */
  share: number;
  branched: boolean;
  mergedInto: number;
  /** Direction the source pushes into path[0]. */
  srcDir: number;
}

interface Hub {
  id: number;
  recipe: RecipeDef;
}

interface Spot {
  x: number;
  y: number;
  rot: number;
  port: WorldPort;
  rate: number;
}

interface Placed {
  x: number;
  y: number;
  rot: number;
  r: RecipeDef;
  /** Path indices [a, j) are under the machine; path[j] receives its output. */
  a: number;
  j: number;
}

interface Field {
  dist: Float64Array;
  next: Int32Array;
  merge: Map<number, number>;
}

const TURN = 0.6;
const ORE_COST = 2.5;
const MERGE_COST = 1.5;
/** Extra path cost of crossing an existing conveyor with a junction. */
const JUNCTION = 6;
/** Minutes of delivery the bot is happy to wait for a phase requirement. */
const ETA_TARGET = 4;
const MAX_LINES = 4;
const UPGRADES = [
  'drill_mk2',
  'belt_mk2',
  'machining_1',
  'trade_1',
  'analytics',
  'drill_mk3',
  'contracts',
  'belt_mk3',
  'machining_2',
  'trade_2',
  'night_shift',
  'machining_3',
  'trade_3',
  'belt_mk4',
];

const rectOf = (e: Entity): Rect => ({ x: e.x, y: e.y, w: e.w, h: e.h });

/** Binary min-heap of (key, value) pairs. */
class Heap {
  private keys: number[] = [];
  private vals: number[] = [];
  lastKey = 0;
  get size() {
    return this.keys.length;
  }
  push(k: number, v: number) {
    const ks = this.keys;
    const vs = this.vals;
    let i = ks.length;
    ks.push(k);
    vs.push(v);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (ks[p] <= k) break;
      ks[i] = ks[p];
      vs[i] = vs[p];
      i = p;
    }
    ks[i] = k;
    vs[i] = v;
  }
  pop(): number {
    const ks = this.keys;
    const vs = this.vals;
    const top = vs[0];
    this.lastKey = ks[0];
    const k = ks.pop()!;
    const v = vs.pop()!;
    const n = ks.length;
    if (n) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= n) break;
        if (c + 1 < n && ks[c + 1] < ks[c]) c++;
        if (ks[c] >= k) break;
        ks[i] = ks[c];
        vs[i] = vs[c];
        i = c;
      }
      ks[i] = k;
      vs[i] = v;
    }
    return top;
  }
}

export class Bot {
  on = false;
  private sim: Sim | null = null;
  private job: Job | null = null;
  private si = 0;
  private bi = 0;
  private wait = 0;
  private lines: Line[] = [];
  private hubs: Hub[] = [];
  private lineId = 1;
  private stuck = new Map<string, number>();
  private saving = '';
  private idle = false;
  private oreCost = new Float32Array(MAP * MAP);
  private lastPhase = -1;
  /** Planner notes, collected only when a test sets this. */
  log: string[] | null = null;

  /** pace 1 = watchable timing, 0 = everything at once (tests). */
  constructor(
    private host: BotHost,
    private pace = 1,
  ) {}

  setOn(on: boolean) {
    if (on === this.on) return;
    this.on = on;
    this.job = null;
    this.wait = 0.4 * this.pace;
    this.saving = '';
    this.idle = false;
    this.host.say(on ? t('Bot is on: it plays by itself and explains each step.') : t('Bot is off. The factory is yours again.'));
  }

  /** The world was replaced (new game or load): forget what was built. */
  reset() {
    this.lines = [];
    this.hubs = [];
    this.job = null;
    this.stuck.clear();
    this.saving = '';
    this.idle = false;
    this.lastPhase = -1;
    const sim = this.host.sim;
    this.sim = sim;
    for (let i = 0; i < MAP * MAP; i++) this.oreCost[i] = sim.world.ore[i] ? ORE_COST : 0;
  }

  update(dt: number) {
    if (!this.on) return;
    if (this.host.sim !== this.sim) this.reset();
    const sim = this.sim!;
    if (sim.pendingBoons?.length) {
      const k = sim.pendingBoons[0];
      this.host.say(t('Choosing a boon: {name}. {desc}', { name: boonName(k), desc: boonDesc(k) }));
      this.host.chooseBoon(k);
      return;
    }
    this.wait -= dt;
    if (this.wait > 0) return;
    if (this.job) {
      this.run(dt);
      return;
    }
    this.think();
  }

  // -------------------------------------------------------------------------
  // Running a job
  // -------------------------------------------------------------------------

  private start(j: Job) {
    this.job = j;
    this.si = 0;
    this.bi = 0;
    this.saving = '';
    // Research alone does not change the floor: no need to repeat "watching".
    if (j.steps.some((s) => s.k === 'build' || s.k === 'belts' || s.k === 'land')) this.idle = false;
  }

  private abort() {
    this.job = null;
    this.wait = 1;
  }

  private run(dt: number) {
    const sim = this.sim!;
    const pace = this.pace;
    let budget = pace ? Math.max(1, Math.round(dt * 28)) : Infinity;
    while (this.job) {
      const s = this.job.steps[this.si];
      if (!s) {
        this.job = null;
        this.wait = 0.8 * pace;
        return;
      }
      switch (s.k) {
        case 'say':
          this.host.say(s.text);
          if (s.at) this.host.focus(s.at[0], s.at[1]);
          this.wait = 1.15 * pace;
          break;
        case 'build': {
          const e = sim.place(s.def, s.x, s.y, s.rot, s.recipe);
          if (!e) return this.abort();
          s.got?.(e);
          this.wait = 0.5 * pace;
          break;
        }
        case 'belts':
          while (this.bi < s.tiles.length && budget > 0) {
            const p = s.tiles[this.bi];
            const ok = p.j ? sim.place(B.junction, p.x, p.y, 0) : sim.placeBelt(p.x, p.y, p.dir);
            if (!ok) return this.abort();
            this.bi++;
            budget--;
          }
          if (this.bi < s.tiles.length) return;
          this.bi = 0;
          this.wait = 0.35 * pace;
          break;
        case 'research':
          if (!this.host.research(s.key)) return this.abort();
          this.wait = 0.6 * pace;
          break;
        case 'land':
          if (!sim.buySector(s.sx, s.sy)) return this.abort();
          this.wait = 0.6 * pace;
          break;
        case 'do':
          s.fn();
          break;
      }
      this.si++;
      if (this.wait > 0) return;
    }
  }

  // -------------------------------------------------------------------------
  // Deciding what to do next
  // -------------------------------------------------------------------------

  private think() {
    const sim = this.sim!;
    this.validate();
    if (sim.phase !== this.lastPhase) {
      if (this.lastPhase >= 0 && sim.phase > this.lastPhase) {
        const next = sim
          .currentReqs()
          .map(([it, n]) => `${itemName(it)} ${n}`)
          .join(', ');
        this.host.say(t('Phase {n} complete. Next the Engine wants: {items}.', { n: this.lastPhase + 1, items: next }));
      }
      this.lastPhase = sim.phase;
      this.stuck.clear();
    }
    const options: (() => Plan | null)[] = [
      () => this.tutorialBranch(),
      () => this.hubInputs(),
      () => this.power(),
      () => this.tradePort(),
      () => this.requirements(),
    ];
    for (const o of options) {
      let p = o();
      if (!p) continue;
      if (failed(p)) {
        const r = this.recover(p);
        if (!r || failed(r)) continue;
        p = r;
      }
      if (p.cost > sim.credits) {
        if (this.saving !== p.what) {
          this.saving = p.what;
          this.host.say(t('Saving up ${cost} for: {what}.', { cost: fmt(p.cost), what: p.what }));
        }
        this.wait = 2;
        return;
      }
      this.start(p);
      return;
    }
    const up = this.upgrade();
    if (up && !failed(up)) {
      this.start(up);
      return;
    }
    if (!this.idle) {
      this.idle = true;
      this.host.say(t('Everything is running. Watching the factory.'));
    }
    this.wait = 2;
  }

  /** One line per production line and machine hub, for tests. */
  describe(): string {
    const sim = this.sim;
    if (!sim) return '';
    const out: string[] = [];
    for (const l of this.lines) {
      const sink = sim.entities.get(l.sink);
      out.push(
        `line#${l.id} ${ITEMS[l.item].key} -> ${sink?.def.key}#${l.sink} src#${l.src}${l.hub ? ' hub' : ''} share ${l.share} pot ${this.rate(l, true).toFixed(1)} now ${this.rate(l).toFixed(1)}${l.mergedInto ? ` merged->${l.mergedInto}` : ''}`,
      );
    }
    for (const h of this.hubs) {
      const e = sim.entities.get(h.id);
      out.push(`hub#${h.id} ${h.recipe.key} status ${e?.status} inputs ${h.recipe.inputs.map(([it]) => `${ITEMS[it].key}:${this.supplied(h.id, it).toFixed(1)}`).join(' ')}`);
    }
    out.push(`stuck ${[...this.stuck].filter(([, v]) => v > sim.time).map(([k]) => k).join(' ')}`);
    return out.join('\n');
  }

  private validate() {
    const sim = this.sim!;
    const has = (id: number) => sim.entities.has(id);
    this.lines = this.lines.filter((l) => has(l.sink) && has(l.src) && l.parts.every(has));
    this.hubs = this.hubs.filter((h) => has(h.id));
    for (const l of this.lines) if (l.mergedInto && !this.lines.some((x) => x.id === l.mergedInto)) l.mergedInto = 0;
  }

  private isStuck(key: string) {
    return (this.stuck.get(key) ?? -1) > this.sim!.time;
  }

  private markStuck(key: string) {
    this.stuck.set(key, this.sim!.time + 90);
  }

  /** No input line could be planned for this machine lately. */
  private hubStuck(id: number) {
    const h = this.hubs.find((x) => x.id === id);
    return !h || h.recipe.inputs.some(([it]) => this.isStuck(`${it}>${id}`));
  }

  private recover(f: Fail): Plan | null {
    if (f.fail === 'deposit') return this.planLand(f.res);
    if (f.fail === 'research') return this.researchJob(f.key, null);
    return null;
  }

  /** The tutorial asks for a router: split the first iron line between two smelters. */
  private tutorialBranch(): Plan | null {
    const sim = this.sim!;
    if (sim.tutorialStep > 4 || this.isStuck('router')) return null;
    if (sim.others.some((e) => e instanceof Router && e.outputs.length >= 2)) return null;
    const l = this.lines.find((x) => x.item === I.iron_ingot && x.sink === sim.engine.id && !x.branched && !x.hub && x.stages.length > 0);
    if (!l) return null;
    const p = this.planBranch(l, null);
    if (failed(p)) {
      this.markStuck('router');
      return null;
    }
    return p;
  }

  /** Feed the machines that need more than one input. */
  private hubInputs(): Plan | null {
    const sim = this.sim!;
    for (const h of this.hubs) {
      const e = sim.entities.get(h.id);
      if (!e) continue;
      for (const [it, amt] of h.recipe.inputs) {
        const key = `${it}>${h.id}`;
        if (this.isStuck(key)) continue;
        const need = ((amt * 60) / h.recipe.time) * sim.mods.machineMult;
        const n = this.lines.filter((l) => l.sink === h.id && l.item === it).length;
        if (n >= 3 || this.supplied(h.id, it) >= need * 0.85) continue;
        const p = this.supply(it, e, t('{machine} needs {item}.', { machine: bName(e.def), item: itemName(it) }));
        if (failed(p) && (p.fail === 'room' || p.fail === 'locked')) {
          this.markStuck(key);
          continue;
        }
        return p;
      }
    }
    return null;
  }

  private power(): Plan | null {
    const sim = this.sim!;
    let demand = 0;
    let gen = 0;
    for (const e of sim.others) {
      demand += e.def.power;
      if (e instanceof Generator) gen += e.def.powerGen;
    }
    const supply = (sim.mods.engineBasePower + sim.solarCount * B.solar.powerGen + gen) * sim.mods.powerMult;
    if (demand <= supply || this.isStuck('power')) return null;
    const why = t('Power is short: machines want {demand} MW, the grid gives {supply} MW.', { demand: Math.round(demand), supply: Math.round(supply) });
    if (sim.techState(TECH.grid_1) === 'available') return this.researchJob('grid_1', why);
    if (!sim.techs.has('coal_power')) return this.researchJob('coal_power', why);
    const p = this.planGenerator(why);
    if (failed(p) && (p.fail === 'room' || p.fail === 'locked')) {
      this.markStuck('power');
      return null;
    }
    return p;
  }

  private tradePort(): Plan | null {
    const sim = this.sim!;
    if (sim.tutorialStep < 6 || sim.techs.has('trade_port')) return null;
    return this.researchJob('trade_port', null);
  }

  /** Add a line for the phase requirement that would take longest. */
  private requirements(): Plan | null {
    const sim = this.sim!;
    const eng = sim.engine;
    const reqs = sim.currentReqs();
    const cands: { item: number; eta: number }[] = [];
    reqs.forEach(([item, n], i) => {
      const rem = n - (sim.progress[i] ?? 0);
      if (rem <= 0 || this.isStuck(`${item}>${eng.id}`)) return;
      const ls = this.lines.filter((l) => l.sink === eng.id && l.item === item);
      if (ls.length >= MAX_LINES) return;
      // A machine for this item still waits for its inputs: let it start first.
      if (ls.some((l) => l.hub && this.rate(l) < this.rate(l, true) * 0.7 && !this.hubStuck(l.hub))) return;
      const sup = ls.reduce((a, l) => a + this.rate(l, true), 0);
      const eta = sup > 0 ? rem / sup : Infinity;
      if (eta > ETA_TARGET) cands.push({ item, eta });
    });
    cands.sort((a, b) => b.eta - a.eta);
    for (const c of cands) {
      const p = this.supply(c.item, eng, t('The Engine wants {item}: building a line.', { item: itemName(c.item) }));
      if (failed(p) && (p.fail === 'room' || p.fail === 'locked')) {
        this.markStuck(`${c.item}>${eng.id}`);
        continue;
      }
      return p;
    }
    return null;
  }

  private upgrade(): Plan | null {
    const sim = this.sim!;
    for (const k of UPGRADES) {
      const tech = TECH[k];
      if (sim.techState(tech) === 'available' && sim.credits >= tech.cost * 1.15) return this.researchJob(k, null);
    }
    return null;
  }

  // -------------------------------------------------------------------------
  // Rates
  // -------------------------------------------------------------------------

  private beltCap() {
    return (this.sim!.mods.beltSpeed / BELT_SPACING) * 60;
  }

  /** Input a single-input stage can take per minute. */
  private stageIn(r: RecipeDef) {
    return ((r.inputs[0][1] * 60) / r.time) * this.sim!.mods.machineMult;
  }

  private through(f: number, stages: RecipeDef[]) {
    const cap = this.beltCap();
    f = Math.min(f, cap);
    for (const r of stages) f = Math.min(cap, (Math.min(f, this.stageIn(r)) * r.output[1]) / r.inputs[0][1]);
    return f;
  }

  private hubMax(r: RecipeDef) {
    return ((r.output[1] * 60) / r.time) * this.sim!.mods.machineMult;
  }

  private srcRate(l: Line, potential: boolean): number {
    const sim = this.sim!;
    if (l.hub) {
      const h = this.hubs.find((x) => x.id === l.hub);
      if (!h) return 0;
      let f = this.hubMax(h.recipe);
      if (!potential) for (const [it, amt] of h.recipe.inputs) f = Math.min(f, (this.supplied(h.id, it) / amt) * h.recipe.output[1]);
      return f;
    }
    const e = sim.entities.get(l.src);
    return e instanceof Extractor ? e.rate(sim) * 60 * l.share : 0;
  }

  /** Items per minute a line delivers; `potential` assumes its inputs will be fed. */
  private rate(l: Line, potential = false) {
    return this.through(this.srcRate(l, potential), l.stages);
  }

  private supplied(sink: number, item: number) {
    let s = 0;
    for (const l of this.lines) if (l.sink === sink && l.item === item) s += this.rate(l, true);
    return s;
  }

  private carried(l: Line) {
    let s = this.rate(l, true);
    for (const c of this.lines) if (c.mergedInto === l.id) s += this.rate(c, true);
    return s;
  }

  // -------------------------------------------------------------------------
  // Planning
  // -------------------------------------------------------------------------

  /** Split a recipe chain into a source (raw item or multi-input recipe) and inline stages. */
  private decompose(item: number): { raw: number; hub: RecipeDef | null; stages: RecipeDef[] } {
    const stages: RecipeDef[] = [];
    let it = item;
    for (let guard = 0; guard < 8; guard++) {
      if (ITEMS[it].raw) return { raw: it, hub: null, stages };
      const r = recipeProducing(it);
      if (!r) break;
      if (r.inputs.length === 1) {
        stages.unshift(r);
        it = r.inputs[0][0];
        continue;
      }
      return { raw: -1, hub: r, stages };
    }
    return { raw: -1, hub: null, stages };
  }

  private supply(item: number, sink: Entity, why: string): Plan {
    const sim = this.sim!;
    // A drill making far more than its first machine eats: split it with a router.
    for (const l of this.lines) {
      if (l.sink !== sink.id || l.item !== item || l.branched || l.hub || !l.stages.length) continue;
      const ex = sim.entities.get(l.src);
      if (!(ex instanceof Extractor) || ex.rate(sim) * 60 * l.share < 1.6 * this.stageIn(l.stages[0])) continue;
      const p = this.planBranch(l, why);
      if (!failed(p)) return p;
    }
    const c = this.decompose(item);
    if (c.hub) return this.planHub(c.hub, c.stages, item, sink, why);
    if (c.raw < 0) return { fail: 'locked' };
    return this.planRaw(item, c.raw, c.stages, rectOf(sink), { id: sink.id }, sink.def, why);
  }

  private blockedMap(): Uint8Array {
    const sim = this.sim!;
    const b = new Uint8Array(MAP * MAP);
    for (let i = 0; i < MAP * MAP; i++) if (sim.grid[i] || !sim.owned[sectorOf(i % MAP, (i / MAP) | 0)]) b[i] = 1;
    const mark = (x: number, y: number) => {
      if (inMap(x, y)) b[tileIndex(x, y)] = 1;
    };
    for (const e of sim.entities.values()) {
      if (e instanceof Belt) {
        mark(e.x + DX[e.dir], e.y + DY[e.dir]);
        continue;
      }
      for (const p of e.ports) mark(p.tx, p.ty);
      if (e instanceof Router || e instanceof Junction) for (let d = 0; d < 4; d++) mark(e.x + DX[d], e.y + DY[d]);
    }
    return b;
  }

  /**
   * Conveyor tiles a new line may cross with a junction: the axis of the belt
   * (0 vertical, 1 horizontal), or -1. Only the middle of a straight run
   * qualifies, so the junction hands items on exactly as the belt did.
   */
  private crossMap(): Int8Array {
    const sim = this.sim!;
    const m = new Int8Array(MAP * MAP).fill(-1);
    for (const e of sim.entities.values()) {
      if (!(e instanceof Belt)) continue;
      const d = e.dir;
      const a = sim.entityAt(e.x - DX[d], e.y - DY[d]);
      const c = sim.entityAt(e.x + DX[d], e.y + DY[d]);
      if (a instanceof Belt && a.dir === d && c instanceof Belt && c.dir === d) m[tileIndex(e.x, e.y)] = d & 1;
    }
    return m;
  }

  private areaFree(b: Uint8Array, x: number, y: number, w: number, h: number) {
    for (let yy = y; yy < y + h; yy++)
      for (let xx = x; xx < x + w; xx++) if (!inMap(xx, yy) || b[tileIndex(xx, yy)]) return false;
    return true;
  }

  private freeAround(b: Uint8Array, x: number, y: number, w: number, h: number) {
    let n = 0;
    const ok = (xx: number, yy: number) => inMap(xx, yy) && !b[tileIndex(xx, yy)];
    for (let i = 0; i < w; i++) n += +ok(x + i, y - 1) + +ok(x + i, y + h);
    for (let i = 0; i < h; i++) n += +ok(x - 1, y + i) + +ok(x + w, y + i);
    return n;
  }

  private oreUnder(x: number, y: number, w: number, h: number) {
    let n = 0;
    for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) if (inMap(xx, yy) && this.sim!.world.ore[tileIndex(xx, yy)]) n++;
    return n;
  }

  private markRect(b: Uint8Array, x: number, y: number, w: number, h: number) {
    for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) if (inMap(xx, yy)) b[tileIndex(xx, yy)] = 1;
  }

  /**
   * Cost-to-sink over (tile, belt direction) states, searched backwards from
   * the tiles that can feed the sink, plus the sides of lines carrying the
   * same item there that still have room.
   */
  private field(sink: Rect, blocked: Uint8Array, item: number, sinkId: number, rate: number): Field {
    const N = MAP * MAP * 4;
    // Float64: the heap keys are doubles, and a rounded-down float32 copy would
    // make "key > dist" skip states that were never expanded.
    const dist = new Float64Array(N).fill(Infinity);
    const next = new Int32Array(N).fill(-1);
    const merge = new Map<number, number>();
    const heap = new Heap();
    const seed = (x: number, y: number, d: number, c: number, line: number) => {
      if (!inMap(x, y)) return;
      const ti = tileIndex(x, y);
      if (blocked[ti]) return;
      const st = ti * 4 + d;
      c += this.oreCost[ti];
      if (c < dist[st]) {
        dist[st] = c;
        next[st] = -1;
        if (line) merge.set(st, line);
        else merge.delete(st);
        heap.push(c, st);
      }
    };
    const { x, y, w, h } = sink;
    for (let i = 0; i < w; i++) {
      seed(x + i, y - 1, 2, 0, 0);
      seed(x + i, y + h, 0, 0, 0);
    }
    for (let i = 0; i < h; i++) {
      seed(x - 1, y + i, 1, 0, 0);
      seed(x + w, y + i, 3, 0, 0);
    }
    if (sinkId) {
      const sim = this.sim!;
      for (const l of this.lines) {
        if (l.sink !== sinkId || l.item !== item || l.mergedInto) continue;
        if (this.carried(l) + rate > this.beltCap() + 0.01) continue;
        for (let m = Math.max(l.last + 2, 1); m < l.path.length; m++) {
          const p = l.path[m];
          if (l.path[m - 1].dir !== p.dir) continue;
          const be = sim.entityAt(p.x, p.y);
          if (!(be instanceof Belt) || be.dir !== p.dir) continue;
          for (const s of [(p.dir + 1) & 3, (p.dir + 3) & 3]) seed(p.x + DX[s], p.y + DY[s], (s + 2) & 3, MERGE_COST, l.id);
        }
      }
    }
    const cross = this.crossMap();
    while (heap.size) {
      const st = heap.pop();
      const c = heap.lastKey;
      if (c > dist[st]) continue;
      const ti = st >> 2;
      const e = st & 3;
      const tx = ti % MAP;
      const ty = (ti / MAP) | 0;
      for (let d = 0; d < 4; d++) {
        if (d === ((e + 2) & 3)) continue;
        const px = tx - DX[d];
        const py = ty - DY[d];
        if (!inMap(px, py)) continue;
        const pi = tileIndex(px, py);
        if (blocked[pi]) continue;
        const ps = pi * 4 + d;
        const nc = c + 1 + (d !== e ? TURN : 0) + this.oreCost[pi];
        if (nc < dist[ps]) {
          dist[ps] = nc;
          next[ps] = st;
          merge.delete(ps);
          heap.push(nc, ps);
        }
      }
      // Straight through a junction on a conveyor running across.
      const jx = tx - DX[e];
      const jy = ty - DY[e];
      const px = jx - DX[e];
      const py = jy - DY[e];
      if (!inMap(px, py)) continue;
      const ax = cross[tileIndex(jx, jy)];
      const pi = tileIndex(px, py);
      if (ax < 0 || ax === (e & 1) || blocked[pi]) continue;
      const ps = pi * 4 + e;
      const nc = c + 2 + JUNCTION + this.oreCost[pi];
      if (nc < dist[ps]) {
        dist[ps] = nc;
        next[ps] = st;
        merge.delete(ps);
        heap.push(nc, ps);
      }
    }
    return { dist, next, merge };
  }

  private costAt(f: Field, x: number, y: number, pref: number) {
    const si = tileIndex(x, y);
    let c = Infinity;
    for (let d = 0; d < 4; d++) if (d !== ((pref + 2) & 3)) c = Math.min(c, f.dist[si * 4 + d] + (d !== pref ? TURN : 0));
    return c;
  }

  /** Conveyor path from a tile, entered in direction `pref`, to the sink. */
  private extract(f: Field, sx: number, sy: number, pref: number): { path: Tile[]; merge: number } | null {
    const si = tileIndex(sx, sy);
    let best = -1;
    let bc = Infinity;
    for (let d = 0; d < 4; d++) {
      if (d === ((pref + 2) & 3)) continue;
      const c = f.dist[si * 4 + d] + (d !== pref ? TURN : 0);
      if (c < bc) {
        bc = c;
        best = d;
      }
    }
    if (best < 0 || bc === Infinity) return null;
    const path: Tile[] = [];
    let st = si * 4 + best;
    for (;;) {
      const ti = st >> 2;
      const x = ti % MAP;
      const y = (ti / MAP) | 0;
      path.push({ x, y, dir: st & 3 });
      const nx = f.next[st];
      if (nx < 0) break;
      const ni = nx >> 2;
      const gx = ni % MAP;
      const gy = (ni / MAP) | 0;
      // Two tiles apart: a junction goes on the conveyor in between.
      if (Math.abs(gx - x) + Math.abs(gy - y) === 2) path.push({ x: (x + gx) / 2, y: (y + gy) / 2, dir: st & 3, j: true });
      st = nx;
      if (path.length > MAP * 4) return null;
    }
    return { path, merge: f.merge.get(st) ?? 0 };
  }

  /** Put each stage machine on the path, in order, its output arrow along the flow. */
  private fit(path: Tile[], stages: RecipeDef[], blocked: Uint8Array, minA: number): Placed[] | null {
    const n = path.length;
    const idx = new Map<number, number>();
    path.forEach((p, i) => idx.set(tileIndex(p.x, p.y), i));
    const taken = new Set<number>();
    const out: Placed[] = [];
    let lo = minA;
    for (const r of stages) {
      const def = B[r.machine];
      const port = def.outputs[0];
      let hit: Placed | null = null;
      for (let j = lo + 1; j < n && !hit; j++) {
        if (path[j].j) continue;
        const pt = path[j - 1];
        const rot = pt.dir;
        const [ox, oy] = rotateLocal(def, port.x, port.y, rot);
        const ax = pt.x - ox;
        const ay = pt.y - oy;
        const [w, h] = rotatedSize(def, rot);
        let ok = true;
        let amin = n;
        let amax = -1;
        let cnt = 0;
        for (let yy = ay; ok && yy < ay + h; yy++)
          for (let xx = ax; xx < ax + w; xx++) {
            if (!inMap(xx, yy)) {
              ok = false;
              break;
            }
            const ti = tileIndex(xx, yy);
            const pi = idx.get(ti);
            if (pi !== undefined) {
              // A machine may not swallow the junction of a line it crosses.
              if (path[pi].j) {
                ok = false;
                break;
              }
              cnt++;
              amin = Math.min(amin, pi);
              amax = Math.max(amax, pi);
            } else if (blocked[ti] || taken.has(ti)) {
              ok = false;
              break;
            }
          }
        if (!ok || amax !== j - 1 || amin < lo || cnt !== amax - amin + 1) continue;
        hit = { x: ax, y: ay, rot, r, a: amin, j };
        for (let yy = ay; yy < ay + h; yy++) for (let xx = ax; xx < ax + w; xx++) taken.add(tileIndex(xx, yy));
      }
      if (!hit) return null;
      out.push(hit);
      lo = hit.j;
    }
    return out;
  }

  private newLine(item: number, path: Tile[], stages: RecipeDef[], merge: number, srcDir: number): Line {
    return { id: this.lineId++, item, sink: 0, src: 0, hub: 0, stages, parts: [], path, first: path.length, last: -1, share: 1, branched: false, mergedInto: merge, srcDir };
  }

  /** Stage machines, the conveyor and the bookkeeping shared by every line. */
  private tail(steps: Step[], line: Line, places: Placed[], sinkRef: { id: number }, sinkDef: BuildingDef, label?: (n: number) => string, after?: () => void): number {
    let cost = 0;
    const covered = new Set<number>();
    for (const pl of places) {
      for (let i = pl.a; i < pl.j; i++) covered.add(i);
      const def = B[pl.r.machine];
      steps.push({
        k: 'say',
        text: t('{machine} on the line: {inputs} → {output}.', { machine: bName(def), inputs: itemName(pl.r.inputs[0][0]), output: itemName(pl.r.output[0]) }),
        at: [pl.x + 1, pl.y + 1],
      });
      steps.push({ k: 'build', def, x: pl.x, y: pl.y, rot: pl.rot, recipe: pl.r, got: (e) => line.parts.push(e.id) });
      cost += def.cost;
    }
    if (places.length) {
      line.first = places[0].a;
      line.last = places[places.length - 1].j - 1;
    }
    const belts = line.path.filter((_, i) => !covered.has(i));
    const n = belts.length;
    const jn = belts.filter((p) => p.j).length;
    const mid = belts[n >> 1] ?? line.path[0];
    const into = line.mergedInto ? this.lines.find((l) => l.id === line.mergedInto) : undefined;
    const list = count(n - jn, 'conveyor') + (jn ? `, ${count(jn, 'junction')}` : '');
    const text = label
      ? label(n)
      : into
        ? t('Conveyor joins the {item} line: {list}.', { item: itemName(into.item), list })
        : sinkDef.kind === 'engine'
          ? t('Conveyor to the Engine: {list}.', { list })
          : t('Conveyor to {machine}: {list}.', { machine: bName(sinkDef), list });
    steps.push({ k: 'say', text, at: [mid.x, mid.y] });
    steps.push({ k: 'belts', tiles: belts });
    steps.push({
      k: 'do',
      fn: () => {
        line.sink = sinkRef.id;
        this.lines.push(line);
        after?.();
      },
    });
    return cost + (n - jn) * B.belt.cost + jn * B.junction.cost;
  }

  private stagesUnlocked(stages: RecipeDef[]) {
    const sim = this.sim!;
    return stages.every((s) => sim.isUnlocked(B[s.machine]) && sim.recipeUnlocked(s));
  }

  /** Drill a deposit and run its output, through any stages, to the sink. */
  private planRaw(item: number, raw: number, stages: RecipeDef[], sink: Rect, sinkRef: { id: number }, sinkDef: BuildingDef, why: string | null, pre?: Uint8Array): Plan {
    const sim = this.sim!;
    const def = raw === I.crude ? B.pumpjack : B.extractor;
    if (!sim.isUnlocked(def) || !this.stagesUnlocked(stages)) return { fail: 'locked' };
    if (raw === I.lumenite && !sim.mods.lumeniteDrill) return { fail: 'research', key: 'lumenite_drill' };
    const blocked = pre ?? this.blockedMap();
    const spots = this.spots(def, raw, blocked);
    if (!spots.length) return { fail: 'deposit', res: raw };
    const need = stages.length ? this.stageIn(stages[0]) : this.beltCap();
    const f = this.field(sink, blocked, item, sinkRef.id, this.through(need, stages));
    const scored: { s: Spot; v: number }[] = [];
    for (const s of spots) {
      const c = this.costAt(f, s.port.tx, s.port.ty, s.port.dir);
      // A drill richer than the first machine needs is welcome: a router can split it later.
      if (c < Infinity) scored.push({ s, v: Math.min(s.rate, stages.length ? need * 2 : need) - c * 0.45 });
    }
    this.log?.push(`raw ${ITEMS[item].key} -> ${sinkDef.key}@${sink.x},${sink.y}: ${spots.length} spots, ${scored.length} reachable`);
    if (!scored.length) return { fail: 'room' };
    scored.sort((a, b) => b.v - a.v);
    for (const { s } of scored.slice(0, 10)) {
      const ext = this.extract(f, s.port.tx, s.port.ty, s.port.dir);
      if (!ext || ext.path.some((q) => q.x >= s.x && q.x < s.x + def.w && q.y >= s.y && q.y < s.y + def.h)) {
        this.log?.push(`  spot ${s.x},${s.y} r${s.rot}: path ${ext ? 'crosses drill' : 'none'}`);
        continue;
      }
      const b2 = blocked.slice();
      this.markRect(b2, s.x, s.y, def.w, def.h);
      // Leave a short lead before the first machine, so a router fits there later.
      const places = this.fit(ext.path, stages, b2, stages.length ? 3 : 0) ?? this.fit(ext.path, stages, b2, 0);
      if (!places) {
        this.log?.push(`  spot ${s.x},${s.y} r${s.rot}: no fit on ${ext.path.length} tiles ${ext.path.map((q) => `${q.x},${q.y}${'NESW'[q.dir]}`).join(' ')}`);
        continue;
      }
      const line = this.newLine(item, ext.path, stages, ext.merge, s.port.dir);
      const steps: Step[] = [];
      const at: [number, number] = [s.x + 1, s.y + 1];
      if (why) steps.push({ k: 'say', text: why, at });
      steps.push({ k: 'say', text: t('Drill on {res}: {rate}/min.', { res: itemName(raw), rate: Math.round(s.rate) }), at });
      steps.push({
        k: 'build',
        def,
        x: s.x,
        y: s.y,
        rot: s.rot,
        got: (e) => {
          line.src = e.id;
          line.parts.push(e.id);
        },
      });
      const cost = def.cost + this.tail(steps, line, places, sinkRef, sinkDef);
      return { steps, cost, what: t('{item} line', { item: itemName(item) }) };
    }
    return { fail: 'room' };
  }

  /** Every drill placement over owned deposits of a resource whose output tile is free. */
  private spots(def: BuildingDef, res: number, blocked: Uint8Array): Spot[] {
    const sim = this.sim!;
    const out: Spot[] = [];
    for (const dep of sim.world.deposits) {
      if (dep.res !== res) continue;
      let x0 = MAP;
      let y0 = MAP;
      let x1 = -1;
      let y1 = -1;
      let owned = false;
      for (const ti of dep.tiles) {
        const x = ti % MAP;
        const y = (ti / MAP) | 0;
        x0 = Math.min(x0, x);
        y0 = Math.min(y0, y);
        x1 = Math.max(x1, x);
        y1 = Math.max(y1, y);
        if (sim.owned[sectorOf(x, y)]) owned = true;
      }
      if (!owned) continue;
      for (let y = y0 - def.h + 1; y <= y1; y++)
        for (let x = x0 - def.w + 1; x <= x1; x++) {
          if (!this.areaFree(blocked, x, y, def.w, def.h)) continue;
          const chk = sim.canPlace(def, x, y, 0, true);
          if (!chk.ok || chk.resource !== res) continue;
          for (let rot = 0; rot < 4; rot++) {
            const port = worldPorts(def, x, y, rot)[0];
            if (!inMap(port.tx, port.ty) || blocked[tileIndex(port.tx, port.ty)]) continue;
            out.push({ x, y, rot, port, rate: chk.rate ?? 0 });
          }
        }
    }
    return out;
  }

  /** A machine with several inputs near the sink; its inputs are planned afterwards. */
  private planHub(r: RecipeDef, stages: RecipeDef[], item: number, sink: Entity, why: string): Plan {
    const sim = this.sim!;
    const def = B[r.machine];
    if (!sim.isUnlocked(def) || !sim.recipeUnlocked(r) || !this.stagesUnlocked(stages)) return { fail: 'locked' };
    const blocked = this.blockedMap();
    const f = this.field(rectOf(sink), blocked, item, sink.id, this.through(this.hubMax(r), stages));
    const cx = Math.floor(sink.x + sink.w / 2);
    const cy = Math.floor(sink.y + sink.h / 2);
    const R = 24;
    const cands: { x: number; y: number; rot: number; port: WorldPort; c: number }[] = [];
    for (let rot = 0; rot < 4; rot++) {
      const [w, h] = rotatedSize(def, rot);
      for (let y = cy - R; y <= cy + R; y++)
        for (let x = cx - R; x <= cx + R; x++) {
          if (!this.areaFree(blocked, x, y, w, h)) continue;
          const port = worldPorts(def, x, y, rot)[0];
          if (!inMap(port.tx, port.ty) || blocked[tileIndex(port.tx, port.ty)]) continue;
          const free = this.freeAround(blocked, x, y, w, h);
          if (free < r.inputs.length * 2 + 2) continue;
          const c = this.costAt(f, port.tx, port.ty, port.dir);
          if (c === Infinity) continue;
          const near = Math.max(Math.abs(x + w / 2 - cx), Math.abs(y + h / 2 - cy)) - Math.max(sink.w, sink.h) / 2;
          cands.push({ x, y, rot, port, c: c + (near < 5 ? 10 : 0) + this.oreUnder(x, y, w, h) * 4 - free * 0.3 });
        }
    }
    if (!cands.length) return { fail: 'room' };
    cands.sort((a, b) => a.c - b.c);
    for (const cd of cands.slice(0, 16)) {
      const [w, h] = rotatedSize(def, cd.rot);
      const ext = this.extract(f, cd.port.tx, cd.port.ty, cd.port.dir);
      if (!ext || ext.path.some((q) => q.x >= cd.x && q.x < cd.x + w && q.y >= cd.y && q.y < cd.y + h)) continue;
      const b2 = blocked.slice();
      this.markRect(b2, cd.x, cd.y, w, h);
      const places = this.fit(ext.path, stages, b2, 0);
      if (!places) continue;
      const hub: Hub = { id: 0, recipe: r };
      const line = this.newLine(item, ext.path, stages, ext.merge, cd.port.dir);
      const at: [number, number] = [cd.x + 1, cd.y + 1];
      const steps: Step[] = [
        { k: 'say', text: why, at },
        {
          k: 'say',
          text: t('{machine} makes {output} from {inputs}.', {
            machine: bName(def),
            output: itemName(r.output[0]),
            inputs: r.inputs.map(([it]) => itemName(it)).join(' + '),
          }),
          at,
        },
        {
          k: 'build',
          def,
          x: cd.x,
          y: cd.y,
          rot: cd.rot,
          recipe: r,
          got: (e) => {
            hub.id = e.id;
            line.src = e.id;
            line.hub = e.id;
            line.parts.push(e.id);
          },
        },
      ];
      const cost = def.cost + this.tail(steps, line, places, { id: sink.id }, sink.def, undefined, () => this.hubs.push(hub));
      return { steps, cost, what: t('{item} line', { item: itemName(item) }) };
    }
    return { fail: 'room' };
  }

  /** Put a router into a line before its first machine and run a second copy of the chain from it. */
  private planBranch(l: Line, why: string | null): Plan {
    const sim = this.sim!;
    const sinkE = sim.entities.get(l.sink);
    const ex = sim.entities.get(l.src);
    if (!sinkE || !(ex instanceof Extractor)) return { fail: 'locked' };
    const p = l.path;
    const blocked = this.blockedMap();
    const half = (ex.rate(sim) * 60 * l.share) / 2;
    const f = this.field(rectOf(sinkE), blocked, l.item, l.sink, this.through(half, l.stages));
    const cands: { k: number; sd: number; c: number }[] = [];
    for (let k = 0; k + 1 < l.first; k++) {
      const pk = p[k];
      const D = pk.dir;
      if (p[k + 1].dir !== D || !(sim.entityAt(pk.x, pk.y) instanceof Belt)) continue;
      const inDir = k > 0 ? (p[k - 1].dir + 2) & 3 : (l.srcDir + 2) & 3;
      for (const sd of [(D + 1) & 3, (D + 3) & 3]) {
        if (sd === inDir) continue;
        const od = [0, 1, 2, 3].find((d) => d !== D && d !== inDir && d !== sd)!;
        if (sim.entityAt(pk.x + DX[od], pk.y + DY[od]) instanceof Belt) continue;
        const s1x = pk.x + DX[sd];
        const s1y = pk.y + DY[sd];
        const s2x = s1x + DX[sd];
        const s2y = s1y + DY[sd];
        if (!inMap(s2x, s2y) || blocked[tileIndex(s1x, s1y)] || blocked[tileIndex(s2x, s2y)]) continue;
        const c = this.costAt(f, s2x, s2y, sd);
        if (c < Infinity) cands.push({ k, sd, c });
      }
    }
    cands.sort((a, b) => a.c - b.c);
    for (const cd of cands.slice(0, 8)) {
      const pk = p[cd.k];
      const s1: Tile = { x: pk.x + DX[cd.sd], y: pk.y + DY[cd.sd], dir: cd.sd };
      const ext = this.extract(f, s1.x + DX[cd.sd], s1.y + DY[cd.sd], cd.sd);
      if (!ext) continue;
      // Nothing but the branch start may touch the router.
      if (ext.path.some((q) => (q.x === s1.x && q.y === s1.y) || Math.abs(q.x - pk.x) + Math.abs(q.y - pk.y) <= 1)) continue;
      const path = [s1, ...ext.path];
      const places = this.fit(path, l.stages, blocked, 1);
      if (!places) continue;
      const line = this.newLine(l.item, path, l.stages, ext.merge, cd.sd);
      line.src = l.src;
      line.share = 0.5;
      line.branched = true;
      const steps: Step[] = [];
      const at: [number, number] = [pk.x, pk.y];
      if (why) steps.push({ k: 'say', text: why, at });
      const stage = l.stages[0];
      steps.push({
        k: 'say',
        text: t('Router splits the flow: the drill gives {a}/min, a {machine} takes only {b}/min.', {
          a: Math.round(ex.rate(sim) * 60 * l.share),
          machine: bName(B[stage.machine]),
          b: Math.round(this.stageIn(stage)),
        }),
        at,
      });
      steps.push({ k: 'build', def: B.router, x: pk.x, y: pk.y, rot: 0, got: (e) => line.parts.push(e.id) });
      const cost =
        B.router.cost -
        B.belt.cost +
        this.tail(
          steps,
          line,
          places,
          { id: l.sink },
          sinkE.def,
          (n) => t('New branch from the router: {list}.', { list: count(n, 'conveyor') }),
          () => {
            l.share = 0.5;
            l.branched = true;
          },
        );
      return { steps, cost, what: t('router') };
    }
    return { fail: 'room' };
  }

  /** A coal generator next to a coal deposit, with its own drill line. */
  private planGenerator(why: string): Plan {
    const sim = this.sim!;
    const def = B.coal_gen;
    if (!sim.isUnlocked(def)) return { fail: 'locked' };
    const blocked = this.blockedMap();
    if (!this.spots(B.extractor, I.coal, blocked).length) return { fail: 'deposit', res: I.coal };
    const cands: { x: number; y: number; c: number }[] = [];
    for (const d of sim.world.deposits) {
      if (d.res !== I.coal || !sim.owned[sectorOf(Math.floor(d.cx), Math.floor(d.cy))]) continue;
      const cx = Math.floor(d.cx);
      const cy = Math.floor(d.cy);
      for (let y = cy - 10; y <= cy + 10; y++)
        for (let x = cx - 10; x <= cx + 10; x++) {
          if (!this.areaFree(blocked, x, y, 3, 3) || this.oreUnder(x - 1, y - 1, 5, 5)) continue;
          const free = this.freeAround(blocked, x, y, 3, 3);
          if (free < 8) continue;
          cands.push({ x, y, c: Math.hypot(x + 1.5 - d.cx, y + 1.5 - d.cy) - free * 0.1 });
        }
    }
    cands.sort((a, b) => a.c - b.c);
    for (const g of cands.slice(0, 8)) {
      const b2 = blocked.slice();
      this.markRect(b2, g.x, g.y, 3, 3);
      const ref = { id: 0 };
      const sub = this.planRaw(I.coal, I.coal, [], { x: g.x, y: g.y, w: 3, h: 3 }, ref, def, null, b2);
      if (failed(sub)) continue;
      const at: [number, number] = [g.x + 1, g.y + 1];
      const steps: Step[] = [
        { k: 'say', text: why, at },
        { k: 'say', text: t('Coal generator: +{mw} MW.', { mw: Math.round(def.powerGen * sim.mods.powerMult) }), at },
        { k: 'build', def, x: g.x, y: g.y, rot: 0, got: (e) => (ref.id = e.id) },
        ...sub.steps,
      ];
      return { steps, cost: def.cost + sub.cost, what: t('coal generator') };
    }
    return { fail: 'room' };
  }

  /** Buy the sector next to ours that holds the resource, or the one leading towards it. */
  private planLand(res: number): Plan | null {
    const sim = this.sim!;
    let best: [number, number] | null = null;
    let bs = Infinity;
    for (let sy = 0; sy < SECTORS; sy++)
      for (let sx = 0; sx < SECTORS; sx++) {
        if (!sim.canBuySector(sx, sy)) continue;
        const mx = sx * SECTOR + SECTOR / 2;
        const my = sy * SECTOR + SECTOR / 2;
        let has = false;
        let nearest = Infinity;
        for (const d of sim.world.deposits) {
          if (d.res !== res) continue;
          const ds = sectorOf(Math.floor(d.cx), Math.floor(d.cy));
          if (ds === sy * SECTORS + sx) has = true;
          else if (!sim.owned[ds]) nearest = Math.min(nearest, Math.hypot(d.cx - mx, d.cy - my));
        }
        const s = has ? Math.hypot(mx - 64, my - 64) : nearest === Infinity ? Infinity : 1000 + nearest;
        if (s < bs) {
          bs = s;
          best = [sx, sy];
        }
      }
    if (!best) return null;
    const cost = sim.sectorCost();
    const [sx, sy] = best;
    return {
      steps: [
        { k: 'say', text: t('No {res} on our land: buying a sector for ${cost}.', { res: itemName(res), cost: fmt(cost) }), at: [sx * SECTOR + 8, sy * SECTOR + 8] },
        { k: 'land', sx, sy },
      ],
      cost,
      what: t('land'),
    };
  }

  private researchJob(key: string, why: string | null): Plan | null {
    const tech = TECH[key];
    if (!tech || this.sim!.techState(tech) !== 'available') return null;
    const steps: Step[] = [];
    if (why) steps.push({ k: 'say', text: why });
    steps.push({ k: 'say', text: t('Research {tech}: {effect}.', { tech: techName(tech), effect: techEffect(tech) }) });
    steps.push({ k: 'research', key });
    return { steps, cost: tech.cost, what: t('research {tech}', { tech: techName(tech) }) };
  }
}
