import type { BuildingKey } from '../../game/content/buildings';
import { constructorModel, extractor, smelter } from './early';
import { engine, fabricator, fusion, solar } from './advanced';
import { assembler, coalGen, foundry, refinery } from './industry';
import { junction, pumpjack, router, storage, tradePort } from './logistics';
import type { EngineModel, ModelDef } from './types';

export type ModelKey = Exclude<BuildingKey, 'belt' | 'engine'>;

/** Model factories per building. Built lazily and cached. */
export const MODEL_FACTORIES: Record<ModelKey, () => ModelDef> = {
  router,
  junction,
  storage,
  extractor,
  pumpjack,
  smelter,
  constructor: constructorModel,
  foundry,
  assembler,
  refinery,
  fabricator,
  coal_gen: coalGen,
  solar,
  fusion,
  trade_port: tradePort,
};

const cache = new Map<string, ModelDef>();

export function getModel(key: ModelKey): ModelDef {
  let m = cache.get(key);
  if (!m) cache.set(key, (m = MODEL_FACTORIES[key]()));
  return m;
}

let engineCache: EngineModel | null = null;
export function getEngineModel(): EngineModel {
  return (engineCache ??= engine());
}
