import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import type { Builder, ShapeOpts, V3 } from '../geo';
import type { MatKey } from '../materials';
import { A, ModelKit, ease, type AnimState, type ModelDef } from './types';

// Model space: footprint centred on the origin, ground at y = 0, the output
// side (rotation 0) faces -z. One tile = one unit.

const PI = Math.PI;
const HP = PI / 2;
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
/** 0 -> 1 over [a, b]. */
const ramp = (v: number, a: number, b: number) => clamp01((v - a) / (b - a));
const fract = (v: number) => v - Math.floor(v);

// ---------------------------------------------------------------------------
// Local modelling helpers (all geometry still goes through Builder.add).
// ---------------------------------------------------------------------------

/** Box with a light two-facet bevel (108 tris instead of 300), centred. */
function bx(b: Builder, mat: MatKey, w: number, h: number, d: number, x: number, y: number, z: number, r = 0.02, o: ShapeOpts = {}) {
  const rr = Math.min(r, w / 2.2, h / 2.2, d / 2.2);
  const g = rr > 0.004 ? new RoundedBoxGeometry(w, h, d, 1, rr) : new THREE.BoxGeometry(w, h, d);
  b.add(mat, g, x, y, z, o);
}

/** Bevelled box resting on y. */
function sl(b: Builder, mat: MatKey, w: number, h: number, d: number, x: number, y: number, z: number, r = 0.02, o: ShapeOpts = {}) {
  bx(b, mat, w, h, d, x, y + h / 2, z, r, o);
}

/** Plain 12-triangle box for small parts, centred. */
function pb(b: Builder, mat: MatKey, w: number, h: number, d: number, x: number, y: number, z: number, o: ShapeOpts = {}) {
  b.add(mat, new THREE.BoxGeometry(w, h, d), x, y, z, o);
}

const hShapes = new Map<number, THREE.Shape>();
/** H-section steel profile, s across. */
function hShape(s: number): THREE.Shape {
  let sh = hShapes.get(s);
  if (sh) return sh;
  const h = s / 2;
  const t = s * 0.17;
  const w = s * 0.07;
  const pts: [number, number][] = [
    [-h, -h], [h, -h], [h, -h + t], [w, -h + t], [w, h - t], [h, h - t],
    [h, h], [-h, h], [-h, h - t], [-w, h - t], [-w, -h + t], [-h, -h + t],
  ];
  sh = new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y)));
  hShapes.set(s, sh);
  return sh;
}

/** H-beam centred at (x, y, z) along an axis. Vertical columns can spin about y. */
function hb(b: Builder, mat: MatKey, axis: 'x' | 'y' | 'z', x: number, y: number, z: number, len: number, s: number, spin = 0) {
  const shape = hShape(s);
  if (axis === 'y') {
    b.push(x, y, z, spin);
    b.extrude(mat, shape, len, 0, 0, 0, { rx: -HP });
    b.pop();
  } else if (axis === 'x') {
    b.push(x, y, z, HP);
    b.extrude(mat, shape, len, 0, 0, 0);
    b.pop();
  } else b.extrude(mat, shape, len, x, y, z);
}

/** Vertical H-column from y0 to y1. */
function col(b: Builder, mat: MatKey, x: number, z: number, y0: number, y1: number, s: number, spin = 0) {
  hb(b, mat, 'y', x, (y0 + y1) / 2, z, y1 - y0, s, spin);
}

/** Tube through points with a segment count scaled to its length. */
function tube(b: Builder, mat: MatKey, pts: V3[], r: number, radial = 8, density = 14) {
  let len = 0;
  for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1], pts[i][2] - pts[i - 1][2]);
  b.pipe(mat, pts, r, { segs: Math.max(4, Math.round(len * density) + (pts.length - 2) * 3), radial });
}

/** Horizontal cylinder along x (centred). */
function cx(b: Builder, mat: MatKey, r: number, len: number, x: number, y: number, z: number, segs = 16, r2?: number) {
  b.cyl(mat, r, len, x, y, z, { rz: -HP, center: true, segs, r2 });
}

/** Horizontal cylinder along z (centred). */
function cz(b: Builder, mat: MatKey, r: number, len: number, x: number, y: number, z: number, segs = 16, r2?: number) {
  b.cyl(mat, r, len, x, y, z, { rx: HP, center: true, segs, r2 });
}

/** Ring railing (top and mid rails as tori, posts) around (x, z) at height y. */
function ringRail(b: Builder, x: number, y: number, z: number, R: number, arc = PI * 2, start = 0, h = 0.3, mat: MatKey = 'paint_yellow', posts = 8) {
  const segs = Math.max(6, Math.round((24 * arc) / (PI * 2)));
  b.torus(mat, R, 0.014, x, y + h, z, { arc, segs, tubeSegs: 4, rz: start });
  b.torus(mat, R, 0.01, x, y + h * 0.5, z, { arc, segs, tubeSegs: 4, rz: start });
  const n = arc >= PI * 2 - 1e-3 ? posts : posts + 1;
  for (let i = 0; i < n; i++) {
    const a = start + (arc * i) / posts;
    b.rod(mat, [x + Math.cos(a) * R, y, z + Math.sin(a) * R], [x + Math.cos(a) * R, y + h, z + Math.sin(a) * R], 0.013, 5);
  }
}

/** Valve handwheel facing +y at (x, y, z). */
function wheel(b: Builder, x: number, y: number, z: number, r = 0.05, mat: MatKey = 'paint_red') {
  b.torus(mat, r, 0.009, x, y, z, { segs: 12, tubeSegs: 4 });
  b.rod(mat, [x - r, y, z], [x + r, y, z], 0.006, 4);
  b.rod(mat, [x, y, z - r], [x, y, z + r], 0.006, 4);
}

// ---------------------------------------------------------------------------
// Foundry
// ---------------------------------------------------------------------------

/** Ladle tilt 0..1: tips over the last 25 % of the cycle, back during the first 15 %. */
function pourTilt(s: AnimState): number {
  if (!s.working) return 0;
  const p = s.progress;
  if (p < 0.15) return 1 - ease.inOut(p / 0.15);
  if (p < 0.75) return 0;
  return ease.inOut((p - 0.75) / 0.25);
}

