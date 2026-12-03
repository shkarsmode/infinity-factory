import * as THREE from 'three';
import { itemByKey } from '../../game/content/items';

// ---------------------------------------------------------------------------
// Procedural item models. Items ride on belts in their thousands and are drawn
// with one InstancedMesh per item kind and shading group, so every model is a
// few low-poly primitives with baked linear vertex colours.
//
// Item space: origin at the bottom centre, resting on the belt at y = 0,
// inside x, z in [-0.17, 0.17] and 0.06 to 0.26 tall. Belts carry items along
// -z, so elongated items lie along z. Budgets: raw resources at most 80
// triangles, everything else at most 180.
// ---------------------------------------------------------------------------

/**
 * Geometry for one item kind, split by how it is shaded. Every geometry has
 * position, normal and color (linear RGB) attributes. Origin at the bottom
 * centre, resting on the belt surface at y = 0. Shared and cached: do not
 * dispose or modify.
 */
export interface ItemGeo {
  /** Metallic parts (rendered with a metallic vertex-coloured material). */
  metal?: THREE.BufferGeometry;
  /** Non-metal parts: rock, concrete, plastic, circuit boards. */
  matte?: THREE.BufferGeometry;
  /** Emissive parts (unlit, colours above 1 bloom). */
  glow?: THREE.BufferGeometry;
}

type V3 = [number, number, number];
type RGB = [number, number, number];
type Group = keyof ItemGeo;
/** A vertex colour, or one computed from each vertex's final position and normal. */
type Paint = RGB | ((p: THREE.Vector3, n: THREE.Vector3) => RGB);
/** Group and paint for one face, or null to leave the face out. */
type Style = [Group, Paint] | null;
type Rand = () => number;
type Side = 'bottom' | 'top' | '-x' | '+x' | '-z' | '+z';

const GROUPS: Group[] = ['metal', 'matte', 'glow'];
const TAU = Math.PI * 2;
/** Half-width of the slot an item must fit in on the belt, and its maximum height. */
const HALF = 0.17;
const MAX_H = 0.26;

// --- colour and randomness ---------------------------------------------------

/** Linear RGB from an sRGB hex colour, scaled by k (glow values above 1 bloom). */
function rgb(hex: string, k = 1): RGB {
  const c = new THREE.Color(hex);
  return [c.r * k, c.g * k, c.b * k];
}
const WHITE: RGB = [1, 1, 1];
const mul = (c: RGB, k: number): RGB => [c[0] * k, c[1] * k, c[2] * k];
const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const lift = (c: RGB, t: number): RGB => mix(c, WHITE, t);

/** FNV-1a string hash, used to seed the per-model random streams. */
function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Deterministic PRNG (mulberry32) returning values in [0, 1). */
function rng(seed: number): Rand {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const range = (r: Rand, a: number, b: number) => a + (b - a) * r();

/** Shared material colours, linear. */
const C = {
  steel: rgb('#9ea4aa'),
  steelDark: rgb('#4a5058'),
  gunmetal: rgb('#2b3036'),
  chrome: rgb('#dfe4e8'),
  copper: rgb('#d0773d'),
  gold: rgb('#e3b341'),
  black: rgb('#1d1f22'),
};

// --- small vector helpers ----------------------------------------------------

const add3 = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub3 = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale3 = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const dot3 = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm3 = (a: V3): V3 => scale3(a, 1 / (Math.hypot(a[0], a[1], a[2]) || 1));

/** Translation, Euler rotation (in `order`) and scale as one matrix. */
function trs(x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, s: number | V3 = 1, order: THREE.EulerOrder = 'XYZ'): THREE.Matrix4 {
  const sc = typeof s === 'number' ? new THREE.Vector3(s, s, s) : new THREE.Vector3(s[0], s[1], s[2]);
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, order));
  return new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), q, sc);
}

/**
 * Regular n-gon (or ellipse) at height y. Point j sits at angle a with
 * (x, z) = (rx sin a, rz cos a): the winding every ring in this file uses, so
 * a fan over the ring faces up and a band from a lower ring to a higher one
 * faces outward.
 */
function ngon(n: number, rx: number, rz = rx, phase = 0, y = 0): V3[] {
  const out: V3[] = [];
  for (let j = 0; j < n; j++) {
    const a = phase + (j / n) * TAU;
    out.push([rx * Math.sin(a), y, rz * Math.cos(a)]);
  }
  return out;
}

/** Rectangle ring w (x) by d (z) at height y, same winding as ngon. */
function rect(w: number, d: number, y: number): V3[] {
  const x = w / 2;
  const z = d / 2;
  return [
    [x, y, z],
    [x, y, -z],
    [-x, y, -z],
    [-x, y, z],
  ];
}

/** Rectangle ring with its corners cut by c, same winding as ngon. */
function chamferRect(w: number, d: number, c: number, y: number): V3[] {
  const x = w / 2;
  const z = d / 2;
  return [
    [x - c, y, z],
    [x, y, z - c],
    [x, y, -z + c],
    [x - c, y, -z],
    [-x + c, y, -z],
    [-x, y, -z + c],
    [-x, y, z - c],
    [-x + c, y, z],
  ];
}

/** A ring collapsed onto its centroid: closes a grid with a fan. */
function hub(ring: V3[], dy = 0): V3[] {
  let x = 0;
  let y = 0;
  let z = 0;
  for (const p of ring) {
    x += p[0];
    y += p[1];
    z += p[2];
  }
  const n = ring.length;
  return ring.map((): V3 => [x / n, y / n + dy, z / n]);
}

// --- the modelling kit -------------------------------------------------------

interface Buf {
  p: number[];
  n: number[];
  c: number[];
}

const tv = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
const tn = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
const te1 = new THREE.Vector3();
const te2 = new THREE.Vector3();
const tfn = new THREE.Vector3();

/** Accumulates triangles per shading group under a transform stack. */
class Kit {
  private readonly bufs: Record<Group, Buf> = {
    metal: { p: [], n: [], c: [] },
    matte: { p: [], n: [], c: [] },
    glow: { p: [], n: [], c: [] },
  };
  private readonly mats: THREE.Matrix4[] = [new THREE.Matrix4()];
  private readonly nmats: THREE.Matrix3[] = [new THREE.Matrix3()];
  /** When set, vertices are clamped up to this height and faces lying on it are dropped. */
  floor: number | null = null;
  /** When set, vertices are clamped down to this height (flat tops). */
  ceil: number | null = null;

  push(m: THREE.Matrix4): this {
    const top = this.mats[this.mats.length - 1].clone().multiply(m);
    this.mats.push(top);
    this.nmats.push(new THREE.Matrix3().getNormalMatrix(top));
    return this;
  }

  pop(): this {
    if (this.mats.length > 1) {
      this.mats.pop();
      this.nmats.pop();
    }
    return this;
  }

