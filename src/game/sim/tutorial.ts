import type { Sim } from './Sim';
import { I } from '../content/items';
import { Extractor, Generator, Router } from './entities';

export interface TutorialStep {
  key: string;
  title: string;
  hint: string;
  reward: number;
  /** Building key to highlight in the toolbar. */
  highlight?: string;
  /** Panel button to highlight. */
  panel?: 'research' | 'land' | 'market';
  /** World target for a marker. */
  target?: (sim: Sim) => { x: number; y: number } | null;
  done: (sim: Sim) => boolean;
}

const nearestDeposit = (res: number) => (sim: Sim) => {
  let best: { x: number; y: number } | null = null;
  let bd = Infinity;
  for (const d of sim.world.deposits) {
    if (d.res !== res) continue;
    const s = Math.floor(d.cy / 16) * 8 + Math.floor(d.cx / 16);
    if (!sim.owned[s]) continue;
    const dist = Math.hypot(d.cx - 64, d.cy - 64);
    if (dist < bd) {
      bd = dist;
      best = { x: d.cx, y: d.cy };
    }
  }
  return best;
};

const engineTarget = () => ({ x: 64, y: 64 });

export const TUTORIAL: TutorialStep[] = [
  {
    key: 'extractor',
    title: 'Drill the iron deposit',
    hint: 'Pick the Extractor (4), press R until its arrow faces the Engine, and place it on the rust-red rocks. Every ore tile it covers adds output.',
    reward: 60,
    highlight: 'extractor',
    target: nearestDeposit(I.iron_ore),
    done: (sim) => sim.others.some((e) => e instanceof Extractor && e.resource === I.iron_ore),
  },
  {
    key: 'connect',
    title: 'Belt the ore into the Engine',
    hint: 'Pick the Conveyor (1). Press on the tile the extractor arrow points at and drag to the Engine. Anything it receives earns credits.',
    reward: 100,
    highlight: 'belt',
    target: engineTarget,
    done: (sim) => sim.engineReceived >= 5,
  },
  {
    key: 'smelter',
    title: 'Smelt iron ingots',
    hint: 'Ingots sell for three times the ore. Drop a Smelter (5) right onto the belt, arrow along the flow (R rotates). It replaces the conveyor under it.',
    reward: 120,
    highlight: 'smelter',
    done: (sim) => sim.stats.lifetimeProduced[I.iron_ingot] >= 1,
  },
  {
    key: 'deliver',
    title: 'Feed the Engine 30 iron ingots',
    hint: 'Phase I needs 150 Iron Ingots and 80 Concrete. Whatever the Engine does not need, it sells.',
    reward: 150,
    target: engineTarget,
    done: (sim) => sim.phase > 0 || (sim.progress[0] ?? 0) >= 30,
  },
  {
    key: 'router',
    title: 'Split a line with a Router',
    hint: 'An extractor on 4 ore tiles makes 60 ore/min but a smelter eats 30. Drop a Router (2) into the belt and run a second belt to another smelter.',
    reward: 120,
    highlight: 'router',
    done: (sim) => sim.others.some((e) => e instanceof Router && e.outputs.length >= 2),
  },
  {
    key: 'concrete',
    title: 'Press concrete from limestone',
    hint: 'Drill the pale limestone deposit and send it through a Constructor (6). Click a placed machine to change its recipe.',
    reward: 200,
    highlight: 'constructor',
    target: nearestDeposit(I.stone),
    done: (sim) => sim.stats.lifetimeProduced[I.concrete] >= 1,
  },
  {
    key: 'research',
    title: 'Research the Trade Port',
    hint: 'Open Research (T). A Trade Port sells anything, anywhere, and launches it off-world.',
    reward: 0,
    panel: 'research',
    done: (sim) => sim.techs.has('trade_port'),
  },
  {
    key: 'phase1',
    title: 'Complete Phase I: Foundation',
    hint: 'Keep Iron Ingots and Concrete flowing into the Engine. Watch the phase panel on the left.',
    reward: 500,
    target: engineTarget,
    done: (sim) => sim.phase >= 1,
  },
  {
    key: 'land',
    title: 'Buy land',
    hint: 'Open the Land view (L) and buy a sector next to yours. Coal and quartz lie beyond the start area.',
    reward: 300,
    panel: 'land',
    done: (sim) => sim.sectorsBought >= 1,
  },
  {
    key: 'power',
    title: 'Run a Coal Generator',
    hint: 'Machines share the power grid. Research Coal Power and feed a generator with coal: 40 MW each.',
    reward: 400,
    highlight: 'coal_gen',
    done: (sim) => sim.others.some((e) => e instanceof Generator && e.hasFuel()),
  },
];

export function updateTutorial(sim: Sim) {
  while (sim.tutorialStep < TUTORIAL.length) {
    const step = TUTORIAL[sim.tutorialStep];
    if (!step.done(sim)) break;
    sim.credits += step.reward;
    sim.emit({ type: 'tutorial', key: step.key, title: step.title, reward: step.reward });
    sim.tutorialStep++;
  }
}