/** Foundry: cupola furnace fed by two skip hoists, a tilting ladle pours into moulds. 3 x 3. */
export function foundry(): ModelDef {
  const k = new ModelKit();
  const b = k.base;
  b.plinth(3, 3);
  const FZ = 0.55; // furnace axis

  // ---- pouring bay floor
  sl(b, 'steel_dark', 1.5, 0.02, 0.9, 0, 0.16, -0.86, 0.008);
  sl(b, 'hazard', 0.9, 0.012, 0.07, -0.95, 0.16, -1.41, 0, { uvScale: 3 });
  sl(b, 'hazard', 0.9, 0.012, 0.07, 0.95, 0.16, -1.41, 0, { uvScale: 3 });
  sl(b, 'hazard', 1.5, 0.012, 0.05, 0, 0.16, -0.39, 0, { uvScale: 3 });

  // ---- furnace: concrete pedestal, brick hearth with steel banding
  sl(b, 'concrete', 1.86, 0.24, 1.36, 0, 0.16, FZ, 0.03);
  sl(b, 'brick', 1.6, 0.98, 1.2, 0, 0.4, FZ, 0.03);
  for (const y of [0.6, 0.98]) sl(b, 'steel_dark', 1.64, 0.06, 1.24, 0, y, FZ, 0.012);
  sl(b, 'paint_orange', 1.68, 0.08, 1.28, 0, 1.38, FZ, 0.02);
  for (const x of [-0.8, 0.8]) for (const z of [FZ - 0.6, FZ + 0.6]) col(b, 'paint_orange', x, z, 0.4, 1.46, 0.12, PI / 4);
  for (const x of [-0.835, 0.835]) for (const z of [0.2, 0.9]) col(b, 'steel_dark', x, z, 0.42, 1.38, 0.07, HP);
  // back: tie bolts
  for (const x of [-0.45, 0, 0.45]) for (const y of [0.63, 1.01]) b.cyl('steel', 0.025, 0.03, x, y, FZ + 0.62, { rx: HP, center: true, segs: 6 });

  // tap block and launder (pours into the ladle)
  bx(b, 'gunmetal', 0.34, 0.24, 0.14, 0, 1.27, -0.1, 0.02);
  b.cyl('glow_orange', 0.04, 0.02, 0, 1.3, -0.17, { rx: HP, center: true, segs: 10 });
  b.push(0, 1.31, -0.32, 0, -0.07);
  pb(b, 'gunmetal', 0.17, 0.03, 0.32, 0, -0.015, 0);
  pb(b, 'gunmetal', 0.025, 0.07, 0.32, -0.075, 0.02, 0);
  pb(b, 'gunmetal', 0.025, 0.07, 0.32, 0.075, 0.02, 0);
  pb(b, 'glow_orange', 0.11, 0.01, 0.3, 0, 0.004, 0);
  b.pop();
  b.rod('steel_dark', [0, 1.27, -0.42], [0, 1.0, -0.06], 0.018, 6);

  // stoking door with the open furnace mouth
  bx(b, 'steel_dark', 0.4, 0.42, 0.07, -0.46, 0.78, -0.08, 0.02);
  bx(b, 'gunmetal', 0.32, 0.32, 0.04, -0.46, 0.78, -0.11, 0.01);
  pb(b, 'glow_orange', 0.24, 0.22, 0.01, -0.46, 0.77, -0.133);
  b.push(-0.66, 0.78, -0.13, 1.3);
  bx(b, 'paint_orange', 0.32, 0.34, 0.035, 0.16, 0, -0.02, 0.012);
  pb(b, 'steel', 0.03, 0.12, 0.05, 0.27, 0, -0.06);
  b.pop();
  for (const y of [0.66, 0.9]) b.cyl('steel', 0.022, 0.08, -0.665, y, -0.12, { segs: 8, center: true });
  // peep sight
  b.cyl('steel_dark', 0.065, 0.05, 0.48, 0.86, -0.075, { rx: HP, center: true, segs: 12 });
  b.cyl('glow_orange', 0.035, 0.01, 0.48, 0.86, -0.103, { rx: HP, center: true, segs: 10 });

  // ---- cupola shaft
  b.cyl('paint_orange', 0.58, 0.07, 0, 1.46, FZ, { segs: 24 });
  b.cyl('brick', 0.52, 1.06, 0, 1.53, FZ, { segs: 24 });
  b.cyl('glow_orange', 0.524, 0.014, 0, 1.6, FZ, { segs: 24, open: true });
  for (const y of [1.9, 2.22]) b.cyl('steel_dark', 0.535, 0.06, 0, y, FZ, { segs: 24, open: true });
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * PI * 2 + PI / 8;
    pb(b, 'steel_dark', 0.045, 0.95, 0.02, Math.cos(a) * 0.53, 2.04, FZ - Math.sin(a) * 0.53, { ry: a + HP });
  }
  b.cyl('paint_orange', 0.57, 0.08, 0, 2.52, FZ, { segs: 24 });
  // hood and stack
  b.lathe('paint_orange', [[0.56, 0], [0.54, 0.05], [0.3, 0.33], [0.24, 0.38], [0.001, 0.38]], 0, 2.6, FZ, { segs: 24 });
  b.cyl('steel_dark', 0.21, 1.16, 0, 2.96, FZ, { segs: 18, open: true });
  b.cyl('paint_orange', 0.222, 0.13, 0, 3.78, FZ, { segs: 18, open: true });
  b.cyl('steel_dark', 0.222, 0.04, 0, 3.4, FZ, { segs: 18, open: true });
  b.lathe('gunmetal', [[0.2, 0], [0.25, 0.02], [0.25, 0.07], [0.19, 0.07], [0.19, -0.1]], 0, 4.1, FZ, { segs: 18 });
  b.cyl('paint_black', 0.2, 0.01, 0, 4.02, FZ, { segs: 12 });
  b.ladder(0, 2.98, FZ + 0.32, 1.15);
  for (const y of [3.25, 3.95]) for (const x of [-0.12, 0.12]) b.rod('steel', [x, y, FZ + 0.19], [x, y, FZ + 0.32], 0.012, 5);

  // bustle pipe and tuyeres
  b.torus('paint_orange', 0.7, 0.055, 0, 1.75, FZ, { segs: 28, tubeSegs: 8 });
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * PI * 2 + PI / 6;
    const c = Math.cos(a);
    const sn = Math.sin(a);
    b.rod('paint_orange', [c * 0.7, 1.7, FZ + sn * 0.7], [c * 0.63, 1.62, FZ + sn * 0.63], 0.026, 8);
    b.rod('steel_dark', [c * 0.52, 1.6, FZ + sn * 0.52], [c * 0.665, 1.6, FZ + sn * 0.665], 0.034, 8);
    pb(b, 'glow_orange', 0.03, 0.03, 0.03, c * 0.675, 1.6, FZ + sn * 0.675, { ry: -a });
    b.rod('steel_dark', [c * 0.52, 1.75, FZ + sn * 0.52], [c * 0.65, 1.75, FZ + sn * 0.65], 0.014, 5);
  }

  // ---- skip hoists on both sides, each fed by an intake hopper at belt height
  const loads: MatKey[] = ['paint_black', 'steel'];
  for (const sx of [-1, 1]) {
    const bp: V3 = [sx * 1.22, 0.62, FZ];
    const tp: V3 = [sx * 0.62, 2.2, FZ];
    const dx = tp[0] - bp[0];
    const dy = tp[1] - bp[1];
    const L = Math.hypot(dx, dy);
    const d: [number, number] = [dx / L, dy / L];
    const n: [number, number] = [sx * d[1], -sx * d[0]]; // away from the furnace
    const at = (f: number, off = 0): [number, number] => [bp[0] + dx * f + n[0] * off, bp[1] + dy * f + n[1] * off];

    // charging door on the shaft
    bx(b, 'steel_dark', 0.14, 0.34, 0.34, sx * 0.56, 2.25, FZ, 0.02);
    bx(b, 'paint_orange', 0.03, 0.26, 0.26, sx * 0.635, 2.27, FZ, 0.01);
    pb(b, 'glow_orange', 0.012, 0.02, 0.22, sx * 0.652, 2.12, FZ);
    // rails and ties
    for (const z of [FZ - 0.13, FZ + 0.13]) b.beam('steel_dark', [bp[0], bp[1], z], [tp[0], tp[1], z], 0.05);
    for (const f of [0.08, 0.36, 0.64, 0.92]) {
      const [px, py] = at(f, -0.04);
      b.beam('steel_dark', [px, py, FZ - 0.15], [px, py, FZ + 0.15], 0.035);
    }
    // head frame with sheave
    const [hx, hy] = at(0.97, 0.3);
    for (const z of [FZ - 0.13, FZ + 0.13]) {
      const [ax, ay] = at(0.84);
      b.rod('paint_orange', [ax, ay, z], [hx, hy, z], 0.02, 6);
      b.rod('paint_orange', [tp[0], tp[1], z], [hx, hy, z], 0.02, 6);
    }
    b.cyl('steel', 0.1, 0.035, hx, hy, FZ, { rx: HP, center: true, segs: 16 });
    b.cyl('steel_dark', 0.03, 0.3, hx, hy, FZ, { rx: HP, center: true, segs: 8 });
    // mid leg standing on the pedestal
    const [lx, ly] = at(0.45, -0.03);
    for (const z of [FZ - 0.13, FZ + 0.13]) col(b, 'paint_orange', lx, z, 0.4, ly, 0.07, HP);
    b.beam('steel_dark', [lx, 0.55, FZ - 0.13], [lx, ly - 0.1, FZ + 0.13], 0.025);
    b.beam('steel_dark', [lx, 0.55, FZ + 0.13], [lx, ly - 0.1, FZ - 0.13], 0.025);
    // intake hopper
    sl(b, 'steel_dark', 0.41, 0.42, 0.5, sx * 1.255, 0.16, FZ, 0.02);
    sl(b, 'paint_orange', 0.44, 0.05, 0.53, sx * 1.255, 0.53, FZ, 0.015);
    bx(b, 'gunmetal', 0.04, 0.24, 0.36, sx * 1.46, 0.31, FZ, 0.01);
    for (let i = 0; i < 4; i++) pb(b, 'rubber', 0.012, 0.2, 0.085, sx * 1.485, 0.3, FZ - 0.135 + i * 0.09);
    sl(b, 'hazard', 0.02, 0.05, 0.46, sx * 1.47, 0.46, FZ, 0, { uvScale: 3 });
    // skip car: travels up, tips into the door, comes back
    const c0 = at(0.12, 0.135);
    const ang = Math.atan2(d[1], d[0]);
    const pv: V3 = [c0[0] + d[0] * 0.15 - n[0] * 0.1, c0[1] + d[1] * 0.15 - n[1] * 0.1, FZ];
    const travel = L * 0.74;
    const load = loads[sx < 0 ? 0 : 1];
    const off = sx < 0 ? 0.5 : 0;
    k.part(
      (p) => {
        bx(p, 'paint_orange', 0.3, 0.2, 0.24, c0[0], c0[1], FZ, 0.02, { rz: ang });
        bx(p, load, 0.24, 0.04, 0.19, c0[0] + n[0] * 0.09, c0[1] + n[1] * 0.09, FZ, 0.015, { rz: ang });
        for (const f of [-0.1, 0.1])
          for (const z of [FZ - 0.13, FZ + 0.13])
            p.cyl('gunmetal', 0.04, 0.03, c0[0] + d[0] * f - n[0] * 0.09, c0[1] + d[1] * f - n[1] * 0.09, z, { rx: HP, center: true, segs: 8 });
      },
      pv,
      (s, m) => {
        const ph = fract(s.clock * 0.2 + off + s.seed);
        const u = ph < 0.4 ? ease.inOut(ph / 0.4) : ph < 0.58 ? 1 : ph < 0.9 ? 1 - ease.inOut((ph - 0.58) / 0.32) : 0;
        const tip = ph > 0.4 && ph < 0.58 ? Math.sin(((ph - 0.4) / 0.18) * PI) * 0.75 : 0;
        m.makeRotationZ(sx * tip);
        m.setPosition(d[0] * travel * u, d[1] * travel * u, 0);
      },
    );
  }

  // ---- ladle stand with tilt drive
  for (const x of [-0.47, 0.47]) {
    sl(b, 'steel_dark', 0.2, 0.03, 0.24, x, 0.16, -0.62, 0.008);
    b.bolts('steel', x, 0.19, -0.62, 0.1, 4, 0.014);
    col(b, 'paint_orange', x, -0.62, 0.19, 0.9, 0.1, HP);
    bx(b, 'gunmetal', 0.12, 0.12, 0.16, x, 0.95, -0.62, 0.02);
    b.rod('paint_orange', [x, 0.62, -0.6], [x, 0.2, -0.32], 0.02, 6);
  }
  bx(b, 'gunmetal', 0.11, 0.22, 0.2, 0.62, 0.62, -0.62, 0.02);
  b.cyl('steel_dark', 0.06, 0.2, 0.62, 0.6, -0.42, { rx: HP, center: true, segs: 12 });
  b.cyl('gunmetal', 0.05, 0.05, 0.62, 0.74, -0.62, { rz: HP, center: true, segs: 10 });
  tube(b, 'rubber', [[0.62, 0.55, -0.32], [0.62, 0.2, -0.3], [-0.6, 0.2, -0.3], [-0.98, 0.2, -0.95]], 0.02, 6, 8);

  // ---- moulds and the roller run into the chute
  sl(b, 'steel_dark', 0.84, 0.06, 0.26, 0, 0.16, -0.88, 0.01);
  for (const z of [-0.99, -0.77]) pb(b, 'steel', 0.92, 0.025, 0.03, 0, 0.175, z);
  for (const x of [-0.27, 0, 0.27]) sl(b, 'gunmetal', 0.22, 0.16, 0.2, x, 0.22, -0.88, 0.02);
  pb(b, 'paint_black', 0.16, 0.01, 0.14, 0, 0.383, -0.88);
  pb(b, 'glow_orange', 0.15, 0.01, 0.13, -0.27, 0.383, -0.88);
  pb(b, 'steel', 0.15, 0.012, 0.13, 0.27, 0.384, -0.88);
  for (const x of [-0.17, 0.17]) pb(b, 'steel_dark', 0.03, 0.06, 0.28, x, 0.37, -1.12);
  for (const z of [-1.03, -1.11, -1.19]) cx(b, 'steel', 0.02, 0.32, 0, 0.385, z, 8);
  b.outputChute(0, -1.44);

  // ---- ladle (tilts about the trunnions)
  const LP: V3 = [0, 0.95, -0.62];
  const MAXT = 1.1;
  k.part(
    (p) => {
      p.lathe('gunmetal', [[0.001, 0], [0.17, 0], [0.2, 0.03], [0.26, 0.46], [0.29, 0.5], [0.29, 0.55], [0.25, 0.55], [0.24, 0.5]], 0, 0.5, LP[2], { segs: 20 });
      p.cyl('paint_orange', 0.221, 0.06, 0, 0.62, LP[2], { r2: 0.229, segs: 20, open: true });
      p.cyl('paint_orange', 0.254, 0.06, 0, 0.86, LP[2], { r2: 0.262, segs: 20, open: true });
      p.cyl('glow_orange', 0.245, 0.012, 0, 0.965, LP[2], { segs: 20 });
      // spout
      p.push(0, 1.03, LP[2] - 0.31, 0, -0.25);
      pb(p, 'gunmetal', 0.13, 0.03, 0.13, 0, -0.015, -0.02);
      pb(p, 'gunmetal', 0.02, 0.05, 0.13, -0.065, 0.01, -0.02);
      pb(p, 'gunmetal', 0.02, 0.05, 0.13, 0.065, 0.01, -0.02);
      pb(p, 'glow_orange', 0.09, 0.008, 0.12, 0, 0.004, -0.02);
      p.pop();
      // trunnions and gear
      for (const x of [-0.27, 0.27]) bx(p, 'gunmetal', 0.07, 0.15, 0.16, x, LP[1], LP[2], 0.02);
      cx(p, 'steel', 0.045, 0.2, -0.36, LP[1], LP[2], 12);
      cx(p, 'steel', 0.045, 0.36, 0.44, LP[1], LP[2], 12);
      cx(p, 'steel_dark', 0.15, 0.035, 0.6, LP[1], LP[2], 24);
      cx(p, 'paint_orange', 0.06, 0.05, 0.6, LP[1], LP[2], 12);
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * PI * 2;
        pb(p, 'steel_dark', 0.03, 0.025, 0.025, 0.6, LP[1] + Math.sin(a) * 0.16, LP[2] + Math.cos(a) * 0.16, { rx: -a });
      }
    },
    LP,
    (s, m) => A.rotX(m, -pourTilt(s) * MAXT),
  );
  // pour stream, from the spout lip at full tilt down to the mould
  const lip = (() => {
    const y = 0.06;
    const z = -0.4;
    const c = Math.cos(MAXT);
    const sn = Math.sin(MAXT);
    return [LP[1] + y * c + z * sn, LP[2] - y * sn + z * c] as [number, number];
  })();
  const SL = lip[0] - 0.385;
  k.part(
    (p) => p.cyl('glow_orange', 0.022, SL, 0, 0.385, lip[1], { r2: 0.03, segs: 10 }),
    [0, lip[0], lip[1]],
    (s, m) => {
      const f = ramp(pourTilt(s), 0.62, 0.95);
      if (f <= 0) A.scale(m, 0, 0, 0);
      else if (s.progress < 0.5) m.makeScale(1, f, 1).setPosition(0, -SL * (1 - f), 0);
      else m.makeScale(1, f, 1);
    },
  );
  // metal rising in the centre mould, kept glowing while it cools
  k.part(
    (p) => pb(p, 'glow_orange', 0.15, 0.03, 0.13, 0, 0.375, lip[1]),
    [0, 0.36, lip[1]],
    (s, m) => {
      const p = s.progress;
      const g = !s.working ? 0 : p >= 0.8 ? ramp(p, 0.82, 1) : p < 0.4 ? 1 : 0;
      if (g <= 0) A.scale(m, 0, 0, 0);
      else A.scale(m, 1, g, 1);
    },
  );

  // ---- control pulpit with the status lamp (front-left)
  sl(b, 'gunmetal', 0.4, 0.7, 0.32, -1.13, 0.16, -1.1, 0.025);
  bx(b, 'paint_orange', 0.44, 0.05, 0.26, -1.13, 0.88, -1.07, 0.015, { rx: 0.35 });
  pb(b, 'glow_cyan', 0.01, 0.13, 0.2, -0.928, 0.66, -1.1);
  pb(b, 'glow_green', 0.01, 0.03, 0.03, -0.928, 0.5, -1.17);
  pb(b, 'glow_red', 0.01, 0.03, 0.03, -0.928, 0.5, -1.03);
  b.vent(-1.13, 0.4, -0.935, 0.24, 0.16);
  b.cyl('gunmetal', 0.05, 0.12, -1.25, 0.9, -1.19, { segs: 10 });
  k.lamp = [-1.25, 1.1, -1.19];

  // ---- finished ingots (front-right)
  sl(b, 'steel_dark', 0.58, 0.06, 0.52, 1.05, 0.16, -1.06, 0.012);
  for (let i = 0; i < 3; i++) pb(b, 'steel', 0.5, 0.06, 0.12, 1.05, 0.25, -1.22 + i * 0.16);
  for (let i = 0; i < 3; i++) pb(b, 'steel', 0.12, 0.06, 0.44, 0.89 + i * 0.16, 0.31, -1.06);
  for (let i = 0; i < 2; i++) pb(b, 'steel', 0.46, 0.06, 0.12, 1.05, 0.37, -1.14 + i * 0.16);

  // ---- air blower feeding the bustle pipe (back-left)
  sl(b, 'concrete', 0.5, 0.1, 0.46, -1.17, 0.16, 1.2, 0.02);
  cx(b, 'paint_orange', 0.19, 0.16, -1.25, 0.47, 1.2, 20);
  cx(b, 'steel_dark', 0.06, 0.2, -1.25, 0.47, 1.2, 10);
  cx(b, 'steel_dark', 0.1, 0.24, -1.03, 0.4, 1.2, 14);
  for (let i = 0; i < 4; i++) cx(b, 'gunmetal', 0.11, 0.015, -1.11 + i * 0.05, 0.4, 1.2, 14);
  tube(b, 'paint_orange', [[-1.25, 0.6, 1.12], [-1.25, 1.75, 1.12], [-0.66, 1.75, 0.86]], 0.06, 10, 10);
  b.cyl('steel_dark', 0.075, 0.04, -1.25, 1.2, 1.12, { segs: 12 });
  wheel(b, -1.25, 1.38, 1.0, 0.05);

  // ---- cooling water tank (back-right)
  b.cyl('steel', 0.2, 0.78, 1.15, 0.16, 1.15, { segs: 18 });
  b.lathe('steel', [[0.2, 0], [0.16, 0.08], [0.06, 0.12], [0.001, 0.12]], 1.15, 0.94, 1.15, { segs: 18 });
  b.cyl('paint_orange', 0.205, 0.08, 1.15, 0.7, 1.15, { segs: 18, open: true });
  b.rod('copper', [0.98, 0.5, 1.04], [0.74, 0.5, 1.04], 0.022, 8);
  cx(b, 'steel_dark', 0.035, 0.03, 0.9, 0.5, 1.04, 10);
  tube(b, 'copper', [[1.15, 0.92, 1.15], [1.15, 1.25, 1.15], [0.62, 1.25, 0.98]], 0.024, 6);

  // ---- effects
  k.emit('darksmoke', [0, 4.22, FZ], 2.6);
  k.emit('embers', [-0.46, 0.74, -0.18], 3);
  k.emit('flame', [-0.46, 0.66, -0.16], 2.5);
  k.emit('sparks', [0, 0.42, lip[1]], 0, 'cycle', 12);
  k.emit('steam', [0, 0.45, lip[1]], 0, 'cycle', 2, 0.6);
  k.light([0, 0.05, -0.85], '#ff6a20', 1.7);
  k.light([-0.46, 0.05, -0.35], '#ff7a30', 1.0);
  return k.done();
}

