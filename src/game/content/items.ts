// Item catalogue. Index in ITEMS is the numeric item id used by the simulation.

export interface ItemDef {
  id: number;
  key: ItemKey;
  name: string;
  /** Base sale price in credits. */
  price: number;
  /** Market depth: how much saturation the market absorbs before prices halve. */
  depth: number;
  /** Content tier (0 = start). */
  tier: number;
  raw: boolean;
  /** UI accent colour. */
  color: string;
  desc: string;
}

const defs = [
  // Raw resources
  { key: 'iron_ore', name: 'Iron Ore', price: 2, depth: 600, tier: 0, raw: true, color: '#b0624a', desc: 'Rust-red hematite. Smelt it into ingots.' },
  { key: 'copper_ore', name: 'Copper Ore', price: 2, depth: 600, tier: 0, raw: true, color: '#3fa58f', desc: 'Malachite-streaked rock rich in copper.' },
  { key: 'stone', name: 'Limestone', price: 1.5, depth: 700, tier: 0, raw: true, color: '#cdbf9f', desc: 'Pale sedimentary stone. Pressed into concrete.' },
  { key: 'coal', name: 'Coal', price: 3, depth: 500, tier: 0, raw: true, color: '#3b3b40', desc: 'Fuel for generators and carbon for steel.' },
  { key: 'quartz', name: 'Quartz', price: 4, depth: 400, tier: 2, raw: true, color: '#e9d6e6', desc: 'Clear crystal. Melts into glass, refines into silicon.' },
  { key: 'crude', name: 'Crude Oil', price: 5, depth: 400, tier: 2, raw: true, color: '#2a2622', desc: 'Barrelled crude from deep wells.' },
  { key: 'lumenite', name: 'Lumenite', price: 18, depth: 200, tier: 3, raw: true, color: '#4ff0ff', desc: 'A crystal that stores light. Nobody knows why.' },
  // Tier 0 products
  { key: 'iron_ingot', name: 'Iron Ingot', price: 6, depth: 340, tier: 0, raw: false, color: '#9aa1a8', desc: 'The backbone of every factory.' },
  { key: 'copper_ingot', name: 'Copper Ingot', price: 6, depth: 340, tier: 0, raw: false, color: '#d0773d', desc: 'Conductive and warm to the touch.' },
  { key: 'concrete', name: 'Concrete', price: 9, depth: 250, tier: 0, raw: false, color: '#a7a59c', desc: 'Pressed limestone blocks for foundations.' },
  { key: 'iron_plate', name: 'Iron Plate', price: 16, depth: 220, tier: 0, raw: false, color: '#7f8a93', desc: 'Rolled sheet iron.' },
  { key: 'iron_gear', name: 'Iron Gear', price: 16, depth: 160, tier: 0, raw: false, color: '#8c939a', desc: 'Machined teeth for every moving part.' },
  { key: 'copper_wire', name: 'Copper Wire', price: 4, depth: 600, tier: 0, raw: false, color: '#e08a3a', desc: 'Spooled conductor. Two per ingot.' },
  // Tier 1
  { key: 'steel', name: 'Steel Ingot', price: 18, depth: 300, tier: 1, raw: false, color: '#5d6a78', desc: 'Iron hardened with carbon in a foundry.' },
  { key: 'steel_beam', name: 'Steel Beam', price: 50, depth: 120, tier: 1, raw: false, color: '#6f7d8c', desc: 'Structural I-beam.' },
  { key: 'circuit', name: 'Circuit Board', price: 48, depth: 110, tier: 1, raw: false, color: '#3aa35a', desc: 'Copper traces on a plated board.' },
  { key: 'frame', name: 'Reinforced Frame', price: 95, depth: 70, tier: 1, raw: false, color: '#9a8f7a', desc: 'Steel lattice cast in concrete.' },
  // Tier 2
  { key: 'glass', name: 'Glass', price: 18, depth: 220, tier: 2, raw: false, color: '#9fd8e8', desc: 'Clear panes from molten quartz.' },
  { key: 'silicon', name: 'Silicon Wafer', price: 30, depth: 140, tier: 2, raw: false, color: '#7c7fd6', desc: 'Polished, iridescent, perfectly flat.' },
  { key: 'motor', name: 'Motor', price: 60, depth: 80, tier: 2, raw: false, color: '#c9a03b', desc: 'Copper windings around a geared shaft.' },
  { key: 'plastic', name: 'Plastic', price: 14, depth: 260, tier: 2, raw: false, color: '#e0e4ea', desc: 'Polymer sheets refined from crude.' },
  // Tier 3
  { key: 'processor', name: 'Processor', price: 180, depth: 50, tier: 3, raw: false, color: '#58d1a0', desc: 'Silicon logic on a circuit carrier.' },
  { key: 'lumen_cell', name: 'Lumen Cell', price: 110, depth: 60, tier: 3, raw: false, color: '#55e6ff', desc: 'Lumenite sealed in glass. It hums.' },
  // Tier 4
  { key: 'quantum_core', name: 'Quantum Core', price: 650, depth: 25, tier: 4, raw: false, color: '#c07bff', desc: 'Computation folded into light.' },
  { key: 'infinity_module', name: 'Infinity Module', price: 1500, depth: 12, tier: 4, raw: false, color: '#ffcf5a', desc: 'The part the Engine was built to hold.' },
] as const;

export type ItemKey = (typeof defs)[number]['key'];

export const ITEMS: ItemDef[] = defs.map((d, i) => ({ ...d, id: i }));
export const ITEM_COUNT = ITEMS.length;

/** Numeric id by key, e.g. I.iron_ore. */
export const I = Object.fromEntries(ITEMS.map((d) => [d.key, d.id])) as Record<ItemKey, number>;

export function itemByKey(key: string): ItemDef | undefined {
  const id = (I as Record<string, number>)[key];
  return id === undefined ? undefined : ITEMS[id];
}
