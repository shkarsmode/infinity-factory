// Building catalogue. Footprints and ports are given for rotation 0 (front = north).

/** Directions: 0 north (-y), 1 east (+x), 2 south (+y), 3 west (-x). */
export const DX = [0, 1, 0, -1] as const;
export const DY = [-1, 0, 1, 0] as const;
export const opposite = (d: number) => (d + 2) & 3;

export type BuildingKind =
  | 'belt'
  | 'router'
  | 'junction'
  | 'storage'
  | 'extractor'
  | 'pumpjack'
  | 'machine'
  | 'generator'
  | 'solar'
  | 'port'
  | 'engine';

export type Category = 'logistics' | 'extraction' | 'production' | 'power' | 'trade';

export interface PortDef {
  /** Tile inside the footprint (rotation 0). */
  x: number;
  y: number;
  /** Direction the port faces, outwards (rotation 0). */
  dir: number;
}

export interface Unlock {
  /** Engine tier required (0 = start, n = after phase n). */
  tier: number;
  /** Research required, if any. */
  tech?: string;
}

export interface BuildingDef {
  id: number;
  key: BuildingKey;
  name: string;
  desc: string;
  kind: BuildingKind;
  category: Category | null;
  w: number;
  h: number;
  /** Approximate height for picking and labels. */
  height: number;
  cost: number;
  /** Power drawn while working, MW. */
  power: number;
  /** Power generated, MW. */
  powerGen: number;
  outputs: PortDef[];
  unlock: Unlock;
  hotkey?: string;
  /** Can the player place/demolish it. */
  buildable: boolean;
}

const defs = [
  {
    key: 'belt', name: 'Conveyor', kind: 'belt', category: 'logistics', w: 1, h: 1, height: 0.45, cost: 3, power: 0, powerGen: 0,
    outputs: [], unlock: { tier: 0 }, hotkey: '1', buildable: true,
    desc: 'Moves items forward. Drag to lay a line. Feeding a belt from the side merges into it.',
  },
  {
    key: 'router', name: 'Router', kind: 'router', category: 'logistics', w: 1, h: 1, height: 0.8, cost: 40, power: 0, powerGen: 0,
    outputs: [], unlock: { tier: 0 }, hotkey: '2', buildable: true,
    desc: 'Takes items from every belt pointing in and deals them evenly to every belt pointing out. Splits and merges.',
  },
  {
    key: 'junction', name: 'Junction', kind: 'junction', category: 'logistics', w: 1, h: 1, height: 0.7, cost: 40, power: 0, powerGen: 0,
    outputs: [], unlock: { tier: 0 }, hotkey: '3', buildable: true,
    desc: 'Lets two belt lines cross without mixing.',
  },
  {
    key: 'storage', name: 'Storage Silo', kind: 'storage', category: 'logistics', w: 2, h: 2, height: 3.2, cost: 600, power: 0, powerGen: 0,
    outputs: [{ x: 0, y: 0, dir: 0 }], unlock: { tier: 0, tech: 'storage' }, buildable: true,
    desc: 'Buffers up to 300 items of any kind and releases them first in, first out.',
  },
  {
    key: 'extractor', name: 'Extractor', kind: 'extractor', category: 'extraction', w: 2, h: 2, height: 2.6, cost: 150, power: 3, powerGen: 0,
    outputs: [{ x: 0, y: 0, dir: 0 }], unlock: { tier: 0 }, hotkey: '4', buildable: true,
    desc: 'Drills the ore under its footprint. Every ore tile covered adds output.',
  },
  {
    key: 'pumpjack', name: 'Pumpjack', kind: 'pumpjack', category: 'extraction', w: 3, h: 3, height: 3.2, cost: 4000, power: 8, powerGen: 0,
    outputs: [{ x: 1, y: 0, dir: 0 }], unlock: { tier: 2 }, buildable: true,
    desc: 'Pumps crude oil from a well and barrels it.',
  },
  {
    key: 'smelter', name: 'Smelter', kind: 'machine', category: 'production', w: 2, h: 2, height: 2.8, cost: 200, power: 4, powerGen: 0,
    outputs: [{ x: 0, y: 0, dir: 0 }], unlock: { tier: 0 }, hotkey: '5', buildable: true,
    desc: 'Melts ore into ingots and quartz into glass.',
  },
  {
    key: 'constructor', name: 'Constructor', kind: 'machine', category: 'production', w: 2, h: 2, height: 2.4, cost: 300, power: 4, powerGen: 0,
    outputs: [{ x: 0, y: 0, dir: 0 }], unlock: { tier: 0 }, hotkey: '6', buildable: true,
    desc: 'Presses, rolls and draws one input into parts.',
  },
  {
    key: 'foundry', name: 'Foundry', kind: 'machine', category: 'production', w: 3, h: 3, height: 4.2, cost: 2500, power: 12, powerGen: 0,
    outputs: [{ x: 1, y: 0, dir: 0 }], unlock: { tier: 1 }, hotkey: '7', buildable: true,
    desc: 'Alloys two inputs at extreme heat: steel and silicon.',
  },
  {
    key: 'assembler', name: 'Assembler', kind: 'machine', category: 'production', w: 3, h: 3, height: 2.8, cost: 3000, power: 10, powerGen: 0,
    outputs: [{ x: 1, y: 0, dir: 0 }], unlock: { tier: 1 }, hotkey: '8', buildable: true,
    desc: 'Robotic arms combine two kinds of parts into components.',
  },
  {
    key: 'refinery', name: 'Refinery', kind: 'machine', category: 'production', w: 3, h: 3, height: 5.5, cost: 6000, power: 15, powerGen: 0,
    outputs: [{ x: 1, y: 0, dir: 0 }], unlock: { tier: 2 }, buildable: true,
    desc: 'Cracks crude into plastic and binds lumenite into cells.',
  },
  {
    key: 'fabricator', name: 'Quantum Fabricator', kind: 'machine', category: 'production', w: 4, h: 4, height: 4.5, cost: 25000, power: 40, powerGen: 0,
    outputs: [{ x: 1, y: 0, dir: 0 }], unlock: { tier: 4 }, buildable: true,
    desc: 'Builds the impossible from three inputs.',
  },
  {
    key: 'coal_gen', name: 'Coal Generator', kind: 'generator', category: 'power', w: 3, h: 3, height: 4.5, cost: 1500, power: 0, powerGen: 40,
    outputs: [], unlock: { tier: 0, tech: 'coal_power' }, hotkey: '0', buildable: true,
    desc: 'Burns coal for 40 MW. Burns slower when the grid needs less.',
  },
  {
    key: 'solar', name: 'Solar Array', kind: 'solar', category: 'power', w: 2, h: 2, height: 1.6, cost: 5000, power: 0, powerGen: 10,
    outputs: [], unlock: { tier: 2, tech: 'solar' }, buildable: true,
    desc: 'Sun-tracking panels with buffer cells. 10 MW, no fuel.',
  },
  {
    key: 'fusion', name: 'Fusion Reactor', kind: 'generator', category: 'power', w: 4, h: 4, height: 4.0, cost: 60000, power: 0, powerGen: 400,
    outputs: [], unlock: { tier: 3, tech: 'fusion' }, buildable: true,
    desc: 'A tokamak fed with lumen cells. 400 MW.',
  },
  {
    key: 'trade_port', name: 'Trade Port', kind: 'port', category: 'trade', w: 3, h: 3, height: 2.4, cost: 800, power: 2, powerGen: 0,
    outputs: [], unlock: { tier: 0, tech: 'trade_port' }, hotkey: '9', buildable: true,
    desc: 'Sells anything delivered from any side at market price and launches it off-world.',
  },
  {
    key: 'engine', name: 'Infinity Engine', kind: 'engine', category: null, w: 6, h: 6, height: 7, cost: 0, power: 0, powerGen: 30,
    outputs: [], unlock: { tier: 0 }, buildable: false,
    desc: 'Feed it what each phase asks for. Anything else is sold.',
  },
] as const;