// ---------------------------------------------------------------------------
// Assembler
// ---------------------------------------------------------------------------

/** Industrial robot: base yaw, shoulder, elbow and wrist on one vertical plane. */
interface ArmRig {
  x: number;
  z: number;
  /** Rest reach direction (Builder.push ry convention). */
  yaw0: number;
  sy: number;
  so: number;
  l1: number;
  l2: number;
  tool: number;
}
type Pose = [number, number, number, number];
interface Key {
  p: number;
  q: Pose;
}

const HOME: Pose = [0, 0, 0, 0];
const DECK = 0.21;

/** Joint angles that put the tool tip, pointing straight down, at t. */
function solveArm(r: ArmRig, t: V3): Pose {
  const vx = t[0] - r.x;
  const vz = t[2] - r.z;
  let yaw = Math.atan2(-vz, vx) - r.yaw0;
  while (yaw > PI) yaw -= 2 * PI;
  while (yaw < -PI) yaw += 2 * PI;
  const wx = Math.hypot(vx, vz) - r.so;
  const wy = t[1] + r.tool - r.sy;
  const d = Math.min(r.l1 + r.l2 - 1e-3, Math.max(Math.abs(r.l1 - r.l2) + 1e-3, Math.hypot(wx, wy)));
  const g = Math.acos((r.l1 * r.l1 + r.l2 * r.l2 - d * d) / (2 * r.l1 * r.l2));
  const be = Math.acos((r.l1 * r.l1 + d * d - r.l2 * r.l2) / (2 * r.l1 * d));
  const p1 = Math.atan2(wy, wx) + be;
  const p2 = p1 - (PI - g);
  const a1 = p1 - HP;
  const a2 = p2 - a1;
  return [yaw, a1, a2, -(a1 + a2)];
}

function armKeys(r: ArmRig, list: [number, V3 | null][]): Key[] {
  return list.map(([p, t]) => ({ p, q: t ? solveArm(r, t) : HOME }));
}

/** Eased joint angle j along a keyframe track at phase p. */
function track(keys: Key[], p: number, j: number): number {
  let i = 0;
  while (i < keys.length - 2 && p >= keys[i + 1].p) i++;
  const a = keys[i];
  const c = keys[i + 1];
  const f = ease.inOut(clamp01((p - a.p) / (c.p - a.p)));
  return a.q[j] + (c.q[j] - a.q[j]) * f;
}

/** 1 while running, easing the arms back to their home pose when the cell stops. */
const armAct = (s: AnimState) => clamp01(s.speed * 3);

/** Assembled component: round housing with copper windings and a status light. */
const WH = 0.078;
function workpiece(b: Builder, x: number, y: number, z: number) {
  b.cyl('steel_dark', 0.065, 0.02, x, y, z, { segs: 12 });
  b.cyl('copper', 0.055, 0.04, x, y + 0.02, z, { segs: 12 });
  b.cyl('paint_white', 0.05, 0.012, x, y + 0.06, z, { segs: 12 });
  b.cyl('glow_cyan', 0.016, 0.006, x, y + 0.072, z, { segs: 8 });
}

/**
 * Builds a robot as a parent chain (turret, upper arm, forearm, wrist) and
 * returns the wrist part index. Phase shifts the track against the cycle.
 */
function robot(k: ModelKit, r: ArmRig, keys: Key[], tool: 'grip' | 'torch', phase = 0, weave?: (q: number) => number): number {
  const b = k.base;
  const c = Math.cos(r.yaw0);
  const sn = Math.sin(r.yaw0);
  const M = (lx: number, ly: number, lz: number): V3 => [r.x + lx * c + lz * sn, ly, r.z - lx * sn + lz * c];
  const axis = new THREE.Vector3(sn, 0, c);
  const ang = (s: AnimState, j: number) => armAct(s) * track(keys, fract(s.progress + phase), j);
  const WY = r.sy + r.l1;
  const WX = r.so + r.l2;

  // pedestal
  b.cyl('steel_dark', 0.19, 0.03, r.x, DECK, r.z, { segs: 16 });
  b.bolts('steel', r.x, DECK + 0.03, r.z, 0.16, 6, 0.012);
  b.cyl('gunmetal', 0.13, 0.11, r.x, DECK + 0.03, r.z, { segs: 16 });
  sl(b, 'hazard', 0.07, 0.006, 0.07, r.x - c * 0.21, DECK, r.z + sn * 0.21, 0, { uvScale: 4 });

  const turret = k.part(
    (p) => {
      p.push(r.x, 0, r.z, r.yaw0);
      p.cyl('paint_teal', 0.16, 0.1, 0, 0.35, 0, { segs: 18 });
      bx(p, 'paint_white', 0.3, 0.12, 0.22, -0.01, 0.51, 0, 0.035);
      for (const z of [-0.11, 0.11]) bx(p, 'paint_white', 0.2, 0.26, 0.045, r.so, r.sy - 0.04, z, 0.018);
      cz(p, 'paint_teal', 0.075, 0.08, r.so, r.sy, 0.17, 14);
      cz(p, 'gunmetal', 0.055, 0.02, r.so, r.sy, 0.22, 12);
      bx(p, 'gunmetal', 0.09, 0.09, 0.13, -0.16, 0.51, 0, 0.02);
      p.pop();
    },
    [r.x, 0, r.z],
    (s, m) => A.rotY(m, ang(s, 0) + (weave ? weave(fract(s.progress + phase)) * Math.sin(s.clock * 11 + s.seed * 6) * armAct(s) : 0)),
  );
  const upper = k.part(
    (p) => {
      p.push(r.x, 0, r.z, r.yaw0);
      cz(p, 'paint_teal', 0.09, 0.17, r.so, r.sy, 0, 16);
      bx(p, 'paint_white', 0.15, 0.32, 0.14, r.so, r.sy + 0.18, 0, 0.035);
      bx(p, 'paint_white', 0.12, 0.3, 0.12, r.so, r.sy + 0.41, 0, 0.03);
      pb(p, 'paint_teal', 0.156, 0.05, 0.146, r.so, r.sy + 0.28, 0);
      cz(p, 'paint_teal', 0.075, 0.16, r.so, WY, 0, 14);
      p.rod('rubber', [r.so - 0.075, r.sy + 0.06, 0.03], [r.so - 0.065, WY - 0.06, 0.03], 0.014, 6);
      p.pop();
    },
    M(r.so, r.sy, 0),
    (s, m) => m.makeRotationAxis(axis, ang(s, 1)),
    turret,
  );
  const fore = k.part(
    (p) => {
      p.push(r.x, 0, r.z, r.yaw0);
      bx(p, 'paint_white', 0.23, 0.15, 0.13, r.so - 0.03, WY, 0, 0.035);
      cx(p, 'paint_teal', 0.06, 0.11, r.so - 0.19, WY, 0, 12);
      cx(p, 'gunmetal', 0.048, 0.02, r.so - 0.255, WY, 0, 10);
      bx(p, 'paint_white', r.l2 - 0.08, 0.09, 0.09, r.so + r.l2 / 2 + 0.03, WY, 0, 0.025);
      cx(p, 'paint_teal', 0.055, 0.05, r.so + 0.22, WY, 0, 12);
      for (const z of [-0.05, 0.05]) bx(p, 'paint_white', 0.08, 0.07, 0.022, WX, WY, z, 0.008);
      p.pop();
    },
    M(r.so, WY, 0),
    (s, m) => m.makeRotationAxis(axis, ang(s, 2)),
    upper,
  );
  return k.part(
    (p) => {
      p.push(r.x, 0, r.z, r.yaw0);
      cz(p, 'paint_teal', 0.034, 0.078, WX, WY, 0, 10);
      p.cyl('steel_dark', 0.03, 0.05, WX, WY - 0.08, 0, { segs: 10 });
      if (tool === 'grip') {
        bx(p, 'gunmetal', 0.07, 0.05, 0.18, WX, WY - 0.105, 0, 0.01);
        for (const z of [-0.075, 0.075]) pb(p, 'steel', 0.03, 0.07, 0.014, WX, WY - 0.165, z);
      } else {
        p.cyl('copper', 0.024, 0.1, WX, WY - 0.18, 0, { segs: 10 });
        p.cyl('steel', 0.014, 0.02, WX, WY - 0.2, 0, { r2: 0.022, segs: 8 });
        tube(p, 'rubber', [[WX - 0.02, WY - 0.13, 0.02], [WX - 0.08, WY - 0.08, 0.06], [WX - 0.12, WY - 0.02, 0.05]], 0.012, 6);
      }
      p.pop();
    },
    M(WX, WY, 0),
    (s, m) => m.makeRotationAxis(axis, ang(s, 3)),
    fore,
  );
}

