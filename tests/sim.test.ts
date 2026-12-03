import { describe, expect, it } from 'vitest';
import { Sim } from '../src/game/sim/Sim';
import { B } from '../src/game/content/buildings';
import { I } from '../src/game/content/items';
import { R } from '../src/game/content/recipes';
import { lPath } from '../src/game/sim/paths';
import { Belt, Machine, TradePort } from '../src/game/sim/entities';
import { deserialize, serialize } from '../src/game/sim/save';
import { MAP, tileIndex, TPS } from '../src/game/sim/world';

function makeSim(): Sim {
  const sim = new Sim(12345);
  sim.credits = 1e9;
  // Clear generated ore so tests control the layout.
  sim.world.ore.fill(0);
  return sim;
}

function paint(sim: Sim, x: number, y: number, w: number, h: number, item: number, purity = 1) {
  for (let ty = y; ty < y + h; ty++)
    for (let tx = x; tx < x + w; tx++) {
      sim.world.ore[tileIndex(tx, ty)] = item + 1;
      sim.world.purity[tileIndex(tx, ty)] = purity;
    }
}

function belts(sim: Sim, x0: number, y0: number, x1: number, y1: number, endDir?: number) {
  for (const t of lPath(x0, y0, x1, y1, true, 1, endDir)) expect(sim.placeBelt(t.x, t.y, t.dir)).toBeTruthy();
}

const seconds = (sim: Sim, s: number) => sim.advance(Math.round(s * TPS));

describe('world', () => {
  it('generates start deposits inside the owned area', () => {
    const sim = new Sim(777);
    const start = sim.world.deposits.filter((d) => d.cx >= 48 && d.cx < 80 && d.cy >= 48 && d.cy < 80);
    const kinds = new Set(start.map((d) => d.res));
    expect(kinds.has(I.iron_ore)).toBe(true);
    expect(kinds.has(I.copper_ore)).toBe(true);
    expect(kinds.has(I.stone)).toBe(true);
    // Every ring has deposits
    expect(sim.world.deposits.length).toBeGreaterThan(40);
    // Engine footprint is clear of ore
    for (let y = 61; y < 67; y++) for (let x = 61; x < 67; x++) expect(sim.world.ore[y * MAP + x]).toBe(0);
  });

  it('is deterministic per seed', () => {
    const a = new Sim(42).world.deposits.map((d) => d.tiles.join(','));
    const b = new Sim(42).world.deposits.map((d) => d.tiles.join(','));
    expect(a).toEqual(b);
  });
});