  /** One triangle, counterclockwise seen from its front. Flat-shaded unless normals are given. */
  tri(g: Group, paint: Paint, a: V3, b: V3, c: V3, na?: V3, nb?: V3, nc?: V3): void {
    const m = this.mats[this.mats.length - 1];
    const src = [a, b, c];
    for (let i = 0; i < 3; i++) tv[i].set(src[i][0], src[i][1], src[i][2]).applyMatrix4(m);
    if (this.floor !== null) {
      let flat = 0;
      for (const v of tv)
        if (v.y <= this.floor + 1e-7) {
          v.y = this.floor;
          flat++;
        }
      if (flat === 3) return;
    }
    if (this.ceil !== null) for (const v of tv) v.y = Math.min(v.y, this.ceil);
    te1.subVectors(tv[1], tv[0]);
    te2.subVectors(tv[2], tv[0]);
    tfn.crossVectors(te1, te2);
    const len = tfn.length();
    if (len < 1e-9) return;
    tfn.divideScalar(len);
    const given = [na, nb, nc];
    const nm = this.nmats[this.nmats.length - 1];
    const out = this.bufs[g];
    for (let i = 0; i < 3; i++) {
      const gn = given[i];
      const n = tn[i];
      if (gn) n.set(gn[0], gn[1], gn[2]).applyMatrix3(nm);
      if (!gn || n.lengthSq() < 1e-12) n.copy(tfn);
      else n.normalize();
      const p = tv[i];
      const col = typeof paint === 'function' ? paint(p, n) : paint;
      out.p.push(p.x, p.y, p.z);
      out.n.push(n.x, n.y, n.z);
      out.c.push(col[0], col[1], col[2]);
    }
  }

  /** Planar convex polygon, fan-triangulated and turned to face away from `inside`. */
  facet(g: Group, paint: Paint, pts: V3[], inside: V3): void {
    let nx = 0;
    let ny = 0;
    let nz = 0;
    let c: V3 = [0, 0, 0];
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      const q = pts[(i + 1) % pts.length];
      nx += (p[1] - q[1]) * (p[2] + q[2]);
      ny += (p[2] - q[2]) * (p[0] + q[0]);
      nz += (p[0] - q[0]) * (p[1] + q[1]);
      c = add3(c, p);
    }
    const out = dot3(sub3(scale3(c, 1 / pts.length), inside), [nx, ny, nz]) >= 0;
    const o = out ? pts : [...pts].reverse();
    for (let i = 1; i < o.length - 1; i++) this.tri(g, paint, o[0], o[i], o[i + 1]);
  }

  /** Axis-aligned box from (x0, y0, z0) to (x1, y1, z1). The bottom is left out unless `omit` says otherwise. */
  box(g: Group, paint: Paint, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, omit: Side[] = ['bottom']): void {
    const c: V3 = [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2];
    const f = (s: Side, pts: V3[]) => {
      if (!omit.includes(s)) this.facet(g, paint, pts, c);
    };
    f('bottom', [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]]);
    f('top', [[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]]);
    f('-x', [[x0, y0, z0], [x0, y1, z0], [x0, y1, z1], [x0, y0, z1]]);
    f('+x', [[x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]]);
    f('-z', [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0]]);
    f('+z', [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]]);
  }

  /**
   * Quads between consecutive rows of points (closed rings unless wrap is
   * false). Rows must run so that (k, j) -> (k, j + 1) -> (k + 1, j + 1) is
   * counterclockwise seen from outside, as with ngon rings going up or in.
   * `around` smooths normals across columns; `crease` (radians) smooths them
   * across rows where neighbouring faces bend less than that.
   */
  grid(rows: V3[][], style: (k: number, j: number) => Style, o: { wrap?: boolean; around?: boolean; crease?: number } = {}): void {
    const wrap = o.wrap ?? true;
    const nr = rows.length;
    const nc = rows[0].length;
    const faces = wrap ? nc : nc - 1;
    const at = (k: number, j: number) => rows[k][j % nc];
    const fnorm: V3[][] = [];
    for (let k = 0; k < nr - 1; k++) {
      const row: V3[] = [];
      for (let j = 0; j < faces; j++) {
        const q = [at(k, j), at(k, j + 1), at(k + 1, j + 1), at(k + 1, j)];
        let n: V3 = [0, 0, 0];
        for (let i = 0; i < 4; i++) {
          const p = q[i];
          const r = q[(i + 1) % 4];
          n = add3(n, [(p[1] - r[1]) * (p[2] + r[2]), (p[2] - r[2]) * (p[0] + r[0]), (p[0] - r[0]) * (p[1] + r[1])]);
        }
        const l = Math.hypot(n[0], n[1], n[2]);
        row.push(l > 1e-12 ? scale3(n, 1 / l) : [0, 0, 0]);
      }
      fnorm.push(row);
    }
    const around = o.around ?? false;
    const crease = o.crease ?? 0;
    const smooth = around || crease > 0;
    const cosCrease = Math.cos(crease);
    const columns = (j: number, c: number): number[] => {
      if (!around) return [j];
      if (wrap) return [(c - 1 + faces) % faces, c % faces];
      return [c - 1, c].filter((x) => x >= 0 && x < faces);
    };
    const normalAt = (k: number, j: number, r: number, c: number): V3 | undefined => {
      if (!smooth) return undefined;
      const cols = columns(j, c);
      let s: V3 = [0, 0, 0];
      for (const jj of cols) s = add3(s, fnorm[k][jj]);
      if (crease > 0) {
        const kk = r === k ? k - 1 : k + 1;
        if (kk >= 0 && kk < nr - 1 && dot3(fnorm[kk][j], fnorm[k][j]) >= cosCrease) for (const jj of cols) s = add3(s, fnorm[kk][jj]);
      }
      const l = Math.hypot(s[0], s[1], s[2]);
      return l > 1e-9 ? scale3(s, 1 / l) : undefined;
    };
    for (let k = 0; k < nr - 1; k++)
      for (let j = 0; j < faces; j++) {
        const st = style(k, j);
        if (!st) continue;
        const idx: [number, number][] = [
          [k, j],
          [k, j + 1],
          [k + 1, j + 1],
          [k + 1, j],
        ];
        const P = idx.map(([r, c]) => at(r, c));
        const N = idx.map(([r, c]) => normalAt(k, j, r, c));
        this.tri(st[0], st[1], P[0], P[1], P[2], N[0], N[1], N[2]);
        this.tri(st[0], st[1], P[0], P[2], P[3], N[0], N[2], N[3]);
      }
  }

  /**
   * Surface of revolution around local +y from [radius, height] pairs listed
   * counterclockwise around the solid: out along the bottom, up the outside,
   * in across the top. Band k joins profile points k and k + 1.
   */
  lathe(profile: [number, number][], segs: number, style: (band: number, j: number) => Style, o: { flat?: boolean; crease?: number; phase?: number } = {}): void {
    const rows = profile.map(([r, h]) => ngon(segs, r, r, o.phase ?? 0, h));
    this.grid(rows, style, o.flat ? {} : { around: true, crease: o.crease ?? 0.7 });
  }

  /** Flat-shaded triangles of a rock mesh. Each face takes its style from `face`. */
  mesh(r: RockMesh, face: (i: number) => Style): void {
    r.f.forEach(([a, b, c], i) => {
      const st = face(i);
      if (st) this.tri(st[0], st[1], r.v[a], r.v[b], r.v[c]);
    });
  }

  private bounds(): THREE.Box3 {
    const b = new THREE.Box3();
    const v = new THREE.Vector3();
    for (const g of GROUPS) {
      const p = this.bufs[g].p;
      for (let i = 0; i < p.length; i += 3) b.expandByPoint(v.set(p[i], p[i + 1], p[i + 2]));
    }
    return b;
  }

  /**
   * Moves the model to rest on y = 0, centred on x and z, and scales it down
   * uniformly if it would overflow a half-width or height limit.
   */
  settle(half = Infinity, maxH = Infinity): void {
    const b = this.bounds();
    if (b.isEmpty()) return;
    const cx = (b.min.x + b.max.x) / 2;
    const cz = (b.min.z + b.max.z) / 2;
    const s = Math.min(1, (2 * half) / (b.max.x - b.min.x || 1), (2 * half) / (b.max.z - b.min.z || 1), maxH / (b.max.y - b.min.y || 1));
    for (const g of GROUPS) {
      const p = this.bufs[g].p;
      for (let i = 0; i < p.length; i += 3) {
        p[i] = (p[i] - cx) * s;
        p[i + 1] = (p[i + 1] - b.min.y) * s;
        p[i + 2] = (p[i + 2] - cz) * s;
      }
    }
  }

  geometry(g: Group, color: boolean): THREE.BufferGeometry | undefined {
    const b = this.bufs[g];
    if (b.p.length === 0) return undefined;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(b.p, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(b.n, 3));
    if (color) geo.setAttribute('color', new THREE.Float32BufferAttribute(b.c, 3));
    geo.computeBoundingBox();
    geo.computeBoundingSphere();
    return geo;
  }
}