/** Carried workpiece hanging in a gripper, shown inside the window [a, b). */
function carried(k: ModelKit, r: ArmRig, wrist: number, a: number, b: number) {
  const lx = r.so + r.l2;
  const ly = r.sy + r.l1 - r.tool + 0.04 - WH;
  k.part(
    (p) => {
      p.push(r.x, 0, r.z, r.yaw0);
      workpiece(p, lx, ly, 0);
      p.pop();
    },
    [0, 0, 0],
    (s, m) => (s.working && s.progress >= a && s.progress < b ? m.identity() : A.scale(m, 0, 0, 0)),
    wrist,
  );
}

/** Assembler: an open robotic cell. Three arms load, weld and unload a rotary fixture. 3 x 3. */
export function assembler(): ModelDef {
  const k = new ModelKit();
  const b = k.base;
  b.plinth(3, 3);

  // ---- deck with floor markings
  sl(b, 'paint_grey', 2.84, 0.05, 2.84, 0, 0.16, 0, 0.015);
  sl(b, 'paint_teal', 1.36, 0.006, 1.12, 0, DECK, 0.05, 0);
  for (const z of [-0.53, 0.63]) sl(b, 'hazard', 1.44, 0.008, 0.05, 0, DECK, z, 0, { uvScale: 4 });
  for (const x of [-0.7, 0.7]) sl(b, 'hazard', 0.05, 0.008, 1.12, x, DECK, 0.05, 0, { uvScale: 4 });
  for (const x of [-0.32, 0.32]) sl(b, 'paint_yellow', 0.04, 0.006, 0.84, x, DECK, -1.0, 0);

  // ---- work table with a rotary fixture
  for (const x of [-0.36, 0.36]) for (const z of [-0.2, 0.3]) sl(b, 'gunmetal', 0.07, 0.4, 0.07, x, DECK, z, 0.015);
  sl(b, 'gunmetal', 0.78, 0.02, 0.52, 0, 0.33, 0.05, 0.008);
  sl(b, 'paint_teal', 0.86, 0.08, 0.62, 0, 0.6, 0.05, 0.02);
  sl(b, 'steel', 0.92, 0.04, 0.68, 0, 0.68, 0.05, 0.012);
  pb(b, 'glow_cyan', 0.3, 0.02, 0.006, 0, 0.64, -0.257);
  b.cyl('gunmetal', 0.26, 0.012, 0, 0.72, 0.05, { segs: 24 });
  const FY = 0.79;
  const table = k.part(
    (p) => {
      p.cyl('steel', 0.32, 0.03, 0, 0.72, 0.05, { segs: 28 });
      p.cyl('paint_teal', 0.326, 0.018, 0, 0.726, 0.05, { segs: 28, open: true });
      p.cyl('gunmetal', 0.06, 0.03, 0, 0.75, 0.05, { segs: 12 });
      for (const x of [-0.2, 0.2]) {
        sl(p, 'steel_dark', 0.17, 0.04, 0.17, x, 0.75, 0.05, 0.008);
        for (const z of [-0.07, 0.07]) pb(p, 'paint_yellow', 0.05, 0.03, 0.03, x, FY + 0.015, 0.05 + z);
      }
      workpiece(p, 0.2, FY, 0.05);
    },
    [0, 0, 0.05],
    (s, m) => A.rotY(m, s.working ? PI * ease.inOut(ramp(s.progress, 0.03, 0.1)) : 0),
  );
  // the second fixture's part leaves with the unloader and returns with the loader
  k.part(
    (p) => workpiece(p, -0.2, FY, 0.05),
    [0, 0, 0],
    (s, m) => (s.working && s.progress >= 0.215 && s.progress < 0.61 ? A.scale(m, 0, 0, 0) : m.identity()),
    table,
  );

  // ---- infeed tray (east edge) and outfeed run into the chute
  for (const z of [-0.15, 0.05]) pb(b, 'steel_dark', 0.48, 0.07, 0.03, 1.2, 0.4, z);
  for (let i = 0; i < 5; i++) cz(b, 'steel', 0.02, 0.17, 1.02 + i * 0.09, 0.388, -0.05, 8);
  for (const x of [1.02, 1.38]) pb(b, 'gunmetal', 0.04, 0.17, 0.2, x, 0.295, -0.05);
  sl(b, 'paint_yellow', 0.04, 0.08, 0.2, 0.97, 0.37, -0.05, 0.01);
  for (const x of [-0.145, 0.145]) pb(b, 'steel_dark', 0.03, 0.07, 0.84, x, 0.4, -0.83);
  for (let i = 0; i < 9; i++) cx(b, 'steel', 0.02, 0.26, 0, 0.388, -0.47 - i * 0.095, 8);
  for (const z of [-0.5, -1.15]) for (const x of [-0.12, 0.12]) pb(b, 'gunmetal', 0.04, 0.17, 0.04, x, 0.295, z);
  b.outputChute(0, -1.44);
  k.part(
    (p) => workpiece(p, 1.12, 0.41, -0.05),
    [0, 0, 0],
    (s, m) => {
      const p = s.progress;
      if (!s.working) return m.identity();
      if (p >= 0.415 && p < 0.78) return A.scale(m, 0, 0, 0);
      return A.move(m, p >= 0.78 ? 0.33 * (1 - ease.out(ramp(p, 0.78, 0.92))) : 0, 0, 0);
    },
  );
  k.part(
    (p) => workpiece(p, 0, 0.41, -0.5),
    [0, 0, 0],
    (s, m) => {
      const p = s.progress;
      if (!s.working || p < 0.4 || p >= 0.72) return A.scale(m, 0, 0, 0);
      return A.move(m, 0, 0, -0.72 * ease.inOut(ramp(p, 0.43, 0.7)));
    },
  );

  // ---- robots
  const rig = (x: number, z: number, tx: number, tz: number): ArmRig => ({
    x, z, yaw0: Math.atan2(-(tz - z), tx - x), sy: 0.66, so: 0.06, l1: 0.56, l2: 0.52, tool: 0.2,
  });
  const tipOn = (x: number, y0: number, z: number, up = 0): V3 => [x, y0 + WH - 0.04 + up, z];
  const RA = rig(-0.78, 0.6, 0, 0.05);
  const RB = rig(0.78, 0.62, 0.3, -0.1);
  const RC = rig(0.6, -0.6, 0.1, -0.2);
  const R_UP = tipOn(0.2, FY, 0.05, 0.15);
  const R_DN = tipOn(0.2, FY, 0.05);
  // C: unload the finished part onto the outfeed
  const O_UP = tipOn(0, 0.41, -0.5, 0.15);
  const O_DN = tipOn(0, 0.41, -0.5);
  const wc = robot(k, RC, armKeys(RC, [
    [0, null], [0.1, null], [0.16, R_UP], [0.2, R_DN], [0.23, R_DN], [0.28, R_UP],
    [0.35, O_UP], [0.39, O_DN], [0.41, O_DN], [0.46, O_UP], [0.53, null], [1, null],
  ]), 'grip');
  carried(k, RC, wc, 0.215, 0.4);
  // B: pick a blank from the tray and load it
  const T_UP = tipOn(1.12, 0.41, -0.05, 0.15);
  const T_DN = tipOn(1.12, 0.41, -0.05);
  const wb = robot(k, RB, armKeys(RB, [
    [0, null], [0.3, null], [0.36, T_UP], [0.4, T_DN], [0.43, T_DN], [0.48, T_UP],
    [0.55, R_UP], [0.6, R_DN], [0.62, R_DN], [0.67, R_UP], [0.74, null], [1, null],
  ]), 'grip');
  carried(k, RB, wb, 0.415, 0.61);
  // A: weld around the rim of the part on the far fixture (phase shifted so the
  // last tack lands on the cycle)
  const W = (a: number, up = 0): V3 => [-0.2 + Math.cos(a) * 0.052, FY + WH - 0.008 + up, 0.05 - Math.sin(a) * 0.052];
  robot(k, RA, armKeys(RA, [
    [0, null], [0.05, W(0.4, 0.14)], [0.09, W(0.4)], [0.2, W(1.5)], [0.31, W(2.6)], [0.42, W(3.7)],
    [0.47, W(3.7, 0.14)], [0.55, null], [1, null],
  ]), 'torch', 0.45, (q) => ramp(q, 0.08, 0.1) * (1 - ramp(q, 0.41, 0.43)) * 0.035);

  // ---- welding supplies (back-left)
  for (const [x, z] of [[-1.3, 1.26], [-1.14, 1.3]] as [number, number][]) {
    b.cyl('paint_grey', 0.065, 0.62, x, DECK, z, { segs: 12 });
    b.lathe('paint_grey', [[0.065, 0], [0.05, 0.05], [0.02, 0.07], [0.001, 0.07]], x, DECK + 0.62, z, { segs: 12 });
    b.cyl('brass', 0.018, 0.06, x, DECK + 0.68, z, { segs: 6 });
  }
  b.rod('steel_dark', [-1.4, 0.6, 1.18], [-1.04, 0.6, 1.22], 0.01, 4);
  b.cyl('paint_teal', 0.16, 0.26, -1.2, DECK, 0.92, { segs: 18 });
  b.cyl('paint_white', 0.165, 0.02, -1.2, DECK + 0.26, 0.92, { segs: 18 });
  b.cyl('gunmetal', 0.06, 0.03, -1.2, DECK + 0.28, 0.92, { segs: 10 });
  tube(b, 'rubber', [[-1.2, 0.5, 0.92], [-1.05, 0.48, 0.78], [-0.92, 0.27, 0.66], [-0.85, 0.27, 0.62]], 0.016, 6);
  tube(b, 'rubber', [[-1.14, 0.84, 1.3], [-1.05, 0.7, 1.15], [-0.95, 0.3, 0.8]], 0.01, 5);

  // ---- vibratory bowl feeder (west edge)
  sl(b, 'gunmetal', 0.3, 0.26, 0.3, -1.12, DECK, -0.12, 0.02);
  b.lathe('chrome', [[0.06, 0], [0.18, 0.02], [0.2, 0.11], [0.185, 0.11], [0.165, 0.03], [0.06, 0.03]], -1.12, 0.47, -0.12, { segs: 20 });
  b.torus('steel', 0.13, 0.012, -1.12, 0.53, -0.12, { segs: 16, tubeSegs: 4 });
  b.cyl('paint_teal', 0.07, 0.05, -1.12, 0.48, -0.12, { segs: 12 });
  b.beam('steel', [-0.94, 0.58, -0.1], [-0.47, 0.7, -0.02], 0.04);
  pb(b, 'glow_green', 0.03, 0.03, 0.01, -1.12, 0.38, -0.27);

  // ---- robot controller (back) with the status lamp
  sl(b, 'paint_white', 0.62, 0.74, 0.3, 0.05, DECK, 1.24, 0.025);
  sl(b, 'paint_teal', 0.66, 0.05, 0.34, 0.05, DECK + 0.74, 1.24, 0.015);
  for (const x of [-0.11, 0.21]) bx(b, 'paint_teal', 0.27, 0.6, 0.012, x, 0.58, 1.084, 0.004);
  pb(b, 'glow_cyan', 0.16, 0.1, 0.008, -0.11, 0.72, 1.075);
  for (let i = 0; i < 3; i++) pb(b, i === 1 ? 'glow_amber' : 'glow_green', 0.025, 0.025, 0.008, 0.15 + i * 0.05, 0.75, 1.075);
  b.vent(0.05, 0.6, 1.4, 0.4, 0.2);
  b.cyl('gunmetal', 0.045, 0.1, 0.3, DECK + 0.79, 1.3, { segs: 10 });
  k.lamp = [0.3, DECK + 0.97, 1.3];
  tube(b, 'rubber', [[-0.2, 0.25, 1.08], [-0.5, 0.24, 0.95], [-0.7, 0.24, 0.8]], 0.022, 6);
  tube(b, 'rubber', [[0.3, 0.25, 1.08], [0.55, 0.24, 0.95], [0.72, 0.24, 0.8]], 0.022, 6);
  tube(b, 'rubber', [[0.35, 0.235, 1.08], [1.1, 0.235, 0.9], [1.1, 0.235, -0.6], [0.75, 0.235, -0.62]], 0.018, 6, 6);

  // ---- operator panel (front-left)
  sl(b, 'gunmetal', 0.06, 0.62, 0.06, -1.05, DECK, -1.0, 0.01);
  bx(b, 'paint_white', 0.34, 0.24, 0.07, -1.05, 0.92, -0.98, 0.02, { rx: -0.5 });
  pb(b, 'glow_cyan', 0.26, 0.16, 0.01, -1.05, 0.935, -0.953, { rx: -0.5 });
  pb(b, 'glow_red', 0.04, 0.02, 0.04, -0.91, 0.82, -1.0);

  // ---- light overhead gantry and safety fence
  for (const x of [-1.36, 1.36]) for (const z of [-1.36, 1.36]) sl(b, 'paint_white', 0.09, 2.42, 0.09, x, DECK, z, 0.015);
  for (const z of [-1.36, 1.36]) bx(b, 'paint_teal', 2.8, 0.08, 0.08, 0, 2.66, z, 0.018);
  for (const x of [-1.36, 1.36]) bx(b, 'paint_teal', 0.08, 0.08, 2.64, x, 2.66, 0, 0.018);
  bx(b, 'paint_white', 2.64, 0.07, 0.07, 0, 2.6, -0.62, 0.015);
  pb(b, 'glow_white', 1.4, 0.012, 0.03, 0, 2.559, -0.62);
  bx(b, 'gunmetal', 0.12, 0.1, 0.1, 0, 2.5, -0.62, 0.015, { rx: 0.5 });
  b.cyl('glow_cyan', 0.025, 0.012, 0, 2.48, -0.57, { segs: 10, rx: 0.5 });
  tube(b, 'rubber', [[-1.36, 2.55, -0.62], [-0.9, 2.42, -0.62], [-0.45, 2.55, -0.62]], 0.016, 6);
  for (const [x, z, ry] of [[-1.36, -1.36, 0], [1.36, -1.36, -HP], [1.36, 1.36, PI], [-1.36, 1.36, HP]] as [number, number, number][]) {
    b.push(x, 0, z, ry);
    b.beam('paint_white', [0, 2.3, 0.05], [0, 2.62, 0.4], 0.03);
    b.beam('paint_white', [0.05, 2.3, 0], [0.4, 2.62, 0], 0.03);
    b.pop();
  }
  sl(b, 'paint_teal', 0.7, 0.14, 0.04, 0, 2.71, -1.36, 0.015);
  pb(b, 'paint_white', 0.5, 0.03, 0.045, 0, 2.78, -1.36);
  b.railing([[-0.3, -1.38], [-1.38, -1.38], [-1.38, 1.38], [-0.32, 1.38]], DECK, 0.5);
  b.railing([[0.3, -1.38], [1.38, -1.38], [1.38, -0.2]], DECK, 0.5);
  b.railing([[1.38, 0.1], [1.38, 1.38], [0.42, 1.38]], DECK, 0.5);
  for (const [x, z] of [[-0.3, -1.38], [0.3, -1.38], [1.38, -0.2], [1.38, 0.1]] as [number, number][]) {
    sl(b, 'paint_teal', 0.05, 0.62, 0.05, x, DECK, z, 0.01);
    pb(b, 'glow_red', 0.02, 0.4, 0.02, x, 0.5, z);
  }

  // ---- effects
  const weld: V3 = [-0.2, FY + WH, 0.05];
  k.emit('arc', weld, 4);
  k.emit('sparks', weld, 0, 'cycle', 10);
  k.light([-0.2, 0.05, 0.05], '#9fd8ff', 1.1);
  k.light([0, 0.05, 0.05], '#fff1da', 1.6);
  return k.done();
}

