import { describe, expect, it } from 'vitest';
import { B } from '../src/game/content/buildings';
import { I, ITEMS } from '../src/game/content/items';
import { PHASES, resonanceReqs, TECH } from '../src/game/content/progression';
import { R, RECIPES } from '../src/game/content/recipes';
import { lPath } from '../src/game/sim/paths';
import { Sim, START_CREDITS } from '../src/game/sim/Sim';
import { tileIndex, TPS } from '../src/game/sim/world';

// Content sanity and pacing checks. Run with `npm run balance` for verbose output.

/** Can `item` be made from raw resources with what is unlocked while the Engine is at `phase`? */
function producible(item: number, phase: number, seen = new Set<number>()): boolean {
  if (seen.has(item)) return false;
  const def = ITEMS[item];
  if (def.raw) {
    if (item === I.crude) return B.pumpjack.unlock.tier <= phase;
    if (item === I.lumenite) return TECH.lumenite_drill.tier <= phase;
    return B.extractor.unlock.tier <= phase;
  }
  const next = new Set(seen).add(item);
  return RECIPES.some((r) => {
    if (r.output[0] !== item || r.tier > phase) return false;
    const m = B[r.machine];
    if (m.unlock.tier > phase) return false;
    if (m.unlock.tech && TECH[m.unlock.tech].tier > phase) return false;
    return r.inputs.every(([it]) => producible(it, phase, next));
  });
}

describe('content', () => {
  it('can produce every Engine phase requirement with what is unlocked at that phase', () => {
    PHASES.forEach((p, phase) => {
      for (const [item] of p.reqs) expect(producible(item, phase), `${p.name}: ${ITEMS[item].name}`).toBe(true);
    });
    for (const [item] of resonanceReqs(1)) expect(producible(item, PHASES.length)).toBe(true);
  });

  it('gives every product a recipe and every item a price', () => {
    for (const it of ITEMS) {
      expect(it.price, it.name).toBeGreaterThan(0);
      if (!it.raw) expect(RECIPES.some((r) => r.output[0] === it.id), it.name).toBe(true);
    }
  });

  it('makes every product worth more than its ingredients', () => {
    for (const r of RECIPES) {
      const cost = r.inputs.reduce((s, [it, n]) => s + ITEMS[it].price * n, 0);
      const value = ITEMS[r.output[0]].price * r.output[1];
      expect(value, r.key).toBeGreaterThan(cost);
    }
  });

  it('places every raw resource somewhere on the map', () => {
    const sim = new Sim(2026);
    const found = new Set(sim.world.deposits.map((d) => d.res));
    for (const it of ITEMS) if (it.raw) expect(found.has(it.id), it.name).toBe(true);
  });

  it('lets the first factory be afforded from the starting credits', () => {
    // extractor + ~12 conveyors, then the first smelter is paid by ore sales
    expect(START_CREDITS).toBeGreaterThanOrEqual(B.extractor.cost + 12 * B.belt.cost);
  });
});

describe('pacing', () => {
  it('completes Phase I in 4 to 8 minutes with the minimal two-line factory', () => {
    const sim = new Sim(12345);
    sim.credits = 1e9;
    sim.world.ore.fill(0);
    const paint = (x: number, y: number, item: number) => {
      for (let ty = y; ty < y + 2; ty++)
        for (let tx = x; tx < x + 2; tx++) {
          sim.world.ore[tileIndex(tx, ty)] = item + 1;
          sim.world.purity[tileIndex(tx, ty)] = 1;
        }
    };
    const line = (x0: number, y: number, x1: number) => {
      for (const t of lPath(x0, y, x1, y, true, 1)) sim.placeBelt(t.x, t.y, t.dir);
    };
    // iron ore -> smelter -> Engine
    paint(50, 62, I.iron_ore);
    sim.place(B.extractor, 50, 62, 1);
    line(52, 62, 53);
    sim.place(B.smelter, 54, 62, 1, R.iron_ingot);
    line(56, 62, 60);
    // limestone -> constructor -> Engine
    paint(50, 65, I.stone);
    sim.place(B.extractor, 50, 65, 1);
    line(52, 65, 53);
    sim.place(B.constructor, 54, 65, 1, R.concrete);
    line(56, 65, 60);

    let t = 0;
    while (sim.phase === 0 && t < 10 * 60) {
      sim.advance(TPS * 5);
      t += 5;
    }
    expect(sim.phase).toBe(1);
    expect(t).toBeGreaterThanOrEqual(4 * 60);
    expect(t).toBeLessThanOrEqual(8 * 60);
  });
});
