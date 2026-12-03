import { I } from './items';

// ---------------------------------------------------------------------------
// Research
// ---------------------------------------------------------------------------

export interface TechDef {
  key: string;
  name: string;
  desc: string;
  cost: number;
  /** Engine tier required. */
  tier: number;
  requires?: string[];
  /** Short effect label shown on the card. */
  effect: string;
}

export const TECHS: TechDef[] = [
  // Tier 0
  { key: 'trade_port', name: 'Trade Port', tier: 0, cost: 500, effect: 'New building', desc: 'Sell goods anywhere, not only at the Engine.' },
  { key: 'coal_power', name: 'Coal Power', tier: 0, cost: 1200, effect: 'New building', desc: 'Coal Generators: 40 MW each from a steady coal supply.' },
  { key: 'grid_1', name: 'Engine Capacitors', tier: 0, cost: 1800, effect: '+20 MW', desc: 'The Engine feeds 20 MW more into the grid.' },
  { key: 'drill_mk2', name: 'Drill Mk2', tier: 0, cost: 2000, effect: 'Extraction x1.5', desc: 'Harder bits. Every extractor and pumpjack works 50% faster.' },
  { key: 'belt_mk2', name: 'Conveyor Mk2', tier: 0, cost: 2500, effect: '120 items/min', desc: 'Every conveyor is upgraded in place to twice the speed.' },
  { key: 'storage', name: 'Storage Silo', tier: 0, cost: 900, effect: 'New building', desc: 'Buffer production peaks and keep machines fed.' },
  // Tier 1
  { key: 'machining_1', name: 'Machining I', tier: 1, cost: 6000, effect: 'Machines x1.25', desc: 'Production machines craft 25% faster.' },
  { key: 'trade_1', name: 'Trade Network I', tier: 1, cost: 7500, effect: 'Prices +15%', desc: 'Better buyers pay more for everything you sell.' },
  { key: 'analytics', name: 'Market Analytics', tier: 1, cost: 5000, effect: 'Recovery x1.4', desc: 'Saturated markets recover 40% faster.' },
  { key: 'contracts', name: 'Contract Desk', tier: 1, cost: 6500, effect: '+1 contract', desc: 'One more open contract and 25% larger contract bonuses.' },
  { key: 'drill_mk3', name: 'Drill Mk3', tier: 1, cost: 14000, requires: ['drill_mk2'], effect: 'Extraction x2', desc: 'Extraction doubled over Mk1.' },
  // Tier 2
  { key: 'belt_mk3', name: 'Conveyor Mk3', tier: 2, cost: 22000, requires: ['belt_mk2'], effect: '240 items/min', desc: 'Magnetic rollers double conveyor speed again.' },
  { key: 'solar', name: 'Solar Power', tier: 2, cost: 18000, effect: 'New building', desc: 'Sun-tracking arrays: 10 MW each, no fuel.' },
  { key: 'grid_2', name: 'Engine Capacitors II', tier: 2, cost: 30000, requires: ['grid_1'], effect: '+60 MW', desc: 'The Engine feeds 60 MW more into the grid.' },
  { key: 'machining_2', name: 'Machining II', tier: 2, cost: 35000, requires: ['machining_1'], effect: 'Machines x1.25', desc: 'Another 25% on every production machine.' },
  { key: 'trade_2', name: 'Trade Network II', tier: 2, cost: 40000, requires: ['trade_1'], effect: 'Prices +15%', desc: 'Off-world brokers. Prices up again.' },
  { key: 'night_shift', name: 'Night Shift', tier: 2, cost: 25000, effect: 'Offline 100%, 8 h', desc: 'While you are away the factory earns your full rate, for up to 8 hours.' },
  // Tier 3
  { key: 'lumenite_drill', name: 'Lumenite Drilling', tier: 3, cost: 60000, effect: 'Mine lumenite', desc: 'Resonant bits that can cut lumenite crystal.' },
  { key: 'fusion', name: 'Fusion Power', tier: 3, cost: 120000, effect: 'New building', desc: 'Fusion Reactors: 400 MW fed by lumen cells.' },
  { key: 'belt_mk4', name: 'Conveyor Mk4', tier: 3, cost: 150000, requires: ['belt_mk3'], effect: '420 items/min', desc: 'Levitating carriers. The fastest conveyors there are.' },
  { key: 'machining_3', name: 'Machining III', tier: 3, cost: 200000, requires: ['machining_2'], effect: 'Machines x1.5', desc: 'Every production machine 50% faster again.' },
  { key: 'trade_3', name: 'Trade Network III', tier: 3, cost: 220000, requires: ['trade_2'], effect: 'Prices +20%', desc: 'Interstellar demand.' },
];

export const TECH = Object.fromEntries(TECHS.map((t) => [t.key, t])) as Record<string, TechDef>;

// ---------------------------------------------------------------------------
// Engine phases
// ---------------------------------------------------------------------------

export interface PhaseDef {
  index: number;
  numeral: string;
  name: string;
  reqs: [number, number][];
  unlocks: string[];
  flavor: string;
}