/** Coal generator: boiler house, banded chimney, open turbine hall, transformer. 3 x 3. No output. */
export function coalGen(): ModelDef {
  const k = new ModelKit();
  const b = k.base;
  b.plinth(3, 3);

  // ---- boiler house: concrete base, grey cladding, black frame
  const HX = -0.63;
  const HZ = 0.225;
  sl(b, 'concrete', 1.5, 0.55, 1.45, HX, 0.16, HZ, 0.03);
  sl(b, 'paint_grey', 1.44, 1.72, 1.39, HX, 0.71, HZ, 0.03);
  sl(b, 'paint_black', 1.47, 0.05, 1.42, HX, 1.5, HZ, 0.012);
  for (const x of [-1.36, 0.1]) for (const z of [-0.48, 0.93]) col(b, 'paint_black', x, z, 0.71, 2.43, 0.1, PI / 4);
  for (const z of [-0.48, 0.93]) col(b, 'paint_black', HX, z, 0.71, 2.43, 0.08);
  for (const x of [-1.36, 0.1]) col(b, 'paint_black', x, HZ, 0.71, 2.43, 0.08, HP);
  sl(b, 'concrete_dark', 1.46, 0.06, 1.41, HX, 2.43, HZ, 0.01);
  for (const z of [-0.485, 0.935]) sl(b, 'paint_black', 1.5, 0.1, 0.05, HX, 2.45, z, 0.012);
  for (const x of [-1.36, 0.1]) sl(b, 'paint_black', 0.05, 0.1, 1.37, x, 2.45, HZ, 0.012);
  // windows (south and east)
  for (const x of [-1.12, -0.82, -0.52]) {
    bx(b, 'steel_dark', 0.25, 0.42, 0.03, x, 1.96, 0.926, 0.01);
    pb(b, 'window', 0.2, 0.36, 0.02, x, 1.96, 0.936);
    pb(b, 'steel_dark', 0.2, 0.02, 0.026, x, 1.96, 0.937);
  }
  for (const z of [-0.2, 0.25]) {
    bx(b, 'steel_dark', 0.03, 0.42, 0.25, 0.096, 1.96, z, 0.01);
    pb(b, 'window', 0.02, 0.36, 0.2, 0.106, 1.96, z);
    pb(b, 'steel_dark', 0.026, 0.02, 0.2, 0.107, 1.96, z);
  }
  bx(b, 'paint_black', 0.04, 0.84, 0.52, 0.125, 0.58, -0.12, 0.01);
  pb(b, 'steel_dark', 0.02, 0.74, 0.42, 0.14, 0.53, -0.12);
  for (let i = 0; i < 7; i++) pb(b, 'gunmetal', 0.012, 0.014, 0.42, 0.152, 0.22 + i * 0.1, -0.12);
  sl(b, 'hazard', 0.012, 0.05, 0.42, 0.152, 0.16, -0.12, 0, { uvScale: 4 });
  b.rod('steel', [-0.38, 0.72, 0.96], [-0.38, 2.4, 0.96], 0.03, 8);
  for (const y of [1.0, 1.6, 2.2]) pb(b, 'steel_dark', 0.08, 0.03, 0.05, -0.38, y, 0.945);
  b.vent(-0.35, 1.15, -0.475, 0.42, 0.3, PI);
  b.vent(-1.365, 1.15, -0.1, 0.42, 0.3, -HP);
  b.vent(-1.365, 1.15, 0.55, 0.42, 0.3, -HP);
  b.ladder(-1.43, 0.16, 0.6, 2.5, HP);
  for (const y of [0.9, 1.7, 2.3]) for (const z of [0.48, 0.72]) b.rod('steel', [-1.35, y, z], [-1.43, y, z], 0.012, 5);
  // firebox on the south face, one door open
  sl(b, 'paint_black', 0.72, 0.55, 0.08, -0.7, 0.16, 0.97, 0.015);
  bx(b, 'gunmetal', 0.22, 0.19, 0.04, -0.52, 0.5, 1.02, 0.012);
  pb(b, 'glow_orange', 0.14, 0.025, 0.01, -0.52, 0.5, 1.043);
  bx(b, 'steel_dark', 0.24, 0.21, 0.03, -0.86, 0.5, 1.02, 0.01);
  pb(b, 'glow_orange', 0.17, 0.14, 0.01, -0.86, 0.5, 1.036);
  b.push(-0.98, 0.5, 1.04, -1.25);
  bx(b, 'gunmetal', 0.22, 0.19, 0.035, 0.11, 0, 0.0, 0.012);
  b.pop();
  pb(b, 'glow_orange', 0.5, 0.04, 0.01, -0.7, 0.24, 1.014);
  for (const x of [-0.98, -0.42]) b.cyl('steel', 0.02, 0.6, x, 0.16, 1.03, { segs: 6 });
  // fuel gauge
  sl(b, 'gunmetal', 0.15, 0.64, 0.05, -1.2, 0.79, 0.95, 0.012);
  pb(b, 'glass', 0.09, 0.58, 0.01, -1.2, 1.11, 0.977);
  for (let i = 0; i <= 4; i++) pb(b, 'steel', 0.03, 0.008, 0.012, -1.26, 0.84 + i * 0.135, 0.98);
  sl(b, 'paint_yellow', 0.15, 0.06, 0.012, -1.2, 1.45, 0.95, 0.004);
  k.part(
    (p) => pb(p, 'glow_amber', 0.06, 0.54, 0.012, -1.19, 1.11, 0.984),
    [-1.19, 0.84, 0.984],
    (s, m) => A.scale(m, 1, Math.max(0.02, s.fill), 1),
  );

  // ---- roof: cooling fan under a grille, steam vent, mushroom vents
  const FX = -0.95;
  const FZ2 = 0.4;
  sl(b, 'steel_dark', 0.8, 0.12, 0.8, FX, 2.49, FZ2, 0.02);
  b.lathe('paint_grey', [[0.37, 0], [0.37, 0.22], [0.34, 0.22], [0.34, 0.01]], FX, 2.61, FZ2, { segs: 24 });
  b.cyl('gunmetal', 0.34, 0.01, FX, 2.62, FZ2, { segs: 20 });
  b.cyl('steel_dark', 0.09, 0.1, FX, 2.62, FZ2, { segs: 12 });
  for (let i = 0; i < 3; i++) b.rod('steel_dark', [FX + Math.cos((i * 2 * PI) / 3) * 0.34, 2.66, FZ2 - Math.sin((i * 2 * PI) / 3) * 0.34], [FX, 2.68, FZ2], 0.012, 5);
  k.part(
    (p) => {
      p.cyl('gunmetal', 0.07, 0.06, FX, 2.7, FZ2, { segs: 12 });
      for (let i = 0; i < 5; i++) {
        p.push(FX, 2.73, FZ2, (i / 5) * PI * 2);
        pb(p, 'steel', 0.25, 0.012, 0.09, 0.18, 0, 0, { rx: 0.4 });
        p.pop();
      }
    },
    [FX, 0, FZ2],
    (s, m) => A.rotY(m, s.clock * 6),
  );
  b.torus('steel', 0.355, 0.012, FX, 2.83, FZ2, { segs: 24, tubeSegs: 4 });
  for (let i = -3; i <= 3; i++) {
    const o = i * 0.095;
    const h = Math.sqrt(Math.max(0, 0.355 * 0.355 - o * o));
    b.rod('steel', [FX + o, 2.83, FZ2 - h], [FX + o, 2.83, FZ2 + h], 0.007, 4);
  }
  b.rod('steel', [FX - 0.355, 2.83, FZ2], [FX + 0.355, 2.83, FZ2], 0.009, 4);
  // steam vent with silencer
  b.cyl('steel', 0.04, 0.5, -0.2, 2.49, 0.68, { segs: 10 });
  b.cyl('steel_dark', 0.08, 0.24, -0.2, 2.84, 0.68, { segs: 14 });
  b.lathe('steel_dark', [[0.08, 0], [0.05, 0.05], [0.035, 0.08], [0.035, 0.1]], -0.2, 3.08, 0.68, { segs: 14 });
  wheel(b, -0.2, 2.72, 0.6, 0.045);
  b.cyl('paint_red', 0.025, 0.12, -0.32, 2.49, 0.68, { segs: 8 });
  for (const [x, z] of [[-0.35, -0.15], [-0.15, 0.25]] as [number, number][]) {
    b.cyl('steel_dark', 0.04, 0.12, x, 2.49, z, { segs: 10 });
    b.lathe('paint_grey', [[0.1, 0], [0.09, 0.04], [0.04, 0.07], [0.001, 0.07]], x, 2.6, z, { segs: 12 });
  }
  b.cyl('gunmetal', 0.045, 0.08, 0.02, 2.55, -0.4, { segs: 10 });
  k.lamp = [0.02, 2.71, -0.4];

  // ---- chimney, red and white bands, catwalk
  const CX = -0.95;
  const CZ = -1.02;
  const rr = (y: number) => 0.27 - (y - 0.46) * 0.0173;
  sl(b, 'concrete', 0.66, 0.3, 0.66, CX, 0.16, CZ, 0.04);
  b.cyl('concrete', rr(0.46), 2.9, CX, 0.46, CZ, { r2: rr(3.36), segs: 20 });
  for (let i = 0; i < 6; i++) {
    const y0 = 3.36 + i * 0.17;
    b.cyl(i % 2 ? 'paint_white' : 'paint_red', rr(y0), 0.17, CX, y0, CZ, { r2: rr(y0 + 0.17), segs: 20, open: true });
  }
  const rt = rr(4.38);
  b.lathe('paint_black', [[rt - 0.005, 0], [rt + 0.025, 0.02], [rt + 0.025, 0.12], [rt - 0.035, 0.12], [rt - 0.035, -0.12]], CX, 4.38, CZ, { segs: 20 });
  b.cyl('paint_black', rt - 0.03, 0.01, CX, 4.28, CZ, { segs: 12 });
  for (const a of [0.6, 0.6 + PI]) pb(b, 'glow_red', 0.03, 0.03, 0.03, CX + Math.cos(a) * (rt + 0.03), 4.52, CZ - Math.sin(a) * (rt + 0.03));
  for (const y of [1.2, 2.2]) b.cyl('paint_black', rr(y) + 0.008, 0.05, CX, y, CZ, { segs: 20, open: true });
  const rc = rr(3.2);
  b.lathe('steel_dark', [[rc, 0], [0.45, 0], [0.45, 0.03], [rc, 0.03]], CX, 3.17, CZ, { segs: 24 });
  ringRail(b, CX, 3.2, CZ, 0.44, PI * 2, 0, 0.26, 'paint_yellow', 10);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * PI * 2;
    b.rod('steel_dark', [CX + Math.cos(a) * rr(2.9), 2.9, CZ - Math.sin(a) * rr(2.9)], [CX + Math.cos(a) * 0.42, 3.17, CZ - Math.sin(a) * 0.42], 0.014, 5);
  }
  b.ladder(CX - 0.36, 0.46, CZ, 2.74, HP);
  for (const y of [1.0, 2.0, 2.9]) for (const dz of [-0.12, 0.12]) b.rod('steel', [CX - rr(y), y, CZ + dz], [CX - 0.36, y, CZ + dz], 0.012, 5);
  // flue from the boiler house
  bx(b, 'steel_dark', 0.32, 0.34, 0.34, CX, 1.92, -0.63, 0.02);
  for (const z of [-0.48, -0.78]) bx(b, 'paint_black', 0.38, 0.4, 0.03, CX, 1.92, z, 0.008);

  // ---- open turbine hall with generator set and crane
  const TX = 0.85;
  const TY = 0.8;
  sl(b, 'concrete', 0.96, 0.3, 1.24, TX, 0.16, 0.22, 0.03);
  for (const z of [-0.2, 0.15, 0.55]) sl(b, 'paint_black', 0.5, 0.06, 0.12, TX, 0.46, z, 0.01);
  cz(b, 'paint_grey', 0.3, 0.62, TX, TY, -0.02, 24);
  for (const z of [-0.26, -0.13, 0, 0.13]) b.cyl('paint_black', 0.312, 0.035, TX, TY, z, { rx: HP, center: true, segs: 24, open: true });
  b.lathe('paint_grey', [[0.3, 0], [0.27, 0.07], [0.17, 0.13], [0.001, 0.15]], TX, TY, -0.33, { segs: 24, rx: -HP });
  cz(b, 'paint_black', 0.13, 0.14, TX, TY, -0.52, 16);
  cz(b, 'gunmetal', 0.1, 0.03, TX, TY, -0.6, 14);
  pb(b, 'paint_yellow', 0.05, 0.05, 0.005, TX, TY + 0.16, -0.476);
  cz(b, 'chrome', 0.07, 0.06, TX, TY, 0.32, 14);
  b.lathe('steel', [[0.001, 0], [0.2, 0], [0.24, 0.04], [0.25, 0.2], [0.3, 0.24], [0.31, 0.42], [0.22, 0.48], [0.001, 0.48]], TX, TY, 0.35, { segs: 24, rx: HP });
  pb(b, 'steel_dark', 0.68, 0.03, 0.4, TX, TY, 0.6);
  for (let i = 0; i < 4; i++) for (const sx of [-1, 1]) b.cyl('steel', 0.012, 0.025, TX + sx * 0.32, TY + 0.015, 0.45 + i * 0.09, { segs: 6 });
  // main steam line from the boiler house
  tube(b, 'steel', [[0.1, 1.75, 0.55], [TX, 1.75, 0.55], [TX, TY + 0.28, 0.55]], 0.055, 10);
  for (const p of [[0.3, 1.75, 0.55], [TX, 1.4, 0.55]] as V3[]) b.cyl('steel_dark', 0.075, 0.04, p[0], p[1], p[2], p[1] > 1.6 ? { rz: HP, center: true, segs: 14 } : { center: true, segs: 14 });
  wheel(b, TX + 0.1, 1.4, 0.55, 0.05);
  b.rod('steel', [TX, 1.4, 0.55], [TX + 0.1, 1.4, 0.55], 0.01, 5);
  tube(b, 'paint_black', [[0.1, 0.62, 0.72], [0.45, 0.62, 0.72], [0.6, TY, 0.72]], 0.035, 8);
  // frame and crane
  for (const x of [0.38, 1.36]) for (const z of [-0.43, 0.86]) col(b, 'paint_black', x, z, 0.16, 1.88, 0.09, HP);
  for (const x of [0.38, 1.36]) hb(b, 'steel_dark', 'z', x, 1.93, 0.215, 1.38, 0.1);
  for (const z of [-0.43, 0.86]) hb(b, 'steel_dark', 'x', TX + 0.02, 1.93, z, 0.98, 0.08);
  b.beam('steel_dark', [1.36, 0.3, -0.43], [1.36, 1.8, 0.86], 0.03);
  b.beam('steel_dark', [1.36, 0.3, 0.86], [1.36, 1.8, -0.43], 0.03);
  bx(b, 'paint_yellow', 1.06, 0.09, 0.13, TX + 0.02, 2.03, 0.05, 0.02);
  for (const x of [0.38, 1.36]) bx(b, 'paint_black', 0.12, 0.08, 0.3, x, 2.02, 0.05, 0.015);
  bx(b, 'gunmetal', 0.2, 0.1, 0.18, TX, 2.12, 0.05, 0.02);
  b.rod('steel_dark', [TX, 2.0, 0.05], [TX, 1.42, 0.05], 0.008, 4);
  bx(b, 'paint_yellow', 0.08, 0.1, 0.06, TX, 1.38, 0.05, 0.015);
  b.torus('steel_dark', 0.03, 0.008, TX, 1.3, 0.05, { segs: 10, tubeSegs: 4, arc: PI * 1.4, rx: 0 });

  // ---- transformer yard (north-east)
  const XX = 0.92;
  const XZ = -1.0;
  sl(b, 'concrete', 0.92, 0.08, 0.8, XX, 0.16, -1.02, 0.02);
  sl(b, 'paint_grey', 0.5, 0.56, 0.42, XX, 0.24, XZ, 0.025);
  sl(b, 'paint_black', 0.54, 0.04, 0.46, XX, 0.8, XZ, 0.01);
  for (const sx of [-1, 1]) {
    for (let i = 0; i < 5; i++) pb(b, 'paint_grey', 0.11, 0.44, 0.016, XX + sx * 0.3, 0.52, XZ - 0.15 + i * 0.075);
    for (const y of [0.32, 0.72]) cz(b, 'paint_grey', 0.02, 0.34, XX + sx * 0.3, y, XZ, 8);
  }
  sl(b, 'hazard', 0.16, 0.12, 0.01, XX, 0.45, XZ - 0.215, 0, { uvScale: 4 });
  cx(b, 'paint_grey', 0.07, 0.38, XX, 1.04, XZ - 0.17, 14);
  for (const x of [XX - 0.14, XX + 0.14]) b.rod('steel_dark', [x, 0.84, XZ - 0.17], [x, 0.98, XZ - 0.17], 0.015, 6);
  const sheds: [number, number][] = [[0.035, 0], [0.06, 0.02], [0.035, 0.05], [0.06, 0.07], [0.035, 0.1], [0.06, 0.12], [0.035, 0.15], [0.055, 0.17], [0.03, 0.22], [0.001, 0.22]];
  for (const x of [XX - 0.15, XX, XX + 0.15]) {
    b.lathe('paint_white', sheds, x, 0.84, XZ + 0.08, { segs: 10 });
    b.cyl('steel', 0.022, 0.06, x, 1.06, XZ + 0.08, { segs: 8 });
    tube(b, 'copper', [[x, 1.11, XZ + 0.08], [x, 1.06, XZ - 0.2], [x, 1.3, XZ - 0.36]], 0.011, 5, 10);
  }
  for (const x of [0.58, 1.26]) col(b, 'steel_dark', x, -1.36, 0.24, 1.42, 0.07);
  hb(b, 'steel_dark', 'x', XX, 1.38, -1.36, 0.76, 0.07);
  for (const x of [XX - 0.15, XX, XX + 0.15]) b.lathe('paint_white', sheds.slice(0, 7).concat([[0.001, 0.15]]), x, 1.18, -1.36, { segs: 10 });
  bx(b, 'paint_black', 0.14, 0.1, 0.42, XX, 0.51, -0.6, 0.015);

  // ---- coal intake hopper, inclined belt, head house
  sl(b, 'steel_dark', 0.48, 0.3, 0.46, 1.05, 0.16, 1.18, 0.02);
  b.lathe('paint_grey', [[0.12, 0], [0.33, 0.3], [0.35, 0.33], [0.33, 0.33], [0.31, 0.3], [0.1, 0.01]], 1.05, 0.46, 1.18, { segs: 4, ry: PI / 4 });
  for (const [x, z] of [[0.98, 1.12], [1.1, 1.22], [1.04, 1.28], [1.15, 1.1], [0.95, 1.25], [1.13, 1.3]] as [number, number][])
    b.add('rubber', new THREE.DodecahedronGeometry(0.065, 0), x, 0.7, z, { ry: x * 7 });
  sl(b, 'steel_dark', 0.16, 0.3, 0.36, 1.38, 0.16, 1.18, 0.015);
  bx(b, 'gunmetal', 0.02, 0.22, 0.3, 1.465, 0.31, 1.18, 0.005);
  for (let i = 0; i < 3; i++) pb(b, 'rubber', 0.012, 0.2, 0.09, 1.48, 0.3, 1.09 + i * 0.09);
  const cb: V3 = [0.92, 0.52, 1.18];
  const ct: V3 = [-0.12, 1.42, 1.18];
  const cdx = ct[0] - cb[0];
  const cdy = ct[1] - cb[1];
  const cl = Math.hypot(cdx, cdy);
  const ca = Math.atan2(cdy, cdx);
  const cu: [number, number] = [cdx / cl, cdy / cl];
  const cn: [number, number] = [cu[1], -cu[0]]; // belt normal, pointing up
  for (const z of [1.05, 1.31]) b.beam('steel_dark', [cb[0], cb[1], z], [ct[0], ct[1], z], 0.045);
  bx(b, 'rubber', cl, 0.02, 0.22, (cb[0] + ct[0]) / 2, (cb[1] + ct[1]) / 2, 1.18, 0, { rz: ca });
  for (let i = 1; i < 6; i++) {
    const f = i / 6;
    b.rod('steel', [cb[0] + cdx * f - cn[0] * 0.03, cb[1] + cdy * f - cn[1] * 0.03, 1.07], [cb[0] + cdx * f - cn[0] * 0.03, cb[1] + cdy * f - cn[1] * 0.03, 1.29], 0.018, 6);
  }
  for (const f of [0.3, 0.68]) {
    const x = cb[0] + cdx * f;
    const y = cb[1] + cdy * f - 0.05;
    for (const z of [1.07, 1.29]) b.rod('paint_black', [x, 0.16, z], [x, y, z], 0.022, 6);
    b.rod('steel_dark', [x, 0.3, 1.07], [x, y - 0.05, 1.29], 0.012, 4);
  }
  const NL = 9;
  const SP = cl / NL;
  k.part(
    (p) => {
      for (let i = 0; i < NL; i++) {
        const f = (i + 0.5) * SP;
        p.add('rubber', new THREE.DodecahedronGeometry(0.04, 0), cb[0] + cu[0] * f + cn[0] * 0.04, cb[1] + cu[1] * f + cn[1] * 0.04, 1.18 + (i % 2 ? 0.04 : -0.035), { ry: i });
      }
    },
    [0, 0, 0],
    (s, m) => {
      const o = fract(s.clock * 0.6) * SP;
      return A.move(m, cu[0] * o, cu[1] * o, 0);
    },
  );
  sl(b, 'paint_grey', 0.44, 0.52, 0.42, -0.1, 1.25, 1.12, 0.02);
  sl(b, 'paint_black', 0.48, 0.05, 0.46, -0.1, 1.77, 1.12, 0.012);
  col(b, 'paint_black', -0.1, 1.28, 0.16, 1.25, 0.08, HP);
  b.vent(-0.1, 1.55, 1.335, 0.26, 0.16);

  // ---- effects
  k.emit('darksmoke', [CX, 4.56, CZ], 3);
  k.emit('embers', [-0.86, 0.48, 1.08], 2.5);
  k.emit('steam', [-0.2, 3.2, 0.68], 0, 'cycle', 4);
  k.emit('steam', [TX, TY + 0.3, 0.78], 1);
  k.light([-0.7, 0.05, 1.3], '#ff6a20', 1.5);
  return k.done();
}