// --- rocks ---------------------------------------------------------------------

interface RockMesh {
  v: V3[];
  f: [number, number, number][];
}

const ICO_T = (1 + Math.sqrt(5)) / 2;
const ICO_V: V3[] = (
  [
    [-1, ICO_T, 0],
    [1, ICO_T, 0],
    [-1, -ICO_T, 0],
    [1, -ICO_T, 0],
    [0, -1, ICO_T],
    [0, 1, ICO_T],
    [0, -1, -ICO_T],
    [0, 1, -ICO_T],
    [ICO_T, 0, -1],
    [ICO_T, 0, 1],
    [-ICO_T, 0, -1],
    [-ICO_T, 0, 1],
  ] as V3[]
).map(norm3);
const ICO_F: [number, number, number][] = [
  [0, 11, 5],
  [0, 5, 1],
  [0, 1, 7],
  [0, 7, 10],
  [0, 10, 11],
  [1, 5, 9],
  [5, 11, 4],
  [11, 10, 2],
  [10, 7, 6],
  [7, 1, 8],
  [3, 9, 4],
  [3, 4, 2],
  [3, 2, 6],
  [3, 6, 8],
  [3, 8, 9],
  [4, 9, 5],
  [2, 4, 11],
  [6, 2, 10],
  [8, 6, 7],
  [9, 8, 1],
];

/**
 * Unit rock: an icosahedron (20 faces, or 80 subdivided once) with jittered
 * radii, optionally sliced by a few random planes for chiselled facets.
 */
function rockMesh(rand: Rand, detail: 0 | 1, jitter: number, cuts = 0): RockMesh {
  let v = ICO_V.map((p): V3 => [p[0], p[1], p[2]]);
  let f = ICO_F;
  if (detail === 1) {
    const mids = new Map<string, number>();
    const mid = (a: number, b: number) => {
      const key = a < b ? `${a},${b}` : `${b},${a}`;
      let i = mids.get(key);
      if (i === undefined) {
        i = v.length;
        v.push(norm3(add3(v[a], v[b])));
        mids.set(key, i);
      }
      return i;
    };
    const nf: [number, number, number][] = [];
    for (const [a, b, c] of f) {
      const ab = mid(a, b);
      const bc = mid(b, c);
      const ca = mid(c, a);
      nf.push([a, ab, ca], [ab, b, bc], [ca, bc, c], [ab, bc, ca]);
    }
    f = nf;
  }
  v = v.map((p) => scale3(p, 1 + (rand() * 2 - 1) * jitter));
  for (let i = 0; i < cuts; i++) {
    const n = norm3([rand() * 2 - 1, rand() * 1.4 - 0.2, rand() * 2 - 1]);
    const d = range(rand, 0.62, 0.82);
    v = v.map((p) => {
      const s = dot3(p, n);
      return s > d ? sub3(p, scale3(n, s - d)) : p;
    });
  }
  return { v, f };
}

/** Weighted palette for rock faces; each pick varies the brightness a little. */
type Swatch = [weight: number, group: Group, color: RGB];
function swatches(rand: Rand, list: Swatch[]): () => Style {
  const total = list.reduce((s, w) => s + w[0], 0);
  return () => {
    let x = rand() * total;
    let pick = list[list.length - 1];
    for (const w of list) {
      x -= w[0];
      if (x <= 0) {
        pick = w;
        break;
      }
    }
    return [pick[1], mul(pick[2], range(rand, 0.88, 1.08))];
  };
}

interface ChunkSpec {
  /** Centre on the belt (x, z). */
  at: [number, number];
  /** Half extents before rotation. */
  size: V3;
  jitter?: number;
  /** Fraction of the height sunk below the belt and flattened. */
  sink?: number;
  /** Flat top at this height. */
  cap?: number;
}

/** A rough ore chunk resting on the belt, flat-shaded with a flattened base. */
function chunk(k: Kit, rand: Rand, s: ChunkSpec, face: () => Style): void {
  const r = rockMesh(rand, 0, s.jitter ?? 0.22);
  const sy = s.size[1];
  k.push(trs(s.at[0], sy * (1 - (s.sink ?? 0.3) * 2), s.at[1], range(rand, -0.35, 0.35), rand() * TAU, range(rand, -0.35, 0.35), s.size));
  const { floor, ceil } = k;
  k.floor = 0;
  k.ceil = s.cap ?? null;
  k.mesh(r, face);
  k.floor = floor;
  k.ceil = ceil;
  k.pop();
}

/**
 * Hexagonal crystal standing on local +y with a pointed tip, base sunk below
 * the floor. Band 0 is the prism, band 1 the tip.
 */
function crystal(k: Kit, m: THREE.Matrix4, rad: number, h: number, tip: number, style: (band: number, j: number) => Style, phase = 0): void {
  k.push(m);
  const floor = k.floor;
  k.floor = 0;
  k.lathe(
    [
      [rad, -0.06],
      [rad, h],
      [0, h + tip],
    ],
    6,
    style,
    { flat: true, phase },
  );
  k.floor = floor;
  k.pop();
}

/** Tilt of `tilt` radians leaning towards azimuth `yaw`, placed at (x, y, z). */
const lean = (x: number, y: number, z: number, tilt: number, yaw: number) => trs(x, y, z, tilt, yaw, 0, 1, 'YXZ');

// --- item builders -------------------------------------------------------------

type Builder = (k: Kit, c: RGB, rand: Rand) => void;

/** Trapezoid ingot along z with a chamfered top and a stamped recess. */
function ingot(k: Kit, c: RGB): void {
  const top = 0.074;
  const rows = [rect(0.15, 0.29, 0), rect(0.114, 0.254, 0.062), rect(0.096, 0.236, top), rect(0.056, 0.14, top), rect(0.056, 0.14, top - 0.006)];
  rows.push(hub(rows[4]));
  const bright = lift(c, 0.2);
  const dark = mul(c, 0.7);
  k.grid(rows, (band) => ['metal', band === 1 ? bright : band === 3 ? dark : band === 4 ? mul(c, 0.86) : c]);
}

