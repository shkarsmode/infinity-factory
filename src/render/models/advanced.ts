import * as THREE from 'three';
import type { Builder, V3 } from '../geo';
import type { MatKey } from '../materials';
import { A, ModelKit, type AnimState, type EngineModel, type ModelDef } from './types';

// Late-game models: quantum fabricator, solar array, fusion reactor and the
// Infinity Engine. Model space: footprint centred on the origin, ground at
// y = 0, the output side (rotation 0) faces -z. One tile = one unit.

const PI = Math.PI;
const TAU = PI * 2;

interface Rot {
  rx?: number;
  ry?: number;
  rz?: number;
}

// ---------------------------------------------------------------------------
// Local modelling helpers
// ---------------------------------------------------------------------------

/** Chamfered box: 44 flat-shaded triangles (a rounded box costs 300). */
function chamferGeo(w: number, h: number, d: number, c: number): THREE.BufferGeometry {
  const H = [w / 2, h / 2, d / 2];
  const cc = Math.min(c, H[0] * 0.9, H[1] * 0.9, H[2] * 0.9);
  const pos: number[] = [];
  const nor: number[] = [];
  const tri = (a: number[], b: number[], e: number[]) => {
    let p = b;
    let q = e;
    let nx = (b[1] - a[1]) * (e[2] - a[2]) - (b[2] - a[2]) * (e[1] - a[1]);
    let ny = (b[2] - a[2]) * (e[0] - a[0]) - (b[0] - a[0]) * (e[2] - a[2]);
    let nz = (b[0] - a[0]) * (e[1] - a[1]) - (b[1] - a[1]) * (e[0] - a[0]);
    // the shape is convex and centred: make every face point away from the centre
    if (nx * (a[0] + b[0] + e[0]) + ny * (a[1] + b[1] + e[1]) + nz * (a[2] + b[2] + e[2]) < 0) {
      p = e;
      q = b;
      nx = -nx;
      ny = -ny;
      nz = -nz;
    }
    const l = Math.hypot(nx, ny, nz) || 1;
    pos.push(a[0], a[1], a[2], p[0], p[1], p[2], q[0], q[1], q[2]);
    for (let i = 0; i < 3; i++) nor.push(nx / l, ny / l, nz / l);
  };
  const quad = (a: number[], b: number[], e: number[], f: number[]) => {
    tri(a, b, e);
    tri(a, e, f);
  };
  for (let ax = 0; ax < 3; ax++) {
    const u = (ax + 1) % 3;
    const v = (ax + 2) % 3;
    for (const s of [-1, 1]) {
      const p = (su: number, sv: number) => {
        const o = [0, 0, 0];
        o[ax] = s * H[ax];
        o[u] = su * (H[u] - cc);
        o[v] = sv * (H[v] - cc);
        return o;
      };
      quad(p(-1, -1), p(1, -1), p(1, 1), p(-1, 1));
    }
  }
  for (let a = 0; a < 3; a++)
    for (let bb = a + 1; bb < 3; bb++) {
      const kk = 3 - a - bb;
      for (const sa of [-1, 1])
        for (const sb of [-1, 1]) {
          const p = (onA: boolean, sk: number) => {
            const o = [0, 0, 0];
            o[a] = sa * (onA ? H[a] : H[a] - cc);
            o[bb] = sb * (onA ? H[bb] - cc : H[bb]);
            o[kk] = sk * (H[kk] - cc);
            return o;
          };
          quad(p(true, -1), p(true, 1), p(false, 1), p(false, -1));
        }
    }
  for (const sx of [-1, 1])
    for (const sy of [-1, 1])
      for (const sz of [-1, 1])
        tri(
          [sx * H[0], sy * (H[1] - cc), sz * (H[2] - cc)],
          [sx * (H[0] - cc), sy * H[1], sz * (H[2] - cc)],
          [sx * (H[0] - cc), sy * (H[1] - cc), sz * H[2]],
        );
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  return g;
}

/** Bevelled box centred at (x, y, z). */
function cbox(b: Builder, mat: MatKey, w: number, h: number, d: number, x: number, y: number, z: number, c = 0.02, o: Rot = {}) {
  if (c < 0.003) b.box(mat, w, h, d, x, y, z, { ...o, r: 0 });
  else b.add(mat, chamferGeo(w, h, d, c), x, y, z, o);
}

/** Bevelled box resting on y. */
function cslab(b: Builder, mat: MatKey, w: number, h: number, d: number, x: number, y: number, z: number, c = 0.02, o: Rot = {}) {
  cbox(b, mat, w, h, d, x, y + h / 2, z, c, o);
}

/** Sharp box (12 triangles) for strips, inlays and seams. */
function strip(b: Builder, mat: MatKey, w: number, h: number, d: number, x: number, y: number, z: number, o: Rot = {}) {
  b.box(mat, w, h, d, x, y, z, { ...o, r: 0 });
}

interface RevOpts extends Rot {
  /** Faceted shading. */
  flat?: boolean;
  /** Radii are apothems of a regular polygon with flat faces towards the axes. */
  poly?: boolean;
  phi?: number;
  len?: number;
}

/**
 * Lathe from [radius, y] pairs. Profiles run counter-clockwise around the
 * solid (up the outside, inwards over the top) so faces point outwards.
 */
function revolve(b: Builder, mat: MatKey, profile: [number, number][], segs: number, x: number, y: number, z: number, o: RevOpts = {}) {
  const k = o.poly ? 1 / Math.cos(PI / segs) : 1;
  const pts = profile.map(([r, py]) => new THREE.Vector2(Math.max(1e-4, r * k), py));
  let g: THREE.BufferGeometry = new THREE.LatheGeometry(pts, segs, o.phi ?? (o.poly ? PI / segs : 0), o.len ?? TAU);
  if (o.flat || o.poly) {
    g = g.toNonIndexed();
    g.deleteAttribute('normal');
    g.computeVertexNormals();
  }
  b.add(mat, g, x, y, z, { rx: o.rx, ry: o.ry, rz: o.rz });
}

/** Closed ring with a rectangular section, centred on (x, y, z), axis +y before rotation. */
function band(b: Builder, mat: MatKey, r0: number, r1: number, h: number, segs: number, x: number, y: number, z: number, o: RevOpts = {}) {
  const t = h / 2;
  revolve(
    b,
    mat,
    [
      [r0, -t],
      [r1, -t],
      [r1, t],
      [r0, t],
      [r0, -t],
    ],
    segs,
    x,
    y,
    z,
    o,
  );
}

/** Patch on a torus surface: poloidal angles a0..a1 (0 = outer equator), azimuth phi0..phi0 + len. */
function torusPatch(b: Builder, mat: MatKey, R: number, r: number, y: number, a0: number, a1: number, phi0: number, len: number, sa: number, sp: number) {
  const pts: [number, number][] = [];
  for (let i = 0; i <= sa; i++) {
    const a = a0 + ((a1 - a0) * i) / sa;
    pts.push([R + r * Math.cos(a), y + r * Math.sin(a)]);
  }
  revolve(b, mat, pts, sp, 0, 0, 0, { phi: phi0, len });
}

/** Louvred vent facing +z before rotation (cheaper than Builder.vent). */
function vent(b: Builder, x: number, y: number, z: number, w: number, h: number, ry: number, mat: MatKey = 'steel_dark') {
  b.push(x, y, z, ry);
  cbox(b, mat, w + 0.04, h + 0.04, 0.03, 0, 0, 0, 0.01);
  const n = Math.max(2, Math.round(h / 0.07));
  for (let i = 0; i < n; i++) b.box('gunmetal', w, 0.022, 0.045, 0, -h / 2 + (i + 0.5) * (h / n), 0.02, { rx: -0.6, r: 0 });
  b.pop();
}

/** Repeat a builder function around the y axis. */
function around(b: Builder, n: number, start: number, fn: (i: number, a: number) => void) {
  for (let i = 0; i < n; i++) {
    const a = start + (i * TAU) / n;
    b.push(0, 0, 0, a);
    fn(i, a);
    b.pop();
  }
}

const smooth01 = (v: number) => (v <= 0 ? 0 : v >= 1 ? 1 : v * v * (3 - 2 * v));

// ---------------------------------------------------------------------------
// Quantum fabricator (4 x 4)
// ---------------------------------------------------------------------------

const FAB_F = 0.21; // deck top
const FAB_CORE = 2.5; // floating core height: high enough to show over the towers from the game camera
const FAB_T = 1.5; // tower centres
const FAB_TW = 0.76; // tower width

