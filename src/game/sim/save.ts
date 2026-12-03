import { B, type BuildingKey } from '../content/buildings';
import { RECIPES } from '../content/recipes';
import { ITEM_COUNT } from '../content/items';
import { Sim } from './Sim';
import { Belt, Extractor, Generator, Junction, Machine, Router, Storage, STORAGE_CAP } from './entities';
import type { MarketEvent, Order } from './economy';

export const SAVE_VERSION = 1;

type EntData = [BuildingKey, number, number, number, Record<string, unknown>?];

export interface SaveData {
  v: number;
  seed: number;
  savedAt: number;
  playTime: number;
  time: number;
  tickCount: number;
  credits: number;
  earned: number;
  owned: number[];
  sectorsBought: number;
  techs: string[];
  boons: string[];
  phase: number;
  resonance: number;
  progress: number[];
  pendingBoons: string[] | null;
  engineReceived: number;
  tutorialStep: number;
  rng: number;
  ents: EntData[];
  market: { sat: number[]; event: MarketEvent | null; nextEventAt: number };
  orders: { list: Order[]; nextAt: number; nextId: number; completed: number };
  lifetimeProduced: number[];
  lifetimeSold: number[];
  incomeRate: number;
}

const r4 = (v: number) => Math.round(v * 1e4) / 1e4;

export function serialize(sim: Sim, playTime: number): SaveData {
  const ents: EntData[] = [];
  for (const e of sim.entities.values()) {
    if (e.def.key === 'engine') continue;
    let data: Record<string, unknown> | undefined;
    if (e instanceof Belt) {
      const flat: number[] = [];
      for (const it of e.items) flat.push(it.item, r4(it.pos));
      ents.push([e.def.key, e.x, e.y, e.dir, flat.length ? { i: flat } : undefined]);
      continue;
    } else if (e instanceof Machine) {
      data = { r: e.recipe ? e.recipe.id : -1, inv: e.inv, o: e.out, p: r4(e.progress), a: e.active ? 1 : 0, c: e.crafted };
    } else if (e instanceof Extractor) {
      data = { o: e.out, a: r4(e.acc) };
    } else if (e instanceof Storage) {
      const q: number[] = [];
      for (let k = 0; k < e.count; k++) q.push(e.queue[(e.head + k) % STORAGE_CAP]);
      data = { q };
    } else if (e instanceof Router) {
      data = { b: e.buf };
    } else if (e instanceof Junction) {
      data = { b: e.bufItem, d: e.bufDir };
    } else if (e instanceof Generator) {
      data = { f: e.fuel, b: r4(e.burn) };
    }
    ents.push([e.def.key, e.x, e.y, e.rot, data]);
  }
  return {
    v: SAVE_VERSION,
    seed: sim.world.seed,
    savedAt: Date.now(),
    playTime,
    time: sim.time,
    tickCount: sim.tickCount,
    credits: sim.credits,
    earned: sim.earned,
    owned: Array.from(sim.owned),
    sectorsBought: sim.sectorsBought,
    techs: [...sim.techs],
    boons: [...sim.boons],
    phase: sim.phase,
    resonance: sim.resonance,
    progress: [...sim.progress],
    pendingBoons: sim.pendingBoons,
    engineReceived: sim.engineReceived,
    tutorialStep: sim.tutorialStep,
    rng: sim.rng.state,
    ents,
    market: { sat: Array.from(sim.market.sat, r4), event: sim.market.event, nextEventAt: sim.market.nextEventAt },
    orders: { list: sim.orders.list, nextAt: sim.orders.nextAt, nextId: sim.orders.nextId, completed: sim.orders.completed },
    lifetimeProduced: Array.from(sim.stats.lifetimeProduced),
    lifetimeSold: Array.from(sim.stats.lifetimeSold),
    incomeRate: sim.stats.recentIncomePerSec(5),
  };
}

