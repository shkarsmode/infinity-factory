import type { Sim } from './Sim';
import { ITEMS, ITEM_COUNT } from '../content/items';
import { RECIPES } from '../content/recipes';

// ---------------------------------------------------------------------------
// Market: saturation-based prices plus timed events.
// ---------------------------------------------------------------------------

export interface MarketEvent {
  item: number;
  mult: number;
  until: number;
  kind: 'surge' | 'glut';
}

export const PRICE_HISTORY = 60;
export const PRICE_SAMPLE_EVERY = 10;

export class Market {
  sat = new Float64Array(ITEM_COUNT);
  event: MarketEvent | null = null;
  nextEventAt = 240;
  /** Ring of price samples per item, newest at histHead-1. */
  history = new Float32Array(ITEM_COUNT * PRICE_HISTORY);
  histHead = 0;
  histCount = 0;

  price(sim: Sim, item: number): number {
    const d = ITEMS[item];
    const ev = this.event && this.event.item === item ? this.event.mult : 1;
    return (d.price * sim.mods.priceMult * ev) / (1 + this.sat[item] / d.depth);
  }

  /** Price multiplier from saturation alone, 0..1. */
  demand(item: number): number {
    return 1 / (1 + this.sat[item] / ITEMS[item].depth);
  }

  sell(sim: Sim, item: number, qty: number): number {
    const v = this.price(sim, item) * qty;
    this.sat[item] += qty;
    return v;
  }

  tick(sim: Sim, dt: number) {
    const f = Math.exp(-dt / sim.mods.tau);
    for (let i = 0; i < ITEM_COUNT; i++) this.sat[i] *= f;
  }

  secondTick(sim: Sim) {
    const t = sim.time;
    if (this.event && t >= this.event.until) {
      this.event = null;
      sim.emit({ type: 'market', text: 'Market back to normal' });
    }
    if (!this.event && t >= this.nextEventAt) this.startEvent(sim);
    if (Math.floor(t) % PRICE_SAMPLE_EVERY === 0) this.sample(sim);
  }

  private startEvent(sim: Sim) {
    const rng = sim.rng;
    this.nextEventAt = sim.time + 180 + rng.range(120, 240);
    // Prefer items the player actually sells.
    const candidates: number[] = [];
    for (let i = 0; i < ITEM_COUNT; i++) {
      if (ITEMS[i].tier > sim.phase) continue;
      const sold = sim.stats.ratePerMin('sold', i);
      const weight = sold > 0 ? 4 : 1;
      for (let k = 0; k < weight; k++) candidates.push(i);
    }
    if (!candidates.length) return;
    const item = rng.pick(candidates);
    const surge = rng.next() < 0.72;
    this.event = { item, mult: surge ? 1.8 : 0.6, until: sim.time + 180, kind: surge ? 'surge' : 'glut' };
    sim.emit({
      type: 'market',
      text: surge ? `Demand surge: ${ITEMS[item].name} pays x1.8 for 3:00` : `Glut: ${ITEMS[item].name} pays x0.6 for 3:00`,
      item,
      good: surge,
    });
  }

  private sample(sim: Sim) {
    const base = this.histHead * ITEM_COUNT;
    for (let i = 0; i < ITEM_COUNT; i++) this.history[base + i] = this.price(sim, i);
    this.histHead = (this.histHead + 1) % PRICE_HISTORY;
    this.histCount = Math.min(PRICE_HISTORY, this.histCount + 1);
  }

  /** Oldest to newest price samples for an item. */
  series(item: number): number[] {
    const out: number[] = [];
    for (let k = this.histCount; k > 0; k--) {
      const idx = (this.histHead - k + PRICE_HISTORY) % PRICE_HISTORY;
      out.push(this.history[idx * ITEM_COUNT + item]);
    }
    return out;
  }
}

// ---------------------------------------------------------------------------
// Contracts
// ---------------------------------------------------------------------------