/** Intake port on the +x edge, facing outwards, with its feed tube to the chamber. */
function fabPort(b: Builder) {
  const F = FAB_F;
  cslab(b, 'paint_white', 0.34, 0.64, 0.72, 1.8, F, 0, 0.03);
  cslab(b, 'paint_navy', 0.4, 0.07, 0.8, 1.79, F + 0.64, 0, 0.02);
  cslab(b, 'paint_navy', 0.04, 0.5, 0.08, 1.96, F + 0.08, -0.33, 0.01);
  cslab(b, 'paint_navy', 0.04, 0.5, 0.08, 1.96, F + 0.08, 0.33, 0.01);
  // dark mouth at belt height
  strip(b, 'rubber', 0.02, 0.3, 0.5, 1.972, 0.38, 0);
  strip(b, 'paint_navy', 0.04, 0.04, 0.6, 1.975, 0.55, 0);
  strip(b, 'steel', 0.05, 0.03, 0.6, 1.975, 0.215, 0);
  strip(b, 'glow_cyan', 0.02, 0.03, 0.36, 1.975, 0.64, 0);
  // feed tube to the chamber pedestal
  b.rod('chrome', [1.64, 0.43, 0], [0.88, 0.43, 0], 0.06, 14);
  b.torus('glow_cyan', 0.068, 0.012, 1.44, 0.43, 0, { rx: 0, ry: PI / 2, segs: 14, tubeSegs: 4 });
  b.torus('glow_cyan', 0.068, 0.012, 1.18, 0.43, 0, { rx: 0, ry: PI / 2, segs: 14, tubeSegs: 4 });
  cslab(b, 'paint_navy', 0.1, 0.17, 0.18, 1.31, F, 0, 0.015);
}

