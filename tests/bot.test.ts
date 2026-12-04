import { describe, expect, it } from 'vitest';
import { Bot } from '../src/game/bot/Bot';
import { DX, DY } from '../src/game/content/buildings';
import { Belt, Junction, Machine, Router } from '../src/game/sim/entities';
import { Sim } from '../src/game/sim/Sim';
import { TPS } from '../src/game/sim/world';

// The autoplay bot drives a real simulation with no pacing. It has to get
// through the tutorial and the first two Engine phases on its own.

interface Run {
  sim: Sim;
  said: string[];
  /** Sim minute each phase was completed. */
  phaseAt: number[];
  bot: Bot;
}

function play(seed: number, minutes: number, stopAtPhase = 99): Run {
  const sim = new Sim(seed);
  const said: string[] = [];
  const bot = new Bot(
    {
      sim,
      say: (text) => said.push(text),
      focus: () => {},
      research: (key) => sim.research(key),
      chooseBoon: (key) => void sim.chooseBoon(key),
    },
    0,
  );
  bot.setOn(true);
  const phaseAt: number[] = [];
  const ticks = minutes * 60 * TPS;
  for (let i = 0; i < ticks; i++) {
    sim.tick();
    if (i % 4 === 0) bot.update(4 / TPS);
    sim.events.length = 0;
    if (sim.phase > phaseAt.length) phaseAt.push(+(sim.time / 60).toFixed(1));
    if (sim.phase >= stopAtPhase) break;
  }
  return { sim, said, phaseAt, bot };
}

describe('autoplay bot', () => {
  for (const seed of [1, 2024, 777]) {
    it(`finishes the tutorial and Phases I and II on seed ${seed}`, () => {
      const t0 = performance.now();
      const r = play(seed, 40, 2);
      const ms = performance.now() - t0;
      const sim = r.sim;
      const count = (k: string) => [...sim.entities.values()].filter((e) => e.def.key === k).length;
      console.log(
        `seed ${seed}: phases at ${JSON.stringify(r.phaseAt)} min, tutorial ${sim.tutorialStep}/10, credits ${Math.round(sim.credits)}, ` +
          `belts ${count('belt')}, machines ${[...sim.entities.values()].filter((e) => e instanceof Machine).length}, ` +
          `land ${sim.sectorsBought}, techs ${[...sim.techs].join(' ')}, ${Math.round(ms)} ms\n  ` +
          r.said.slice(0, 14).join('\n  ') +
          '\n  ...\n  ' +
          r.said.slice(-8).join('\n  ') +
          `\n  progress ${JSON.stringify(sim.progress)} of ${JSON.stringify(sim.currentReqs())}, power ${sim.powerDemand.toFixed(0)}/${sim.powerSupply.toFixed(0)}\n` +
          r.bot.describe(),
      );
      expect(sim.phase).toBeGreaterThanOrEqual(2);
      expect(sim.others.some((e) => e instanceof Router && e.outputs.length >= 2)).toBe(true);
      // No conveyor may end in the open: every belt feeds something.
      const dangling = [...sim.entities.values()].filter((e) => e instanceof Belt && !e.target);
      expect(dangling.length).toBe(0);
      // A junction passes each line straight on: whatever runs in leaves on the
      // far side, onto a belt going the same way or into a machine.
      for (const j of sim.others) {
        if (!(j instanceof Junction)) continue;
        for (let d = 0; d < 4; d++) {
          const from = sim.entityAt(j.x - DX[d], j.y - DY[d]);
          if (!(from instanceof Belt) || from.dir !== d) continue;
          const to = sim.entityAt(j.x + DX[d], j.y + DY[d]);
          expect(!!to && (!(to instanceof Belt) || to.dir === d)).toBe(true);
        }
      }
    }, 120_000);
  }
});