/** Thin square plate 0.25 wide and t thick with a bevelled top, at height y. */
function plate(k: Kit, y: number, yaw: number, dx: number, dz: number, tone: RGB, edge: RGB, g: Group = 'metal', t = 0.03): void {
  k.push(trs(dx, y, dz, 0, yaw, 0));
  const rows = [rect(0.25, 0.25, 0), rect(0.25, 0.25, t * 0.7), rect(0.25 - t * 0.55, 0.25 - t * 0.55, t)];
  rows.push(hub(rows[2]));
  k.grid(rows, (band) => [g, band === 2 ? tone : edge]);
  k.pop();
}

/** Raised strip (a circuit trace) from (x0, z0) to (x1, z1), axis-aligned. */
function trace(k: Kit, paint: Paint, x0: number, z0: number, x1: number, z1: number, y: number, w = 0.004): void {
  const alongX = Math.abs(x1 - x0) > Math.abs(z1 - z0);
  k.box('metal', paint, Math.min(x0, x1) - w, y, Math.min(z0, z1) - w, Math.max(x0, x1) + w, y + 0.003, Math.max(z0, z1) + w, alongX ? ['bottom', '-x', '+x'] : ['bottom', '-z', '+z']);
}

const BUILDERS: Record<string, Builder> = {
  // Raw resources: one or a few rough chunks, crystals or a barrel.

  iron_ore(k, c, r) {
    const face = swatches(r, [
      [5, 'matte', c],
      [3, 'matte', rgb('#8a4434')],
      [2, 'matte', rgb('#c98063')],
      [1.6, 'metal', rgb('#5d5052')],
    ]);
    chunk(k, r, { at: [-0.022, 0.026], size: [0.1, 0.075, 0.09] }, face);
    chunk(k, r, { at: [0.078, -0.072], size: [0.058, 0.048, 0.054] }, face);
  },

  copper_ore(k, c, r) {
    const face = swatches(r, [
      [5, 'matte', c],
      [2, 'matte', rgb('#2a7f6c')],
      [2, 'matte', rgb('#78d6b9')],
      [2.6, 'matte', rgb('#4b4139')],
      [0.9, 'metal', C.copper],
    ]);
    chunk(k, r, { at: [0.016, -0.022], size: [0.1, 0.072, 0.1] }, face);
    chunk(k, r, { at: [-0.082, 0.078], size: [0.056, 0.046, 0.052] }, face);
  },

  stone(k, c, r) {
    const face = swatches(r, [
      [5, 'matte', c],
      [2.5, 'matte', rgb('#b6a684')],
      [2, 'matte', rgb('#ddd3b9')],
    ]);
    // A tabular block of sedimentary stone with a flat top, plus a chip.
    chunk(k, r, { at: [-0.01, 0.012], size: [0.13, 0.085, 0.118], jitter: 0.12, sink: 0.12, cap: 0.115 }, face);
    chunk(k, r, { at: [0.098, -0.1], size: [0.045, 0.036, 0.04], jitter: 0.16 }, face);
  },

  coal(k, c, r) {
    const face = swatches(r, [
      [5, 'matte', c],
      [3, 'matte', rgb('#27272b')],
      [2.6, 'metal', rgb('#5b5b63')],
    ]);
    chunk(k, r, { at: [-0.062, 0.048], size: [0.062, 0.056, 0.058], jitter: 0.3 }, face);
    chunk(k, r, { at: [0.066, 0.036], size: [0.058, 0.05, 0.062], jitter: 0.3 }, face);
    chunk(k, r, { at: [0.0, -0.066], size: [0.066, 0.06, 0.06], jitter: 0.3 }, face);
  },

  quartz(k, c, r) {
    const tones = [c, lift(c, 0.3), mul(c, 0.88)];
    const list: [number, number, number, number, number, number][] = [
      // x, z, radius, prism height, tip, tilt
      [0.0, 0.004, 0.042, 0.15, 0.06, 0.08],
      [0.054, 0.04, 0.033, 0.095, 0.046, 0.4],
      [-0.06, 0.028, 0.03, 0.08, 0.04, 0.44],
      [0.006, -0.064, 0.031, 0.07, 0.042, 0.48],
    ];
    for (const [x, z, rad, h, tip, tilt] of list) {
      const yaw = x === 0 ? r() * TAU : Math.atan2(x, z);
      const tone = tones[Math.floor(r() * tones.length)];
      crystal(k, lean(x, 0, z, tilt, yaw), rad, h, tip, (band, j) => ['matte', band === 1 ? lift(tone, 0.35) : j % 2 ? tone : mul(tone, 0.93)], r() * TAU);
    }
  },

  crude(k, c) {
    // An upright steel drum with a red band, a red rim round the lid (so it
    // reads from above too) and a bung.
    const red = rgb('#b02a1f');
    k.lathe(
      [
        [0.094, 0],
        [0.094, 0.072],
        [0.094, 0.128],
        [0.094, 0.2],
        [0.08, 0.2],
        [0, 0.2],
      ],
      8,
      (b) => ['matte', b === 1 || b === 3 ? red : b === 4 ? lift(c, 0.05) : c],
      { crease: 0.6, phase: Math.PI / 8 },
    );
    k.facet('metal', C.steel, [[0.026, 0.203, -0.014], [0.054, 0.203, -0.014], [0.054, 0.203, 0.014], [0.026, 0.203, 0.014]], [0.04, 0, 0]);
  },

  lumenite(k, c) {
    // A double-terminated crystal lying along z; its top facets show the
    // glowing core, with two shards growing from its flanks.
    const body = c;
    const deep = mul(c, 0.5);
    const core = mul(c, 1.8);
    k.push(trs(0, 0.0624, 0, Math.PI / 2, 0.12, 0, 1, 'YXZ'));
    k.lathe(
      [
        [0, -0.15],
        [0.072, -0.09],
        [0.072, 0.09],
        [0, 0.15],
      ],
      6,
      (b, j) => (j === 2 && b === 1 ? ['glow', core] : ['matte', j === 1 || j === 3 || j === 2 ? body : deep]),
      { flat: true, phase: Math.PI / 6 },
    );
    k.pop();
    const shard: (band: number, j: number) => Style = (band, j) => (band === 1 ? ['glow', core] : ['matte', j % 2 ? body : deep]);
    crystal(k, lean(0.05, 0.035, 0.03, 0.85, 1.1), 0.03, 0.055, 0.04, shard);
    crystal(k, lean(-0.046, 0.035, -0.045, 0.8, -2.2), 0.026, 0.045, 0.035, shard);
  },

  // Tier 0 products.

  iron_ingot(k, c) {
    ingot(k, c);
  },

  copper_ingot(k, c) {
    ingot(k, c);
  },

  concrete(k, c) {
    // A cast block with two cores, lying along z.
    const H = 0.12;
    const W = 0.11;
    const D = 0.15;
    const ch = 0.01;
    const top = lift(c, 0.05);
    const wall = mul(c, 0.6);
    k.grid([rect(2 * W, 2 * D, 0), rect(2 * W, 2 * D, H - ch), rect(2 * (W - ch), 2 * (D - ch), H)], (band) => ['matte', band === 0 ? mul(c, 0.94) : lift(c, 0.12)]);
    const w = W - ch;
    const d = D - ch;
    const xi = 0.056;
    const z0 = 0.026;
    const z1 = 0.118;
    const fy = 0.035;
    const flat = (xa: number, za: number, xb: number, zb: number) =>
      k.facet('matte', top, [[xa, H, za], [xb, H, za], [xb, H, zb], [xa, H, zb]], [(xa + xb) / 2, 0, (za + zb) / 2]);
    flat(-w, -d, -xi, d);
    flat(xi, -d, w, d);
    flat(-xi, -d, xi, -z1);
    flat(-xi, -z0, xi, z0);
    flat(-xi, z1, xi, d);
    for (const [za, zb] of [
      [-z1, -z0],
      [z0, z1],
    ]) {
      const zm = (za + zb) / 2;
      const ym = (fy + H) / 2;
      k.facet('matte', wall, [[-xi, fy, za], [-xi, H, za], [-xi, H, zb], [-xi, fy, zb]], [-1, ym, zm]);
      k.facet('matte', wall, [[xi, fy, za], [xi, H, za], [xi, H, zb], [xi, fy, zb]], [1, ym, zm]);
      k.facet('matte', mul(wall, 0.9), [[-xi, fy, za], [xi, fy, za], [xi, H, za], [-xi, H, za]], [0, ym, -1]);
      k.facet('matte', mul(wall, 0.9), [[-xi, fy, zb], [xi, fy, zb], [xi, H, zb], [-xi, H, zb]], [0, ym, 1]);
      k.facet('matte', mul(c, 0.42), [[-xi, fy, za], [xi, fy, za], [xi, fy, zb], [-xi, fy, zb]], [0, -1, zm]);
    }
  },

  iron_plate(k, c) {
    // Two rolled sheets, the top one slightly turned.
    plate(k, 0, -0.1, 0.004, 0.006, mul(c, 0.82), mul(c, 0.7));
    plate(k, 0.03, 0.06, -0.003, -0.004, c, lift(c, 0.22));
  },

  iron_gear(k, c) {
    const n = 8;
    const R0 = 0.118;
    const R1 = 0.158;
    const H = 0.046;
    const pitch = TAU / n;
    const wb = pitch * 0.26;
    const wt = pitch * 0.15;
    const pol = (rr: number, a: number, y: number): V3 => [rr * Math.sin(a), y, rr * Math.cos(a)];
    const ring = (y: number) => {
      const pts: V3[] = [];
      for (let i = 0; i < n; i++) pts.push(pol(R0, i * pitch - wb, y), pol(R0, i * pitch + wb, y));
      return pts;
    };
    // Root disc: side walls only between the teeth, flat top.
    const hi = ring(H);
    k.grid([ring(0), hi, hub(hi)], (band, j) => (band === 0 && j % 2 === 0 ? null : ['metal', c]));
    const tipC = lift(c, 0.15);
    for (let i = 0; i < n; i++) {
      const a = i * pitch;
      const inside = pol((R0 + R1) / 2, a, H / 2);
      const b0 = pol(R0, a - wb, 0);
      const b1 = pol(R0, a + wb, 0);
      const t0 = pol(R1, a - wt, 0);
      const t1 = pol(R1, a + wt, 0);
      const up = (p: V3): V3 => [p[0], H, p[2]];
      k.facet('metal', c, [up(b0), up(b1), up(t1), up(t0)], inside);
      k.facet('metal', c, [b0, t0, up(t0), up(b0)], inside);
      k.facet('metal', c, [b1, t1, up(t1), up(b1)], inside);
      k.facet('metal', tipC, [t0, t1, up(t1), up(t0)], inside);
    }
    // Raised hub with an axle bore.
    const hubC = lift(c, 0.18);
    const bore = rgb('#25282c');
    k.lathe(
      [
        [0.052, H - 0.004],
        [0.052, 0.072],
        [0.024, 0.072],
        [0.024, 0.052],
        [0, 0.052],
      ],
      8,
      (band) => ['metal', band >= 2 ? bore : hubC],
      { crease: 0.5 },
    );
  },

  copper_wire(k, c) {
    // A spool on its side, axis along z: dark flanges, copper windings.
    const flange = rgb('#3a3f47');
    k.push(trs(0, 0.1, 0, Math.PI / 2, 0, 0));
    k.lathe(
      [
        [0, -0.13],
        [0.1, -0.13],
        [0.1, -0.11],
        [0.074, -0.11],
        [0.081, -0.04],
        [0.081, 0.04],
        [0.074, 0.11],
        [0.1, 0.11],
        [0.1, 0.13],
        [0, 0.13],
      ],
      10,
      (b) => (b >= 3 && b <= 5 ? ['metal', b === 4 ? mul(c, 0.8) : lift(c, 0.1)] : ['matte', b === 0 || b === 8 ? mul(flange, 0.8) : flange]),
      { crease: 0.5, phase: Math.PI / 10 },
    );
    k.pop();
  },

  // Tier 1.

  steel(k, c) {
    // A polished billet with chamfered edges and a painted mill stripe.
    const s = 0.112;
    const oct = (f: number, h: number) => chamferRect(s * f, s * f, 0.024 * f, h);
    const rows = [oct(0.78, -0.155), oct(1, -0.14), oct(1, -0.112), oct(1, -0.088), oct(1, 0.14), oct(0.78, 0.155)];
    rows.unshift(hub(rows[0]));
    rows.push(hub(rows[rows.length - 1]));
    const polish = lift(c, 0.14);
    const stripe = rgb('#e0a526');
    k.push(trs(0, s / 2, 0, Math.PI / 2, 0, 0));
    k.grid(rows, (band, j) => (band === 3 ? ['matte', stripe] : ['metal', j % 2 === 0 || band === 0 || band === 6 ? polish : c]));
    k.pop();
  },

  steel_beam(k, c) {
    // Structural I-beam along z.
    const L = 0.168;
    const fw = 0.06;
    const ft = 0.02;
    const wt = 0.013;
    const H = 0.13;
    const top = lift(c, 0.05);
    const cut = lift(c, 0.2);
    const paint: Paint = (_p, n) => (Math.abs(n.z) > 0.9 ? cut : n.y > 0.9 ? top : c);
    k.box('metal', paint, -fw, 0, -L, fw, ft, L);
    k.box('metal', paint, -wt, ft, -L, wt, H - ft, L, ['bottom', 'top']);
    k.box('metal', paint, -fw, H - ft, -L, fw, H, L, []);
  },

  circuit(k, c) {
    const T = 0.02;
    const edge = rgb('#a3ad6c');
    k.box('matte', (_p, n) => (n.y > 0.5 ? c : edge), -0.11, 0, -0.15, 0.11, T, 0.15);
    // Chips.
    k.box('matte', C.black, -0.088, T, -0.012, 0.0, T + 0.022, 0.076);
    k.box('matte', C.black, 0.03, T, -0.108, 0.09, T + 0.016, -0.06);
    k.box('matte', C.black, 0.034, T, 0.034, 0.086, T + 0.016, 0.098);
    // Electrolytic capacitor.
    k.push(trs(-0.062, T, -0.088));
    k.lathe(
      [
        [0.019, 0],
        [0.019, 0.04],
        [0, 0.04],
      ],
      8,
      (b) => (b === 0 ? ['matte', rgb('#2f4f8f')] : ['metal', C.steel]),
      { crease: 0.5 },
    );
    k.pop();
    // Gold traces and edge-connector pads.
    const g = C.gold;
    trace(k, g, 0.0, 0.06, 0.034, 0.06, T);
    trace(k, g, 0.0, 0.012, 0.06, 0.012, T);
    trace(k, g, 0.06, 0.012, 0.06, -0.06, T);
    trace(k, g, -0.03, -0.012, -0.03, -0.124, T);
    trace(k, g, -0.01, -0.012, -0.01, -0.124, T);
    trace(k, g, 0.078, -0.06, 0.078, 0.034, T);
    trace(k, g, 0.045, -0.108, 0.045, -0.124, T);
    for (let i = 0; i < 5; i++) {
      const x = -0.072 + i * 0.036;
      const y = T + 0.0015;
      k.facet('metal', g, [[x - 0.012, y, -0.147], [x + 0.012, y, -0.147], [x + 0.012, y, -0.126], [x - 0.012, y, -0.126]], [x, 0, -0.136]);
    }
  },

  frame(k, c) {
    // A square concrete frame cast around a steel lattice, welded corner plates on top.
    const S = 0.15;
    const b = 0.044;
    const H = 0.058;
    const conc: Paint = (_p, n) => (n.y > 0.5 ? lift(c, 0.06) : mul(c, 0.86));
    k.box('matte', conc, -S, 0, -S, -S + b, H, S);
    k.box('matte', conc, S - b, 0, -S, S, H, S);
    k.box('matte', conc, -S + b, 0, -S, S - b, H, -S + b, ['bottom', '-x', '+x']);
    k.box('matte', conc, -S + b, 0, S - b, S - b, H, S, ['bottom', '-x', '+x']);
    const steel = rgb('#6f7d8c');
    const plateC = lift(steel, 0.18);
    for (const a of [Math.PI / 4, -Math.PI / 4]) {
      k.push(trs(0, 0, 0, 0, a, 0));
      k.box('metal', steel, -0.012, 0, -0.175, 0.012, 0.03, 0.175, ['bottom', '-z', '+z']);
      k.pop();
    }
    k.push(trs(0, 0, 0, 0, Math.PI / 4, 0));
    k.box('metal', plateC, -0.03, 0.03, -0.03, 0.03, 0.038, 0.03);
    k.pop();
    for (const [sx, sz] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ]) {
      const x = sx * (S - 0.03);
      const z = sz * (S - 0.03);
      k.box('metal', plateC, x - 0.027, H, z - 0.027, x + 0.027, H + 0.007, z + 0.027);
    }
  },

  // Tier 2.

  glass(k, c) {
    // Three stacked panes with bright edges and streaks of reflected sky.
    const edge = rgb('#5fb0c4');
    plate(k, 0, 0.07, 0.006, -0.004, mul(c, 0.84), mul(edge, 0.84), 'matte', 0.02);
    plate(k, 0.02, -0.05, -0.005, 0.005, mul(c, 0.92), mul(edge, 0.92), 'matte', 0.02);
    plate(k, 0.04, 0, 0, 0, c, edge, 'matte', 0.02);
    const shine = rgb('#f4fbff');
    const y = 0.0615;
    const streak = (cx: number, cz: number, len: number, w: number) => {
      const P = (a: number, b: number): V3 => [cx + (a + b) * Math.SQRT1_2, y, cz + (b - a) * Math.SQRT1_2];
      k.facet('matte', shine, [P(-len, -w), P(len, -w), P(len, w), P(-len, w)], [cx, 0, cz]);
    };
    streak(-0.025, -0.02, 0.085, 0.011);
    streak(0.042, 0.037, 0.045, 0.006);
  },

  silicon(k, c) {
    // A short stack of polished wafers, each with its alignment flat; the top
    // one shows an iridescent sheen and a grid of dies.
    const R = 0.145;
    const flatR = 0.128;
    const T = 0.02;
    const reach = Math.acos(flatR / R);
    const ring = (y: number): V3[] =>
      ngon(16, R, R, 0, y).map((p) => {
        const a = Math.atan2(p[0], p[2]);
        const r = Math.abs(a) < reach ? Math.min(R, flatR / Math.cos(a)) : R;
        return [Math.sin(a) * r, y, Math.cos(a) * r];
      });
    const side = rgb('#3d4170');
    const sheen = [lift(c, 0.15), rgb('#6fb4e2'), rgb('#b083e6')];
    const irid: Paint = (p) => {
      const rr = Math.hypot(p.x, p.z);
      if (rr < 0.02) return lift(c, 0.1);
      const t = ((Math.atan2(p.x, p.z) / TAU + 1) * 3) % 3;
      const i = Math.floor(t);
      return mix(sheen[i], sheen[(i + 1) % 3], t - i);
    };
    const wafer = (y: number, yaw: number, dx: number, dz: number, top: boolean) => {
      k.push(trs(dx, y, dz, 0, yaw, 0));
      const hi = ring(T);
      k.grid([ring(0), hi, hub(hi)], (band) => ['metal', band === 0 ? side : top ? irid : mul(c, 0.8)], { around: true });
      if (top) {
        const lines = rgb('#2c2f5a');
        const yl = T + 0.0015;
        for (const off of [-0.06, 0, 0.06]) {
          const l = Math.sqrt(R * R - off * off) - 0.014;
          const lz = Math.min(l, flatR - 0.014);
          k.facet('metal', lines, [[-l, yl, off - 0.002], [l, yl, off - 0.002], [l, yl, off + 0.002], [-l, yl, off + 0.002]], [0, 0, off]);
          k.facet('metal', lines, [[off - 0.002, yl, -l], [off + 0.002, yl, -l], [off + 0.002, yl, lz], [off - 0.002, yl, lz]], [off, 0, 0]);
        }
      }
      k.pop();
    };
    wafer(0, 0.9, 0.004, 0.003, false);
    wafer(T, -0.7, -0.004, -0.002, false);
    wafer(2 * T, 0.25, 0, 0, true);
  },

  motor(k, c) {
    // Painted, ribbed housing along z on a mounting foot: steel front bell
    // and shaft, exposed copper windings and a fan cover at the back, a
    // terminal box on top.
    const R = 0.083;
    const cy = 0.106;
    const cz = 0.012;
    k.box('metal', C.steelDark, -0.075, 0, -0.065, 0.075, 0.022, 0.085);
    k.push(trs(0, cy, cz, Math.PI / 2, 0, 0));
    k.lathe(
      [
        [0, -0.112],
        [0.056, -0.112],
        [R, -0.092],
        [R, 0.046],
        [0.079, 0.074],
        [0.066, 0.092],
        [0, 0.092],
      ],
      10,
      (b) => (b <= 1 ? ['metal', C.steel] : b === 2 ? ['matte', c] : b === 3 ? ['metal', C.copper] : ['metal', C.steelDark]),
      { crease: 0.5, phase: Math.PI / 10 },
    );
    k.lathe(
      [
        [0, -0.155],
        [0.016, -0.155],
        [0.016, -0.108],
      ],
      6,
      () => ['metal', C.chrome],
      { crease: 0.5 },
    );
    k.pop();
    // Cooling ribs along the housing flanks.
    for (const a of [-1.25, -0.62, 0.62, 1.25]) {
      k.push(trs(0, cy, cz, 0, 0, a));
      k.box('matte', mul(c, 0.86), -0.006, R - 0.006, -0.088, 0.006, R + 0.011, 0.044);
      k.pop();
    }
    k.box('matte', mul(c, 0.72), -0.03, 0.17, -0.03, 0.03, 0.212, 0.034);
  },

  plastic(k, c) {
    // A puffy sack of polymer pellets with crimped ends and a printed band.
    const W = 0.118;
    const Hh = 0.11;
    const shape: [number, number][] = [
      [-0.72, 0],
      [0.72, 0],
      [1, 0.36],
      [0.86, 0.8],
      [0.46, 1],
      [-0.46, 1],
      [-0.86, 0.8],
      [-1, 0.36],
    ];
    const ring = (z: number, s: number): V3[] => shape.map(([x, y]): V3 => [x * W * (0.8 + 0.2 * s), y * Hh * s, z]);
    const rows = (
      [
        [-0.15, 0.14],
        [-0.126, 0.78],
        [-0.04, 1],
        [0.04, 1],
        [0.126, 0.78],
        [0.15, 0.14],
      ] as [number, number][]
    ).map(([z, s]) => ring(z, s));
    rows.unshift(hub(rows[0]));
    rows.push(hub(rows[rows.length - 1]));
    const label = rgb('#3c6fc2');
    const seam = mul(c, 0.84);
    k.grid(rows, (band) => ['matte', band === 3 ? label : band <= 1 || band >= 5 ? seam : c], { around: true, crease: 1.1 });
  },

  // Tier 3.

  processor(k, c) {
    // A square package: substrate, gold contacts, steel heat spreader and a
    // glowing core.
    const sub = [rect(0.24, 0.24, 0), rect(0.24, 0.24, 0.02), rect(0.228, 0.228, 0.026)];
    sub.push(hub(sub[2]));
    k.grid(sub, (band) => ['matte', band === 0 ? mul(c, 0.7) : c]);
    for (let side = 0; side < 4; side++) {
      const ca = Math.cos((side * Math.PI) / 2);
      const sa = Math.sin((side * Math.PI) / 2);
      for (let i = 0; i < 5; i++) {
        const t = -0.08 + i * 0.04;
        const P = (u: number, v: number): V3 => {
          const x = t + u;
          const z = 0.1 + v;
          return [x * ca + z * sa, 0.0275, -x * sa + z * ca];
        };
        k.facet('metal', C.gold, [P(-0.011, -0.008), P(0.011, -0.008), P(0.011, 0.008), P(-0.011, 0.008)], [0, -1, 0]);
      }
    }
    const ihs = [rect(0.15, 0.15, 0.026), rect(0.15, 0.15, 0.046), rect(0.136, 0.136, 0.052)];
    ihs.push(hub(ihs[2]));
    k.grid(ihs, (band) => ['metal', band === 1 ? C.chrome : C.steel]);
    const core = [rect(0.07, 0.07, 0.052), rect(0.05, 0.05, 0.064)];
    core.push(hub(core[1]));
    k.grid(core, () => ['glow', mul(c, 3)]);
  },

  lumen_cell(k, c) {
    // A capsule along z: steel caps, glass glowing faintly, a bright band.
    k.push(trs(0, 0.066, 0, Math.PI / 2, 0, 0));
    k.lathe(
      [
        [0, -0.15],
        [0.05, -0.145],
        [0.066, -0.118],
        [0.054, -0.11],
        [0.054, -0.028],
        [0.054, 0.028],
        [0.054, 0.11],
        [0.066, 0.118],
        [0.05, 0.145],
        [0, 0.15],
      ],
      10,
      (b) => (b === 4 ? ['glow', mul(c, 2.6)] : b === 3 || b === 5 ? ['glow', mul(c, 0.7)] : ['metal', b === 2 || b === 6 ? C.steelDark : C.steel]),
      { crease: 1.0 },
    );
    k.pop();
  },

  // Tier 4.

  quantum_core(k, c) {
    // A violet orb hovering in a steel cage on an octagonal base.
    k.lathe(
      [
        [0.16, 0],
        [0.16, 0.028],
        [0.138, 0.042],
        [0, 0.042],
      ],
      8,
      (b) => ['metal', b === 1 ? C.steel : C.steelDark],
      { flat: true, phase: Math.PI / 8 },
    );
    const R = 0.07;
    const cy = 0.056 + R;
    const prof: [number, number][] = [];
    for (let i = 0; i <= 5; i++) {
      const ph = (i / 5) * Math.PI;
      prof.push([R * Math.sin(ph), cy - R * Math.cos(ph)]);
    }
    const orb: Paint = (p) => mul(c, 1.3 + 1.5 * THREE.MathUtils.clamp((p.y - cy + R) / (2 * R), 0, 1));
    k.lathe(prof, 8, () => ['glow', orb], { crease: 1.2 });
    const q = 0.092;
    const w = 0.01;
    const top = 0.214;
    const bar = top - 0.02;
    for (const [sx, sz] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ])
      k.box('metal', C.steel, sx * q - w, 0.042, sz * q - w, sx * q + w, bar, sz * q + w, ['bottom', 'top']);
    k.box('metal', C.steel, -q - w, bar, -q - w, q + w, top, -q + w);
    k.box('metal', C.steel, -q - w, bar, q - w, q + w, top, q + w);
    k.box('metal', C.steel, -q - w, bar, -q + w, -q + w, top, q - w, ['bottom', '-z', '+z']);
    k.box('metal', C.steel, q - w, bar, -q + w, q + w, top, q - w, ['bottom', '-z', '+z']);
  },

  infinity_module(k, c) {
    // A golden infinity loop on a dark brass plate, a glowing gem in each
    // loop and one where the loop crosses itself.
    const plateRows = [chamferRect(0.21, 0.33, 0.05, 0), chamferRect(0.21, 0.33, 0.05, 0.02), chamferRect(0.196, 0.316, 0.046, 0.028)];
    plateRows.push(hub(plateRows[2]));
    const brass = rgb('#a8874a');
    k.grid(plateRows, (band) => ['metal', band === 1 ? brass : rgb('#4a3c26')]);
    const N = 20;
    const A = 0.122;
    const B = 0.07;
    const hw = 0.018;
    const y0 = 0.028;
    const topY = (t: number) => y0 + 0.046 + 0.007 * Math.sin(t);
    const centre = (t: number): V3 => [B * Math.sin(2 * t), 0, A * Math.cos(t)];
    const edges = (t: number): [V3, V3] => {
      const p = centre(t);
      const d = sub3(centre(t + 1e-3), centre(t - 1e-3));
      const s = norm3([-d[2], 0, d[0]]);
      return [add3(p, scale3(s, hw)), sub3(p, scale3(s, hw))];
    };
    const side = mul(c, 0.78);
    for (let i = 0; i < N; i++) {
      const ta = (i / N) * TAU;
      const tb = ((i + 1) / N) * TAU;
      const [la, ra] = edges(ta);
      const [lb, rb] = edges(tb);
      const ya = topY(ta);
      const yb = topY(tb);
      const at = (p: V3, y: number): V3 => [p[0], y, p[2]];
      const mid = scale3(add3(centre(ta), centre(tb)), 0.5);
      const inner: V3 = [mid[0], (y0 + Math.min(ya, yb)) / 2, mid[2]];
      k.facet('metal', c, [at(la, ya), at(ra, ya), at(rb, yb), at(lb, yb)], [mid[0], y0, mid[2]]);
      k.facet('metal', side, [at(la, y0), at(lb, y0), at(lb, yb), at(la, ya)], inner);
      k.facet('metal', side, [at(ra, y0), at(rb, y0), at(rb, yb), at(ra, ya)], inner);
    }
    const warm = rgb('#ffd27a', 3);
    const gem = (x: number, z: number, s: number, h: number, y: number) => {
      const apex: V3 = [x, y + h, z];
      const b: V3[] = [
        [x + s, y, z],
        [x, y, z - s],
        [x - s, y, z],
        [x, y, z + s],
      ];
      for (let i = 0; i < 4; i++) k.facet('glow', warm, [b[i], b[(i + 1) % 4], apex], [x, y, z]);
    };
    gem(0, 0.072, 0.024, 0.04, y0);
    gem(0, -0.072, 0.024, 0.04, y0);
    gem(0, 0, 0.015, 0.026, topY(Math.PI / 2));
  },
};