/** Quantum fabricator: 4 x 4. */
export function fabricator(): ModelDef {
  const k = new ModelKit();
  const b = k.base;
  const F = FAB_F;
  const T = FAB_T;
  const TW = FAB_TW;
  const IN = T - TW / 2; // inner faces of the towers
  b.plinth(4, 4);
  cslab(b, 'steel_dark', 3.7, 0.05, 3.7, 0, 0.16, 0, 0.012);

  // ---- corner service towers: white panels in navy frames
  const towers: [number, number, number][] = [
    [-T, -T, 3.62],
    [T, -T, 3.52],
    [-T, T, 3.98],
    [T, T, 3.76],
  ];
  for (const [tx, tz, th] of towers) {
    const sx = Math.sign(tx);
    const sz = Math.sign(tz);
    const y0 = F + 0.3;
    const y1 = th - 0.1;
    cslab(b, 'paint_navy', TW + 0.08, 0.3, TW + 0.08, tx, F, tz, 0.03);
    cslab(b, 'paint_white', TW, y1 - y0, TW, tx, y0, tz, 0.03);
    cslab(b, 'paint_navy', TW + 0.06, 0.1, TW + 0.06, tx, y1, tz, 0.025);
    for (const cx of [-1, 1])
      for (const cz of [-1, 1]) strip(b, 'paint_navy', 0.07, y1 - y0, 0.07, tx + cx * (TW / 2 - 0.015), (y0 + y1) / 2, tz + cz * (TW / 2 - 0.015));
    for (const y of [1.36, 2.42]) strip(b, 'paint_navy', TW + 0.025, 0.05, TW + 0.025, tx, y, tz);
    // violet light line on the corner facing the chamber
    strip(b, 'glow_violet', 0.028, y1 - 1.3, 0.028, tx - sx * (TW / 2 + 0.025), (0.9 + y1 - 0.4) / 2, tz - sz * (TW / 2 + 0.025));
    // ribbon windows on the outer faces
    strip(b, 'window', 0.02, 0.16, 0.48, tx + sx * (TW / 2 + 0.006), th - 0.6, tz);
    strip(b, 'window', 0.48, 0.16, 0.02, tx, th - 0.6, tz + sz * (TW / 2 + 0.006));
    strip(b, 'paint_navy', 0.05, 0.03, 0.54, tx + sx * (TW / 2 + 0.015), th - 0.7, tz);
    strip(b, 'paint_navy', 0.54, 0.03, 0.05, tx, th - 0.7, tz + sz * (TW / 2 + 0.015));
    // status screen on the inner face
    strip(b, 'glow_cyan', 0.015, 0.12, 0.2, tx - sx * (TW / 2 + 0.006), 1.7, tz - sz * 0.15);
    // cable riser from the wall tray up to the rails
    b.rod('rubber', [tx - sx * (TW / 2 + 0.035), F + 1.1, tz - sz * 0.25], [tx - sx * (TW / 2 + 0.035), 3.3, tz - sz * 0.25], 0.02, 6);
    if (sz > 0) {
      // radiator fins on the outer flank of the rear towers
      const fx = tx + sx * (TW / 2 + 0.045);
      for (let i = 0; i < 9; i++) strip(b, 'chrome', 0.09, 0.022, 0.48, fx, 1.55 + i * 0.085, tz);
      strip(b, 'paint_navy', 0.11, 0.84, 0.035, fx, 1.89, tz - 0.26);
      strip(b, 'paint_navy', 0.11, 0.84, 0.035, fx, 1.89, tz + 0.26);
    } else {
      // service door on the front face
      cslab(b, 'paint_navy', 0.34, 0.76, 0.04, tx, F, tz - TW / 2 - 0.045, 0.012);
      strip(b, 'window', 0.16, 0.12, 0.012, tx, F + 0.58, tz - TW / 2 - 0.068);
      strip(b, 'hazard', 0.4, 0.05, 0.02, tx, F + 0.81, tz - TW / 2 - 0.055);
    }
  }

  // ---- roof equipment
  // front left: status lamp and antenna
  cslab(b, 'gunmetal', 0.16, 0.1, 0.16, -1.68, 3.62, -1.68, 0.02);
  k.lamp = [-1.68, 3.79, -1.68];
  b.rod('steel', [-1.3, 3.62, -1.7], [-1.3, 4.46, -1.7], 0.02, 6);
  b.rod('steel', [-1.42, 4.12, -1.7], [-1.18, 4.12, -1.7], 0.012, 5);
  b.rod('steel', [-1.39, 4.28, -1.7], [-1.21, 4.28, -1.7], 0.012, 5);
  strip(b, 'glow_red', 0.045, 0.045, 0.045, -1.3, 4.48, -1.7);
  cslab(b, 'paint_white', 0.26, 0.14, 0.2, -1.5, 3.62, -1.3, 0.025);
  vent(b, -1.5, 3.69, -1.19, 0.18, 0.08, 0);
  // front right: condenser unit
  cslab(b, 'paint_white', 0.6, 0.22, 0.52, T, 3.52, -T, 0.03);
  b.cyl('gunmetal', 0.19, 0.025, T, 3.74, -T, { segs: 20 });
  for (let i = 0; i < 4; i++) strip(b, 'steel_dark', 0.38, 0.012, 0.022, T, 3.77, -T, { ry: (i * PI) / 4 });
  b.cyl('chrome', 0.05, 0.04, T, 3.74, -T, { segs: 10 });
  // rear left: twin exhaust stacks
  for (const [x, z] of [
    [-1.64, 1.36],
    [-1.36, 1.64],
  ] as [number, number][]) {
    b.cyl('paint_navy', 0.11, 0.08, x, 3.98, z, { segs: 14 });
    b.cyl('chrome', 0.08, 0.38, x, 4.06, z, { segs: 14 });
    b.cyl('paint_navy', 0.095, 0.05, x, 4.38, z, { segs: 14 });
    b.cyl('rubber', 0.066, 0.01, x, 4.425, z, { segs: 12 });
    k.emit('steam', [x, 4.48, z], 1.2);
  }
  // rear right: cooling fan housing (the rotor is a part)
  b.cyl('paint_navy', 0.33, 0.18, T, 3.76, T, { segs: 24 });
  b.torus('paint_white', 0.32, 0.028, T, 3.94, T, { segs: 24, tubeSegs: 5 });
  for (let i = 0; i < 3; i++) strip(b, 'steel_dark', 0.6, 0.014, 0.024, T, 3.955, T, { ry: (i * PI) / 3 });
  b.cyl('chrome', 0.065, 0.06, T, 3.92, T, { segs: 12 });
  k.emit('steam', [T, 4.04, T], 1.4);

  // ---- gantry rails on the side towers, light beams front and back
  for (const sx of [-1, 1]) {
    cslab(b, 'paint_navy', 0.16, 0.16, 2 * IN, sx * T, 3.33, 0, 0.02);
    strip(b, 'chrome', 0.05, 0.02, 2 * IN, sx * T, 3.5, 0);
    strip(b, 'hazard', 0.17, 0.06, 0.05, sx * T, 3.42, -IN + 0.03);
    strip(b, 'hazard', 0.17, 0.06, 0.05, sx * T, 3.42, IN - 0.03);
  }
  for (const sz of [-1, 1]) {
    cslab(b, 'paint_navy', 2 * IN, 0.14, 0.15, 0, 3.2, sz * T, 0.02);
    strip(b, 'glow_violet', 2 * IN - 0.3, 0.02, 0.04, 0, 3.19, sz * T);
  }

  // ---- side walls with intake ports (east, west, south)
  const WALL = 1.05;
  for (const ry of [0, PI, -PI / 2]) {
    b.push(0, 0, 0, ry);
    cslab(b, 'paint_navy', 0.2, 0.14, 2 * IN, 1.75, F, 0, 0.02);
    cslab(b, 'paint_white', 0.14, WALL - 0.2, 2 * IN, 1.75, F + 0.14, 0, 0.025);
    cslab(b, 'paint_navy', 0.2, 0.06, 2 * IN + 0.02, 1.75, F + WALL - 0.06, 0, 0.015);
    for (const z of [-0.7, 0.7]) strip(b, 'paint_navy', 0.17, WALL - 0.2, 0.06, 1.75, F + 0.14 + (WALL - 0.2) / 2, z);
    vent(b, 1.825, 0.78, -0.91, 0.2, 0.22, PI / 2);
    vent(b, 1.825, 0.78, 0.91, 0.2, 0.22, PI / 2);
    // cable tray on the wall cap
    strip(b, 'steel_dark', 0.15, 0.04, 2 * IN, 1.75, F + WALL + 0.02, 0);
    b.rod('rubber', [1.71, F + WALL + 0.06, -IN], [1.71, F + WALL + 0.06, IN], 0.024, 6);
    b.rod('paint_navy', [1.78, F + WALL + 0.06, -IN], [1.78, F + WALL + 0.06, IN], 0.02, 6);
    fabPort(b);
    b.pop();
  }

  // ---- front: control bay and the output portal
  cslab(b, 'paint_navy', 1.15, 0.14, 0.2, 0.545, F, -1.75, 0.02);
  cslab(b, 'paint_white', 1.15, 0.62, 0.14, 0.545, F + 0.14, -1.75, 0.025);
  cslab(b, 'paint_navy', 1.17, 0.06, 0.2, 0.545, F + 0.76, -1.75, 0.015);
  strip(b, 'glass', 0.5, 0.22, 0.02, 0.62, 0.7, -1.825);
  strip(b, 'paint_navy', 0.54, 0.03, 0.04, 0.62, 0.575, -1.83);
  strip(b, 'glow_cyan', 0.16, 0.1, 0.015, 0.18, 0.68, -1.825);
  cslab(b, 'paint_white', 0.17, 0.9, 0.14, -1.04, F, -1.75, 0.02);
  cslab(b, 'paint_navy', 0.1, 1.06, 0.24, -0.92, F, -1.74, 0.02);
  cslab(b, 'paint_navy', 0.1, 1.06, 0.24, -0.08, F, -1.74, 0.02);
  cslab(b, 'paint_navy', 0.96, 0.14, 0.26, -0.5, F + 1.06, -1.74, 0.025);
  strip(b, 'glow_violet', 0.72, 0.02, 0.06, -0.5, F + 1.05, -1.74);
  strip(b, 'hazard', 0.9, 0.08, 0.02, -0.5, F + 1.13, -1.875);
  // floor channel from the chamber to the chute
  strip(b, 'gunmetal', 0.44, 0.02, 0.8, -0.5, F + 0.01, -1.38);
  strip(b, 'glow_violet', 0.07, 0.012, 0.78, -0.5, F + 0.024, -1.38);
  strip(b, 'hazard', 0.05, 0.014, 0.8, -0.76, F + 0.007, -1.38);
  strip(b, 'hazard', 0.05, 0.014, 0.8, -0.24, F + 0.007, -1.38);
  b.outputChute(-0.5, -1.94);

  // ---- containment chamber: pedestal, glass skirt, ribbed cage, field ring
  const CY = FAB_CORE;
  revolve(b, 'gunmetal', [[1.0, F], [1.0, 0.3], [0.96, 0.34], [0, 0.34]], 40, 0, 0, 0);
  revolve(b, 'paint_navy', [[0.92, 0.34], [0.92, 0.6], [0.88, 0.64], [0, 0.64]], 40, 0, 0, 0);
  b.torus('chrome', 0.925, 0.022, 0, 0.47, 0, { segs: 40, tubeSegs: 6 });
  revolve(b, 'hazard', [[1.12, F], [1.12, F + 0.012], [1.0, F + 0.012]], 40, 0, 0, 0);
  revolve(b, 'glass', [[0.8, 0.64], [0.8, 1.22], [0.75, 1.22], [0.75, 0.64]], 40, 0, 0, 0);
  band(b, 'paint_white', 0.72, 0.9, 0.1, 40, 0, 1.25, 0);
  b.torus('glow_violet', 0.74, 0.014, 0, 1.31, 0, { segs: 40, tubeSegs: 4 });
  b.torus('glow_violet', 0.83, 0.016, 0, 0.645, 0, { segs: 40, tubeSegs: 5 });
  for (let i = 0; i < 6; i++) {
    const a = (i + 0.5) * (PI / 3);
    const s = Math.sin(a);
    const c = Math.cos(a);
    cslab(b, 'paint_navy', 0.08, 2.58, 0.11, s * 0.87, 0.64, c * 0.87, 0.02, { ry: a });
    strip(b, 'glow_violet', 0.025, 1.6, 0.012, s * 0.81, 2.3, c * 0.81, { ry: a });
    cbox(b, 'chrome', 0.1, 0.09, 0.14, s * 0.875, 1.25, c * 0.875, 0.015, { ry: a });
  }
  band(b, 'paint_white', 0.8, 0.97, 0.08, 48, 0, 3.16, 0);
  band(b, 'paint_navy', 0.82, 0.98, 0.03, 48, 0, 3.215, 0);
  b.torus('glow_violet', 0.8, 0.014, 0, 3.12, 0, { segs: 48, tubeSegs: 4 });
  for (let i = 0; i < 6; i++) {
    const a = (i * PI) / 3;
    const s = Math.sin(a);
    const c = Math.cos(a);
    b.rod('chrome', [s * 0.84, 3.1, c * 0.84], [s * 0.71, 2.97, c * 0.71], 0.018, 6);
    b.sphere('glow_violet', 0.026, s * 0.7, 2.96, c * 0.7, { segs: 8 });
  }
  revolve(b, 'chrome', [[0.26, 0.64], [0.21, 0.74], [0.09, 0.97], [0.06, 1.0], [0, 1.0]], 24, 0, 0, 0);
  b.cyl('glow_violet', 0.055, 0.015, 0, 1.0, 0, { segs: 12 });
  b.cyl('glow_violet', 0.016, CY - 1.24, 0, 1.0, 0, { segs: 6 });

  // ---- moving parts: floating core, two counter-rotating rings, gantry, fan
  k.part(
    (p) => {
      p.add('glow_violet', new THREE.IcosahedronGeometry(0.26, 1), 0, CY, 0);
    },
    [0, CY, 0],
    (s, m) => A.trs(m, 0, Math.sin(s.t * 1.7) * 0.035, 0, 0, s.clock * 0.9, 0),
  );
  k.part(
    (p) => {
      p.push(0, CY, 0, 0, 0.42, 0);
      p.torus('chrome', 0.5, 0.026, 0, 0, 0, { segs: 40, tubeSegs: 6 });
      for (let i = 0; i < 4; i++) {
        const a = (i * PI) / 2;
        cbox(p, 'glow_violet', 0.065, 0.065, 0.065, Math.cos(a) * 0.5, 0, Math.sin(a) * 0.5, 0.012);
      }
      p.pop();
    },
    [0, CY, 0],
    (s, m) => A.rotY(m, s.clock * 1.5),
  );
  k.part(
    (p) => {
      p.push(0, CY, 0, 0, 0, -0.55);
      p.torus('paint_navy', 0.66, 0.034, 0, 0, 0, { segs: 44, tubeSegs: 6 });
      p.torus('glow_violet', 0.66, 0.012, 0, 0.03, 0, { segs: 44, tubeSegs: 4 });
      for (let i = 0; i < 6; i++) {
        const a = (i * PI) / 3;
        cbox(p, 'chrome', 0.07, 0.09, 0.07, Math.cos(a) * 0.66, 0, Math.sin(a) * 0.66, 0.015, { ry: -a });
      }
      p.pop();
    },
    [0, CY, 0],
    (s, m) => A.rotY(m, -s.clock * 1.05),
  );
  // gantry crane bridge with an emitter trolley
  k.part(
    (p) => {
      cslab(p, 'paint_navy', 3.24, 0.15, 0.2, 0, 3.53, 0, 0.025);
      strip(p, 'hazard', 0.3, 0.1, 0.205, -1.25, 3.605, 0);
      strip(p, 'hazard', 0.3, 0.1, 0.205, 1.25, 3.605, 0);
      for (const sx of [-1, 1]) {
        cslab(p, 'gunmetal', 0.22, 0.1, 0.38, sx * T, 3.5, 0, 0.02);
        for (const sz of [-1, 1]) p.cyl('chrome', 0.035, 0.05, sx * T, 3.54, sz * 0.13, { rz: PI / 2, center: true, segs: 10 });
      }
      cslab(p, 'paint_white', 0.38, 0.14, 0.34, 0, 3.68, 0, 0.03);
      strip(p, 'glow_violet', 0.2, 0.02, 0.35, 0, 3.75, 0);
      p.cyl('gunmetal', 0.035, 0.12, 0, 3.43, 0, { segs: 8 });
      revolve(p, 'chrome', [[0, 3.3], [0.1, 3.34], [0.12, 3.4], [0.1, 3.44], [0, 3.44]], 16, 0, 0, 0);
      p.sphere('glow_violet', 0.035, 0, 3.305, 0, { segs: 8 });
    },
    [0, 0, 0],
    (s, m) => A.move(m, 0, 0, Math.sin(s.clock * 0.5) * 0.85),
  );
  // cooling fan rotor under the grille
  k.part(
    (p) => {
      for (let i = 0; i < 5; i++) {
        const a = (i * TAU) / 5;
        strip(p, 'steel', 0.26, 0.012, 0.085, T + Math.cos(a) * 0.16, 3.89, T - Math.sin(a) * 0.16, { ry: a });
      }
    },
    [T, 3.89, T],
    (s, m) => A.rotY(m, s.clock * 7),
  );

  k.emit('arc', [0, CY, 0], 7);
  k.emit('arc', [0, CY, 0], 0, 'cycle', 16);
  k.light([0, 0.05, 0], '#a66bff', 2.1);
  k.light([-0.5, 0.05, -2.15], '#ffa63a', 0.8);
  return k.done();
}