export function deserialize(data: SaveData): Sim {
  if (!data || typeof data !== 'object' || data.v !== SAVE_VERSION) throw new Error('Unsupported save version');
  const sim = new Sim(data.seed);
  sim.time = data.time;
  sim.tickCount = data.tickCount;
  sim.credits = data.credits;
  sim.earned = data.earned;
  sim.owned.set(data.owned.slice(0, sim.owned.length));
  sim.sectorsBought = data.sectorsBought;
  sim.techs = new Set(data.techs);
  sim.boons = [...data.boons];
  sim.phase = data.phase;
  sim.resonance = data.resonance;
  sim.pendingBoons = data.pendingBoons;
  sim.engineReceived = data.engineReceived;
  sim.tutorialStep = data.tutorialStep;
  sim.rng.state = data.rng;
  sim.refreshMods();
  sim.progress = sim.currentReqs().map((_, i) => data.progress[i] ?? 0);

  for (const [key, x, y, rot, d] of data.ents) {
    const def = B[key];
    if (!def || def.key === 'engine') continue;
    const e = sim.spawn(def, x, y, rot);
    if (!d) continue;
    if (e instanceof Belt) {
      const flat = (d.i as number[]) ?? [];
      for (let k = 0; k + 1 < flat.length; k += 2) e.items.push({ item: flat[k], pos: flat[k + 1], prev: flat[k + 1] });
    } else if (e instanceof Machine) {
      const r = RECIPES[d.r as number] ?? null;
      e.setRecipe(r);
      if (r) {
        e.inv = r.inputs.map((_, k) => (d.inv as number[])?.[k] ?? 0);
        e.out = (d.o as number) ?? 0;
        e.progress = (d.p as number) ?? 0;
        e.active = !!d.a;
        e.crafted = (d.c as number) ?? 0;
      }
    } else if (e instanceof Extractor) {
      e.out = (d.o as number) ?? 0;
      e.acc = (d.a as number) ?? 0;
    } else if (e instanceof Storage) {
      for (const it of (d.q as number[]) ?? []) e.accept(sim, it);
    } else if (e instanceof Router) {
      e.buf = (d.b as number) ?? -1;
    } else if (e instanceof Junction) {
      e.bufItem = [...((d.b as number[]) ?? [-1, -1])];
      e.bufDir = [...((d.d as number[]) ?? [0, 1])];
    } else if (e instanceof Generator) {
      e.fuel = (d.f as number) ?? 0;
      e.burn = (d.b as number) ?? 0;
    }
  }

  sim.market.sat.set(data.market.sat.slice(0, ITEM_COUNT));
  sim.market.event = data.market.event;
  sim.market.nextEventAt = data.market.nextEventAt;
  sim.orders.list = data.orders.list;
  sim.orders.nextAt = data.orders.nextAt;
  sim.orders.nextId = data.orders.nextId;
  sim.orders.completed = data.orders.completed;
  sim.stats.lifetimeProduced.set(data.lifetimeProduced.slice(0, ITEM_COUNT));
  sim.stats.lifetimeSold.set(data.lifetimeSold.slice(0, ITEM_COUNT));
  sim.events.length = 0;
  sim.rebuild();
  return sim;
}

export interface OfflineReport {
  seconds: number;
  credits: number;
  capped: boolean;
}

/** Credit the factory for time away. */
export function applyOffline(sim: Sim, data: SaveData, now = Date.now()): OfflineReport | null {
  const away = Math.max(0, (now - data.savedAt) / 1000);
  if (away < 60 || !(data.incomeRate > 0)) return null;
  const cap = sim.mods.offlineCapH * 3600;
  const seconds = Math.min(away, cap);
  const credits = Math.round(data.incomeRate * seconds * sim.mods.offlineRate);
  if (credits <= 0) return null;
  sim.credits += credits;
  sim.earned += credits;
  return { seconds, credits, capped: away > cap };
}