export const PHASES: PhaseDef[] = [
  {
    index: 0, numeral: 'I', name: 'Foundation',
    reqs: [[I.iron_ingot, 150], [I.concrete, 80]],
    unlocks: ['Foundry', 'Assembler', 'Steel, Steel Beams, Circuit Boards, Reinforced Frames', 'Tier 1 research'],
    flavor: 'Pour the base ring. Everything after stands on it.',
  },
  {
    index: 1, numeral: 'II', name: 'Lattice',
    reqs: [[I.steel_beam, 200], [I.circuit, 120]],
    unlocks: ['Pumpjack', 'Refinery', 'Glass, Silicon, Motors, Plastic', 'Tier 2 research'],
    flavor: 'Raise the steel lattice and wire its nerves.',
  },
  {
    index: 2, numeral: 'III', name: 'Conduction',
    reqs: [[I.motor, 150], [I.frame, 120], [I.glass, 300]],
    unlocks: ['Processors, Lumen Cells', 'Tier 3 research'],
    flavor: 'Spin up the first ring. Glass conduits will carry the light.',
  },
  {
    index: 3, numeral: 'IV', name: 'Cognition',
    reqs: [[I.processor, 150], [I.plastic, 400], [I.lumen_cell, 80]],
    unlocks: ['Quantum Fabricator', 'Quantum Cores, Infinity Modules'],
    flavor: 'Give the Engine a mind.',
  },
  {
    index: 4, numeral: 'V', name: 'Ignition',
    reqs: [[I.quantum_core, 100], [I.infinity_module, 25]],
    unlocks: ['Resonance: endless levels, a boon each'],
    flavor: 'Light it.',
  },
];

export function resonanceReqs(level: number): [number, number][] {
  // level starts at 1
  return [
    [I.infinity_module, Math.round(30 * Math.pow(1.5, level - 1))],
    [I.quantum_core, Math.round(20 * Math.pow(1.35, level - 1))],
  ];
}

// ---------------------------------------------------------------------------
// Resonance boons
// ---------------------------------------------------------------------------

export interface BoonDef {
  key: string;
  name: string;
  desc: string;
}

export const BOONS: BoonDef[] = [
  { key: 'overdrive', name: 'Overdrive', desc: 'Production machines +15% speed.' },
  { key: 'deep_drills', name: 'Deep Drills', desc: 'Extraction +25%.' },
  { key: 'golden', name: 'Golden Markets', desc: 'All sale prices +20%.' },
  { key: 'supercon', name: 'Superconductors', desc: 'All power generation +30%.' },
  { key: 'patient', name: 'Patient Buyers', desc: 'Markets recover 25% faster.' },
  { key: 'magnate', name: 'Contract Magnate', desc: 'Contract bonuses +50%.' },
];

export const BOON = Object.fromEntries(BOONS.map((b) => [b.key, b])) as Record<string, BoonDef>;

// ---------------------------------------------------------------------------
// Modifiers derived from research and boons
// ---------------------------------------------------------------------------

export interface Modifiers {
  beltTier: number;
  /** Belt speed in tiles per second. */
  beltSpeed: number;
  drillMult: number;
  machineMult: number;
  priceMult: number;
  /** Market saturation time constant in seconds. */
  tau: number;
  orderSlots: number;
  orderBonusMult: number;
  offlineRate: number;
  offlineCapH: number;
  powerMult: number;
  engineBasePower: number;
  lumeniteDrill: boolean;
}

/** Items per second per tile of belt speed: spacing is 0.5 tiles. */
export const BELT_SPACING = 0.5;
export const BELT_SPEEDS = [0, 0.5, 1, 2, 3.5];
export const BELT_NAMES = ['', 'Mk1', 'Mk2', 'Mk3', 'Mk4'];

export function computeModifiers(techs: ReadonlySet<string>, boons: readonly string[]): Modifiers {
  const has = (k: string) => techs.has(k);
  const count = (k: string) => boons.filter((b) => b === k).length;
  const beltTier = has('belt_mk4') ? 4 : has('belt_mk3') ? 3 : has('belt_mk2') ? 2 : 1;
  let drill = has('drill_mk3') ? 2 : has('drill_mk2') ? 1.5 : 1;
  drill *= 1 + 0.25 * count('deep_drills');
  let machine = 1;
  if (has('machining_1')) machine *= 1.25;
  if (has('machining_2')) machine *= 1.25;
  if (has('machining_3')) machine *= 1.5;
  machine *= 1 + 0.15 * count('overdrive');
  let price = 1;
  if (has('trade_1')) price *= 1.15;
  if (has('trade_2')) price *= 1.15;
  if (has('trade_3')) price *= 1.2;
  price *= 1 + 0.2 * count('golden');
  let tau = 120;
  if (has('analytics')) tau /= 1.4;
  tau /= 1 + 0.25 * count('patient');
  return {
    beltTier,
    beltSpeed: BELT_SPEEDS[beltTier],
    drillMult: drill,
    machineMult: machine,
    priceMult: price,
    tau,
    orderSlots: has('contracts') ? 4 : 3,
    orderBonusMult: (has('contracts') ? 1.25 : 1) * (1 + 0.5 * count('magnate')),
    offlineRate: has('night_shift') ? 1 : 0.5,
    offlineCapH: has('night_shift') ? 8 : 2,
    powerMult: 1 + 0.3 * count('supercon'),
    engineBasePower: 30 + (has('grid_1') ? 20 : 0) + (has('grid_2') ? 60 : 0),
    lumeniteDrill: has('lumenite_drill'),
  };
}