// ---------------------------------------------------------------------------
// Solar array (2 x 2)
// ---------------------------------------------------------------------------

const SOL_P = 1.36; // tilt axle height

/**
 * 0 when parked (night), 1 when tracking. Waking up, the array first tilts up
 * and then slews toward the sun; going to sleep it does the reverse. A nearly
 * flat array therefore never turns, so its corners stay over the plinth.
 */
function solarBlend(s: AnimState): number {
  return smooth01((s.sun.y - 0.05) / 0.15);
}

/** Solar array: 2 x 2. */
export function solar(): ModelDef {
  const k = new ModelKit();
  const b = k.base;
  b.plinth(2, 2);
  b.slab('hazard', 1.9, 0.05, 0.02, 0, 0.05, -0.955, { r: 0, uvScale: 3 });

  // mast on an octagonal footing
  revolve(b, 'concrete', [[0.3, 0.16], [0.3, 0.22], [0.26, 0.26], [0, 0.26]], 8, 0, 0, 0, { poly: true });
  b.cyl('gunmetal', 0.2, 0.05, 0, 0.26, 0, { segs: 18 });
  b.bolts('steel', 0, 0.31, 0, 0.16, 8, 0.014);
  b.cyl('hazard', 0.112, 0.12, 0, 0.31, 0, { segs: 16, uvScale: 3 });
  b.cyl('paint_white', 0.1, 0.84, 0, 0.31, 0, { r2: 0.082, segs: 16 });
  b.cyl('paint_navy', 0.096, 0.05, 0, 0.8, 0, { segs: 16 });
  b.cyl('gunmetal', 0.13, 0.08, 0, 1.12, 0, { r2: 0.11, segs: 18 });
  b.cyl('chrome', 0.14, 0.02, 0, 1.2, 0, { segs: 18 });
  // junction box with conduit to the cabinets
  cslab(b, 'gunmetal', 0.17, 0.22, 0.08, 0, 0.48, 0.13, 0.015);
  strip(b, 'glow_green', 0.05, 0.02, 0.01, 0.04, 0.64, 0.175);
  b.pipe('rubber', [[0.04, 0.5, 0.17], [0.06, 0.2, 0.26], [0.2, 0.19, 0.5]], 0.02, { radial: 6 });
  b.pipe('rubber', [[-0.04, 0.5, 0.17], [-0.05, 0.2, 0.26], [-0.35, 0.19, 0.5]], 0.02, { radial: 6 });

  // battery cabinets along the rear and east edges, inverter in the corner
  const cabinet = (x: number, z: number, w: number, d: number, face: number) => {
    // face: rotation so that the front (+z before rotation) faces outwards
    b.push(x, 0, z, face);
    cslab(b, 'paint_navy', w + 0.02, 0.06, d + 0.02, 0, 0.16, 0, 0.012);
    cslab(b, 'paint_white', w, 0.36, d, 0, 0.22, 0, 0.025);
    cslab(b, 'paint_navy', w + 0.03, 0.04, d + 0.03, 0, 0.58, 0, 0.012);
    const n = Math.max(1, Math.round(w / 0.36));
    for (let i = 0; i < n; i++) {
      const cx = -w / 2 + (i + 0.5) * (w / n);
      strip(b, 'steel_dark', 0.008, 0.3, 0.006, cx + w / n / 2 - 0.004, 0.4, d / 2 + 0.003);
      // charge indicator: three lit cells and a dark one
      for (let j = 0; j < 4; j++) strip(b, j < 3 ? 'glow_green' : 'gunmetal', 0.07, 0.022, 0.008, cx, 0.3 + j * 0.04, d / 2 + 0.004);
      strip(b, 'steel', 0.012, 0.08, 0.016, cx + 0.12, 0.42, d / 2 + 0.008);
    }
    strip(b, 'glow_green', w - 0.1, 0.008, 0.02, 0, 0.62, d / 2 - 0.02);
    b.pop();
  };
  cabinet(0.22, 0.73, 1.0, 0.32, 0);
  cabinet(0.73, -0.3, 0.84, 0.32, PI / 2);
  // inverter with the status lamp
  cslab(b, 'paint_navy', 0.32, 0.5, 0.3, -0.72, 0.16, 0.72, 0.025);
  vent(b, -0.72, 0.42, 0.875, 0.2, 0.16, 0);
  vent(b, -0.875, 0.42, 0.72, 0.18, 0.16, -PI / 2);
  cslab(b, 'gunmetal', 0.12, 0.06, 0.12, -0.72, 0.66, 0.72, 0.012);
  k.lamp = [-0.72, 0.78, 0.72];
  // combiner box and service grating on the open side, kept low under the array
  cslab(b, 'paint_navy', 0.22, 0.3, 0.32, -0.76, 0.16, -0.56, 0.02);
  cslab(b, 'paint_white', 0.25, 0.04, 0.35, -0.76, 0.46, -0.56, 0.012);
  strip(b, 'glow_green', 0.008, 0.02, 0.1, -0.645, 0.4, -0.56);
  vent(b, -0.643, 0.28, -0.6, 0.16, 0.12, PI / 2);
  b.pipe('rubber', [[-0.65, 0.22, -0.46], [-0.4, 0.18, -0.3], [-0.2, 0.19, -0.18]], 0.018, { radial: 6 });
  cslab(b, 'steel_dark', 0.62, 0.012, 0.44, 0.42, 0.16, -0.56, 0.006);
  for (let i = 0; i < 6; i++) strip(b, 'steel', 0.6, 0.01, 0.022, 0.42, 0.177, -0.74 + i * 0.072);
  // fire extinguisher on a post by the front edge
  b.cyl('steel', 0.012, 0.36, 0.82, 0.16, -0.82, { segs: 6 });
  b.cyl('paint_red', 0.035, 0.18, 0.82, 0.2, -0.78, { segs: 10 });
  b.sphere('paint_red', 0.035, 0.82, 0.38, -0.78, { segs: 8 });
  cslab(b, 'paint_black', 0.03, 0.04, 0.03, 0.82, 0.4, -0.78, 0.006);

  // slewing yoke (yaw) and the panel array (tilt), aimed at the sun
  const yoke = k.part(
    (p) => {
      p.cyl('paint_navy', 0.15, 0.07, 0, 1.22, 0, { segs: 20 });
      cslab(p, 'gunmetal', 0.13, 0.1, 0.11, 0.17, 1.18, 0, 0.015);
      p.cyl('steel_dark', 0.04, 0.12, 0.17, 1.28, 0, { segs: 10 });
      for (const sx of [-1, 1]) {
        cslab(p, 'paint_navy', 0.05, 0.14, 0.12, sx * 0.13, 1.28, 0, 0.012);
        p.cyl('gunmetal', 0.055, 0.06, sx * 0.13, SOL_P, 0, { rz: PI / 2, center: true, segs: 14 });
      }
    },
    [0, 0, 0],
    (s, m) => {
      const kk = smooth01(solarBlend(s) * 2 - 1);
      A.rotY(m, kk > 0 ? Math.atan2(s.sun.x, s.sun.z) * kk : 0);
    },
  );
  k.part(
    (p) => {
      const P = SOL_P;
      p.cyl('steel', 0.035, 1.5, 0, P, 0, { rz: PI / 2, center: true, segs: 12 });
      p.cyl('gunmetal', 0.07, 0.08, 0, P, 0, { rz: PI / 2, center: true, segs: 14 });
      for (const sx of [-1, 1]) {
        // clamps and cross rails carrying the panels
        cslab(p, 'gunmetal', 0.07, 0.06, 0.09, sx * 0.42, P, 0, 0.01);
        cslab(p, 'steel', 0.05, 0.04, 1.38, sx * 0.42, P + 0.05, 0, 0.01);
        for (const sz of [-1, 1]) {
          const x = sx * 0.42;
          const z = sz * 0.36;
          strip(p, 'paint_white', 0.78, 0.012, 0.68, x, P + 0.096, z);
          strip(p, 'solar', 0.74, 0.016, 0.64, x, P + 0.11, z);
          cbox(p, 'paint_white', 0.8, 0.03, 0.03, x, P + 0.112, z - 0.34, 0.008);
          cbox(p, 'paint_white', 0.8, 0.03, 0.03, x, P + 0.112, z + 0.34, 0.008);
          cbox(p, 'paint_white', 0.03, 0.03, 0.66, x - 0.385, P + 0.112, z, 0.008);
          cbox(p, 'paint_white', 0.03, 0.03, 0.66, x + 0.385, P + 0.112, z, 0.008);
          for (let i = 1; i < 4; i++) strip(p, 'steel', 0.006, 0.004, 0.62, x - 0.37 + i * 0.185, P + 0.119, z);
          for (let i = 1; i < 3; i++) strip(p, 'steel', 0.72, 0.004, 0.006, x, P + 0.119, z - 0.32 + i * 0.213);
        }
      }
      // sun sensor on the frame edge
      cslab(p, 'gunmetal', 0.06, 0.04, 0.06, 0.86, P + 0.08, 0, 0.01);
      p.sphere('chrome', 0.025, 0.86, P + 0.125, 0, { segs: 8 });
    },
    [0, SOL_P, 0],
    (s, m) => {
      const kk = smooth01(solarBlend(s) * 2);
      const y = Math.min(1, Math.max(-1, s.sun.y));
      A.rotX(m, kk > 0 ? Math.min(1.22, Math.acos(y)) * kk : 0);
    },
    yoke,
  );
  k.light([0.35, 0.05, 0.95], '#53ff8a', 0.45);
  return k.done();
}