/** Partial annular deck around (x, z) at height y; angles as in ringRail. */
function deck(b: Builder, x: number, y: number, z: number, r0: number, r1: number, arc: number, start: number) {
  const segs = Math.max(6, Math.round((24 * arc) / (PI * 2)));
  const pts = [new THREE.Vector2(r0, 0), new THREE.Vector2(r1, 0), new THREE.Vector2(r1, 0.035), new THREE.Vector2(r0, 0.035)];
  b.add('steel_dark', new THREE.LatheGeometry(pts, segs, HP - start - arc, arc), x, y, z);
  const n = Math.max(3, Math.round(arc / 0.8));
  for (let i = 0; i <= n; i++) {
    const a = start + (arc * i) / n;
    const c = Math.cos(a);
    const sn = Math.sin(a);
    b.rod('steel_dark', [x + c * r0, y - 0.25, z + sn * r0], [x + c * (r1 - 0.03), y, z + sn * (r1 - 0.03)], 0.012, 4);
  }
}

/** Caged ladder on a round vessel at (cx, cz), r from its axis at angle a (as in ringRail). */
function caged(b: Builder, cx: number, cz: number, r: number, a: number, y: number, h: number) {
  const x = cx + Math.cos(a) * r;
  const z = cz + Math.sin(a) * r;
  const ry = -HP - a;
  b.ladder(x, y, z, h, ry);
  for (let yy = y + 0.9; yy < y + h - 0.1; yy += 0.45) b.torus('steel', 0.17, 0.008, x, yy, z, { arc: PI, segs: 8, tubeSegs: 4, rz: PI - ry });
}