export interface Order {
  id: number;
  item: number;
  qty: number;
  delivered: number;
  reward: number;
  expiresAt: number;
  duration: number;
}

const TIER_QTY = [60, 40, 30, 15, 6, 6];

export class Orders {
  list: Order[] = [];
  nextAt = 150;
  nextId = 1;
  completed = 0;

  update(sim: Sim) {
    const t = sim.time;
    for (let i = this.list.length - 1; i >= 0; i--) {
      const o = this.list[i];
      if (t >= o.expiresAt) {
        this.list.splice(i, 1);
        sim.emit({ type: 'order_expired', item: o.item });
        this.nextAt = Math.min(this.nextAt, t + 45);
      }
    }
    if (this.list.length < sim.mods.orderSlots && t >= this.nextAt) {
      const o = this.generate(sim);
      if (o) {
        this.list.push(o);
        sim.emit({ type: 'order_new', item: o.item, qty: o.qty, reward: o.reward });
      }
      this.nextAt = t + sim.rng.range(70, 130);
    }
  }

  private generate(sim: Sim): Order | null {
    const rng = sim.rng;
    const taken = new Set(this.list.map((o) => o.item));
    const produced: number[] = [];
    const unlocked: number[] = [];
    for (let i = 0; i < ITEM_COUNT; i++) {
      const d = ITEMS[i];
      if (d.tier > sim.phase || taken.has(i)) continue;
      const craftable = d.raw || RECIPES.some((r) => r.output[0] === i && r.tier <= sim.phase);
      if (!craftable) continue;
      if (!d.raw) unlocked.push(i);
      const rate = sim.stats.ratePerMin('produced', i);
      if (rate > 0) for (let k = 0; k < 1 + d.tier * 2; k++) produced.push(i);
    }
    // Two times out of three ask for something the factory makes, otherwise nudge toward a new product.
    let pool = produced.length && rng.next() < 0.67 ? produced : unlocked;
    if (!pool.length) pool = produced;
    if (!pool.length) return null;
    const item = rng.pick(pool);
    const d = ITEMS[item];
    const rate = sim.stats.ratePerMin('produced', item);
    const base = TIER_QTY[d.tier];
    let qty = rate > 0 ? Math.max(base * 0.5, rate * rng.range(3.5, 6)) : base;
    qty = niceRound(qty);
    const duration = 480 + d.tier * 90;
    const reward = Math.round((qty * d.price * rng.range(1.6, 2.2) * sim.mods.orderBonusMult) / 10) * 10 + 50;
    return { id: this.nextId++, item, qty, delivered: 0, reward, expiresAt: sim.time + duration, duration };
  }

  onSold(sim: Sim, item: number, qty: number) {
    for (const o of this.list) {
      if (o.item !== item) continue;
      o.delivered += qty;
      if (o.delivered >= o.qty) {
        this.list.splice(this.list.indexOf(o), 1);
        sim.credits += o.reward;
        sim.earned += o.reward;
        sim.stats.income(o.reward);
        this.completed++;
        sim.emit({ type: 'order_done', item, reward: o.reward });
        this.nextAt = Math.min(this.nextAt, sim.time + 30);
      }
      return;
    }
  }
}

function niceRound(v: number): number {
  if (v < 20) return Math.max(5, Math.round(v / 5) * 5);
  if (v < 200) return Math.round(v / 10) * 10;
  return Math.round(v / 50) * 50;
}

// ---------------------------------------------------------------------------
// Statistics
// ---------------------------------------------------------------------------

export const STAT_WINDOW = 60;
export const HISTORY_LEN = 180;
export const HISTORY_STEP = 10;

type Channel = 'produced' | 'consumed' | 'sold';