// ---------------------------------------------------------------------------
// Fusion reactor (4 x 4)
// ---------------------------------------------------------------------------

const FUS_Y = 1.43; // torus centre height
const FUS_R = 1.3;
const FUS_r = 0.4;

/** D-shaped toroidal field coil in the (radius, height) plane. */
function coilGeometry(): THREE.BufferGeometry {
  const s = new THREE.Shape();
  s.moveTo(0.76, -0.69);
  s.lineTo(0.76, 0.69);
  s.absellipse(0.76, 0, 1.13, 0.69, PI / 2, -PI / 2, true, 0);
  const h = new THREE.Path();
  h.moveTo(0.85, -0.6);
  h.lineTo(0.85, 0.6);
  h.absellipse(0.85, 0, 0.95, 0.6, PI / 2, -PI / 2, true, 0);
  s.holes.push(h);
  const g = new THREE.ExtrudeGeometry(s, {
    depth: 0.08,
    bevelEnabled: true,
    bevelThickness: 0.012,
    bevelSize: 0.012,
    bevelSegments: 1,
    curveSegments: 7,
  });
  g.translate(0, 0, -0.04);
  return g;
}

/** Neutral-beam style intake on the +x edge: belt hopper with a duct into the torus. */
function fusionIntake(b: Builder) {
  cslab(b, 'paint_white', 0.42, 0.5, 0.56, 1.76, 0.16, 0, 0.03);
  cslab(b, 'paint_navy', 0.46, 0.06, 0.6, 1.76, 0.16, 0, 0.015);
  strip(b, 'rubber', 0.02, 0.26, 0.4, 1.972, 0.36, 0);
  strip(b, 'paint_navy', 0.035, 0.035, 0.48, 1.975, 0.505, 0);
  strip(b, 'glow_cyan', 0.02, 0.025, 0.3, 1.975, 0.58, 0);
  // open hopper on top, with a modelled inner wall
  revolve(b, 'steel', [[0.14, 0.66], [0.26, 0.84], [0.28, 0.86], [0.25, 0.86], [0.13, 0.7], [0, 0.7]], 4, 1.76, 0, 0, { poly: true });
  strip(b, 'gunmetal', 0.16, 0.01, 0.16, 1.76, 0.705, 0);
  // duct up into the torus, between two coils
  cslab(b, 'paint_navy', 0.2, 0.6, 0.22, 1.66, 0.66, 0, 0.025);
  cbox(b, 'paint_navy', 0.32, 0.2, 0.22, 1.62, 1.33, 0, 0.025);
  b.cyl('chrome', 0.15, 0.05, 1.5, 1.33, 0, { rz: PI / 2, center: true, segs: 16 });
  strip(b, 'glow_violet', 0.012, 0.09, 0.1, 1.765, 0.96, 0);
}

/** Capacitor bank: six cans in a rack. */
function capacitorBank(b: Builder) {
  cslab(b, 'gunmetal', 0.66, 0.08, 0.48, 0, 0.16, 0, 0.02);
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 2; j++) {
      const x = -0.21 + i * 0.21;
      const z = -0.11 + j * 0.22;
      b.cyl('paint_navy', 0.08, 0.56, x, 0.24, z, { segs: 14 });
      b.cyl('paint_white', 0.082, 0.06, x, 0.62, z, { segs: 14 });
      b.cyl('chrome', 0.065, 0.04, x, 0.8, z, { segs: 12 });
      b.cyl('copper', 0.018, 0.06, x - 0.03, 0.84, z, { segs: 6 });
      b.cyl('copper', 0.018, 0.06, x + 0.03, 0.84, z, { segs: 6 });
    }
  for (const z of [-0.23, 0.23]) {
    strip(b, 'steel_dark', 0.66, 0.04, 0.03, 0, 0.78, z);
    strip(b, 'steel_dark', 0.03, 0.62, 0.03, -0.32, 0.55, z);
    strip(b, 'steel_dark', 0.03, 0.62, 0.03, 0.32, 0.55, z);
  }
  strip(b, 'glow_cyan', 0.5, 0.02, 0.01, 0, 0.3, 0.245);
  b.rod('copper', [-0.21, 0.9, 0], [0.21, 0.9, 0], 0.02, 6);
}