/** Glowing sight glass on a vertical surface facing direction a (ringRail angles). */
function sight(b: Builder, x: number, y: number, z: number, a: number, mat: MatKey = 'glow_amber') {
  const c = Math.cos(a);
  const sn = Math.sin(a);
  b.push(x, y, z, -a + HP);
  b.cyl('steel_dark', 0.05, 0.03, 0, 0, 0.01, { rx: HP, center: true, segs: 10 });
  b.cyl(mat, 0.032, 0.012, 0, 0, 0.028, { rx: HP, center: true, segs: 10 });
  b.pop();
  return [x + c * 0.03, y, z + sn * 0.03] as V3;
}

/** Refinery: two distillation columns, a pressure sphere, pipe rack, exchangers and a flare. 3 x 3. */
export function refinery(): ModelDef {
  const k = new ModelKit();
  const b = k.base;
  b.plinth(3, 3);
  sl(b, 'concrete_dark', 1.1, 0.04, 1.06, 0.8, 0.16, -0.72, 0.01);
  for (const z of [-1.27, -0.17]) sl(b, 'concrete', 1.1, 0.1, 0.05, 0.8, 0.16, z, 0.015);
  sl(b, 'concrete', 0.05, 0.1, 1.06, 1.33, 0.16, -0.72, 0.015);

  // ---- column 1 (tall)
  const AX = -0.72;
  const AZ = 0.72;
  b.cyl('concrete', 0.4, 0.22, AX, 0.16, AZ, { segs: 8 });
  b.cyl('steel_dark', 0.31, 0.32, AX, 0.38, AZ, { segs: 20 });
  bx(b, 'gunmetal', 0.16, 0.2, 0.06, AX, 0.52, AZ + 0.29, 0.02);
  b.cyl('paint_white', 0.3, 4.2, AX, 0.7, AZ, { segs: 24 });
  b.lathe('paint_white', [[0.3, 0], [0.27, 0.1], [0.18, 0.18], [0.001, 0.21]], AX, 4.9, AZ, { segs: 24 });
  for (const y of [1.3, 2.25, 3.3, 3.85, 4.75]) b.cyl('paint_olive', 0.307, 0.08, AX, y, AZ, { segs: 24, open: true });
  for (const y of [2.42, 4.02]) {
    deck(b, AX, y, AZ, 0.3, 0.56, PI * 1.5, PI / 4);
    ringRail(b, AX, y + 0.035, AZ, 0.54, PI * 1.5, PI / 4, 0.3, 'paint_yellow', 9);
  }
  caged(b, AX, AZ, 0.42, PI, 0.38, 2.06);
  caged(b, AX, AZ, 0.42, PI * 1.5, 2.45, 1.6);
  caged(b, AX, AZ, 0.42, PI / 4 + 0.4, 4.05, 0.95);
  deck(b, AX, 4.86, AZ, 0.3, 0.52, 1.3, PI / 4 + 0.4 - 0.65);
  ringRail(b, AX, 4.895, AZ, 0.5, 1.3, PI / 4 + 0.4 - 0.65, 0.3, 'paint_yellow', 4);
  sight(b, AX, 1.05, AZ + 0.3, HP);
  sight(b, AX - 0.21, 3.0, AZ + 0.21, PI * 0.75);
  sight(b, AX + 0.3, 1.8, AZ, 0);
  // top davit and the overhead vapour line down to the rack
  b.rod('steel', [AX - 0.1, 5.06, AZ + 0.12], [AX - 0.1, 5.38, AZ + 0.12], 0.018, 6);
  b.rod('steel', [AX - 0.1, 5.36, AZ + 0.12], [AX - 0.34, 5.36, AZ + 0.12], 0.013, 5);
  b.rod('steel_dark', [AX - 0.34, 5.36, AZ + 0.12], [AX - 0.34, 5.22, AZ + 0.12], 0.005, 4);
  b.cyl('paint_olive', 0.07, 0.05, AX, 5.08, AZ, { segs: 12 });
  tube(b, 'paint_olive', [[AX, 5.1, AZ], [AX, 5.32, AZ], [AX + 0.38, 5.32, AZ], [AX + 0.38, 1.62, AZ], [AX + 0.38, 1.62, 0.05], [AX + 0.38, 1.5, 0.05]], 0.05, 8, 10);
  for (const y of [1.2, 2.1, 3.0, 3.9, 4.8]) b.rod('steel_dark', [AX + 0.3, y, AZ], [AX + 0.38, y, AZ], 0.012, 4);
  tube(b, 'paint_yellow', [[AX + 0.2, 0.9, AZ - 0.22], [AX + 0.36, 0.9, AZ - 0.42], [AX + 0.36, 1.08, -0.06], [AX + 0.36, 1.1, -0.06]], 0.032, 8);

  // ---- column 2 (short)
  const BX = 0.32;
  const BZ = 0.92;
  b.cyl('concrete', 0.32, 0.2, BX, 0.16, BZ, { segs: 8 });
  b.cyl('steel_dark', 0.25, 0.3, BX, 0.36, BZ, { segs: 18 });
  b.cyl('paint_white', 0.24, 2.84, BX, 0.66, BZ, { segs: 22 });
  b.lathe('paint_white', [[0.24, 0], [0.22, 0.08], [0.14, 0.15], [0.001, 0.17]], BX, 3.5, BZ, { segs: 22 });
  for (const y of [1.2, 2.0, 3.25]) b.cyl('paint_olive', 0.247, 0.08, BX, y, BZ, { segs: 22, open: true });
  deck(b, BX, 2.62, BZ, 0.24, 0.48, PI * 1.5, -PI / 4);
  ringRail(b, BX, 2.655, BZ, 0.46, PI * 1.5, -PI / 4, 0.3, 'paint_yellow', 8);
  caged(b, BX, BZ, 0.36, 0, 0.36, 2.28);
  sight(b, BX, 1.55, BZ + 0.24, HP);
  sight(b, BX - 0.24, 2.4, BZ, PI);
  tube(b, 'paint_yellow', [[BX, 3.64, BZ], [BX, 3.8, BZ], [BX, 3.8, BZ - 0.33], [BX, 1.62, BZ - 0.33], [BX, 1.62, 0.05], [BX, 1.5, 0.05]], 0.042, 8, 10);
  for (const y of [1.0, 1.9, 2.9]) b.rod('steel_dark', [BX, y, BZ - 0.24], [BX, y, BZ - 0.33], 0.012, 4);
  b.cyl('steel', 0.03, 0.18, BX + 0.1, 3.6, BZ + 0.05, { segs: 8 });

  // ---- pressure sphere on legs
  const SX = 0.82;
  const SZ = -0.72;
  const SY = 1.08;
  b.sphere('paint_white', 0.44, SX, SY, SZ, { segs: 22 });
  b.torus('paint_olive', 0.443, 0.016, SX, SY, SZ, { segs: 28, tubeSegs: 4 });
  const legs: [number, number][] = [];
  for (let i = 0; i < 6; i++) {
    const a = PI / 6 + (i * PI) / 3;
    legs.push([SX + Math.cos(a) * 0.41, SZ + Math.sin(a) * 0.41]);
  }
  legs.forEach(([x, z], i) => {
    sl(b, 'concrete', 0.12, 0.06, 0.12, x, 0.2, z, 0.015);
    b.cyl('paint_olive', 0.034, SY - 0.26, x, 0.26, z, { segs: 8 });
    const [nx, nz] = legs[(i + 1) % 6];
    b.rod('steel_dark', [x, 0.35, z], [nx, 0.9, nz], 0.011, 4);
    b.rod('steel_dark', [x, 0.9, z], [nx, 0.35, nz], 0.011, 4);
  });
  b.cyl('steel_dark', 0.16, 0.03, SX, SY + 0.43, SZ, { segs: 16 });
  ringRail(b, SX, SY + 0.46, SZ, 0.15, PI * 2, 0, 0.18, 'paint_yellow', 6);
  for (const dx of [-0.06, 0.06]) b.cyl('steel', 0.022, 0.12, SX + dx, SY + 0.46, SZ - 0.04, { segs: 8 });
  tube(b, 'paint_yellow', [[SX + 0.06, SY + 0.44, SZ + 0.06], [SX + 0.06, 1.66, SZ + 0.06], [SX + 0.06, 1.66, -0.1], [SX + 0.06, 1.56, -0.1]], 0.032, 8);
  tube(b, 'paint_olive', [[SX, SY - 0.42, SZ], [SX, 0.4, SZ], [0.42, 0.4, SZ], [0.42, 0.4, -0.28], [0.42, 1.06, -0.28], [0.42, 1.06, -0.1]], 0.035, 8);
  sight(b, SX - 0.36, SY - 0.25, SZ + 0.0, PI, 'glow_green');

  // ---- stacked heat exchangers and the pump (north-west)
  const EX = -1.08;
  for (const y of [0.5, 0.9]) {
    cz(b, 'steel', 0.16, 0.8, EX, y, -0.78, 18);
    cz(b, 'paint_olive', 0.185, 0.05, EX, y, -1.2, 18);
    cz(b, 'paint_olive', 0.165, 0.12, EX, y, -1.29, 18);
    cz(b, 'paint_olive', 0.185, 0.05, EX, y, -0.36, 18);
    b.lathe('paint_olive', [[0.165, 0], [0.12, 0.06], [0.001, 0.08]], EX, y, -0.335, { segs: 18, rx: HP });
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * PI * 2;
      b.cyl('steel', 0.012, 0.07, EX + Math.cos(a) * 0.175, y + Math.sin(a) * 0.175, -1.2, { rx: HP, center: true, segs: 5 });
    }
  }
  for (const z of [-1.05, -0.5]) {
    sl(b, 'concrete_dark', 0.36, 0.2, 0.12, EX, 0.16, z, 0.02);
    pb(b, 'steel_dark', 0.22, 0.12, 0.08, EX, 0.7, z);
  }
  cz(b, 'steel', 0.05, 0.12, EX, 0.7, -0.9, 10);
  tube(b, 'paint_yellow', [[EX, 1.04, -0.55], [EX, 1.12, -0.55], [EX, 1.12, -0.1], [EX, 1.06, -0.1]], 0.034, 8);
  tube(b, 'paint_olive', [[EX, 1.04, -1.05], [EX, 1.25, -1.05], [EX + 0.25, 1.25, -1.05], [EX + 0.25, 1.25, -0.1], [EX + 0.25, 1.5, -0.1]], 0.03, 8);
  sight(b, EX + 0.165, 0.5, -0.95, 0);
  // pump: motor, rotating coupling, volute
  sl(b, 'steel_dark', 0.62, 0.05, 0.24, -0.58, 0.16, -1.12, 0.01);
  cx(b, 'paint_olive', 0.085, 0.24, -0.44, 0.33, -1.12, 14);
  for (let i = 0; i < 4; i++) cx(b, 'steel_dark', 0.092, 0.012, -0.52 + i * 0.05, 0.33, -1.12, 14);
  cx(b, 'steel_dark', 0.07, 0.04, -0.3, 0.33, -1.12, 12);
  pb(b, 'steel_dark', 0.2, 0.09, 0.14, -0.44, 0.255, -1.12);
  cx(b, 'paint_yellow', 0.1, 0.1, -0.76, 0.33, -1.12, 16);
  b.cyl('paint_yellow', 0.04, 0.12, -0.76, 0.42, -1.12, { segs: 10 });
  pb(b, 'steel_dark', 0.12, 0.1, 0.14, -0.76, 0.26, -1.12);
  tube(b, 'paint_yellow', [[-0.76, 0.52, -1.12], [-0.76, 1.08, -1.12], [-0.76, 1.08, -0.1]], 0.034, 8);
  tube(b, 'paint_olive', [[EX, 0.42, -1.33], [EX, 0.33, -1.42], [-0.86, 0.33, -1.42], [-0.86, 0.33, -1.12], [-0.82, 0.33, -1.12]], 0.03, 8);
  wheel(b, -0.76, 0.8, -1.12, 0.045);
  k.part(
    (p) => {
      cx(p, 'steel', 0.02, 0.2, -0.6, 0.33, -1.12, 8);
      cx(p, 'paint_yellow', 0.055, 0.04, -0.6, 0.33, -1.12, 14);
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * PI * 2;
        pb(p, 'gunmetal', 0.05, 0.018, 0.018, -0.6, 0.33 + Math.sin(a) * 0.036, -1.12 + Math.cos(a) * 0.036);
      }
    },
    [-0.6, 0.33, -1.12],
    (s, m) => A.rotX(m, s.clock * 14),
  );

  // ---- pipe rack along x
  for (const x of [-1.25, -0.25, 0.7, 1.3]) {
    for (const z of [-0.16, 0.12]) col(b, 'steel_dark', x, z, 0.16, 1.47, 0.07);
    for (const y of [1.0, 1.42]) hb(b, 'steel_dark', 'z', x, y, -0.02, 0.36, 0.06);
    b.beam('steel_dark', [x, 0.3, -0.16], [x, 0.95, 0.12], 0.025);
  }
  for (const z of [-0.16, 0.12]) hb(b, 'steel_dark', 'x', 0.025, 1.47, z, 2.6, 0.05);
  const runs: [MatKey, number, number, number][] = [
    ['paint_olive', 0.055, 1.505, -0.1],
    ['paint_yellow', 0.04, 1.49, 0.0],
    ['steel', 0.035, 1.485, 0.08],
    ['paint_yellow', 0.035, 1.065, -0.1],
    ['paint_olive', 0.045, 1.075, 0.03],
  ];
  for (const [mat, r, y, z] of runs) {
    cx(b, mat, r, 2.7, 0, y, z, 10);
    for (const x of [-0.75, 0.25, 1.05]) cx(b, mat, r + 0.016, 0.03, x, y, z, 10);
  }
  wheel(b, -0.5, 1.6, -0.1, 0.05);
  wheel(b, 0.5, 1.58, 0.0, 0.04, 'paint_yellow');
  // flare header and product line into the chute
  tube(b, 'paint_olive', [[1.3, 1.505, -0.1], [1.3, 1.62, 0.2], [1.3, 1.62, 1.05], [1.24, 1.62, 1.2]], 0.045, 8, 10);
  tube(b, 'paint_yellow', [[0.05, 1.065, -0.1], [0.05, 1.065, -0.85], [0.05, 0.62, -1.08], [0.05, 0.46, -1.08]], 0.035, 8);
  sl(b, 'paint_olive', 0.34, 0.26, 0.24, 0.02, 0.16, -1.08, 0.02);
  b.vent(0.02, 0.29, -0.955, 0.22, 0.12);
  b.outputChute(0, -1.44);

  // ---- flare stack on a lattice tower (south-east corner)
  const GX = 1.2;
  const GZ = 1.2;
  sl(b, 'concrete', 0.4, 0.12, 0.4, GX, 0.16, GZ, 0.02);
  b.cyl('steel', 0.055, 5.1, GX, 0.28, GZ, { segs: 10 });
  for (const y of [4.55, 4.95]) b.cyl('paint_red', 0.058, 0.16, GX, y, GZ, { segs: 10, open: true });
  b.cyl('steel_dark', 0.075, 0.12, GX, 5.36, GZ, { segs: 12 });
  b.cyl('steel_dark', 0.11, 0.02, GX, 5.42, GZ, { segs: 12, open: true });
  b.rod('copper', [GX + 0.07, 0.3, GZ], [GX + 0.07, 5.45, GZ], 0.008, 4);
  const leg = (i: number, y: number): V3 => {
    const a = PI / 4 + (i * 2 * PI) / 3;
    const r = 0.25 - (y / 4.4) * 0.17;
    return [GX + Math.cos(a) * r, y, GZ + Math.sin(a) * r];
  };
  for (let i = 0; i < 3; i++) {
    b.beam('steel_dark', leg(i, 0.22), leg(i, 4.4), 0.03);
    const lv = [0.22, 1.25, 2.25, 3.3, 4.4];
    for (let j = 0; j < lv.length; j++) {
      b.beam('steel_dark', leg(i, lv[j]), leg((i + 1) % 3, lv[j]), 0.018);
      if (j < lv.length - 1) b.beam('steel_dark', leg(i, lv[j]), leg((i + 1) % 3, lv[j + 1]), 0.013);
    }
  }
  k.part(
    (p) => p.cyl('glow_orange', 0.05, 0.24, GX, 5.44, GZ, { r2: 0.0, segs: 8 }),
    [GX, 5.44, GZ],
    (s, m) => {
      const f = 0.3 + 0.7 * clamp01(s.speed * 2);
      const fl = 0.85 + 0.15 * Math.sin(s.t * 23 + s.seed * 9) + 0.1 * Math.sin(s.t * 41);
      return A.scale(m, f, f * fl, f);
    },
  );

  // ---- analyzer house with the status lamp
  sl(b, 'paint_white', 0.46, 0.5, 0.42, 1.15, 0.16, 0.42, 0.025);
  sl(b, 'paint_olive', 0.52, 0.04, 0.48, 1.15, 0.66, 0.42, 0.012);
  bx(b, 'paint_olive', 0.02, 0.36, 0.2, 0.915, 0.36, 0.48, 0.006);
  sl(b, 'steel_dark', 0.22, 0.16, 0.1, 1.08, 0.36, 0.16, 0.015);
  b.cyl('gunmetal', 0.05, 0.012, 1.08, 0.44, 0.105, { rx: HP, center: true, segs: 12 });
  pb(b, 'glow_green', 0.008, 0.03, 0.03, 0.912, 0.5, 0.3);
  tube(b, 'copper', [[1.0, 0.66, 0.4], [1.0, 1.05, 0.4], [1.0, 1.05, 0.12]], 0.012, 5);
  b.cyl('gunmetal', 0.045, 0.08, 1.3, 0.7, 0.54, { segs: 10 });
  k.lamp = [1.3, 0.86, 0.54];

  // ---- effects
  k.emit('flame', [GX, 5.55, GZ], 4);
  k.emit('smoke', [GX, 5.75, GZ], 1);
  k.emit('steam', [SX - 0.06, SY + 0.6, SZ - 0.04], 0, 'cycle', 2);
  k.light([1.0, 0.05, 1.0], '#ff8a3a', 2.0);
  k.light([AX, 0.05, AZ + 0.5], '#ffa63a', 0.8);
  return k.done();
}