/** Stand-in for an unknown key: a plain chamfered crate in the item's colour. */
function crate(k: Kit, c: RGB): void {
  const rows = [chamferRect(0.2, 0.2, 0.02, 0), chamferRect(0.2, 0.2, 0.02, 0.12), chamferRect(0.18, 0.18, 0.018, 0.13)];
  rows.push(hub(rows[2]));
  k.grid(rows, (band) => ['matte', band === 1 ? lift(c, 0.15) : c]);
}

const itemCache = new Map<string, ItemGeo>();

/** Belt model of an item, by item key. Built once per key and cached. */
export function itemGeometry(key: string): ItemGeo {
  let geo = itemCache.get(key);
  if (!geo) {
    const k = new Kit();
    const c = rgb(itemByKey(key)?.color ?? '#8a8f96');
    const build = BUILDERS[key];
    if (build) build(k, c, rng(hash(key)));
    else crate(k, c);
    k.settle(HALF, MAX_H);
    geo = {};
    for (const g of GROUPS) {
      const part = k.geometry(g, true);
      if (part) geo[g] = part;
    }
    itemCache.set(key, geo);
  }
  return geo;
}

// --- ore deposit decoration ----------------------------------------------------

/** Boulder about 0.35 wide and 0.2 tall; odd variants get a smaller rock beside it. */
function rockDeposit(k: Kit, rand: Rand, variant: number): void {
  const style = (): Style => ['matte', WHITE];
  const big = rockMesh(rand, 1, 0.12, 2 + (variant % 2));
  const sx = 0.17 * range(rand, 0.92, 1.05);
  const sy = 0.118 * range(rand, 0.92, 1.06);
  const sz = 0.15 * range(rand, 0.92, 1.1);
  k.floor = 0;
  k.push(trs(0, sy * 0.66, 0, range(rand, -0.18, 0.18), rand() * TAU, range(rand, -0.18, 0.18), [sx, sy, sz]));
  k.mesh(big, style);
  k.pop();
  if (variant % 2 === 1) {
    const a = rand() * TAU;
    const small = rockMesh(rand, 0, 0.2);
    k.push(trs(Math.sin(a) * 0.17, 0.03, Math.cos(a) * 0.17, rand(), rand() * TAU, rand(), [0.07, 0.055, 0.06]));
    k.mesh(small, style);
    k.pop();
  }
  k.floor = null;
}