/** Fusion reactor: 4 x 4. */
export function fusion(): ModelDef {
  const k = new ModelKit();
  const b = k.base;
  const Y = FUS_Y;
  const R = FUS_R;
  const r = FUS_r;
  b.plinth(4, 4);
  revolve(b, 'steel_dark', [[1.92, 0.16], [1.92, 0.19], [1.88, 0.2], [0, 0.2]], 8, 0, 0, 0, { poly: true });
  revolve(b, 'hazard', [[1.96, 0.16], [1.96, 0.2], [1.9, 0.205], [1.84, 0.205]], 8, 0, 0, 0, { poly: true });

  // cryostat base ring that carries the coils
  revolve(b, 'paint_navy', [[1.66, 0.2], [1.62, 0.62], [1.55, 0.7], [1.45, 0.74], [0.68, 0.74], [0.68, 0.2]], 48, 0, 0, 0);
  b.torus('chrome', 1.645, 0.018, 0, 0.42, 0, { segs: 48, tubeSegs: 4 });
  for (let i = 0; i < 8; i++) {
    const a = (i * TAU) / 8;
    cslab(b, 'paint_white', 0.16, 0.36, 0.22, Math.sin(a) * R, 0.72, Math.cos(a) * R, 0.02, { ry: a });
  }

  // vacuum vessel with a navy belt, plasma windows and diagnostic ports
  b.torus('paint_white', R, r, 0, Y, 0, { segs: 64, tubeSegs: 16 });
  torusPatch(b, 'paint_navy', R, r + 0.006, Y, -0.22, 0.22, 0, TAU, 3, 64);
  for (let i = 0; i < 16; i++) {
    const g = (i * TAU) / 16;
    torusPatch(b, 'paint_navy', R, r + 0.005, Y, 0.34, 1.3, g - 0.12, 0.24, 4, 4);
    torusPatch(b, 'glow_violet', R, r + 0.011, Y, 0.44, 1.2, g - 0.085, 0.17, 4, 3);
    torusPatch(b, 'glow_cyan', R, r + 0.008, Y, 1.75, 2.0, g - 0.05, 0.1, 1, 2);
  }

  // toroidal field coils
  const coil = coilGeometry();
  for (let i = 0; i < 16; i++) {
    const th = ((i + 0.5) * TAU) / 16;
    b.add('copper', coil, 0, Y, 0, { ry: th - PI / 2 });
    const s = Math.sin(th);
    const c = Math.cos(th);
    cbox(b, 'paint_navy', 0.16, 0.08, 0.14, s * 1.15, Y + 0.68, c * 1.15, 0.015, { ry: th });
  }

  // central solenoid column
  revolve(b, 'paint_navy', [[0.64, 0.2], [0.64, 0.5], [0.6, 0.54], [0, 0.54]], 32, 0, 0, 0);
  b.bolts('chrome', 0, 0.54, 0, 0.56, 12, 0.018);
  b.cyl('paint_white', 0.5, 2.8, 0, 0.54, 0, { segs: 32 });
  for (const y of [2.18, 2.3, 2.42, 2.7, 2.82, 2.94]) b.cyl('copper', 0.515, 0.08, 0, y, 0, { segs: 32 });
  b.torus('chrome', 0.51, 0.025, 0, 2.12, 0, { segs: 32, tubeSegs: 5 });
  b.cyl('gunmetal', 0.58, 0.13, 0, 2.52, 0, { segs: 32 });
  b.torus('chrome', 0.51, 0.025, 0, 3.08, 0, { segs: 32, tubeSegs: 5 });
  revolve(b, 'paint_navy', [[0.58, 3.26], [0.62, 3.3], [0.62, 3.42], [0.56, 3.46], [0, 3.46]], 32, 0, 0, 0);
  b.sphere('paint_white', 0.3, 0, 3.46, 0, { segs: 24, thetaLength: PI / 2 });
  b.torus('glow_violet', 0.3, 0.018, 0, 3.47, 0, { segs: 32, tubeSegs: 4 });
  b.cyl('chrome', 0.035, 0.42, 0, 3.72, 0, { segs: 8 });
  b.sphere('glow_violet', 0.055, 0, 4.17, 0, { segs: 10 });
  for (let i = 0; i < 4; i++) {
    const a = (i * PI) / 2;
    cslab(b, 'gunmetal', 0.12, 0.12, 0.12, Math.sin(a) * 0.48, 3.46, Math.cos(a) * 0.48, 0.015, { ry: a });
  }

  // neutral-beam intakes on all four sides, between two coils
  for (const ry of [0, PI / 2, PI, -PI / 2]) {
    b.push(0, 0, 0, ry);
    fusionIntake(b);
    b.pop();
  }

  // corners: capacitor banks, cryo plant, power conditioning
  b.push(1.6, 0, -1.6, PI / 4);
  capacitorBank(b);
  b.pop();
  b.push(-1.6, 0, 1.6, PI / 4 + PI);
  capacitorBank(b);
  b.pop();
  for (const [x, z] of [
    [-1.7, -1.42],
    [-1.42, -1.7],
  ] as [number, number][]) {
    revolve(b, 'paint_white', [[0.0, 0.2], [0.12, 0.21], [0.17, 0.3], [0.17, 1.3], [0.12, 1.41], [0, 1.43]], 16, x, 0, z);
    b.torus('brass', 0.172, 0.014, x, 0.5, z, { segs: 16, tubeSegs: 4 });
    b.torus('brass', 0.172, 0.014, x, 1.1, z, { segs: 16, tubeSegs: 4 });
    b.cyl('brass', 0.03, 0.08, x, 1.42, z, { segs: 8 });
    k.emit('steam', [x, 1.55, z], 0.9);
  }
  cslab(b, 'gunmetal', 0.6, 0.06, 0.6, -1.56, 0.16, -1.56, 0.015, { ry: PI / 4 });
  b.pipe('steel', [[-1.7, 1.4, -1.42], [-1.7, 2.55, -1.42], [-1.02, 3.02, -0.84], [-0.44, 3.02, -0.38]], 0.045, { radial: 8, segs: 30 });
  b.pipe('steel', [[-1.42, 1.4, -1.7], [-1.42, 2.65, -1.7], [-0.84, 3.14, -1.02], [-0.38, 3.14, -0.44]], 0.04, { radial: 8, segs: 30 });
  // power conditioning cabinet with the status lamp
  b.push(1.58, 0, 1.58, PI / 4);
  cslab(b, 'paint_white', 0.56, 0.86, 0.42, 0, 0.16, 0, 0.03);
  cslab(b, 'paint_navy', 0.6, 0.06, 0.46, 0, 1.02, 0, 0.015);
  strip(b, 'paint_navy', 0.6, 0.12, 0.46, 0, 0.22, 0);
  for (let i = 0; i < 6; i++) strip(b, 'gunmetal', 0.02, 0.5, 0.36, -0.29, 0.6, -0.15 + i * 0.06);
  vent(b, 0, 0.72, 0.215, 0.36, 0.24, 0);
  strip(b, 'glow_cyan', 0.18, 0.08, 0.01, -0.12, 0.98 - 0.12, 0.214);
  cslab(b, 'gunmetal', 0.14, 0.07, 0.14, 0.12, 1.08, 0, 0.015);
  b.pop();
  k.lamp = [1.58 + Math.cos(PI / 4) * 0.12, 1.23, 1.58 - Math.sin(PI / 4) * 0.12];

  // rotating diagnostic ring around the solenoid
  k.part(
    (p) => {
      p.torus('chrome', 0.8, 0.035, 0, 2.585, 0, { segs: 40, tubeSegs: 6 });
      for (let i = 0; i < 4; i++) {
        const a = PI / 4 + (i * PI) / 2;
        const s = Math.sin(a);
        const c = Math.cos(a);
        p.beam('paint_navy', [s * 0.58, 2.585, c * 0.58], [s * 0.8, 2.585, c * 0.8], 0.05);
        p.beam('paint_navy', [s * 0.8, 2.585, c * 0.8], [s * 1.2, 2.53, c * 1.2], 0.05);
        cbox(p, 'paint_white', 0.14, 0.1, 0.2, s * 1.24, 2.48, c * 1.24, 0.02, { ry: a });
        strip(p, 'glow_cyan', 0.07, 0.012, 0.07, s * 1.24, 2.425, c * 1.24);
      }
    },
    [0, 0, 0],
    (s, m) => A.rotY(m, s.clock * 0.55),
  );

  k.emit('arc', [0, 4.17, 0], 4);
  k.emit('arc', [0, Y + r, 0], 3);
  k.light([0, 0.05, 0], '#a66bff', 2.6);
  return k.done();
}

// ---------------------------------------------------------------------------
// Infinity Engine (6 x 6): base plus five phase segments
// ---------------------------------------------------------------------------

const ENG_CORE = 3.1; // core centre height
const ENG_LAMP: V3 = [0.74, 0.92, -2.32];
const ENG_PYLON = 2.38; // pylon centres on the diagonals

/**
 * One radial conduit from the rim of the base to the core drum, built in a
 * frame whose -z axis points outwards. Diagonal conduits also climb the
 * sloped first tier from a corner pad.
 */
function engConduit(b: Builder, inlay: MatKey, diag: boolean, inlayOnly: boolean) {
  const seg = (y0: number, z0: number, y1: number, z1: number) => {
    const dy = y1 - y0;
    const dz = z1 - z0;
    const L = Math.hypot(dy, dz);
    // surface normal: perpendicular to the run, pointing up / outwards (-z)
    let ny = -dz / L;
    let nz = dy / L;
    if (ny < -1e-6 || (Math.abs(ny) < 1e-6 && nz > 0)) {
      ny = -ny;
      nz = -nz;
    }
    const phi = Math.atan2(nz, ny);
    b.push(0, (y0 + y1) / 2, (z0 + z1) / 2, 0, phi);
    if (!inlayOnly) {
      strip(b, 'gunmetal', 0.34, 0.03, L + 0.02, 0, 0.015, 0);
      strip(b, 'brass', 0.03, 0.045, L + 0.02, -0.17, 0.0225, 0);
      strip(b, 'brass', 0.03, 0.045, L + 0.02, 0.17, 0.0225, 0);
      strip(b, inlay, 0.1, 0.012, L, 0, 0.036, 0);
    } else strip(b, inlay, 0.11, 0.014, L, 0, 0.038, 0);
    b.pop();
  };
  if (diag) {
    seg(0.16, -2.88, 0.16, -2.72);
    seg(0.16, -2.72, 0.72, -2.62);
  }
  seg(0.72, -2.62, 0.72, -2.06);
  seg(0.72, -2.06, 1.34, -2.06);
  seg(1.34, -2.06, 1.34, -1.53);
  seg(1.34, -1.53, 1.96, -1.53);
}

/** Horizontal intake funnel at belt height on the north face (-z). */
function engFunnel(b: Builder) {
  const prof: [number, number][] = [
    [0.32, 0],
    [0.62, 0.42],
    [0.66, 0.46],
    [0.6, 0.46],
    [0.29, 0.05],
    [0, 0.05],
  ];
  const k = 1 / Math.cos(PI / 4);
  const g = new THREE.LatheGeometry(
    prof.map(([r, y]) => new THREE.Vector2(r * k, y)),
    4,
    PI / 4,
  ).toNonIndexed();
  g.deleteAttribute('normal');
  g.scale(1, 1, 0.45);
  g.computeVertexNormals();
  b.add('gunmetal', g, 0, 0.48, -2.52, { rx: -PI / 2 });
  strip(b, 'glow_gold', 0.46, 0.15, 0.01, 0, 0.48, -2.578);
  // brass mouth frame and cheeks
  strip(b, 'brass', 1.38, 0.04, 0.04, 0, 0.785, -2.975);
  strip(b, 'brass', 1.38, 0.04, 0.04, 0, 0.18, -2.975);
  strip(b, 'brass', 0.04, 0.6, 0.04, -0.69, 0.48, -2.975);
  strip(b, 'brass', 0.04, 0.6, 0.04, 0.69, 0.48, -2.975);
  for (const sx of [-1, 1]) cslab(b, 'steel_dark', 0.08, 0.62, 0.34, sx * 0.76, 0.16, -2.78, 0.015);
  strip(b, 'hazard', 1.3, 0.04, 0.02, 0, 0.84, -2.96, {});
}