export type BuildingKey = (typeof defs)[number]['key'];

export const BUILDINGS: BuildingDef[] = defs.map((d, i) => ({
  ...(d as unknown as Omit<BuildingDef, 'id'>),
  id: i,
  outputs: d.outputs.map((p) => ({ ...p })),
}));

export const B = Object.fromEntries(BUILDINGS.map((d) => [d.key, d])) as Record<BuildingKey, BuildingDef>;

export const CATEGORIES: { key: Category; name: string }[] = [
  { key: 'logistics', name: 'Logistics' },
  { key: 'extraction', name: 'Extraction' },
  { key: 'production', name: 'Production' },
  { key: 'power', name: 'Power' },
  { key: 'trade', name: 'Trade' },
];

/** Footprint size after rotation. */
export function rotatedSize(def: BuildingDef, rot: number): [number, number] {
  return rot & 1 ? [def.h, def.w] : [def.w, def.h];
}

/** Map a local (rotation 0) tile to the rotated footprint offset. */
export function rotateLocal(def: BuildingDef, lx: number, ly: number, rot: number): [number, number] {
  const { w, h } = def;
  switch (rot & 3) {
    case 0:
      return [lx, ly];
    case 1:
      return [h - 1 - ly, lx];
    case 2:
      return [w - 1 - lx, h - 1 - ly];
    default:
      return [ly, w - 1 - lx];
  }
}

export interface WorldPort {
  /** Tile inside the footprint. */
  x: number;
  y: number;
  /** Outward direction. */
  dir: number;
  /** The tile the port feeds. */
  tx: number;
  ty: number;
}

/** Output ports in world tiles for a building anchored at (x, y) with rotation rot. */
export function worldPorts(def: BuildingDef, x: number, y: number, rot: number): WorldPort[] {
  return def.outputs.map((p) => {
    const [ox, oy] = rotateLocal(def, p.x, p.y, rot);
    const dir = (p.dir + rot) & 3;
    const px = x + ox;
    const py = y + oy;
    return { x: px, y: py, dir, tx: px + DX[dir], ty: py + DY[dir] };
  });
}
