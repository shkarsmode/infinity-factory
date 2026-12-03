import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { ITEMS } from '../src/game/content/items';
import { depositGeometry, itemGeometry, type ItemGeo } from '../src/render/models/items';

const GROUPS = ['metal', 'matte', 'glow'] as const;
const KINDS = ['rock', 'crystal', 'puddle'] as const;
/** Slack allowed on the item box. */
const TOL = 0.01;

function triangles(g: THREE.BufferGeometry): number {
  return (g.index ? g.index.count : g.getAttribute('position').count) / 3;
}

function vertexIndex(g: THREE.BufferGeometry, i: number): number {
  return g.index ? g.index.getX(i) : i;
}

/**
 * Attribute layout, finite values, unit normals, and every triangle wound to
 * agree with its vertex normals (so back-face culling keeps the right side).
 */
function checkGeometry(g: THREE.BufferGeometry, withColor: boolean): THREE.Box3 {
  expect(Object.keys(g.attributes).sort()).toEqual(withColor ? ['color', 'normal', 'position'] : ['normal', 'position']);
  const pos = g.getAttribute('position');
  const nor = g.getAttribute('normal');
  expect(pos.itemSize).toBe(3);
  expect(nor.itemSize).toBe(3);
  expect(nor.count).toBe(pos.count);
  if (withColor) {
    const col = g.getAttribute('color');
    expect(col.itemSize).toBe(3);
    expect(col.count).toBe(pos.count);
    expect(Array.from(col.array).every(Number.isFinite)).toBe(true);
  }
  expect(Array.from(pos.array).every(Number.isFinite)).toBe(true);
  expect(Array.from(nor.array).every(Number.isFinite)).toBe(true);
  const n = new THREE.Vector3();
  for (let i = 0; i < nor.count; i++) expect(Math.abs(n.fromBufferAttribute(nor, i).length() - 1)).toBeLessThan(1e-3);

  const tri = triangles(g);
  expect(Number.isInteger(tri)).toBe(true);
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const face = new THREE.Vector3();
  const sum = new THREE.Vector3();
  let misfacing = 0;
  for (let t = 0; t < tri; t++) {
    const ia = vertexIndex(g, t * 3);
    const ib = vertexIndex(g, t * 3 + 1);
    const ic = vertexIndex(g, t * 3 + 2);
    a.fromBufferAttribute(pos, ia);
    b.fromBufferAttribute(pos, ib);
    c.fromBufferAttribute(pos, ic);
    face.crossVectors(b.sub(a), c.sub(a));
    if (face.length() < 1e-10) continue;
    sum.fromBufferAttribute(nor, ia).add(n.fromBufferAttribute(nor, ib)).add(n.fromBufferAttribute(nor, ic));
    if (face.dot(sum) <= 0) misfacing++;
  }
  expect(misfacing).toBe(0);

  g.computeBoundingBox();
  return g.boundingBox!.clone();
}

function groupsOf(geo: ItemGeo): THREE.BufferGeometry[] {
  return GROUPS.map((k) => geo[k]).filter((g): g is THREE.BufferGeometry => g !== undefined);
}