/** Engine base: stepped octagonal foundation, intakes, conduits and the core socket. */
function engineBase(): ModelDef {
  const k = new ModelKit();
  const b = k.base;
  b.plinth(6, 6);
  k.lamp = ENG_LAMP;

  // tier 1: battered octagon of dark concrete with a brass edge
  revolve(b, 'concrete_dark', [[2.72, 0.16], [2.62, 0.72], [0, 0.72]], 8, 0, 0, 0, { poly: true });
  revolve(b, 'brass', [[2.64, 0.68], [2.64, 0.745], [2.5, 0.745]], 8, 0, 0, 0, { poly: true });
  revolve(b, 'steel_dark', [[2.705, 0.24], [2.705, 0.3], [2.6, 0.3]], 8, 0, 0, 0, { poly: true });
  // tier 2: gunmetal octagon
  revolve(b, 'gunmetal', [[2.06, 0.72], [2.06, 1.3], [2.02, 1.34], [0, 1.34]], 8, 0, 0, 0, { poly: true });
  revolve(b, 'brass', [[2.08, 1.26], [2.08, 1.36], [1.9, 1.36]], 8, 0, 0, 0, { poly: true });
  revolve(b, 'concrete_dark', [[2.1, 0.72], [2.1, 0.8], [2.0, 0.8]], 8, 0, 0, 0, { poly: true });
  // core drum and socket dish (inner surface modelled so it reads from above)
  revolve(
    b,
    'gunmetal',
    [
      [1.53, 1.34],
      [1.53, 1.94],
      [1.5, 2.0],
      [1.44, 2.04],
      [1.36, 2.02],
      [0.95, 1.83],
      [0.5, 1.66],
      [0, 1.6],
    ],
    48,
    0,
    0,
    0,
  );
  b.torus('brass', 1.47, 0.045, 0, 2.03, 0, { segs: 48, tubeSegs: 6 });
  b.torus('brass', 1.545, 0.03, 0, 1.38, 0, { segs: 48, tubeSegs: 5 });
  b.torus('glow_gold', 0.76, 0.02, 0, 1.765, 0, { segs: 40, tubeSegs: 4 });
  b.torus('brass', 1.14, 0.022, 0, 1.92, 0, { segs: 40, tubeSegs: 4 });
  // flush emitter at the bottom of the socket: the rings sweep just above it
  revolve(b, 'brass', [[0.3, 1.6], [0.3, 1.655], [0.17, 1.655], [0.17, 1.6]], 24, 0, 0, 0);
  b.cyl('glow_gold', 0.17, 0.035, 0, 1.6, 0, { segs: 20 });
  around(b, 6, 0, () => strip(b, 'gunmetal', 0.03, 0.012, 0.1, 0, 1.661, -0.235));

  // drum fins and rim claws between the conduits
  around(b, 8, PI / 8, () => {
    cslab(b, 'steel_dark', 0.08, 0.6, 0.16, 0, 1.34, -1.6, 0.015);
    cslab(b, 'brass', 0.1, 0.05, 0.18, 0, 1.94, -1.6, 0.012);
    cbox(b, 'brass', 0.09, 0.36, 0.08, 0, 2.18, -1.42, 0.02, { rx: -0.32 });
    strip(b, 'glow_gold', 0.05, 0.05, 0.05, 0, 2.36, -1.36);
    // vents on the second tier, either side of its conduit
    vent(b, -0.5, 1.03, -2.075, 0.3, 0.3, PI);
    vent(b, 0.5, 1.03, -2.075, 0.3, 0.3, PI);
  });

  // conduits: gold from the four intakes, dark spurs to the pylon pads
  around(b, 8, 0, (i) => engConduit(b, i % 2 ? 'rubber' : 'glow_gold', i % 2 === 1, false));

  // four intake funnels at belt height
  around(b, 4, 0, () => engFunnel(b));

  // pylon pads on the corners, ready for phase two
  for (const sx of [-1, 1])
    for (const sz of [-1, 1]) {
      const x = sx * ENG_PYLON;
      const z = sz * ENG_PYLON;
      revolve(b, 'gunmetal', [[0.54, 0.16], [0.54, 0.26], [0.5, 0.3], [0, 0.3]], 8, x, 0, z, { poly: true });
      revolve(b, 'hazard', [[0.48, 0.3], [0.48, 0.306], [0.41, 0.306]], 8, x, 0, z, { poly: true });
      revolve(b, 'rubber', [[0.24, 0.3], [0.24, 0.312], [0, 0.312]], 8, x, 0, z, { poly: true });
      b.bolts('brass', x, 0.3, z, 0.34, 8, 0.024);
    }

  // status lamp on the north terrace
  cslab(b, 'gunmetal', 0.14, 0.12, 0.14, ENG_LAMP[0], 0.72, ENG_LAMP[2], 0.015);
  strip(b, 'brass', 0.16, 0.02, 0.16, ENG_LAMP[0], 0.85, ENG_LAMP[2]);

  // the pulsing core
  k.part(
    (p) => {
      p.sphere('glow_gold', 0.42, 0, ENG_CORE, 0, { segs: 28 });
    },
    [0, ENG_CORE, 0],
    (s, m) => {
      const q = 1 + 0.04 * Math.sin(s.t * 2);
      A.scale(m, q, q, q);
    },
  );
  k.light([0, 0.05, 0], '#ffc046', 3.2);
  return k.done();
}

/** Phase I: an inner gyroscopic ring and its field emitters. */
function engineStage1(): ModelDef {
  const k = new ModelKit();
  const b = k.base;
  k.lamp = ENG_LAMP;
  around(b, 4, PI / 4, () => {
    cslab(b, 'gunmetal', 0.16, 0.08, 0.16, 0, 2.02, -1.36, 0.02);
    revolve(b, 'brass', [[0.07, 2.1], [0.05, 2.22], [0.025, 2.26], [0, 2.26]], 8, 0, 0, -1.36);
    b.sphere('glow_gold', 0.035, 0, 2.27, -1.36, { segs: 8 });
  });
  k.part(
    (p) => {
      band(p, 'brass', 0.97, 1.04, 0.15, 64, 0, ENG_CORE, 0);
      band(p, 'glow_gold', 0.962, 0.972, 0.04, 64, 0, ENG_CORE, 0);
      for (const sx of [-1, 1]) {
        cbox(p, 'chrome', 0.1, 0.22, 0.16, sx * 1.04, ENG_CORE, 0, 0.025);
        p.cyl('glow_gold', 0.04, 0.03, sx * 1.1, ENG_CORE, 0, { rz: PI / 2, center: true, segs: 10 });
      }
      for (let i = 0; i < 6; i++) {
        const a = PI / 6 + (i * PI) / 3;
        if (Math.abs(Math.cos(a)) > 0.99) continue;
        cbox(p, 'gunmetal', 0.06, 0.18, 0.06, Math.cos(a) * 1.045, ENG_CORE, Math.sin(a) * 1.045, 0.012, { ry: -a });
      }
    },
    [0, ENG_CORE, 0],
    (s, m) => A.rotX(m, s.t * 0.32),
  );
  return k.done();
}

/** Corner pylon with two capacitor coils, built at the origin. */
function enginePylon(b: Builder) {
  revolve(b, 'gunmetal', [[0.46, 0.3], [0.44, 0.5], [0.4, 0.56], [0, 0.56]], 8, 0, 0, 0, { poly: true });
  revolve(b, 'brass', [[0.465, 0.42], [0.465, 0.47], [0.43, 0.47]], 8, 0, 0, 0, { poly: true });
  revolve(b, 'concrete_dark', [[0.32, 0.56], [0.26, 1.55], [0, 1.55]], 8, 0, 0, 0, { poly: true });
  const coil = (y0: number, y1: number, n: number, rr: number) => {
    revolve(b, 'gunmetal', [[rr + 0.12, y0], [rr + 0.12, y0 + 0.06], [rr + 0.08, y0 + 0.09], [0, y0 + 0.09]], 8, 0, 0, 0, { poly: true });
    revolve(b, 'gunmetal', [[rr + 0.08, y1 - 0.09], [rr + 0.12, y1 - 0.06], [rr + 0.12, y1], [0, y1]], 8, 0, 0, 0, { poly: true });
    b.cyl('glow_cyan', rr - 0.06, y1 - y0 - 0.18, 0, y0 + 0.09, 0, { segs: 12 });
    for (let i = 0; i < n; i++) b.torus('copper', rr, 0.034, 0, y0 + 0.17 + ((y1 - y0 - 0.34) * i) / (n - 1), 0, { segs: 18, tubeSegs: 5 });
    for (let i = 0; i < 4; i++) {
      const a = PI / 4 + (i * PI) / 2;
      b.rod('brass', [Math.sin(a) * (rr + 0.08), y0 + 0.09, Math.cos(a) * (rr + 0.08)], [Math.sin(a) * (rr + 0.08), y1 - 0.09, Math.cos(a) * (rr + 0.08)], 0.02, 6);
    }
  };
  coil(1.55, 2.55, 6, 0.2);
  revolve(b, 'concrete_dark', [[0.24, 2.55], [0.22, 2.9], [0, 2.9]], 8, 0, 0, 0, { poly: true });
  coil(2.9, 3.75, 5, 0.18);
  // truss block, corona and arc tip
  revolve(b, 'gunmetal', [[0.3, 3.75], [0.3, 4.3], [0.26, 4.35], [0, 4.35]], 8, 0, 0, 0, { poly: true });
  revolve(b, 'brass', [[0.315, 4.18], [0.315, 4.24], [0.28, 4.24]], 8, 0, 0, 0, { poly: true });
  revolve(b, 'chrome', [[0.14, 4.35], [0.1, 4.5], [0.05, 4.95], [0, 5.05]], 12, 0, 0, 0);
  b.torus('chrome', 0.24, 0.055, 0, 4.55, 0, { segs: 28, tubeSegs: 8 });
  b.sphere('glow_cyan', 0.075, 0, 5.1, 0, { segs: 12 });
}

