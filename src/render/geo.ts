import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { MatKey } from './materials';

// ---------------------------------------------------------------------------
// A small procedural modelling toolkit. Shapes are added in model space with
// optional transforms, converted to non-indexed geometry with world-scale
// UVs, and merged per material.
// ---------------------------------------------------------------------------

export type V3 = [number, number, number];

export interface ShapeOpts {
  /** Euler rotation in radians. */
  rx?: number;
  ry?: number;
  rz?: number;
  /** Keep the geometry's own UVs instead of world-scale projection. */
  keepUV?: boolean;
  /** UV scale for projection (repeats per unit). */
  uvScale?: number;
}

const tmpM = new THREE.Matrix4();
const tmpQ = new THREE.Quaternion();
const tmpE = new THREE.Euler();
const tmpS = new THREE.Vector3(1, 1, 1);
const tmpP = new THREE.Vector3();

function prepare(g: THREE.BufferGeometry): THREE.BufferGeometry {
  let out = g.index ? g.toNonIndexed() : g;
  if (out === g) out = g.clone();
  for (const name of Object.keys(out.attributes)) if (name !== 'position' && name !== 'normal' && name !== 'uv') out.deleteAttribute(name);
  if (!out.attributes.normal) out.computeVertexNormals();
  if (!out.attributes.uv) out.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(out.attributes.position.count * 2), 2));
  out.clearGroups();
  return out;
}

/** Project UVs from model-space position along the dominant normal axis. */
function projectUV(g: THREE.BufferGeometry, scale: number) {
  const pos = g.attributes.position;
  const nor = g.attributes.normal;
  const uv = g.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    const nx = Math.abs(nor.getX(i));
    const ny = Math.abs(nor.getY(i));
    const nz = Math.abs(nor.getZ(i));
    let u: number;
    let v: number;
    if (ny >= nx && ny >= nz) {
      u = pos.getX(i);
      v = pos.getZ(i);
    } else if (nx >= nz) {
      u = pos.getZ(i);
      v = pos.getY(i);
    } else {
      u = pos.getX(i);
      v = pos.getY(i);
    }
    uv.setXY(i, u * scale, v * scale);
  }
  uv.needsUpdate = true;
}

export class Builder {
  private groups = new Map<MatKey, THREE.BufferGeometry[]>();
  private stack: THREE.Matrix4[] = [new THREE.Matrix4()];

  /** Apply a transform to everything added until pop(). */
  push(x = 0, y = 0, z = 0, ry = 0, rx = 0, rz = 0, s = 1): this {
    tmpE.set(rx, ry, rz);
    tmpQ.setFromEuler(tmpE);
    tmpS.set(s, s, s);
    tmpP.set(x, y, z);
    const m = new THREE.Matrix4().compose(tmpP, tmpQ, tmpS);
    this.stack.push(this.top().clone().multiply(m));
    return this;
  }

  pop(): this {
    if (this.stack.length > 1) this.stack.pop();
    return this;
  }

  private top() {
    return this.stack[this.stack.length - 1];
  }

