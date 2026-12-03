import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { B } from '../src/game/content/buildings';
import { MODEL_FACTORIES, type ModelKey } from '../src/render/models/index';
import { engine } from '../src/render/models/advanced';
import type { ModelDef } from '../src/render/models/types';

function stats(m: ModelDef) {
  let tris = 0;
  const box = new THREE.Box3();
  const all = [m.static, ...m.parts.map((p) => p.geoms)];
  for (const geoms of all)
    for (const g of geoms.values()) {
      const pos = g.attributes.position;
      tris += (g.index ? g.index.count : pos.count) / 3;
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i);
        const y = pos.getY(i);
        const z = pos.getZ(i);
        expect(Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)).toBe(true);
        box.expandByPoint(new THREE.Vector3(x, y, z));
      }
    }
  return { tris, box };
}

describe('building models', () => {
  for (const key of Object.keys(MODEL_FACTORIES) as ModelKey[]) {
    it(`${key} builds within budget and footprint`, () => {
      const def = B[key];
      const m = MODEL_FACTORIES[key]();
      const { tris, box } = stats(m);
      const budget = def.w * def.h <= 4 ? 16000 : 34000;
      expect(tris).toBeGreaterThan(12);
      expect(tris).toBeLessThan(budget);
      // stays inside its footprint (small overhangs allowed) and above ground
      expect(box.min.x).toBeGreaterThan(-def.w / 2 - 0.12);
      expect(box.max.x).toBeLessThan(def.w / 2 + 0.12);
      expect(box.min.z).toBeGreaterThan(-def.h / 2 - 0.12);
      expect(box.max.z).toBeLessThan(def.h / 2 + 0.12);
      expect(box.min.y).toBeGreaterThan(-0.05);
      for (const p of m.parts) if (p.parent !== undefined) expect(p.parent).toBeLessThan(m.parts.indexOf(p));
    });
  }

  it('engine has a base and five stages within budget', () => {
    const e = engine();
    expect(e.stages.length).toBe(5);
    let total = stats(e.base).tris;
    for (const s of e.stages) total += stats(s).tris;
    expect(total).toBeLessThan(90000);
  });
});