/** Phase II: four corner pylons with capacitor coils; the dark spurs light up. */
function engineStage2(): ModelDef {
  const k = new ModelKit();
  const b = k.base;
  k.lamp = ENG_LAMP;
  for (const sx of [-1, 1])
    for (const sz of [-1, 1]) {
      const x = sx * ENG_PYLON;
      const z = sz * ENG_PYLON;
      b.push(x, 0, z);
      enginePylon(b);
      b.pop();
      k.emit('arc', [x, 5.1, z], 3, 'always');
      k.light([x, 0.05, z], '#36d8ff', 1.2);
    }
  around(b, 4, PI / 4, () => engConduit(b, 'glow_cyan', true, true));
  return k.done();
}

/** Phase III: a second ring at right angles to the first and a lattice frame on the pylons. */
function engineStage3(): ModelDef {
  const k = new ModelKit();
  const b = k.base;
  k.lamp = ENG_LAMP;
  const L = ENG_PYLON - 0.3;
  around(b, 4, 0, () => {
    b.push(0, 0, -ENG_PYLON);
    b.beam('gunmetal', [-L, 3.86, 0], [L, 3.86, 0], 0.08);
    b.beam('gunmetal', [-L, 4.26, 0], [L, 4.26, 0], 0.08);
    strip(b, 'glow_gold', 2 * L, 0.012, 0.022, 0, 4.306, 0);
    const n = 10;
    for (let i = 0; i <= n; i++) {
      const x0 = -L + (2 * L * i) / n;
      b.beam('brass', [x0, 3.86, 0], [x0, 4.26, 0], 0.04);
      if (i < n) {
        const x1 = -L + (2 * L * (i + 1)) / n;
        if (i % 2) b.beam('brass', [x0, 3.86, 0], [x1, 4.26, 0], 0.035);
        else b.beam('brass', [x0, 4.26, 0], [x1, 3.86, 0], 0.035);
      }
    }
    b.pop();
  });
  k.part(
    (p) => {
      band(p, 'chrome', 1.29, 1.35, 0.13, 72, 0, ENG_CORE, 0, { rz: PI / 2 });
      band(p, 'glow_cyan', 1.282, 1.292, 0.035, 72, 0, ENG_CORE, 0, { rz: PI / 2 });
      for (let i = 0; i < 6; i++) {
        const a = (i * PI) / 3;
        cbox(p, 'brass', 0.16, 0.08, 0.08, 0, ENG_CORE + Math.cos(a) * 1.35, Math.sin(a) * 1.35, 0.015, { rx: -a });
      }
    },
    [0, ENG_CORE, 0],
    (s, m) => A.rotZ(m, s.t * 0.21),
  );
  return k.done();
}

/** Phase IV: a crown high above the core carried on four arms, with orbiting shards. */
function engineStage4(): ModelDef {
  const k = new ModelKit();
  const b = k.base;
  k.lamp = ENG_LAMP;
  const CR = 6.86; // crown centre height
  for (const sx of [-1, 1])
    for (const sz of [-1, 1]) {
      const at = (u: number, y: number): V3 => [sx * u, y, sz * u];
      b.pipe('paint_white', [at(2.1, 4.28), at(1.94, 5.6), at(1.42, 6.62), at(0.86, CR)], 0.075, { radial: 8, segs: 28, bend: 0.6 });
      b.pipe('brass', [at(2.16, 4.3), at(2.02, 5.5), at(1.5, 6.55)], 0.025, { radial: 5, segs: 18, bend: 0.5 });
      cslab(b, 'brass', 0.2, 0.1, 0.2, sx * 2.11, 4.3, sz * 2.11, 0.02, { ry: PI / 4 });
    }
  // crown ring with tines
  revolve(
    b,
    'brass',
    [
      [0.95, CR - 0.15],
      [1.17, CR - 0.15],
      [1.22, CR - 0.1],
      [1.22, CR + 0.1],
      [1.17, CR + 0.15],
      [0.95, CR + 0.15],
      [0.95, CR - 0.15],
    ],
    56,
    0,
    0,
    0,
  );
  band(b, 'glow_gold', 0.94, 0.952, 0.06, 56, 0, CR, 0);
  b.torus('gunmetal', 1.225, 0.03, 0, CR, 0, { segs: 56, tubeSegs: 5 });
  around(b, 8, PI / 8, () => {
    revolve(b, 'brass', [[0.07, CR + 0.15], [0.05, CR + 0.45], [0, CR + 0.66]], 4, 0, 0, -1.08, { flat: true, phi: PI / 4 });
    b.sphere('glow_gold', 0.04, 0, CR + 0.7, -1.08, { segs: 8 });
  });
  around(b, 8, 0, () => cbox(b, 'chrome', 0.1, 0.12, 0.05, 0, CR, -1.245, 0.015));

  // orbiting shards: an inner and an outer flight
  const shard = (r: number, y: number, phase: number, speed: number, tilt: number, bob: number) => {
    k.part(
      (p) => {
        p.push(r, y, 0, 0, 0, 0.18);
        revolve(p, 'glow_violet', [[0, -0.32], [0.11, 0.02], [0, 0.28]], 5, 0, 0, 0, { flat: true });
        revolve(p, 'chrome', [[0, -0.2], [0.124, 0.02], [0, 0.06]], 5, 0, 0, 0, { flat: true, phi: 0.3 });
        p.pop();
      },
      [0, y, 0],
      (s, m) => A.trs(m, 0, Math.sin(s.t * 0.9 + phase * 3) * bob, 0, tilt, phase + s.t * speed, 0),
    );
  };
  for (let i = 0; i < 4; i++) shard(1.55, 5.7, (i * TAU) / 4, 0.24, 0.05, 0.1);
  for (let i = 0; i < 5; i++) shard(2.02, 5.2, (i * TAU) / 5 + 0.3, -0.15, -0.04, 0.12);
  return k.done();
}

/** Phase V: the spire and a floating halo. */
function engineStage5(): ModelDef {
  const k = new ModelKit();
  const b = k.base;
  k.lamp = ENG_LAMP;
  const CR = 6.86;
  // spider carrying the spire inside the crown
  around(b, 4, 0, () => b.beam('brass', [0, CR, -0.96], [0, CR + 0.06, -0.3], 0.08));
  revolve(b, 'gunmetal', [[0.36, CR - 0.12], [0.36, CR + 0.2], [0.3, CR + 0.26], [0, CR + 0.26]], 8, 0, 0, 0, { poly: true });
  // faceted spire with brass collars and gold light slots
  revolve(
    b,
    'paint_white',
    [
      [0.28, CR + 0.26],
      [0.25, 7.7],
      [0.19, 8.7],
      [0.135, 9.7],
      [0.085, 10.7],
      [0.045, 11.3],
      [0.012, 11.62],
      [0, 11.64],
    ],
    8,
    0,
    0,
    0,
    { poly: true },
  );
  const collar = (y: number, r: number) => revolve(b, 'brass', [[r, y - 0.05], [r + 0.03, y], [r, y + 0.05], [0, y + 0.05]], 8, 0, 0, 0, { poly: true });
  collar(7.7, 0.255);
  collar(8.7, 0.195);
  collar(9.7, 0.14);
  collar(10.7, 0.09);
  around(b, 4, PI / 8, () => {
    strip(b, 'glow_gold', 0.035, 0.8, 0.012, 0, 8.2, -0.225, { rx: 0.055 });
    strip(b, 'glow_gold', 0.028, 0.75, 0.012, 0, 9.2, -0.168, { rx: 0.055 });
  });
  // stays from the crown tines to the spire
  around(b, 4, PI / 8 + PI / 4, () => b.rod('chrome', [0, CR + 0.5, -1.05], [0, 8.4, -0.21], 0.014, 5));
  // energy column from the core up to the spire
  b.cyl('glow_gold', 0.03, CR - 0.12 - (ENG_CORE + 0.4), 0, ENG_CORE + 0.4, 0, { segs: 8 });
  // levitating tip
  revolve(b, 'glow_white', [[0, 11.74], [0.1, 11.9], [0, 12.12]], 6, 0, 0, 0, { flat: true });
  k.emit('arc', [0, 11.9, 0], 3, 'always');

  // halo
  k.part(
    (p) => {
      p.torus('glow_gold', 1.5, 0.035, 0, 9.4, 0, { segs: 96, tubeSegs: 6 });
      band(p, 'chrome', 1.54, 1.6, 0.05, 96, 0, 9.4, 0);
      for (let i = 0; i < 6; i++) {
        const a = (i * TAU) / 6;
        cbox(p, 'brass', 0.14, 0.1, 0.1, Math.cos(a) * 1.57, 9.4, Math.sin(a) * 1.57, 0.02, { ry: -a });
      }
    },
    [0, 9.4, 0],
    (s, m) => A.trs(m, 0, Math.sin(s.t * 0.7) * 0.06, 0, Math.sin(s.t * 0.37) * 0.06, s.t * 0.18, Math.cos(s.t * 0.37) * 0.06),
  );
  k.light([0, 0.05, 0], '#ffc046', 5);
  return k.done();
}

/** Infinity Engine: 6 x 6 base plus five phase segments. */
export function engine(): EngineModel {
  return {
    base: engineBase(),
    stages: [engineStage1(), engineStage2(), engineStage3(), engineStage4(), engineStage5()],
  };
}