/** Cluster of 3 to 5 hexagonal crystals around a tall one about 0.4 high, on a little host rock. */
function crystalDeposit(k: Kit, rand: Rand, variant: number): void {
  const style = (): Style => ['matte', WHITE];
  const count = [4, 3, 5, 4][variant];
  const host = rockMesh(rand, 0, 0.18);
  k.floor = 0;
  k.push(trs(0, 0.0, 0, 0, rand() * TAU, 0, [0.12, 0.07, 0.11]));
  k.mesh(host, style);
  k.pop();
  k.floor = null;
  const spin = rand() * TAU;
  for (let i = 0; i < count; i++) {
    const main = i === 0;
    const ang = spin + (i / count) * TAU + range(rand, -0.35, 0.35);
    const dist = main ? range(rand, 0, 0.02) : range(rand, 0.05, 0.085);
    const h = main ? range(rand, 0.27, 0.3) : range(rand, 0.1, 0.2);
    const rad = main ? 0.052 : range(rand, 0.028, 0.042);
    const tip = main ? 0.1 : h * 0.38;
    const tilt = main ? range(rand, 0, 0.12) : range(rand, 0.28, 0.6);
    crystal(k, lean(Math.sin(ang) * dist, 0, Math.cos(ang) * dist, tilt, ang), rad, h, tip, style, rand() * TAU);
  }
}