describe('logistics', () => {
  it('delivers extracted ore to the Engine at the extraction rate', () => {
    const sim = makeSim();
    paint(sim, 50, 62, 2, 2, I.iron_ore);
    const ex = sim.place(B.extractor, 50, 62, 1);
    expect(ex).toBeTruthy();
    expect(ex!.ports[0]).toMatchObject({ tx: 52, ty: 62, dir: 1 });
    belts(sim, 52, 62, 60, 62);
    seconds(sim, 120);
    // 60/min, minus ~20 s travel latency.
    expect(sim.engineReceived).toBeGreaterThan(90);
    expect(sim.engineReceived).toBeLessThan(122);
    expect(sim.credits).toBeGreaterThan(1e9);
  });

  it('caps a Mk1 belt at 60 items per minute with no gaps', () => {
    const sim = makeSim();
    paint(sim, 50, 62, 2, 2, I.iron_ore, 2); // pure: 120/min
    sim.place(B.extractor, 50, 62, 1);
    belts(sim, 52, 62, 60, 62);
    seconds(sim, 60);
    const before = sim.engineReceived;
    seconds(sim, 60);
    const rate = sim.engineReceived - before;
    expect(rate).toBeGreaterThanOrEqual(59);
    expect(rate).toBeLessThanOrEqual(61);
    // The belt is fully compressed: 2 items per tile.
    const b = sim.entityAt(55, 62) as Belt;
    expect(b.items.length).toBe(2);
  });

  it('runs a smelting chain and counts towards Phase I', () => {
    const sim = makeSim();
    paint(sim, 50, 62, 2, 2, I.iron_ore);
    sim.place(B.extractor, 50, 62, 1);
    belts(sim, 52, 62, 53, 62);
    const sm = sim.place(B.smelter, 54, 62, 1, R.iron_ingot) as Machine;
    expect(sm.recipe?.key).toBe('iron_ingot');
    // smelter at 54..55, rot 1 -> output port at (55,62) east -> (56,62)
    expect(sm.ports[0]).toMatchObject({ tx: 56, ty: 62 });
    belts(sim, 56, 62, 60, 62);
    seconds(sim, 120);
    expect(sim.progress[0]).toBeGreaterThan(45); // ~30/min for ~110 s
    expect(sim.progress[0]).toBeLessThanOrEqual(60);
    expect(sim.stats.lifetimeProduced[I.iron_ingot]).toBeGreaterThan(45);
  });

  it('drops a machine into a running belt, replacing and refunding the conveyors', () => {
    const sim = makeSim();
    paint(sim, 50, 62, 2, 2, I.iron_ore);
    sim.place(B.extractor, 50, 62, 1);
    belts(sim, 52, 62, 60, 62);
    seconds(sim, 20);
    expect(sim.canPlace(B.smelter, 54, 62, 1)).toMatchObject({ ok: true, replaces: true });
    // a building can never replace another building
    expect(sim.canPlace(B.smelter, 50, 62, 1).ok).toBe(false);
    const credits = sim.credits;
    const sm = sim.place(B.smelter, 54, 62, 1, R.iron_ingot) as Machine;
    expect(sm).toBeTruthy();
    // two conveyors refunded, the smelter paid for
    expect(sim.credits).toBe(credits + 2 * B.belt.cost - B.smelter.cost);
    expect(sim.entityAt(54, 62)).toBe(sm);
    expect(sim.entityAt(55, 63)).toBe(sm);
    seconds(sim, 60);
    expect(sim.progress[0]).toBeGreaterThan(15);
  });

  it('never lays a conveyor over a building', () => {
    const sim = makeSim();
    sim.place(B.router, 55, 55, 0);
    expect(sim.canPlaceBelt(55, 55).ok).toBe(false);
    expect(sim.canPlace(B.belt, 55, 55, 0).ok).toBe(false);
  });

  it('splits evenly through a router', () => {
    const sim = makeSim();
    sim.techs.add('trade_port');
    sim.refreshMods();
    paint(sim, 50, 54, 2, 2, I.iron_ore);
    sim.place(B.extractor, 50, 54, 1); // port -> (52,54)
    belts(sim, 52, 54, 53, 54);
    sim.place(B.router, 54, 54, 0);
    // outputs: north and south
    belts(sim, 54, 53, 54, 53, 0);
    belts(sim, 54, 55, 54, 55, 2);
    const pa = sim.place(B.trade_port, 53, 50, 0) as TradePort; // covers 53..55, 50..52
    const pb = sim.place(B.trade_port, 53, 56, 0) as TradePort; // covers 53..55, 56..58
    expect(pa && pb).toBeTruthy();
    seconds(sim, 120);
    const a = sim.stats.lifetimeSold[I.iron_ore];
    expect(a).toBeGreaterThan(100);
    const ra = pa.saleAccum;
    const rb = pb.saleAccum;
    expect(Math.abs(ra - rb) / Math.max(ra, rb)).toBeLessThan(0.08);
  });

  it('side-loads one belt into another', () => {
    const sim = makeSim();
    // Impure deposits: 30/min each, so the merged line fits a Mk1 belt.
    paint(sim, 50, 62, 2, 2, I.iron_ore, 0);
    paint(sim, 54, 55, 2, 2, I.copper_ore, 0);
    sim.place(B.extractor, 50, 62, 1); // -> (52,62)
    belts(sim, 52, 62, 60, 62);
    sim.place(B.extractor, 54, 55, 2); // rot 2: port faces south
    const ex2 = sim.entityAt(54, 55)!;
    const p = ex2.ports[0];
    belts(sim, p.tx, p.ty, p.tx, 61, 2); // runs south into the side of the main line
    seconds(sim, 150);
    expect(sim.stats.lifetimeSold[I.iron_ore]).toBeGreaterThan(40);
    expect(sim.stats.lifetimeSold[I.copper_ore]).toBeGreaterThan(20);
  });

  it('curves a belt fed only from the side', () => {
    const sim = makeSim();
    sim.placeBelt(55, 60, 1); // east
    sim.placeBelt(56, 60, 2); // south: fed from its west side -> curve
    sim.rebuild();
    const b = sim.entityAt(56, 60) as Belt;
    expect(b.mainFeeder?.id).toBe(sim.entityAt(55, 60)!.id);
    expect(b.shape).not.toBe(0);
  });
});

describe('power', () => {
  it('slows every machine when demand exceeds supply', () => {
    const sim = makeSim();
    for (let k = 0; k < 12; k++) {
      const m = sim.place(B.smelter, 50 + (k % 4) * 2, 50 + Math.floor(k / 4) * 3, 0, R.iron_ingot) as Machine;
      m.inv[0] = 4;
    }
    seconds(sim, 1);
    expect(sim.powerDemand).toBe(48);
    expect(sim.powerSat).toBeCloseTo(30 / 48, 3);
  });
});

describe('saves', () => {
  it('round-trips a running factory deterministically', () => {
    const sim = makeSim();
    paint(sim, 50, 62, 2, 2, I.iron_ore);
    sim.place(B.extractor, 50, 62, 1);
    belts(sim, 52, 62, 53, 62);
    sim.place(B.smelter, 54, 62, 1, R.iron_ingot);
    belts(sim, 56, 62, 60, 62);
    seconds(sim, 45);
    const data = JSON.parse(JSON.stringify(serialize(sim, 45)));
    const copy = deserialize(data);
    // Painted ore is not part of the save; restore it for the copy.
    copy.world.ore.set(sim.world.ore);
    copy.world.purity.set(sim.world.purity);
    copy.refreshMods();
    expect(copy.entities.size).toBe(sim.entities.size);
    const itemsA = sim.belts.reduce((n, b) => n + b.items.length, 0);
    const itemsB = copy.belts.reduce((n, b) => n + b.items.length, 0);
    expect(itemsB).toBe(itemsA);
    seconds(sim, 60);
    seconds(copy, 60);
    expect(Math.abs(copy.progress[0] - sim.progress[0])).toBeLessThanOrEqual(1);
    expect(Math.abs(copy.credits - sim.credits)).toBeLessThan(15);
  });
});