export class Stats {
  private cur: Record<Channel, Float64Array> = {
    produced: new Float64Array(ITEM_COUNT),
    consumed: new Float64Array(ITEM_COUNT),
    sold: new Float64Array(ITEM_COUNT),
  };
  private ring: Record<Channel, Float64Array> = {
    produced: new Float64Array(ITEM_COUNT * STAT_WINDOW),
    consumed: new Float64Array(ITEM_COUNT * STAT_WINDOW),
    sold: new Float64Array(ITEM_COUNT * STAT_WINDOW),
  };
  private sums: Record<Channel, Float64Array> = {
    produced: new Float64Array(ITEM_COUNT),
    consumed: new Float64Array(ITEM_COUNT),
    sold: new Float64Array(ITEM_COUNT),
  };
  private head = 0;
  private filled = 0;
  private curIncome = 0;
  private incomeRing = new Float64Array(STAT_WINDOW);
  private incomeSum = 0;

  /** 10-second history buckets: income, power supply, power demand. */
  incomeHist = new Float32Array(HISTORY_LEN);
  supplyHist = new Float32Array(HISTORY_LEN);
  demandHist = new Float32Array(HISTORY_LEN);
  histHead = 0;
  histCount = 0;
  private bucketIncome = 0;

  lifetimeProduced = new Float64Array(ITEM_COUNT);
  lifetimeSold = new Float64Array(ITEM_COUNT);

  produce(item: number, n: number) {
    this.cur.produced[item] += n;
    this.lifetimeProduced[item] += n;
  }
  consume(item: number, n: number) {
    this.cur.consumed[item] += n;
  }
  sold(item: number, n: number, value: number) {
    this.cur.sold[item] += n;
    this.lifetimeSold[item] += n;
    this.income(value);
  }
  income(value: number) {
    this.curIncome += value;
    this.bucketIncome += value;
  }

  /** Called once per simulated second. */
  roll(sim: Sim) {
    const base = this.head * ITEM_COUNT;
    for (const ch of ['produced', 'consumed', 'sold'] as Channel[]) {
      const ring = this.ring[ch];
      const sums = this.sums[ch];
      const cur = this.cur[ch];
      for (let i = 0; i < ITEM_COUNT; i++) {
        sums[i] += cur[i] - ring[base + i];
        ring[base + i] = cur[i];
        cur[i] = 0;
      }
    }
    this.incomeSum += this.curIncome - this.incomeRing[this.head];
    this.incomeRing[this.head] = this.curIncome;
    this.curIncome = 0;
    this.head = (this.head + 1) % STAT_WINDOW;
    this.filled = Math.min(STAT_WINDOW, this.filled + 1);

    if (Math.floor(sim.time) % HISTORY_STEP === 0) {
      this.incomeHist[this.histHead] = this.bucketIncome;
      this.supplyHist[this.histHead] = sim.powerSupply;
      this.demandHist[this.histHead] = sim.powerDemand;
      this.histHead = (this.histHead + 1) % HISTORY_LEN;
      this.histCount = Math.min(HISTORY_LEN, this.histCount + 1);
      this.bucketIncome = 0;
    }
  }

  ratePerMin(ch: Channel, item: number): number {
    if (!this.filled) return 0;
    return (Math.max(0, this.sums[ch][item]) * 60) / this.filled;
  }

  incomePerMin(): number {
    if (!this.filled) return 0;
    return (Math.max(0, this.incomeSum) * 60) / this.filled;
  }

  /** Average income per second over the last `minutes` minutes of history. */
  recentIncomePerSec(minutes = 5): number {
    const n = Math.min(this.histCount, Math.round((minutes * 60) / HISTORY_STEP));
    if (!n) return this.incomePerMin() / 60;
    let s = 0;
    for (let k = 1; k <= n; k++) s += this.incomeHist[(this.histHead - k + HISTORY_LEN) % HISTORY_LEN];
    return s / (n * HISTORY_STEP);
  }

  series(arr: Float32Array): number[] {
    const out: number[] = [];
    for (let k = this.histCount; k > 0; k--) out.push(arr[(this.histHead - k + HISTORY_LEN) % HISTORY_LEN]);
    return out;
  }
}
