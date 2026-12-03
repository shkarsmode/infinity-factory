import { I, ITEMS } from './items';
import type { BuildingKey } from './buildings';

export interface RecipeDef {
  id: number;
  key: string;
  machine: BuildingKey;
  /** [itemId, amount] pairs. */
  inputs: [number, number][];
  output: [number, number];
  /** Seconds per craft at 1x speed. */
  time: number;
  tier: number;
}

const r = (
  key: string,
  machine: BuildingKey,
  inputs: [number, number][],
  output: [number, number],
  time: number,
  tier: number,
) => ({ key, machine, inputs, output, time, tier });

const defs = [
  // Smelter
  r('iron_ingot', 'smelter', [[I.iron_ore, 1]], [I.iron_ingot, 1], 2, 0),
  r('copper_ingot', 'smelter', [[I.copper_ore, 1]], [I.copper_ingot, 1], 2, 0),
  r('glass', 'smelter', [[I.quartz, 2]], [I.glass, 1], 3, 2),
  // Constructor
  r('concrete', 'constructor', [[I.stone, 3]], [I.concrete, 1], 3, 0),
  r('iron_plate', 'constructor', [[I.iron_ingot, 2]], [I.iron_plate, 1], 3, 0),
  r('iron_gear', 'constructor', [[I.iron_ingot, 2]], [I.iron_gear, 1], 4, 0),
  r('copper_wire', 'constructor', [[I.copper_ingot, 1]], [I.copper_wire, 2], 2, 0),
  r('steel_beam', 'constructor', [[I.steel, 2]], [I.steel_beam, 1], 4, 1),
  // Foundry
  r('steel', 'foundry', [[I.iron_ingot, 1], [I.coal, 1]], [I.steel, 1], 2, 1),
  r('silicon', 'foundry', [[I.quartz, 2], [I.coal, 1]], [I.silicon, 1], 4, 2),
  // Assembler
  r('circuit', 'assembler', [[I.iron_plate, 1], [I.copper_wire, 3]], [I.circuit, 1], 6, 1),
  r('frame', 'assembler', [[I.steel_beam, 1], [I.concrete, 2]], [I.frame, 1], 8, 1),
  r('motor', 'assembler', [[I.iron_gear, 2], [I.copper_wire, 3]], [I.motor, 1], 8, 2),
  r('processor', 'assembler', [[I.circuit, 2], [I.silicon, 1]], [I.processor, 1], 12, 3),
  // Refinery
  r('plastic', 'refinery', [[I.crude, 1]], [I.plastic, 1], 3, 2),
  r('lumen_cell', 'refinery', [[I.lumenite, 2], [I.glass, 1]], [I.lumen_cell, 1], 8, 3),
  // Fabricator
  r('quantum_core', 'fabricator', [[I.processor, 1], [I.lumen_cell, 1], [I.frame, 1]], [I.quantum_core, 1], 15, 4),
  r('infinity_module', 'fabricator', [[I.quantum_core, 1], [I.motor, 2], [I.plastic, 4]], [I.infinity_module, 1], 20, 4),
];

export const RECIPES: RecipeDef[] = defs.map((d, i) => ({ ...d, id: i }));
export const R = Object.fromEntries(RECIPES.map((d) => [d.key, d])) as Record<string, RecipeDef>;

export function recipesFor(machine: BuildingKey): RecipeDef[] {
  return RECIPES.filter((x) => x.machine === machine);
}

/** Items per minute for one machine at 1x speed. */
export function perMinute(recipe: RecipeDef, amount: number): number {
  return (amount * 60) / recipe.time;
}

export function recipeName(recipe: RecipeDef): string {
  return ITEMS[recipe.output[0]].name;
}

/** Which recipe produces an item (first match). */
export function recipeProducing(itemId: number): RecipeDef | undefined {
  return RECIPES.find((x) => x.output[0] === itemId);
}

/** Resource extracted per covered tile per minute at normal purity, by item. */
export const EXTRACT_PER_TILE: Partial<Record<number, number>> = {
  [I.iron_ore]: 15,
  [I.copper_ore]: 15,
  [I.stone]: 15,
  [I.coal]: 15,
  [I.quartz]: 12,
  [I.lumenite]: 6,
  [I.crude]: 10,
};

export const PURITY = [
  { name: 'Impure', mult: 0.5 },
  { name: 'Normal', mult: 1 },
  { name: 'Pure', mult: 2 },
] as const;