  add(mat: MatKey, geometry: THREE.BufferGeometry, x = 0, y = 0, z = 0, o: ShapeOpts = {}): this {
    const g = prepare(geometry);
    tmpE.set(o.rx ?? 0, o.ry ?? 0, o.rz ?? 0);
    tmpQ.setFromEuler(tmpE);
    tmpS.set(1, 1, 1);
    tmpP.set(x, y, z);
    tmpM.compose(tmpP, tmpQ, tmpS);
    g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(this.top(), tmpM));
    if (!o.keepUV) projectUV(g, o.uvScale ?? 1);
    let list = this.groups.get(mat);
    if (!list) this.groups.set(mat, (list = []));
    list.push(g);
    return this;
  }

  /** Box centred at (x, y, z). r > 0 gives bevelled edges. */
  box(mat: MatKey, w: number, h: number, d: number, x: number, y: number, z: number, o: ShapeOpts & { r?: number } = {}): this {
    const r = Math.min(o.r ?? 0.025, w / 2.2, h / 2.2, d / 2.2);
    const g = r > 0.004 ? new RoundedBoxGeometry(w, h, d, 2, r) : new THREE.BoxGeometry(w, h, d);
    return this.add(mat, g, x, y, z, o);
  }

  /** Box resting on y (bottom at y). */
  slab(mat: MatKey, w: number, h: number, d: number, x: number, y: number, z: number, o: ShapeOpts & { r?: number } = {}): this {
    return this.box(mat, w, h, d, x, y + h / 2, z, o);
  }

  /** Vertical cylinder with its base at y. */
  cyl(
    mat: MatKey,
    r: number,
    h: number,
    x: number,
    y: number,
    z: number,
    o: ShapeOpts & { r2?: number; segs?: number; open?: boolean; center?: boolean } = {},
  ): this {
    const g = new THREE.CylinderGeometry(o.r2 ?? r, r, h, o.segs ?? 20, 1, o.open ?? false);
    if (!o.center) g.translate(0, h / 2, 0);
    return this.add(mat, g, x, y, z, o);
  }

  /** Cylinder between two points. */
  rod(mat: MatKey, a: V3, b: V3, r: number, segs = 10): this {
    const va = new THREE.Vector3(...a);
    const vb = new THREE.Vector3(...b);
    const len = va.distanceTo(vb);
    const g = new THREE.CylinderGeometry(r, r, len, segs, 1, false);
    const dir = vb.clone().sub(va).normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    g.applyQuaternion(q);
    const mid = va.add(vb).multiplyScalar(0.5);
    return this.add(mat, g, mid.x, mid.y, mid.z);
  }

  /** Square-section beam between two points. */
  beam(mat: MatKey, a: V3, b: V3, s: number): this {
    const va = new THREE.Vector3(...a);
    const vb = new THREE.Vector3(...b);
    const len = va.distanceTo(vb);
    const g = new THREE.BoxGeometry(s, len, s);
    const dir = vb.clone().sub(va).normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    g.applyQuaternion(q);
    const mid = va.add(vb).multiplyScalar(0.5);
    return this.add(mat, g, mid.x, mid.y, mid.z);
  }

  sphere(mat: MatKey, r: number, x: number, y: number, z: number, o: ShapeOpts & { segs?: number; phiLength?: number; thetaLength?: number } = {}): this {
    const segs = o.segs ?? 20;
    const g = new THREE.SphereGeometry(r, segs, Math.max(6, Math.round(segs * 0.6)), 0, o.phiLength ?? Math.PI * 2, 0, o.thetaLength ?? Math.PI);
    return this.add(mat, g, x, y, z, o);
  }

  torus(mat: MatKey, R: number, r: number, x: number, y: number, z: number, o: ShapeOpts & { arc?: number; segs?: number; tubeSegs?: number } = {}): this {
    const g = new THREE.TorusGeometry(R, r, o.tubeSegs ?? 8, o.segs ?? 32, o.arc ?? Math.PI * 2);
    return this.add(mat, g, x, y, z, { rx: Math.PI / 2, ...o });
  }

  /** Lathe from [radius, y] pairs around the Y axis. */
  lathe(mat: MatKey, profile: [number, number][], x: number, y: number, z: number, o: ShapeOpts & { segs?: number } = {}): this {
    const pts = profile.map(([r, py]) => new THREE.Vector2(Math.max(0.0001, r), py));
    const g = new THREE.LatheGeometry(pts, o.segs ?? 24);
    return this.add(mat, g, x, y, z, o);
  }

  /** Tube through points, with rounded corners. */
  pipe(mat: MatKey, points: V3[], r: number, o: { segs?: number; radial?: number; bend?: number } = {}): this {
    const bend = o.bend ?? r * 2.5;
    const path = new THREE.CurvePath<THREE.Vector3>();
    const v = points.map((p) => new THREE.Vector3(...p));
    let prev = v[0].clone();
    for (let i = 1; i < v.length; i++) {
      const cur = v[i];
      if (i < v.length - 1) {
        const next = v[i + 1];
        const inDir = cur.clone().sub(v[i - 1]).normalize();
        const outDir = next.clone().sub(cur).normalize();
        const a = cur.clone().addScaledVector(inDir, -Math.min(bend, cur.distanceTo(v[i - 1]) / 2));
        const b = cur.clone().addScaledVector(outDir, Math.min(bend, cur.distanceTo(next) / 2));
        path.add(new THREE.LineCurve3(prev, a));
        path.add(new THREE.QuadraticBezierCurve3(a, cur.clone(), b));
        prev = b;
      } else path.add(new THREE.LineCurve3(prev, cur.clone()));
    }
    const g = new THREE.TubeGeometry(path, o.segs ?? Math.max(8, points.length * 8), r, o.radial ?? 10, false);
    return this.add(mat, g);
  }

  extrude(mat: MatKey, shape: THREE.Shape, depth: number, x: number, y: number, z: number, o: ShapeOpts & { bevel?: number } = {}): this {
    const b = o.bevel ?? 0;
    const g = new THREE.ExtrudeGeometry(shape, {
      depth,
      bevelEnabled: b > 0,
      bevelThickness: b,
      bevelSize: b,
      bevelSegments: 2,
      curveSegments: 12,
    });
    g.translate(0, 0, -depth / 2);
    return this.add(mat, g, x, y, z, o);
  }

  // -------------------------------------------------------------------------
  // Composite details
  // -------------------------------------------------------------------------

  /** Concrete foundation with steel edge trim. */
  plinth(w: number, d: number, h = 0.16): this {
    this.slab('concrete', w - 0.06, h, d - 0.06, 0, 0, 0, { r: 0.04 });
    this.slab('steel_dark', w - 0.02, 0.05, 0.05, 0, h - 0.05, -(d - 0.06) / 2);
    this.slab('steel_dark', w - 0.02, 0.05, 0.05, 0, h - 0.05, (d - 0.06) / 2);
    this.slab('steel_dark', 0.05, 0.05, d - 0.02, -(w - 0.06) / 2, h - 0.05, 0);
    this.slab('steel_dark', 0.05, 0.05, d - 0.02, (w - 0.06) / 2, h - 0.05, 0);
    return this;
  }

  ladder(x: number, y: number, z: number, h: number, ry = 0): this {
    this.push(x, y, z, ry);
    this.rod('steel', [-0.12, 0, 0], [-0.12, h, 0], 0.018, 6);
    this.rod('steel', [0.12, 0, 0], [0.12, h, 0], 0.018, 6);
    for (let k = 0.25; k < h; k += 0.25) this.rod('steel', [-0.12, k, 0], [0.12, k, 0], 0.012, 5);
    this.pop();
    return this;
  }

  /** Railing along a polyline at height y. */
  railing(points: [number, number][], y: number, h = 0.32, mat: MatKey = 'paint_yellow'): this {
    for (let i = 0; i < points.length - 1; i++) {
      const [ax, az] = points[i];
      const [bx, bz] = points[i + 1];
      this.rod(mat, [ax, y + h, az], [bx, y + h, bz], 0.016, 6);
      this.rod(mat, [ax, y + h * 0.5, az], [bx, y + h * 0.5, bz], 0.012, 5);
      const len = Math.hypot(bx - ax, bz - az);
      const n = Math.max(1, Math.round(len / 0.45));
      for (let k = 0; k <= n; k++) {
        const t = k / n;
        this.rod(mat, [ax + (bx - ax) * t, y, az + (bz - az) * t], [ax + (bx - ax) * t, y + h, az + (bz - az) * t], 0.014, 5);
      }
    }
    return this;
  }

  /** Ring of bolts on a circle in the XZ plane. */
  bolts(mat: MatKey, x: number, y: number, z: number, R: number, n: number, r = 0.02): this {
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2;
      this.cyl(mat, r, r * 1.2, x + Math.cos(a) * R, y, z + Math.sin(a) * R, { segs: 6 });
    }
    return this;
  }

  /** Louvred vent on a wall facing +z (before rotation). */
  vent(x: number, y: number, z: number, w: number, h: number, ry = 0, mat: MatKey = 'steel_dark'): this {
    this.push(x, y, z, ry);
    this.box(mat, w + 0.04, h + 0.04, 0.03, 0, 0, 0, { r: 0.01 });
    const n = Math.max(2, Math.round(h / 0.07));
    for (let k = 0; k < n; k++) this.box('gunmetal', w, 0.025, 0.05, 0, -h / 2 + (k + 0.5) * (h / n), 0.02, { rx: -0.6, r: 0 });
    this.pop();
    return this;
  }

  /** Output chute with an arrow, at the front edge of a footprint (rotation 0 faces -z). */
  outputChute(x: number, z: number, mat: MatKey = 'steel'): this {
    this.slab('steel_dark', 0.62, 0.34, 0.24, x, 0.08, z + 0.06, { r: 0.02 });
    this.slab(mat, 0.5, 0.06, 0.32, x, 0.42, z + 0.02, { r: 0.01 });
    this.slab('glow_amber', 0.18, 0.012, 0.06, x, 0.48, z - 0.06, { r: 0 });
    this.slab('glow_amber', 0.06, 0.012, 0.12, x - 0.07, 0.48, z, { r: 0, ry: 0.8 });
    this.slab('glow_amber', 0.06, 0.012, 0.12, x + 0.07, 0.48, z, { r: 0, ry: -0.8 });
    this.slab('rubber', 0.5, 0.2, 0.02, x, 0.2, z - 0.07, { r: 0 });
    return this;
  }

  isEmpty() {
    return this.groups.size === 0;
  }

  build(): Map<MatKey, THREE.BufferGeometry> {
    const out = new Map<MatKey, THREE.BufferGeometry>();
    for (const [mat, list] of this.groups) {
      const merged = mergeGeometries(list, false);
      if (merged) {
        merged.computeBoundingSphere();
        merged.computeBoundingBox();
        out.set(mat, merged);
      }
    }
    return out;
  }
}
