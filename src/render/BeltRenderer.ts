import * as THREE from 'three';
import { ITEMS } from '../game/content/items';
import type { Sim } from '../game/sim/Sim';
import { BeltShape, type Belt } from '../game/sim/entities';
import { Builder } from './geo';
import { getMaterials, type MatKey } from './materials';
import { itemGeometry } from './models/items';
import { getBeltTextures } from './textures';

// ---------------------------------------------------------------------------
// Conveyor belts (three instanced variants) and the items riding on them
// (one instanced mesh per item kind and shading group).
// ---------------------------------------------------------------------------

export const BELT_Y = 0.3;
const HALF_W = 0.31;

const TIER_COLORS = ['#d38a1f', '#d38a1f', '#b8402a', '#2f6fae', '#7e4fc4'];

/** Flat strip at the belt surface following f(u, v) -> [x, z], u across, v along. */
function surface(f: (u: number, v: number) => [number, number], segs: number): THREE.BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const nor: number[] = [];
  const P = (u: number, v: number) => {
    const [x, z] = f(u, v);
    return [x, BELT_Y, z, u, v] as const;
  };
  for (let i = 0; i < segs; i++) {
    const v0 = i / segs;
    const v1 = (i + 1) / segs;
    const a = P(0, v0);
    const b = P(1, v0);
    const c = P(1, v1);
    const d = P(0, v1);
    for (const tri of [
      [a, b, c],
      [a, c, d],
    ]) {
      // make the triangle face up
      const [p0, p1, p2] = tri;
      const cross = (p1[2] - p0[2]) * (p2[0] - p0[0]) - (p1[0] - p0[0]) * (p2[2] - p0[2]);
      const order = cross >= 0 ? [p0, p1, p2] : [p0, p2, p1];
      for (const p of order) {
        pos.push(p[0], p[1], p[2]);
        uv.push(p[3], p[4]);
        nor.push(0, 1, 0);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return g;
}

type Variant = {
  surface: THREE.BufferGeometry;
  parts: Map<MatKey | 'rail', THREE.BufferGeometry>;
};

function straightVariant(): Variant {
  const s = surface((u, v) => [-HALF_W + u * HALF_W * 2, 0.5 - v], 1);
  const b = new Builder();
  // belt body under the surface
  b.slab('rubber', HALF_W * 2, 0.05, 1.0, 0, BELT_Y - 0.052, 0, { r: 0 });
  // side rails
  for (const x of [-HALF_W - 0.035, HALF_W + 0.035]) {
    b.slab('steel_dark', 0.06, 0.12, 1.0, x, BELT_Y - 0.1, 0, { r: 0.012 });
  }
  // end rollers and legs
  b.cyl('steel', 0.035, HALF_W * 2 + 0.02, 0, BELT_Y - 0.06, 0.47, { rz: Math.PI / 2, center: true, segs: 8 });
  for (const x of [-0.27, 0.27]) {
    b.slab('steel_dark', 0.05, BELT_Y - 0.1, 0.05, x, 0, 0, { r: 0 });
    b.slab('steel_dark', 0.11, 0.02, 0.11, x, 0, 0, { r: 0 });
  }
  b.slab('steel_dark', 0.6, 0.04, 0.05, 0, BELT_Y - 0.16, 0, { r: 0 });
  const rail = new Builder();
  for (const x of [-HALF_W - 0.035, HALF_W + 0.035]) rail.slab('paint_amber', 0.07, 0.035, 1.0, x, BELT_Y + 0.015, 0, { r: 0.01 });
  const parts = b.build() as Map<MatKey | 'rail', THREE.BufferGeometry>;
  parts.set('rail', rail.build().get('paint_amber')!);
  return { surface: s, parts };
}

/** Quarter turn from the side (sign -1: enters from -x, +1: from +x) to the -z edge. */
function curveVariant(sign: -1 | 1): Variant {
  const cx = 0.5 * sign;
  const cz = -0.5;
  const rIn = 0.5 - HALF_W;
  const rOut = 0.5 + HALF_W;
  const at = (r: number, a: number): [number, number] => [cx - sign * r * Math.cos(a), cz + r * Math.sin(a)];
  // a runs from PI/2 (entry) to 0 (exit)
  const s = surface((u, v) => at(rIn + u * (rOut - rIn), (Math.PI / 2) * (1 - v)), 10);
  const b = new Builder();
  const rail = new Builder();
  const N = 10;
  for (let i = 0; i < N; i++) {
    const a0 = (Math.PI / 2) * (1 - i / N);
    const a1 = (Math.PI / 2) * (1 - (i + 1) / N);
    const am = (a0 + a1) / 2;
    for (const [r, w] of [
      [rIn - 0.035, 0.06],
      [rOut + 0.035, 0.06],
    ]) {
      const [x, z] = at(r, am);
      const len = r * (Math.PI / 2 / N) + 0.012;
      // tangent direction: derivative of at() w.r.t. a
      const tx = sign * r * Math.sin(am);
      const tz = r * Math.cos(am);
      const ry = Math.atan2(tx, tz);
      b.slab('steel_dark', w, 0.12, len, x, BELT_Y - 0.1, z, { ry, r: 0 });
      rail.slab('paint_amber', 0.07, 0.035, len, x, BELT_Y + 0.015, z, { ry, r: 0 });
    }
    const [x, z] = at(0.5, am);
    const len = 0.5 * (Math.PI / 2 / N) + 0.01;
    const ry = Math.atan2(sign * Math.sin(am), Math.cos(am));
    b.slab('rubber', HALF_W * 2, 0.05, len * ((rOut + rIn) / 2 / 0.5), x, BELT_Y - 0.052, z, { ry, r: 0 });
  }
  const [lx, lz] = at(0.5, Math.PI / 4);
  b.slab('steel_dark', 0.05, BELT_Y - 0.1, 0.05, lx, 0, lz, { r: 0 });
  b.slab('steel_dark', 0.11, 0.02, 0.11, lx, 0, lz, { r: 0 });
  const parts = b.build() as Map<MatKey | 'rail', THREE.BufferGeometry>;
  parts.set('rail', rail.build().get('paint_amber')!);
  return { surface: s, parts };
}

class InstGroup {
  meshes: THREE.InstancedMesh[] = [];
  attr!: THREE.InstancedBufferAttribute;
  cap = 0;
  count = 0;
  constructor(
    readonly group: THREE.Group,
    private defs: { geo: THREE.BufferGeometry; mat: THREE.Material; shadow: boolean }[],
    cap: number,
  ) {
    this.allocate(cap);
  }
  allocate(cap: number) {
    const old = this.attr;
    this.cap = cap;
    this.attr = new THREE.InstancedBufferAttribute(new Float32Array(cap * 16), 16);
    this.attr.setUsage(THREE.DynamicDrawUsage);
    if (old) this.attr.array.set((old.array as Float32Array).subarray(0, Math.min(old.array.length, cap * 16)));
    for (const m of this.meshes) {
      this.group.remove(m);
      m.dispose();
    }
    this.meshes = this.defs.map((d) => {
      const m = new THREE.InstancedMesh(d.geo, d.mat, 0);
      m.instanceMatrix = this.attr;
      m.frustumCulled = false;
      m.castShadow = d.shadow;
      m.receiveShadow = true;
      this.group.add(m);
      return m;
    });
  }
  setShadow(on: boolean) {
    this.meshes.forEach((m, i) => (m.castShadow = on && this.defs[i].shadow));
  }
  begin() {
    this.count = 0;
  }
  /** Returns the float offset to write 16 matrix elements at. */
  slot(): Float32Array {
    if (this.count >= this.cap) this.allocate(this.cap * 2);
    return this.attr.array as Float32Array;
  }
  end() {
    const n = this.count;
    for (const m of this.meshes) {
      m.count = n;
      m.visible = n > 0;
    }
    if (n > 0) {
      this.attr.clearUpdateRanges();
      this.attr.addUpdateRange(0, n * 16);
      this.attr.needsUpdate = true;
    }
  }
}

const _sphere = new THREE.Sphere();

export class BeltRenderer {
  readonly group = new THREE.Group();
  private variants: InstGroup[] = [];
  private items: (InstGroup | null)[] = [];
  private surfaceMat: THREE.MeshStandardMaterial;
  private railMat: THREE.MeshStandardMaterial;
  private born = new Map<number, number>();
  private offset = 0;
  private tier = -1;
  itemShadows = true;

  constructor() {
    const mats = getMaterials() as Record<string, THREE.Material>;
    const tex = getBeltTextures();
    this.surfaceMat = new THREE.MeshStandardMaterial({
      map: tex.map,
      normalMap: tex.normal,
      normalScale: new THREE.Vector2(0.8, 0.8),
      roughness: 0.78,
      metalness: 0.05,
    });
    this.railMat = new THREE.MeshStandardMaterial({ color: TIER_COLORS[1], roughness: 0.45, metalness: 0.25 });
    const variants = [straightVariant(), curveVariant(-1), curveVariant(1)];
    for (const v of variants) {
      const defs: { geo: THREE.BufferGeometry; mat: THREE.Material; shadow: boolean }[] = [{ geo: v.surface, mat: this.surfaceMat, shadow: false }];
      for (const [k, geo] of v.parts) defs.push({ geo, mat: k === 'rail' ? this.railMat : mats[k], shadow: true });
      this.variants.push(new InstGroup(this.group, defs, 256));
    }
    const metal = new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.85, roughness: 0.35 });
    const matte = new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0, roughness: 0.7 });
    const glow = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });
    for (const it of ITEMS) {
      const g = itemGeometry(it.key);
      const defs: { geo: THREE.BufferGeometry; mat: THREE.Material; shadow: boolean }[] = [];
      if (g.metal) defs.push({ geo: g.metal, mat: metal, shadow: true });
      if (g.matte) defs.push({ geo: g.matte, mat: matte, shadow: true });
      if (g.glow) defs.push({ geo: g.glow, mat: glow, shadow: false });
      this.items.push(defs.length ? new InstGroup(this.group, defs, 64) : null);
    }
  }

  setShadows(on: boolean) {
    this.itemShadows = on;
    for (const g of this.items) g?.setShadow(on);
    for (const g of this.variants) g.setShadow(on);
  }

  /** Mark a belt as just placed so it pops in. */
  pop(id: number, time: number) {
    this.born.set(id, time);
  }

  /** simDt: elapsed sim seconds this frame (0 while paused, scaled by game speed). */
  update(sim: Sim, time: number, simDt: number, alpha: number, frustum: THREE.Frustum) {
    const tier = sim.mods.beltTier;
    if (tier !== this.tier) {
      this.tier = tier;
      this.railMat.color.set(TIER_COLORS[tier] ?? TIER_COLORS[1]);
    }
    this.offset = (this.offset - simDt * sim.mods.beltSpeed) % 1;
    const tex = getBeltTextures();
    tex.map.offset.y = this.offset;
    tex.normal.offset.y = this.offset;

    for (const v of this.variants) v.begin();
    for (const g of this.items) g?.begin();

    for (const belt of sim.belts) {
      const cx = belt.x - 63.5;
      const cz = belt.y - 63.5;
      _sphere.center.set(cx, 0.3, cz);
      _sphere.radius = 1.2;
      if (!frustum.intersectsSphere(_sphere)) continue;
      const angle = -belt.dir * (Math.PI / 2);
      const c = Math.cos(angle);
      const s = Math.sin(angle);
      let sc = 1;
      const b = this.born.get(belt.id);
      if (b !== undefined) {
        const u = (time - b) / 0.22;
        if (u >= 1) this.born.delete(belt.id);
        else {
          const k = 1.70158;
          const x = u - 1;
          sc = Math.max(0.01, 1 + (k + 1) * x * x * x + k * x * x);
        }
      }
      const variant = this.variants[belt.shape === BeltShape.Straight ? 0 : belt.shape === BeltShape.CurveLeft ? 1 : 2];
      const arr = variant.slot();
      const o = variant.count++ * 16;
      // column-major: rotation about Y with uniform scale
      arr[o] = c * sc;
      arr[o + 1] = 0;
      arr[o + 2] = -s * sc;
      arr[o + 3] = 0;
      arr[o + 4] = 0;
      arr[o + 5] = sc;
      arr[o + 6] = 0;
      arr[o + 7] = 0;
      arr[o + 8] = s * sc;
      arr[o + 9] = 0;
      arr[o + 10] = c * sc;
      arr[o + 11] = 0;
      arr[o + 12] = cx;
      arr[o + 13] = 0;
      arr[o + 14] = cz;
      arr[o + 15] = 1;
      if (belt.items.length) this.drawItems(belt, cx, cz, c, s, angle, alpha);
    }

    for (const v of this.variants) v.end();
    for (const g of this.items) g?.end();
  }

  private drawItems(belt: Belt, cx: number, cz: number, c: number, s: number, base: number, alpha: number) {
    const shape = belt.shape;
    for (const it of belt.items) {
      const grp = this.items[it.item];
      if (!grp) continue;
      const p = it.prev + (it.pos - it.prev) * alpha;
      // local position (rotation 0: travel toward -z) and local yaw
      let lx: number;
      let lz: number;
      let yaw: number;
      if (shape === BeltShape.Straight) {
        lx = 0;
        lz = 0.5 - p;
        yaw = 0;
      } else {
        const sign = shape === BeltShape.CurveLeft ? -1 : 1;
        if (p <= 0) {
          // still on the straight approach before the bend
          lx = sign * (0.5 - p);
          lz = 0;
          yaw = (sign * Math.PI) / 2;
        } else {
          const a = (Math.PI / 2) * (1 - p);
          lx = 0.5 * sign - sign * 0.5 * Math.cos(a);
          lz = -0.5 + 0.5 * Math.sin(a);
          yaw = sign * (Math.PI / 2) * (1 - p);
        }
      }
      // rotate local into world
      const wx = cx + c * lx + s * lz;
      const wz = cz - s * lx + c * lz;
      const ang = base + yaw;
      const ic = Math.cos(ang);
      const is = Math.sin(ang);
      const arr = grp.slot();
      const o = grp.count++ * 16;
      arr[o] = ic;
      arr[o + 1] = 0;
      arr[o + 2] = -is;
      arr[o + 3] = 0;
      arr[o + 4] = 0;
      arr[o + 5] = 1;
      arr[o + 6] = 0;
      arr[o + 7] = 0;
      arr[o + 8] = is;
      arr[o + 9] = 0;
      arr[o + 10] = ic;
      arr[o + 11] = 0;
      arr[o + 12] = wx;
      arr[o + 13] = BELT_Y + 0.004;
      arr[o + 14] = wz;
      arr[o + 15] = 1;
    }
  }
}