describe('item models', () => {
  for (const item of ITEMS) {
    it(`${item.key}: valid, inside the belt box, within budget`, () => {
      const geo = itemGeometry(item.key);
      const groups = groupsOf(geo);
      expect(groups.length).toBeGreaterThan(0);
      for (const k of Object.keys(geo)) expect(GROUPS as readonly string[]).toContain(k);

      const box = new THREE.Box3();
      let tris = 0;
      for (const k of GROUPS) {
        const g = geo[k];
        if (!g) continue;
        box.union(checkGeometry(g, true));
        tris += triangles(g);
        const col = Array.from(g.getAttribute('color').array);
        expect(Math.min(...col)).toBeGreaterThanOrEqual(0);
        // Lit materials take albedo in 0..1; glow may exceed 1 to bloom, within reason.
        expect(Math.max(...col)).toBeLessThanOrEqual(k === 'glow' ? 4 : 1);
      }

      expect(box.min.x).toBeGreaterThanOrEqual(-0.17 - TOL);
      expect(box.max.x).toBeLessThanOrEqual(0.17 + TOL);
      expect(box.min.z).toBeGreaterThanOrEqual(-0.17 - TOL);
      expect(box.max.z).toBeLessThanOrEqual(0.17 + TOL);
      // Rests on the belt surface.
      expect(Math.abs(box.min.y)).toBeLessThanOrEqual(TOL);
      const h = box.max.y - box.min.y;
      expect(h).toBeGreaterThanOrEqual(0.06 - TOL);
      expect(h).toBeLessThanOrEqual(0.26 + TOL);
      // Centred on the origin.
      expect(Math.abs(box.min.x + box.max.x) / 2).toBeLessThanOrEqual(TOL);
      expect(Math.abs(box.min.z + box.max.z) / 2).toBeLessThanOrEqual(TOL);

      expect(tris).toBeLessThanOrEqual(item.raw ? 80 : 180);
    });
  }

  it('builds each key once and returns the cached geometry', () => {
    for (const item of ITEMS) {
      const first = itemGeometry(item.key);
      expect(itemGeometry(item.key)).toBe(first);
    }
  });

  it('falls back to a valid model for an unknown key', () => {
    const groups = groupsOf(itemGeometry('no_such_item'));
    expect(groups.length).toBeGreaterThan(0);
    for (const g of groups) checkGeometry(g, true);
  });

  it('gives every item its own shape', () => {
    const seen = new Set<string>();
    for (const item of ITEMS) {
      if (item.key === 'copper_ingot') continue; // same mould as the iron ingot, different metal
      const geo = itemGeometry(item.key);
      const sig = GROUPS.map((k) => `${k}:${geo[k] ? triangles(geo[k]!) : 0}`).join(',');
      expect(seen.has(sig)).toBe(false);
      seen.add(sig);
    }
  });
});

describe('deposit decoration', () => {
  for (const kind of KINDS)
    for (let v = 0; v < 4; v++)
      it(`${kind} variant ${v}: valid, within budget and size`, () => {
        const g = depositGeometry(kind, v);
        const box = checkGeometry(g, false);
        const tris = triangles(g);
        expect(tris).toBeGreaterThan(8);
        expect(tris).toBeLessThanOrEqual(120);
        // Origin at the bottom centre.
        expect(Math.abs(box.min.y)).toBeLessThan(1e-4);
        expect(Math.abs(box.min.x + box.max.x) / 2).toBeLessThan(0.01);
        expect(Math.abs(box.min.z + box.max.z) / 2).toBeLessThan(0.01);
        const width = Math.max(box.max.x - box.min.x, box.max.z - box.min.z);
        const height = box.max.y - box.min.y;
        if (kind === 'rock') {
          expect(width).toBeGreaterThan(0.25);
          expect(width).toBeLessThan(0.5);
          expect(height).toBeGreaterThan(0.14);
          expect(height).toBeLessThan(0.27);
        } else if (kind === 'crystal') {
          expect(height).toBeGreaterThan(0.32);
          expect(height).toBeLessThan(0.48);
          expect(width).toBeLessThan(0.45);
        } else {
          expect(width).toBeGreaterThan(0.45);
          expect(width).toBeLessThan(0.7);
          expect(height).toBeGreaterThan(0.012);
          expect(height).toBeLessThan(0.035);
        }
      });

  it('variants differ, wrap around and are cached', () => {
    for (const kind of KINDS) {
      const arrays = [0, 1, 2, 3].map((v) => depositGeometry(kind, v).getAttribute('position').array);
      for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) expect(arrays[i]).not.toEqual(arrays[j]);
      expect(depositGeometry(kind, 5)).toBe(depositGeometry(kind, 1));
      expect(depositGeometry(kind, -1)).toBe(depositGeometry(kind, 3));
      expect(depositGeometry(kind, 2)).toBe(depositGeometry(kind, 2));
    }
  });

  it('is deterministic across fresh module instances (seeded, no Math.random)', async () => {
    vi.resetModules();
    const fresh = await import('../src/render/models/items');
    for (const kind of KINDS)
      for (let v = 0; v < 4; v++)
        expect(fresh.depositGeometry(kind, v).getAttribute('position').array).toEqual(depositGeometry(kind, v).getAttribute('position').array);
    for (const key of ['iron_ore', 'quartz', 'coal'])
      expect(fresh.itemGeometry(key).matte!.getAttribute('position').array).toEqual(itemGeometry(key).matte!.getAttribute('position').array);
  });
});