/** Flat irregular blob about 0.6 wide and 0.02 tall with a soft rim. */
function puddleDeposit(k: Kit, rand: Rand): void {
  const n = 16;
  const ph = [rand() * TAU, rand() * TAU, rand() * TAU];
  const sx = range(rand, 0.9, 1.04);
  const sz = range(rand, 0.9, 1.04);
  const rad = (a: number) => 0.345 * (0.8 + 0.11 * Math.sin(2 * a + ph[0]) + 0.07 * Math.sin(3 * a + ph[1]) + 0.04 * Math.sin(5 * a + ph[2]));
  const ring = (f: number, y: number): V3[] =>
    ngon(n, 1, 1, 0, y).map((p) => {
      const a = Math.atan2(p[0], p[2]);
      const r = rad(a) * f;
      return [Math.sin(a) * r * sx, y, Math.cos(a) * r * sz];
    });
  const inner = ring(0.8, 0.02);
  k.grid([ring(1, 0), ring(0.93, 0.013), inner, hub(inner, 0.001)], () => ['matte', WHITE], { around: true, crease: 1.2 });
}

const depositCache = new Map<string, THREE.BufferGeometry>();

/** Decorative chunks scattered on ore deposits. Position and normal only. */
export function depositGeometry(kind: 'rock' | 'crystal' | 'puddle', variant: number): THREE.BufferGeometry {
  const v = Number.isFinite(variant) ? ((Math.floor(variant) % 4) + 4) % 4 : 0;
  const key = `${kind}:${v}`;
  let geo = depositCache.get(key);
  if (!geo) {
    const k = new Kit();
    const rand = rng(hash(key));
    if (kind === 'crystal') crystalDeposit(k, rand, v);
    else if (kind === 'puddle') puddleDeposit(k, rand);
    else rockDeposit(k, rand, v);
    k.settle();
    geo = k.geometry('matte', false) ?? new THREE.BufferGeometry();
    depositCache.set(key, geo);
  }
  return geo;
}
