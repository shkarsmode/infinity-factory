import { I } from '../content/items';

export const MAP = 128;
export const SECTOR = 16;
export const SECTORS = MAP / SECTOR;
export const TPS = 20;
export const TICK = 1 / TPS;
export const ENGINE_X = 61;
export const ENGINE_Y = 61;

/** Small, fast, seedable PRNG (mulberry32). */
export class Rng {
  private s: number;
  constructor(seed: number) {
    this.s = seed >>> 0 || 1;
  }
  next(): number {
    let t = (this.s = (this.s + 0x6d2b79f5) >>> 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  range(a: number, b: number): number {
    return a + (b - a) * this.next();
  }
  int(a: number, b: number): number {
    return Math.floor(this.range(a, b + 1));
  }
  pick<T>(arr: readonly T[]): T {
    return arr[Math.floor(this.next() * arr.length)];
  }
  shuffle<T>(arr: T[]): T[] {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }
  get state(): number {
    return this.s;
  }
  set state(v: number) {
    this.s = v >>> 0;
  }
}

export interface Deposit {
  id: number;
  res: number;
  /** 0 impure, 1 normal, 2 pure */
  purity: number;
  tiles: number[];
  cx: number;
  cy: number;
}

export interface WorldMap {
  seed: number;
  /** item id + 1 per tile, 0 = none */
  ore: Uint8Array;
  /** purity per tile */
  purity: Uint8Array;
  /** deposit index + 1 per tile */
  depositAt: Uint16Array;
  deposits: Deposit[];
}

export const tileIndex = (x: number, y: number) => y * MAP + x;
export const inMap = (x: number, y: number) => x >= 0 && y >= 0 && x < MAP && y < MAP;
export const sectorOf = (x: number, y: number) => Math.floor(y / SECTOR) * SECTORS + Math.floor(x / SECTOR);

/** Ring distance of a sector from the 2x2 start block (0 = start). */
export function sectorRing(sx: number, sy: number): number {
  const c = SECTORS / 2; // 4
  const dx = sx < c ? c - 1 - sx : sx - c;
  const dy = sy < c ? c - 1 - sy : sy - c;
  return Math.max(dx, dy);
}

interface DepositSpec {
  res: number;
  purity: number;
  size: [number, number];
}

const S = (res: number, purity: number, size: [number, number] = [8, 13]): DepositSpec => ({ res, purity, size });

export function generateWorld(seed: number): WorldMap {
  const rng = new Rng(seed);
  const ore = new Uint8Array(MAP * MAP);
  const purity = new Uint8Array(MAP * MAP);
  const depositAt = new Uint16Array(MAP * MAP);
  const deposits: Deposit[] = [];
  const blocked = new Uint8Array(MAP * MAP);

  // Keep the Engine surroundings clear.
  for (let y = ENGINE_Y - 3; y < ENGINE_Y + 9; y++) for (let x = ENGINE_X - 3; x < ENGINE_X + 9; x++) blocked[tileIndex(x, y)] = 1;

  const grow = (spec: DepositSpec, x0: number, y0: number, x1: number, y1: number): boolean => {
    for (let attempt = 0; attempt < 40; attempt++) {
      const size = rng.int(spec.size[0], spec.size[1]);
      const cx = rng.int(x0 + 2, x1 - 3);
      const cy = rng.int(y0 + 2, y1 - 3);
      if (blocked[tileIndex(cx, cy)]) continue;
      const tiles = [tileIndex(cx, cy)];
      const set = new Set(tiles);
      let guard = 0;
      while (tiles.length < size && guard++ < 400) {
        const base = tiles[Math.floor(rng.next() * tiles.length)];
        const bx = base % MAP;
        const by = Math.floor(base / MAP);
        const d = rng.int(0, 3);
        const nx = bx + [0, 1, 0, -1][d];
        const ny = by + [-1, 0, 1, 0][d];
        if (nx < x0 + 1 || ny < y0 + 1 || nx > x1 - 2 || ny > y1 - 2) continue;
        const ni = tileIndex(nx, ny);
        if (set.has(ni) || blocked[ni]) continue;
        // Prefer compact blobs: need at least one more neighbour in the set when the blob is larger.
        let n = 0;
        for (let k = 0; k < 4; k++) if (set.has(tileIndex(nx + [0, 1, 0, -1][k], ny + [-1, 0, 1, 0][k]))) n++;
        if (tiles.length > 3 && n < 2 && rng.next() < 0.7) continue;
        set.add(ni);
        tiles.push(ni);
      }
      if (tiles.length < spec.size[0] - 2) continue;
      const id = deposits.length;
      let sx = 0;
      let sy = 0;
      for (const t of tiles) {
        ore[t] = spec.res + 1;
        purity[t] = spec.purity;
        depositAt[t] = id + 1;
        sx += t % MAP;
        sy += Math.floor(t / MAP);
      }
      // Reserve a margin around the deposit.
      for (const t of tiles) {
        const tx = t % MAP;
        const ty = Math.floor(t / MAP);
        for (let dy = -2; dy <= 2; dy++)
          for (let dx = -2; dx <= 2; dx++) {
            const ax = tx + dx;
            const ay = ty + dy;
            if (inMap(ax, ay)) blocked[tileIndex(ax, ay)] = 1;
          }
      }
      deposits.push({ id, res: spec.res, purity: spec.purity, tiles, cx: sx / tiles.length + 0.5, cy: sy / tiles.length + 0.5 });
      return true;
    }
    return false;
  };

  // Start area: one deposit per quadrant, a comfortable belt run from the Engine.
  const startSpecs = [S(I.iron_ore, 1, [11, 13]), S(I.copper_ore, 1, [10, 12]), S(I.stone, 1, [10, 12]), S(I.iron_ore, 1, [8, 10])];
  const quads: [number, number, number, number][] = [
    [49, 49, 60, 60],
    [68, 49, 79, 60],
    [68, 68, 79, 79],
    [49, 68, 60, 79],
  ];
  startSpecs.forEach((spec, i) => grow(spec, ...quads[i]));

  const ringSectors: [number, number][][] = [[], [], [], []];
  for (let sy = 0; sy < SECTORS; sy++) for (let sx = 0; sx < SECTORS; sx++) ringSectors[sectorRing(sx, sy)].push([sx, sy]);

  const ringSpecs: DepositSpec[][] = [
    [],
    [
      S(I.coal, 1), S(I.coal, 1), S(I.coal, 2), S(I.iron_ore, 2), S(I.copper_ore, 2), S(I.stone, 1),
      S(I.quartz, 1), S(I.quartz, 1), S(I.copper_ore, 1), S(I.iron_ore, 1), S(I.coal, 0), S(I.stone, 2),
    ],
    [
      S(I.crude, 1, [4, 6]), S(I.crude, 1, [4, 6]), S(I.crude, 2, [4, 6]), S(I.crude, 0, [4, 6]),
      S(I.coal, 1), S(I.coal, 2), S(I.iron_ore, 1), S(I.iron_ore, 2), S(I.copper_ore, 1), S(I.copper_ore, 2),
      S(I.quartz, 1), S(I.quartz, 2), S(I.quartz, 0), S(I.stone, 1), S(I.lumenite, 1, [5, 8]), S(I.lumenite, 0, [5, 8]),
      S(I.iron_ore, 0), S(I.copper_ore, 0), S(I.coal, 0), S(I.stone, 0),
    ],
    [
      S(I.lumenite, 2, [5, 8]), S(I.lumenite, 1, [5, 8]), S(I.lumenite, 1, [5, 8]), S(I.lumenite, 1, [5, 8]), S(I.lumenite, 0, [5, 8]),
      S(I.crude, 1, [4, 6]), S(I.crude, 2, [4, 6]), S(I.crude, 1, [4, 6]), S(I.crude, 0, [4, 6]),
      S(I.quartz, 1), S(I.quartz, 2), S(I.quartz, 1), S(I.coal, 1), S(I.coal, 2), S(I.coal, 1),
      S(I.iron_ore, 1), S(I.iron_ore, 2), S(I.iron_ore, 1), S(I.copper_ore, 1), S(I.copper_ore, 2), S(I.copper_ore, 1),
      S(I.stone, 1), S(I.stone, 2),
    ],
  ];

  for (let ring = 1; ring <= 3; ring++) {
    const sectors = rng.shuffle([...ringSectors[ring]]);
    const specs = ringSpecs[ring];
    specs.forEach((spec, i) => {
      const [sx, sy] = sectors[i % sectors.length];
      const x0 = sx * SECTOR;
      const y0 = sy * SECTOR;
      grow(spec, x0, y0, x0 + SECTOR, y0 + SECTOR);
    });
  }

  return { seed, ore, purity, depositAt, deposits };
}
