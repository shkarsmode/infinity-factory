import * as THREE from 'three';
import type { Builder } from '../geo';
import type { MatKey } from '../materials';
import { A, ModelKit, ease, podLift, type ModelDef } from './types';

// Model space: footprint centred on the origin, ground at y = 0, the output
// side (rotation 0) faces -z. One tile = one unit. Belts run at tile edges with
// their surface at y = 0.30.

const CORNERS: [number, number][] = [
  [-1, -1],
  [1, -1],
  [-1, 1],
  [1, 1],
];

/** Flat glowing chevron. ry = 0 points to -z, PI to +z, -PI/2 to +x, PI/2 to -x. */
function chevron(b: Builder, x: number, y: number, z: number, ry: number, s = 1, mat: MatKey = 'glow_amber') {
  b.push(x, y, z, ry, 0, 0, s);
  b.slab(mat, 0.03, 0.01, 0.085, -0.028, 0, -0.008, { r: 0, ry: -Math.PI / 4 });
  b.slab(mat, 0.03, 0.01, 0.085, 0.028, 0, -0.008, { r: 0, ry: Math.PI / 4 });
  b.pop();
}

/** Bolt head on a face that looks along +z (before the caller's transform). */
function boltZ(b: Builder, x: number, y: number, z: number, dir = 1, r = 0.011, mat: MatKey = 'steel') {
  b.cyl(mat, r, r * 1.1, x, y, z, { rx: (dir * Math.PI) / 2, segs: 6 });
}

/** Wall panel (XY plane) with an arched opening. */
function archWall(hw: number, y0: number, y1: number, aw: number, sill: number, top: number, rise: number): THREE.Shape {
  const s = new THREE.Shape();
  s.moveTo(-hw, y0);
  s.lineTo(hw, y0);
  s.lineTo(hw, y1);
  s.lineTo(-hw, y1);
  s.closePath();
  const h = new THREE.Path();
  const spring = top - rise;
  h.moveTo(-aw, sill);
  h.lineTo(aw, sill);
  h.lineTo(aw, spring);
  h.absellipse(0, spring, aw, rise, 0, Math.PI, false, 0);
  h.closePath();
  s.holes.push(h);
  return s;
}

/** Ring sector (annulus piece) around (cx, cy) in the XY plane. */
function sector(cx: number, cy: number, r0: number, r1: number, a0: number, a1: number): THREE.Shape {
  const s = new THREE.Shape();
  s.moveTo(cx + Math.cos(a0) * r0, cy + Math.sin(a0) * r0);
  s.absarc(cx, cy, r1, a0, a1, false);
  s.absarc(cx, cy, r0, a1, a0, true);
  s.closePath();
  return s;
}

/** Oil drum standing on y. */
function barrel(b: Builder, x: number, y: number, z: number, mat: MatKey) {
  b.cyl(mat, 0.115, 0.34, x, y, z, { segs: 14 });
  b.cyl(mat, 0.122, 0.02, x, y + 0.1, z, { segs: 14, open: true });
  b.cyl(mat, 0.122, 0.02, x, y + 0.22, z, { segs: 14, open: true });
  b.cyl('steel', 0.118, 0.012, x, y + 0.335, z, { segs: 14 });
  b.cyl('steel_dark', 0.018, 0.012, x + 0.05, y + 0.345, z + 0.03, { segs: 6 });
}

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------

/** Router: 1 x 1, belts may enter or leave on any side. */
export function router(): ModelDef {
  const k = new ModelKit();
  const b = k.base;
  // foundation slab and anchor plates
  b.slab('concrete', 0.92, 0.08, 0.92, 0, 0, 0, { r: 0.02 });
  for (const [sx, sz] of CORNERS) {
    b.slab('steel_dark', 0.17, 0.02, 0.17, sx * 0.36, 0.08, sz * 0.36, { r: 0 });
    b.cyl('steel', 0.011, 0.014, sx * 0.43, 0.1, sz * 0.3, { segs: 6 });
    b.cyl('steel', 0.011, 0.014, sx * 0.3, 0.1, sz * 0.43, { segs: 6 });
  }
  // dark distributor chamber inside the housing
  b.cyl('gunmetal', 0.17, 0.52, 0, 0.08, 0, { segs: 14 });
  b.slab('steel_dark', 0.66, 0.02, 0.66, 0, 0.27, 0, { r: 0 });

  // four amber walls with arched belt openings, one per side
  const wall = archWall(0.37, 0.08, 0.6, 0.235, 0.15, 0.45, 0.14);
  for (let i = 0; i < 4; i++) {
    b.push(0, 0, 0, (i * Math.PI) / 2);
    b.extrude('paint_amber', wall, 0.05, 0, 0, -0.345);
    // belt mouth: transfer plate, cheeks, skirt and a hazard lip
    b.slab('steel', 0.46, 0.022, 0.13, 0, 0.27, -0.43, { r: 0 });
    b.slab('steel_dark', 0.022, 0.1, 0.13, -0.245, 0.24, -0.43, { r: 0 });
    b.slab('steel_dark', 0.022, 0.1, 0.13, 0.245, 0.24, -0.43, { r: 0 });
    b.slab('steel_dark', 0.4, 0.19, 0.02, 0, 0.08, -0.475, { r: 0 });
    b.slab('hazard', 0.46, 0.01, 0.03, 0, 0.292, -0.48, { r: 0, uvScale: 5 });
    // port light over the arch
    b.box('glow_amber', 0.08, 0.022, 0.012, 0, 0.53, -0.372, { r: 0 });
    b.pop();
  }
  // corner posts
  for (const [sx, sz] of CORNERS) b.slab('steel_dark', 0.12, 0.52, 0.12, sx * 0.36, 0.08, sz * 0.36, { r: 0.02 });
  // roof: hipped amber cap with hazard fascia and dark corner caps
  b.slab('paint_amber', 0.86, 0.05, 0.86, 0, 0.6, 0, { r: 0.015 });
  b.cyl('paint_amber', 0.6, 0.05, 0, 0.65, 0, { r2: 0.37, segs: 4, ry: Math.PI / 4 });
  for (let i = 0; i < 4; i++) {
    b.push(0, 0, 0, (i * Math.PI) / 2);
    b.slab('hazard', 0.8, 0.032, 0.008, 0, 0.609, -0.432, { r: 0, uvScale: 5 });
    b.pop();
  }
  for (const [sx, sz] of CORNERS) b.slab('steel_dark', 0.11, 0.035, 0.11, sx * 0.375, 0.64, sz * 0.375, { r: 0 });
  // turret bearing ring
  b.cyl('gunmetal', 0.25, 0.035, 0, 0.695, 0, { segs: 24 });
  b.bolts('steel', 0, 0.73, 0, 0.226, 8, 0.012);
  // lamp housing, vent and conduit
  b.slab('gunmetal', 0.07, 0.06, 0.07, 0.375, 0.675, -0.375, { r: 0 });
  b.cyl('steel_dark', 0.03, 0.05, -0.375, 0.675, 0.375, { segs: 10 });
  b.cyl('steel', 0.05, 0.016, -0.375, 0.725, 0.375, { segs: 12 });
  b.pipe('steel_dark', [[0.437, 0.1, -0.437], [0.437, 0.7, -0.437], [0.4, 0.71, -0.4]], 0.011, { radial: 6, bend: 0.04 });
  b.slab('gunmetal', 0.06, 0.08, 0.06, 0.43, 0.08, -0.43, { r: 0 });

  // rotating distributor head
  k.part(
    (p) => {
      p.cyl('steel_dark', 0.19, 0.05, 0, 0.73, 0, { segs: 20 });
      p.box('steel', 0.6, 0.045, 0.065, 0, 0.775, 0, { r: 0.012 });
      p.box('steel', 0.065, 0.045, 0.6, 0, 0.775, 0, { r: 0.012 });
      for (let i = 0; i < 4; i++) {
        const a = (i * Math.PI) / 2;
        p.box('hazard', 0.07, 0.05, 0.072, Math.cos(a) * 0.27, 0.775, Math.sin(a) * 0.27, { r: 0, ry: -a, uvScale: 6 });
      }
      p.cyl('chrome', 0.075, 0.035, 0, 0.78, 0, { segs: 16 });
      p.cyl('gunmetal', 0.045, 0.025, 0, 0.815, 0, { segs: 12 });
      p.box('glow_amber', 0.04, 0.012, 0.04, 0.25, 0.803, 0, { r: 0 });
    },
    [0, 0, 0],
    (s, m) => A.rotY(m, s.clock * 4),
  );
  k.lamp = [0.375, 0.77, -0.375];
  return k.done();
}

// ---------------------------------------------------------------------------
// Junction
// ---------------------------------------------------------------------------

/** Junction: 1 x 1, two belt lines cross. */
export function junction(): ModelDef {
  const k = new ModelKit();
  const b = k.base;
  b.slab('concrete', 0.92, 0.08, 0.92, 0, 0, 0, { r: 0.02 });

  // through line along z at belt height
  for (const sx of [-1, 1]) {
    b.slab('steel_dark', 0.05, 0.22, 0.92, sx * 0.31, 0.08, 0, { r: 0.012 });
    for (const z of [-0.36, 0.36]) {
      b.push(sx * 0.335, 0, 0, (sx * Math.PI) / 2);
      boltZ(b, z * sx, 0.2, 0);
      b.pop();
    }
  }
  b.slab('gunmetal', 0.56, 0.16, 0.86, 0, 0.08, 0, { r: 0 });
  b.slab('rubber', 0.52, 0.05, 0.8, 0, 0.245, 0, { r: 0 });
  chevron(b, 0, 0.296, -0.35, 0);
  chevron(b, 0, 0.296, 0.35, Math.PI);

  // crossing line along x: a hump bridge over the through line
  const g = new THREE.Shape();
  g.moveTo(-0.5, 0.08);
  g.lineTo(-0.5, 0.34);
  g.lineTo(-0.24, 0.6);
  g.lineTo(0.24, 0.6);
  g.lineTo(0.5, 0.34);
  g.lineTo(0.5, 0.08);
  g.lineTo(0.37, 0.08);
  g.lineTo(0.37, 0.42);
  g.lineTo(0.32, 0.47);
  g.lineTo(-0.32, 0.47);
  g.lineTo(-0.37, 0.42);
  g.lineTo(-0.37, 0.08);
  g.closePath();
  for (const sz of [-1, 1]) {
    b.extrude('paint_yellow', g, 0.035, 0, 0, sz * 0.27, { bevel: 0.006 });
    // low-clearance warning over the through line
    b.box('hazard', 0.62, 0.05, 0.008, 0, 0.505, sz * 0.2965, { r: 0, uvScale: 5 });
    // guard rail along the hump
    const z = sz * 0.27;
    b.rod('steel', [-0.5, 0.42, z], [-0.24, 0.68, z], 0.012, 6);
    b.rod('steel', [-0.24, 0.68, z], [0.24, 0.68, z], 0.012, 6);
    b.rod('steel', [0.24, 0.68, z], [0.5, 0.42, z], 0.012, 6);
    for (const x of [-0.24, 0, 0.24]) b.rod('steel', [x, 0.6, z], [x, 0.68, z], 0.01, 5);
    for (const x of [-0.47, 0.47]) b.rod('steel', [x, 0.37, z], [x, 0.45, z], 0.01, 5);
    // bolts on the girder feet
    for (const x of [-0.44, 0.44])
      for (const y of [0.14, 0.26]) {
        b.push(0, 0, z + sz * 0.0235, sz > 0 ? 0 : Math.PI);
        boltZ(b, x * sz, y, 0);
        b.pop();
      }
  }
  // bridge deck: steel tray with a rubber running surface
  const deck = new THREE.Shape();
  deck.moveTo(-0.44, 0.25);
  deck.lineTo(-0.2, 0.5);
  deck.lineTo(0.2, 0.5);
  deck.lineTo(0.44, 0.25);
  deck.lineTo(0.44, 0.285);
  deck.lineTo(0.2, 0.535);
  deck.lineTo(-0.2, 0.535);
  deck.lineTo(-0.44, 0.285);
  deck.closePath();
  b.extrude('steel_dark', deck, 0.5, 0, 0, 0);
  const belt = new THREE.Shape();
  belt.moveTo(-0.43, 0.283);
  belt.lineTo(-0.2, 0.533);
  belt.lineTo(0.2, 0.533);
  belt.lineTo(0.43, 0.283);
  belt.lineTo(0.43, 0.296);
  belt.lineTo(0.2, 0.546);
  belt.lineTo(-0.2, 0.546);
  belt.lineTo(-0.43, 0.296);
  belt.closePath();
  b.extrude('rubber', belt, 0.44, 0, 0, 0);
  chevron(b, -0.11, 0.547, 0, Math.PI / 2);
  chevron(b, 0.11, 0.547, 0, -Math.PI / 2);
  // cross ties under the deck
  b.slab('steel_dark', 0.06, 0.03, 0.54, 0, 0.47, 0, { r: 0 });
  // control box with the status lamp
  b.slab('gunmetal', 0.08, 0.18, 0.08, 0.41, 0.08, 0.41, { r: 0.01 });
  b.box('glow_green', 0.04, 0.02, 0.006, 0.41, 0.22, 0.452, { r: 0 });
  b.pipe('rubber', [[0.41, 0.2, 0.37], [0.41, 0.2, 0.3], [0.37, 0.2, 0.3]], 0.012, { radial: 6, bend: 0.03 });
  k.lamp = [0.41, 0.3, 0.41];

  // end drums: through line (axis x) and crossing line (axis z)
  for (const sz of [-1, 1]) {
    const z = sz * 0.44;
    k.part(
      (p) => {
        p.cyl('chrome', 0.032, 0.5, 0, 0.265, z, { rz: Math.PI / 2, center: true, segs: 10 });
        for (let i = 0; i < 3; i++) {
          const a = (i * Math.PI * 2) / 3;
          p.box('steel_dark', 0.48, 0.012, 0.012, 0, 0.265 + Math.sin(a) * 0.032, z + Math.cos(a) * 0.032, { r: 0, rx: a });
        }
      },
      [0, 0.265, z],
      (s, m) => A.rotX(m, s.t * 5),
    );
  }
  for (const sx of [-1, 1]) {
    const x = sx * 0.455;
    k.part(
      (p) => {
        p.cyl('chrome', 0.03, 0.44, x, 0.265, 0, { rx: Math.PI / 2, center: true, segs: 10 });
        for (let i = 0; i < 3; i++) {
          const a = (i * Math.PI * 2) / 3;
          p.box('steel_dark', 0.012, 0.012, 0.42, x + Math.cos(a) * 0.03, 0.265 + Math.sin(a) * 0.03, 0, { r: 0, rz: a });
        }
      },
      [x, 0.265, 0],
      (s, m) => A.rotZ(m, s.t * 5),
    );
  }
  return k.done();
}

// ---------------------------------------------------------------------------
// Storage silo
// ---------------------------------------------------------------------------

/** Storage silo: 2 x 2. */
export function storage(): ModelDef {
  const k = new ModelKit();
  const b = k.base;
  b.plinth(2, 2);
  const cx = -0.04;
  const cz = 0.06;
  const R = 0.64;
  const top = 2.7;

  // legs with hazard sleeves, base plates and bracing
  const L = 0.424;
  const legs: [number, number][] = CORNERS.map(([sx, sz]) => [cx + sx * L, cz + sz * L]);
  for (const [x, z] of legs) {
    b.slab('steel', 0.2, 0.03, 0.2, x, 0.16, z, { r: 0 });
    b.cyl('steel', 0.012, 0.014, x - 0.07, 0.19, z - 0.07, { segs: 6 });
    b.cyl('steel', 0.012, 0.014, x + 0.07, 0.19, z + 0.07, { segs: 6 });
    b.slab('steel_dark', 0.1, 1.3, 0.1, x, 0.19, z, { r: 0.015 });
    b.box('hazard', 0.108, 0.2, 0.108, x, 0.4, z, { r: 0, uvScale: 4 });
  }
  const [nw, ne, sw, se] = legs;
  const brace = (a: [number, number], c: [number, number]) => {
    b.beam('steel_dark', [a[0], 0.32, a[1]], [c[0], 1.0, c[1]], 0.035);
    b.beam('steel_dark', [c[0], 0.32, c[1]], [a[0], 1.0, a[1]], 0.035);
  };
  brace(sw, se);
  brace(nw, sw);
  brace(ne, se);
  b.beam('steel_dark', [nw[0], 0.45, nw[1]], [ne[0], 0.45, ne[1]], 0.04);
  for (const [a, c] of [
    [nw, ne],
    [ne, se],
    [se, sw],
    [sw, nw],
  ] as [number, number][][])
    b.beam('steel_dark', [a[0], 1.05, a[1]], [c[0], 1.05, c[1]], 0.05);

  // silo body: conical bottom, cylinder, roof
  b.lathe(
    'paint_grey',
    [
      [0, 0.96],
      [0.11, 0.96],
      [0.6, 1.33],
      [R, 1.37],
      [R, top],
      [0, top],
    ],
    cx,
    0,
    cz,
    { segs: 28 },
  );
  for (const [y, h] of [
    [1.36, 0.1],
    [2.0, 0.08],
    [2.56, 0.1],
  ])
    b.cyl('paint_yellow', R + 0.008, h, cx, y, cz, { segs: 28, open: true });
  b.lathe(
    'paint_grey',
    [
      [0, top],
      [R + 0.02, top],
      [R + 0.02, top + 0.04],
      [0.18, top + 0.18],
      [0, top + 0.18],
    ],
    cx,
    0,
    cz,
    { segs: 28 },
  );
  // roof hatch and a dust filter unit
  b.cyl('steel_dark', 0.14, 0.05, cx, top + 0.17, cz, { segs: 16 });
  b.cyl('steel', 0.1, 0.02, cx, top + 0.22, cz, { segs: 16 });
  b.rod('steel', [cx - 0.08, top + 0.245, cz], [cx + 0.08, top + 0.245, cz], 0.01, 5);
  const fx = cx - 0.27;
  const fz = cz + 0.2;
  b.cyl('steel', 0.12, 0.26, fx, top + 0.08, fz, { segs: 16 });
  b.cyl('steel_dark', 0.125, 0.02, fx, top + 0.2, fz, { segs: 16 });
  b.cyl('steel_dark', 0.125, 0.08, fx, top + 0.34, fz, { r2: 0.05, segs: 16 });
  b.cyl('gunmetal', 0.05, 0.05, fx, top + 0.42, fz, { segs: 10 });
  b.cyl('steel_dark', 0.07, 0.015, fx, top + 0.47, fz, { segs: 10 });

  // top catwalk with railing (gap at the ladder, west side)
  b.lathe(
    'steel_dark',
    [
      [R - 0.01, top - 0.02],
      [R + 0.17, top - 0.02],
      [R + 0.17, top + 0.02],
      [R - 0.01, top + 0.02],
      [R - 0.01, top - 0.02],
    ],
    cx,
    0,
    cz,
    { segs: 28 },
  );
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
    const c = Math.cos(a);
    const s = Math.sin(a);
    b.beam('steel_dark', [cx + c * R, top - 0.22, cz + s * R], [cx + c * (R + 0.15), top - 0.02, cz + s * (R + 0.15)], 0.025);
  }
  const rail: [number, number][] = [];
  const RR = R + 0.15;
  for (let i = 0; i <= 12; i++) {
    const a = Math.PI + 0.32 + (i / 12) * (Math.PI * 2 - 0.64);
    rail.push([cx + Math.cos(a) * RR, cz + Math.sin(a) * RR]);
  }
  b.railing(rail, top + 0.02, 0.28);

  // ladder with safety hoops up the west side
  const lx = cx - R - 0.24;
  b.ladder(lx, 0.16, cz, top - 0.14, Math.PI / 2);
  for (const y of [0.9, 1.9]) {
    b.beam('steel_dark', [lx, y, cz - 0.12], [cx - R + 0.02, y, cz - 0.12], 0.02);
    b.beam('steel_dark', [lx, y, cz + 0.12], [cx - R + 0.02, y, cz + 0.12], 0.02);
  }
  for (let y = 1.25; y < top; y += 0.36) {
    b.push(lx, y, cz, -Math.PI / 2);
    b.torus('paint_yellow', 0.16, 0.01, 0, 0, 0, { arc: Math.PI, segs: 10, tubeSegs: 4 });
    b.pop();
  }
  b.rod('paint_yellow', [lx - 0.16, 1.25, cz], [lx - 0.16, top + 0.02, cz], 0.01, 5);

  // discharge: rotary valve under the cone, spout, hopper over the chute
  b.slab('gunmetal', 0.2, 0.14, 0.2, cx, 0.82, cz, { r: 0.02 });
  b.cyl('paint_yellow', 0.055, 0.12, cx + 0.16, 0.89, cz, { rz: Math.PI / 2, center: true, segs: 12 });
  b.cyl('steel_dark', 0.06, 0.02, cx + 0.23, 0.89, cz, { rz: Math.PI / 2, center: true, segs: 12 });
  b.torus('paint_red', 0.055, 0.009, cx, 0.89, cz - 0.12, { rx: 0, segs: 14, tubeSegs: 4 });
  b.beam('steel', [cx - 0.02, 0.84, cz - 0.04], [-0.48, 0.74, -0.66], 0.12);
  b.cyl('steel_dark', 0.11, 0.26, -0.5, 0.48, -0.72, { r2: 0.21, segs: 4, ry: Math.PI / 4 });
  b.cyl('steel', 0.225, 0.03, -0.5, 0.74, -0.72, { segs: 4, ry: Math.PI / 4 });
  b.outputChute(-0.5, -0.94);

  // side intake hopper at belt height and the elevator pipe to the roof
  const ex = 0.78;
  const ez = 0.5;
  b.slab('steel_dark', 0.32, 0.4, 0.34, ex, 0.16, ez, { r: 0.02 });
  b.box('gunmetal', 0.02, 0.22, 0.26, ex + 0.16, 0.32, ez, { r: 0 });
  b.slab('steel', 0.14, 0.02, 0.3, ex + 0.22, 0.27, ez, { r: 0 });
  b.slab('steel_dark', 0.14, 0.12, 0.02, ex + 0.22, 0.27, ez - 0.16, { r: 0 });
  b.slab('steel_dark', 0.14, 0.12, 0.02, ex + 0.22, 0.27, ez + 0.16, { r: 0 });
  b.box('hazard', 0.012, 0.04, 0.34, ex + 0.165, 0.47, ez, { r: 0, uvScale: 5 });
  chevron(b, ex + 0.22, 0.292, ez, Math.PI / 2, 0.9);
  b.slab('steel_dark', 0.2, 0.06, 0.2, ex, 0.56, ez, { r: 0.01 });
  b.cyl('paint_yellow', 0.065, top - 0.34, ex, 0.6, ez, { segs: 12, open: true });
  // elevator head with its drive, then the feed pipe across to the roof inlet
  b.slab('steel_dark', 0.22, 0.2, 0.22, ex, top + 0.24, ez, { r: 0.02 });
  b.slab('paint_yellow', 0.24, 0.035, 0.24, ex, top + 0.44, ez, { r: 0.01 });
  b.cyl('gunmetal', 0.05, 0.12, ex, top + 0.34, ez + 0.11, { rx: Math.PI / 2, segs: 10 });
  b.pipe('paint_yellow', [[ex - 0.1, top + 0.36, ez - 0.05], [cx + 0.26, top + 0.36, cz + 0.14], [cx + 0.26, top + 0.1, cz + 0.14]], 0.055, {
    radial: 8,
    bend: 0.12,
  });
  b.cyl('steel_dark', 0.08, 0.04, cx + 0.26, top + 0.1, cz + 0.14, { segs: 12 });
  for (const y of [1.0, 1.7, 2.4]) b.cyl('steel', 0.082, 0.035, ex, y, ez, { segs: 12 });
  for (const y of [1.7, 2.4]) {
    const dx = ex - cx;
    const dz = ez - cz;
    const d = Math.hypot(dx, dz);
    b.beam('steel_dark', [ex - (dx / d) * 0.06, y, ez - (dz / d) * 0.06], [cx + (dx / d) * (R - 0.02), y, cz + (dz / d) * (R - 0.02)], 0.03);
  }

  // fill gauge on the shell, facing the default camera
  const ga = 0.55;
  const gx = cx + Math.sin(ga) * (R + 0.03);
  const gz = cz + Math.cos(ga) * (R + 0.03);
  b.push(cx, 0, cz, ga);
  b.box('gunmetal', 0.1, 1.06, 0.024, 0, 1.98, R + 0.014, { r: 0 });
  b.box('steel', 0.014, 1.06, 0.03, -0.045, 1.98, R + 0.02, { r: 0 });
  b.box('steel', 0.014, 1.06, 0.03, 0.045, 1.98, R + 0.02, { r: 0 });
  b.box('steel_dark', 0.13, 0.04, 0.045, 0, 1.43, R + 0.02, { r: 0.008 });
  b.box('steel_dark', 0.13, 0.04, 0.045, 0, 2.53, R + 0.02, { r: 0.008 });
  for (let i = 1; i < 4; i++) b.box('steel', 0.016, 0.008, 0.01, -0.03, 1.5 + i * 0.24, R + 0.032, { r: 0 });
  b.pop();
  k.part(
    (p) => {
      p.push(cx, 0, cz, ga);
      p.box('glow_green', 0.044, 0.96, 0.012, 0, 1.98, R + 0.03, { r: 0 });
      p.pop();
    },
    [gx, 1.5, gz],
    (s, m) => A.scale(m, 1, Math.max(0.02, s.fill), 1),
  );

  // roof lamp housing
  b.slab('gunmetal', 0.07, 0.07, 0.07, cx - 0.2, top + 0.08, cz - 0.28, { r: 0 });
  k.lamp = [cx - 0.2, top + 0.19, cz - 0.28];
  k.light([-0.5, 0.05, -1.15], '#ffb35a', 1.0);
  return k.done();
}

// ---------------------------------------------------------------------------
// Trade port
// ---------------------------------------------------------------------------

/** 0 while connected to the pod, 1 swung clear (around a launch). */
function umbilical(since: number): number {
  if (since < 0.3) return ease.inOut(since / 0.3);
  if (since < 4.9) return 1;
  if (since < 5.5) return 1 - ease.inOut((since - 4.9) / 0.6);
  return 0;
}

/** Trade port: 3 x 3. */
export function tradePort(): ModelDef {
  const k = new ModelKit();
  const b = k.base;
  b.plinth(3, 3);

  // round launch pad with painted rings
  b.lathe(
    'concrete',
    [
      [0, 0.16],
      [1.36, 0.16],
      [1.38, 0.18],
      [1.36, 0.2],
      [0, 0.2],
    ],
    0,
    0,
    0,
    { segs: 40 },
  );
  b.lathe('paint_white', [[1.27, 0.202], [1.2, 0.202]], 0, 0, 0, { segs: 40 });
  b.lathe('paint_orange', [[1.05, 0.202], [1.0, 0.202]], 0, 0, 0, { segs: 40 });

  // scorch marks radiating from the launch well
  const scorch = (a: number, r0: number, len: number, wid: number, mat: MatKey) => {
    const s = new THREE.Shape();
    const n = 10;
    for (let i = 0; i < n; i++) {
      const t = (i / n) * Math.PI * 2;
      const wob = 1 + 0.22 * Math.sin(t * 3 + a * 7) + 0.12 * Math.sin(t * 5 + a * 3);
      const x = Math.cos(t) * len * 0.5 * wob;
      const y = Math.sin(t) * wid * 0.5 * wob;
      if (i === 0) s.moveTo(x, y);
      else s.lineTo(x, y);
    }
    s.closePath();
    const r = r0 + len * 0.5;
    b.push(Math.cos(a) * r, 0.203, Math.sin(a) * r, -a);
    b.extrude(mat, s, 0.004, 0, 0, 0, { rx: -Math.PI / 2 });
    b.pop();
  };
  for (let i = 0; i < 9; i++) {
    const a = 0.35 + (i / 9) * Math.PI * 2 + Math.sin(i * 2.3) * 0.15;
    scorch(a, 0.66, 0.42 + 0.14 * Math.sin(i * 1.7), 0.2 + 0.06 * Math.cos(i * 2.9), 'concrete_dark');
  }
  b.lathe('concrete_dark', [[0.9, 0.2035], [0.72, 0.2035]], 0, 0, 0, { segs: 32 });

  // landing lights around the pad
  for (let i = 0; i < 12; i++) {
    const a = ((i + 0.5) / 12) * Math.PI * 2;
    const x = Math.cos(a) * 1.13;
    const z = Math.sin(a) * 1.13;
    b.cyl('gunmetal', 0.035, 0.025, x, 0.2, z, { segs: 8 });
    b.cyl(i % 2 ? 'glow_red' : 'glow_white', 0.022, 0.02, x, 0.225, z, { segs: 8 });
  }

  // launch well: concrete collar, steel blast deflector, dark shaft
  b.lathe(
    'concrete',
    [
      [0.5, 0.2],
      [0.76, 0.2],
      [0.76, 0.28],
      [0.69, 0.35],
      [0.67, 0.84],
      [0.71, 0.86],
      [0.71, 0.9],
      [0.5, 0.9],
      [0.5, 0.2],
    ],
    0,
    0,
    0,
    { segs: 32 },
  );
  b.lathe(
    'steel_dark',
    [
      [0.5, 0.88],
      [0.72, 0.88],
      [0.72, 0.93],
      [0.68, 0.955],
      [0.505, 0.9],
      [0.5, 0.88],
    ],
    0,
    0,
    0,
    { segs: 32 },
  );
  // collar ribs and the two steam vents the launch blows through
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
    b.push(0, 0, 0, -a);
    b.box('steel_dark', 0.05, 0.5, 0.06, 0.69, 0.6, 0, { r: 0, rz: 0.04 });
    b.slab('steel_dark', 0.12, 0.05, 0.1, 0.76, 0.2, 0, { r: 0 });
    b.pop();
  }
  for (const a of [Math.atan2(0.28, 0.72), Math.atan2(-0.28, -0.72)]) {
    b.push(0, 0, 0, -a);
    b.vent(0.73, 0.32, 0, 0.18, 0.1, Math.PI / 2);
    b.pop();
  }
  b.lathe('gunmetal', [[0.495, 0.9], [0.495, 0.21]], 0, 0, 0, { segs: 24 });
  b.cyl('gunmetal', 0.5, 0.01, 0, 0.2, 0, { segs: 24 });
  b.cyl('steel_dark', 0.3, 0.14, 0, 0.21, 0, { r2: 0.02, segs: 16 });
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2 + Math.PI / 16;
    b.box('gunmetal', 0.16, 0.025, 0.012, Math.cos(a) * 0.6, 0.935, Math.sin(a) * 0.6, { r: 0, ry: -a, rz: 0.33 });
  }
  // hold-down clamps between the fins
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2;
    b.push(0, 0, 0, -a);
    b.slab('gunmetal', 0.13, 0.08, 0.12, 0.64, 0.93, 0, { r: 0.015 });
    b.beam('steel_dark', [0.62, 0.99, 0], [0.33, 1.13, 0], 0.045);
    b.slab('paint_orange', 0.05, 0.09, 0.09, 0.315, 1.07, 0, { r: 0.01 });
    b.pop();
  }

  // intake mouths on every edge, with ducts to the well
  for (let i = 0; i < 4; i++) {
    b.push(0, 0, 0, (i * Math.PI) / 2);
    b.slab('paint_white', 0.56, 0.42, 0.3, 0, 0.16, -1.3, { r: 0.02 });
    b.box('gunmetal', 0.4, 0.26, 0.02, 0, 0.32, -1.452, { r: 0 });
    b.slab('steel', 0.46, 0.02, 0.1, 0, 0.27, -1.47, { r: 0 });
    b.box('hazard', 0.5, 0.04, 0.012, 0, 0.48, -1.456, { r: 0, uvScale: 5 });
    b.slab('paint_orange', 0.6, 0.04, 0.34, 0, 0.58, -1.3, { r: 0.01 });
    chevron(b, 0, 0.62, -1.3, Math.PI);
    b.slab('steel_dark', 0.24, 0.13, 0.46, 0, 0.2, -0.93, { r: 0.03 });
    b.slab('steel', 0.26, 0.02, 0.04, 0, 0.33, -0.86, { r: 0 });
    b.slab('steel', 0.26, 0.02, 0.04, 0, 0.33, -1.0, { r: 0 });
    b.pop();
  }

  // gantry tower in the north-west corner
  const TX = -1.1;
  const TZ = -1.1;
  const T = 0.17;
  const TH = 2.3;
  for (const [sx, sz] of CORNERS) {
    b.slab('concrete_dark', 0.14, 0.05, 0.14, TX + sx * T, 0.16, TZ + sz * T, { r: 0.01 });
    b.slab('paint_orange', 0.07, TH - 0.16, 0.07, TX + sx * T, 0.16, TZ + sz * T, { r: 0.012 });
  }
  const levels = [0.3, 0.8, 1.3, 1.8, TH];
  const tc: [number, number][] = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ];
  for (let f = 0; f < 4; f++) {
    const [ax, az] = tc[f];
    const [cx2, cz2] = tc[(f + 1) % 4];
    const pa: [number, number] = [TX + ax * T, TZ + az * T];
    const pc: [number, number] = [TX + cx2 * T, TZ + cz2 * T];
    for (let l = 0; l < levels.length; l++) {
      b.beam('steel_dark', [pa[0], levels[l], pa[1]], [pc[0], levels[l], pc[1]], 0.03);
      if (l < levels.length - 1) {
        const [y0, y1] = [levels[l], levels[l + 1]];
        if ((l + f) % 2) b.beam('steel_dark', [pa[0], y0, pa[1]], [pc[0], y1, pc[1]], 0.022);
        else b.beam('steel_dark', [pc[0], y0, pc[1]], [pa[0], y1, pa[1]], 0.022);
      }
    }
  }
  b.slab('steel_dark', 0.5, 0.04, 0.5, TX, TH, TZ, { r: 0.01 });
  b.railing(
    [
      [TX - 0.23, TZ - 0.23],
      [TX + 0.23, TZ - 0.23],
      [TX + 0.23, TZ + 0.23],
      [TX - 0.23, TZ + 0.23],
      [TX - 0.23, TZ - 0.23],
    ],
    TH + 0.04,
    0.24,
  );
  // umbilical platform and hinge post
  const HX = TX + 0.22;
  const HZ = TZ + 0.22;
  b.slab('steel_dark', 0.3, 0.04, 0.3, TX + 0.12, 1.5, TZ + 0.12, { r: 0.01 });
  b.cyl('gunmetal', 0.04, 0.32, HX, 1.5, HZ, { segs: 10 });
  // cable runs down the tower
  b.pipe('rubber', [[TX + T + 0.04, 0.2, TZ + T], [TX + T + 0.04, 1.6, TZ + T], [HX, 1.66, HZ]], 0.02, { radial: 6 });
  // radar mast
  b.cyl('gunmetal', 0.06, 0.06, TX, TH + 0.04, TZ, { segs: 12 });
  b.cyl('steel', 0.025, 0.22, TX, TH + 0.1, TZ, { segs: 8 });

  // control hut in the north-east corner
  const HUX = 1.12;
  const HUZ = -1.12;
  b.slab('paint_white', 0.5, 0.44, 0.5, HUX, 0.16, HUZ, { r: 0.03 });
  b.slab('paint_orange', 0.56, 0.05, 0.56, HUX, 0.6, HUZ, { r: 0.015 });
  b.box('window', 0.012, 0.13, 0.32, HUX - 0.253, 0.45, HUZ, { r: 0 });
  b.box('window', 0.32, 0.13, 0.012, HUX, 0.45, HUZ + 0.253, { r: 0 });
  b.box('steel_dark', 0.012, 0.3, 0.14, HUX + 0.253, 0.31, HUZ, { r: 0 });
  b.slab('steel_dark', 0.18, 0.1, 0.14, HUX - 0.06, 0.65, HUZ - 0.06, { r: 0.01 });
  b.cyl('gunmetal', 0.045, 0.01, HUX - 0.06, 0.75, HUZ - 0.06, { segs: 10 });
  b.rod('steel', [HUX + 0.16, 0.65, HUZ + 0.16], [HUX + 0.16, 1.05, HUZ + 0.16], 0.008, 5);
  b.slab('gunmetal', 0.07, 0.04, 0.07, HUX + 0.14, 0.65, HUZ - 0.14, { r: 0 });
  k.lamp = [HUX + 0.14, 0.73, HUZ - 0.14];

  // propellant tanks in the south-west corner
  for (const tx of [-1.27, -0.97]) {
    for (const z of [0.92, 1.28]) b.slab('steel_dark', 0.2, 0.12, 0.06, tx, 0.16, z, { r: 0.01 });
    b.cyl('paint_white', 0.12, 0.5, tx, 0.36, 1.1, { rx: Math.PI / 2, center: true, segs: 16 });
    b.sphere('paint_orange', 0.12, tx, 0.36, 1.35, { segs: 12, thetaLength: Math.PI / 2, rx: Math.PI / 2 });
    b.sphere('paint_orange', 0.12, tx, 0.36, 0.85, { segs: 12, thetaLength: Math.PI / 2, rx: -Math.PI / 2 });
  }
  b.pipe('steel', [[-1.12, 0.5, 1.1], [-1.12, 0.5, 0.8], [-0.62, 0.3, 0.45]], 0.025, { radial: 6 });

  // cargo crates in the south-east corner
  b.slab('paint_orange', 0.5, 0.3, 0.32, 1.1, 0.16, 1.14, { r: 0.015 });
  for (let i = 0; i < 5; i++) b.box('paint_orange', 0.012, 0.26, 0.33, 0.9 + i * 0.1, 0.31, 1.14, { r: 0 });
  b.slab('paint_white', 0.28, 0.2, 0.26, 1.06, 0.46, 1.12, { r: 0.015 });

  // cargo pod: rises out of the well, launches, a new one comes up
  k.part(
    (p) => {
      p.lathe(
        'chrome',
        [
          [0.155, 0.95],
          [0.172, 0.95],
          [0.105, 1.1],
          [0.11, 1.17],
          [0.06, 1.17],
          [0.07, 1.12],
          [0.155, 0.95],
        ],
        0,
        0,
        0,
        { segs: 20 },
      );
      p.cyl('gunmetal', 0.19, 0.12, 0, 1.15, 0, { r2: 0.265, segs: 24 });
      p.cyl('paint_white', 0.27, 0.78, 0, 1.27, 0, { segs: 24 });
      p.cyl('paint_orange', 0.274, 0.08, 0, 1.3, 0, { segs: 24, open: true });
      p.cyl('paint_orange', 0.274, 0.07, 0, 1.93, 0, { segs: 24, open: true });
      p.cyl('paint_black', 0.276, 0.02, 0, 2.04, 0, { segs: 24, open: true });
      p.lathe(
        'paint_white',
        [
          [0.27, 2.05],
          [0.262, 2.15],
          [0.24, 2.25],
          [0.2, 2.35],
          [0.15, 2.43],
          [0.09, 2.5],
          [0.0, 2.5],
        ],
        0,
        0,
        0,
        { segs: 24 },
      );
      p.lathe(
        'paint_orange',
        [
          [0.091, 2.498],
          [0.05, 2.56],
          [0.0, 2.6],
        ],
        0,
        0,
        0,
        { segs: 16 },
      );
      const fin = new THREE.Shape();
      fin.moveTo(0.25, 1.52);
      fin.lineTo(0.25, 1.05);
      fin.lineTo(0.43, 0.97);
      fin.lineTo(0.44, 1.02);
      fin.lineTo(0.43, 1.14);
      fin.closePath();
      for (let i = 0; i < 4; i++) p.extrude('paint_orange', fin, 0.025, 0, 0, 0, { ry: Math.PI / 4 + (i * Math.PI) / 2 });
      // thruster blocks, umbilical port and cargo hatch
      for (let i = 0; i < 4; i++) {
        const a = (i * Math.PI) / 2;
        p.box('gunmetal', 0.05, 0.07, 0.03, Math.cos(a) * 0.275, 1.98, Math.sin(a) * 0.275, { r: 0, ry: -a + Math.PI / 2 });
      }
      p.box('gunmetal', 0.09, 0.1, 0.02, -0.195, 1.64, -0.195, { r: 0, ry: -Math.PI * 0.75 });
      p.box('steel_dark', 0.16, 0.24, 0.012, 0.19, 1.66, 0.19, { r: 0, ry: Math.PI / 4 });
    },
    [0, 0, 0],
    (s, m) => {
      const h = podLift(s.since);
      if (Number.isNaN(h)) A.scale(m, 0, 0, 0);
      else A.move(m, 0, h, 0);
    },
  );

  // umbilical arm: swings clear just before ignition, reconnects to the next pod
  k.part(
    (p) => {
      p.push(HX, 0, HZ, -Math.PI / 4);
      const len = 0.97;
      p.beam('paint_white', [0, 1.58, -0.04], [len - 0.05, 1.58, -0.04], 0.035);
      p.beam('paint_white', [0, 1.58, 0.04], [len - 0.05, 1.58, 0.04], 0.035);
      p.beam('paint_white', [0, 1.72, 0], [len - 0.1, 1.72, 0], 0.035);
      for (let i = 0; i < 5; i++) {
        const x = 0.06 + i * 0.17;
        p.beam('steel_dark', [x, 1.58, 0], [x + 0.085, 1.72, 0], 0.016);
        p.beam('steel_dark', [x + 0.085, 1.72, 0], [x + 0.17, 1.58, 0], 0.016);
      }
      p.cyl('gunmetal', 0.05, 0.22, 0, 1.54, 0, { segs: 10 });
      p.box('gunmetal', 0.06, 0.14, 0.12, len - 0.04, 1.64, 0, { r: 0.01 });
      p.pipe('rubber', [[0.05, 1.55, 0.07], [0.5, 1.5, 0.08], [len - 0.08, 1.58, 0.05]], 0.022, { radial: 6 });
      p.box('glow_amber', 0.02, 0.02, 0.06, len - 0.07, 1.73, 0, { r: 0 });
      p.pop();
    },
    [HX, 0, HZ],
    (s, m) => A.rotY(m, 1.2 * umbilical(s.since)),
  );

  // tracking radar on the tower
  k.part(
    (p) => {
      p.box('steel_dark', 0.08, 0.06, 0.12, TX, TH + 0.33, TZ, { r: 0.01 });
      p.lathe(
        'paint_white',
        [
          [0, 0],
          [0.09, 0.0175],
          [0.18, 0.07],
          [0.18, 0.088],
          [0.09, 0.036],
          [0, 0.018],
        ],
        TX + 0.04,
        TH + 0.36,
        TZ,
        { rz: -1.17, segs: 16 },
      );
      p.rod('steel', [TX + 0.06, TH + 0.37, TZ], [TX + 0.2, TH + 0.43, TZ], 0.008, 5);
      p.cyl('gunmetal', 0.02, 0.04, TX + 0.2, TH + 0.43, TZ, { rz: -1.17, center: true, segs: 8 });
    },
    [TX, 0, TZ],
    (s, m) => A.rotY(m, s.t * 0.9),
  );

  k.emit('exhaust', [0, 0.9, 0], 0, 'cycle', 30);
  k.emit('steam', [0.72, 0.28, 0.28], 0, 'cycle', 5, 0.35);
  k.emit('steam', [-0.72, 0.28, -0.28], 0, 'cycle', 5, 0.35);
  k.light([0, 0.05, 0], '#ffd8a8', 1.8);
  k.light([HUX - 0.3, 0.05, HUZ + 0.3], '#ffc27a', 0.7);
  return k.done();
}

// ---------------------------------------------------------------------------
// Pumpjack
// ---------------------------------------------------------------------------

const PJ = {
  /** Beam plane (z). */
  z: 0.22,
  /** Samson bearing. */
  bx: -0.12,
  by: 2.25,
  /** Horse head arc radius about the bearing. */
  rh: 1.18,
  /** Crankshaft. */
  cx: 0.88,
  cy: 0.86,
  /** Equalizer bearing at rest (beam end, above the crankshaft). */
  ex: 0.88,
  ey: 2.13,
  /** Rad per clock second, shared by every moving part. */
  w: 2.2,
  amp: 0.22,
};
/** Crank pin radius matching the beam end travel. */
const PJ_RP = Math.sin(PJ.amp) * Math.hypot(PJ.ex - PJ.bx, PJ.ey - PJ.by);
const PJ_P0X = PJ.cx + PJ_RP;
const PJ_P0Y = PJ.cy;
const PJ_L0 = Math.hypot(PJ.ex - PJ_P0X, PJ.ey - PJ_P0Y);
const PJ_A0 = Math.atan2(PJ.ey - PJ_P0Y, PJ.ex - PJ_P0X);
/** Polished rod line, just in front of the horse head face. */
const PJ_XW = PJ.bx - PJ.rh - 0.014;
/** Bridle length from the head tangent point down to the carrier bar. */
const PJ_CARRIER = 1.3;
const PJ_BRIDLE = PJ.by - PJ_CARRIER;

/** Pumpjack: 3 x 3. */
export function pumpjack(): ModelDef {
  const k = new ModelKit();
  const b = k.base;
  b.plinth(3, 3);
  const Z = PJ.z;
  b.slab('hazard', 2.9, 0.07, 0.02, 0, 0.05, 1.455, { r: 0, uvScale: 2 });

  // skid rails under the whole unit
  for (const sz of [-1, 1]) b.slab('steel_dark', 2.1, 0.08, 0.1, 0.32, 0.16, Z + sz * 0.3, { r: 0.01 });
  for (const x of [-0.6, 0.2, 1.2]) b.slab('steel_dark', 0.1, 0.06, 0.72, x, 0.16, Z, { r: 0.01 });

  // samson post: black A-frame with braces and the saddle bearing
  const { bx, by } = PJ;
  const top = by - 0.16;
  const foot = (sx: number, sz: number): [number, number, number] => [bx + sx * 0.44, 0.24, Z + sz * 0.42];
  const head = (sx: number, sz: number): [number, number, number] => [bx + sx * 0.07, top, Z + sz * 0.13];
  for (const [sx, sz] of CORNERS) {
    b.beam('paint_black', foot(sx, sz), head(sx, sz), 0.085);
    const f = foot(sx, sz);
    b.slab('steel_dark', 0.18, 0.04, 0.16, f[0], 0.24, f[2], { r: 0.01 });
  }
  const lerp3 = (a: [number, number, number], c: [number, number, number], t: number): [number, number, number] => [
    a[0] + (c[0] - a[0]) * t,
    a[1] + (c[1] - a[1]) * t,
    a[2] + (c[2] - a[2]) * t,
  ];
  for (const t of [0.35, 0.7]) {
    for (const sz of [-1, 1]) b.beam('paint_black', lerp3(foot(-1, sz), head(-1, sz), t), lerp3(foot(1, sz), head(1, sz), t), 0.05);
    for (const sx of [-1, 1]) b.beam('paint_black', lerp3(foot(sx, -1), head(sx, -1), t), lerp3(foot(sx, 1), head(sx, 1), t), 0.05);
  }
  for (const sz of [-1, 1]) b.beam('steel_dark', lerp3(foot(-1, sz), head(-1, sz), 0.05), lerp3(foot(1, sz), head(1, sz), 0.35), 0.035);
  b.slab('steel_dark', 0.26, 0.05, 0.42, bx, top, Z, { r: 0.01 });
  b.box('steel_dark', 0.18, 0.16, 0.3, bx, by - 0.03, Z, { r: 0.025 });
  b.cyl('chrome', 0.045, 0.4, bx, by, Z, { rx: Math.PI / 2, center: true, segs: 12 });
  for (const sz of [-1, 1]) b.cyl('steel', 0.065, 0.02, bx, by, Z + sz * 0.2, { rx: Math.PI / 2, center: true, segs: 12 });
  // ladder leaning on the south face, up to the bearing
  b.push(bx, 0.24, Z + 0.47, 0, -Math.atan2(0.29, top - 0.24));
  b.ladder(0, 0, 0, 1.75, 0);
  b.pop();

  // gearbox on its pedestal, crankshaft, motor and belt guard
  const { cx, cy } = PJ;
  b.slab('steel_dark', 0.56, 0.42, 0.44, cx, 0.2, Z, { r: 0.02 });
  b.box('paint_black', 0.5, 0.5, 0.4, cx, cy, Z, { r: 0.05 });
  b.box('paint_black', 0.54, 0.05, 0.44, cx, cy + 0.05, Z, { r: 0.015 });
  for (let i = 0; i < 5; i++) {
    const x = cx - 0.2 + i * 0.1;
    for (const sz of [-1, 1]) {
      b.push(x, cy + 0.05, Z + sz * 0.22, sz > 0 ? 0 : Math.PI);
      boltZ(b, 0, 0, 0, 1, 0.012);
      b.pop();
    }
  }
  b.cyl('steel_dark', 0.05, 0.06, cx - 0.12, cy + 0.25, Z, { segs: 8 });
  b.cyl('steel', 0.05, 0.84, cx, cy, Z, { rx: Math.PI / 2, center: true, segs: 12 });
  // motor up on a stand behind the gearbox, between the crank arms
  const MX = cx + 0.4;
  const MY = 1.0;
  b.slab('steel_dark', 0.3, 0.04, 0.28, MX, 0.16, Z, { r: 0.01 });
  for (const [sx, sz] of CORNERS) b.beam('steel_dark', [MX + sx * 0.1, 0.2, Z + sz * 0.1], [MX + sx * 0.1, 0.84, Z + sz * 0.1], 0.045);
  for (const sz of [-1, 1]) b.beam('steel_dark', [MX - 0.1, 0.26, Z + sz * 0.1], [MX + 0.1, 0.8, Z + sz * 0.1], 0.03);
  for (const sx of [-1, 1]) b.beam('steel_dark', [MX + sx * 0.1, 0.5, Z - 0.1], [MX + sx * 0.1, 0.5, Z + 0.1], 0.03);
  b.slab('steel_dark', 0.3, 0.04, 0.28, MX, 0.84, Z, { r: 0.01 });
  for (const sx of [-1, 1]) b.slab('steel_dark', 0.04, 0.06, 0.26, MX + sx * 0.08, 0.86, Z, { r: 0.008 });
  b.cyl('gunmetal', 0.12, 0.3, MX, MY, Z, { rx: Math.PI / 2, center: true, segs: 16 });
  for (let i = 0; i < 5; i++) b.cyl('steel_dark', 0.128, 0.018, MX, MY, Z - 0.1 + i * 0.05, { rx: Math.PI / 2, center: true, segs: 16 });
  b.cyl('steel_dark', 0.1, 0.05, MX, MY, Z - 0.17, { rx: Math.PI / 2, center: true, segs: 16 });
  b.box('gunmetal', 0.07, 0.1, 0.1, MX + 0.14, MY, Z + 0.04, { r: 0.012 });
  // belt guard over the motor sheave and the gearbox input sheave
  {
    const gx = cx + 0.18;
    const r = 0.11;
    const s = new THREE.Shape();
    s.moveTo(gx, MY - r);
    s.lineTo(MX, MY - r);
    s.absarc(MX, MY, r, -Math.PI / 2, Math.PI / 2, false);
    s.lineTo(gx, MY + r);
    s.absarc(gx, MY, r, Math.PI / 2, Math.PI * 1.5, false);
    b.extrude('paint_yellow', s, 0.05, 0, 0, Z + 0.21, { bevel: 0.008 });
  }

  // crank arms and counterweights
  const cw = sector(cx, cy, 0.22, 0.52, -0.55, 0.55);
  const cwBand = sector(cx, cy, 0.51, 0.535, -0.55, 0.55);
  k.part(
    (p) => {
      for (const sz of [-1, 1]) {
        const z = Z + sz * 0.3;
        p.box('paint_black', 0.56, 0.13, 0.06, cx + 0.14, cy, z, { r: 0.015 });
        p.extrude('paint_black', cw, 0.1, 0, 0, Z + sz * 0.34, { bevel: 0.008 });
        p.extrude('hazard', cwBand, 0.104, 0, 0, Z + sz * 0.34, { uvScale: 4 });
        p.cyl('steel_dark', 0.1, 0.12, cx, cy, z, { rx: Math.PI / 2, center: true, segs: 14 });
        p.cyl('chrome', 0.03, 0.17, PJ_P0X, PJ_P0Y, Z + sz * 0.4, { rx: Math.PI / 2, center: true, segs: 8 });
      }
    },
    [cx, cy, Z],
    (s, m) => A.rotZ(m, s.clock * PJ.w),
  );

  // pitman arms: follow the crank pin, point at the equalizer
  k.part(
    (p) => {
      for (const sz of [-1, 1]) {
        const z = Z + sz * 0.45;
        p.beam('paint_black', [PJ_P0X, PJ_P0Y, z], [PJ.ex, PJ.ey, z], 0.07);
        p.box('steel_dark', 0.13, 0.13, 0.09, PJ_P0X, PJ_P0Y, z, { r: 0.02 });
        p.box('steel_dark', 0.11, 0.11, 0.09, PJ.ex, PJ.ey, z, { r: 0.02 });
      }
    },
    [PJ_P0X, PJ_P0Y, Z],
    (s, m) => {
      const phi = s.clock * PJ.w;
      const th = PJ.amp * Math.sin(phi);
      const px = PJ.cx + PJ_RP * Math.cos(phi);
      const py = PJ.cy + PJ_RP * Math.sin(phi);
      const c = Math.cos(th);
      const sn = Math.sin(th);
      const dx0 = PJ.ex - PJ.bx;
      const dy0 = PJ.ey - PJ.by;
      const ex = PJ.bx + dx0 * c - dy0 * sn;
      const ey = PJ.by + dx0 * sn + dy0 * c;
      const a = Math.atan2(ey - py, ex - px);
      const kk = Math.hypot(ex - px, ey - py) / PJ_L0;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const c0 = Math.cos(PJ_A0);
      const s0 = Math.sin(PJ_A0);
      // T(P - P0) * R(a) * S(kk along the arm) * R(-a0)
      m.set(
        ca * kk * c0 + sa * s0,
        ca * kk * s0 - sa * c0,
        0,
        px - PJ_P0X,
        sa * kk * c0 - ca * s0,
        sa * kk * s0 + ca * c0,
        0,
        py - PJ_P0Y,
        0,
        0,
        1,
        0,
        0,
        0,
        0,
        1,
      );
    },
  );

  // walking beam with the horse head and equalizer
  const headShape = new THREE.Shape();
  const a0 = Math.PI - 0.42;
  const a1 = Math.PI + 0.5;
  headShape.moveTo(bx + Math.cos(a0) * PJ.rh, by + Math.sin(a0) * PJ.rh);
  headShape.absarc(bx, by, PJ.rh, a0, a1, false);
  headShape.lineTo(-1.0, 1.73);
  headShape.lineTo(-0.72, 2.27);
  headShape.lineTo(-0.72, 2.5);
  headShape.lineTo(-0.98, 2.74);
  headShape.closePath();
  const groove = sector(bx, by, PJ.rh - 0.03, PJ.rh + 0.012, a0 + 0.04, a1 - 0.04);
  k.part(
    (p) => {
      p.box('paint_yellow', 1.98, 0.2, 0.13, 0.0, by + 0.13, Z, { r: 0.02 });
      p.slab('paint_yellow', 1.98, 0.025, 0.18, 0.0, by + 0.23, Z, { r: 0 });
      p.slab('paint_yellow', 1.98, 0.025, 0.18, 0.0, by + 0.005, Z, { r: 0 });
      for (let i = 0; i < 6; i++) p.box('paint_yellow', 0.02, 0.2, 0.17, -0.55 + i * 0.28, by + 0.13, Z, { r: 0 });
      p.extrude('paint_yellow', headShape, 0.26, 0, 0, Z, { bevel: 0.01 });
      p.extrude('steel_dark', groove, 0.12, 0, 0, Z);
      for (const sz of [-1, 1])
        for (const [x, y] of [
          [-0.86, 2.36],
          [-0.86, 2.6],
          [-1.05, 2.5],
        ]) {
          p.push(x, y, Z + sz * 0.14, sz > 0 ? 0 : Math.PI);
          boltZ(p, 0, 0, 0, 1, 0.014);
          p.pop();
        }
      // equalizer bar and its bearing
      p.box('steel_dark', 0.11, 0.2, 0.12, PJ.ex, PJ.ey + 0.08, Z, { r: 0.02 });
      p.box('steel_dark', 0.12, 0.1, 0.98, PJ.ex, PJ.ey, Z, { r: 0.02 });
      p.cyl('chrome', 0.03, 1.02, PJ.ex, PJ.ey, Z, { rx: Math.PI / 2, center: true, segs: 8 });
      p.box('paint_yellow', 0.06, 0.22, 0.15, 1.0, by + 0.13, Z, { r: 0.01 });
    },
    [bx, by, Z],
    (s, m) => A.rotZ(m, PJ.amp * Math.sin(s.clock * PJ.w)),
  );

  // bridle cables (stretch as the head nods) and the polished rod
  k.part(
    (p) => {
      for (const sz of [-1, 1]) p.rod('steel_dark', [PJ_XW, by, Z + sz * 0.07], [PJ_XW, PJ_CARRIER, Z + sz * 0.07], 0.011, 5);
    },
    [PJ_XW, by, Z],
    (s, m) => A.scale(m, 1, 1 + (PJ.rh * PJ.amp * Math.sin(s.clock * PJ.w)) / PJ_BRIDLE, 1),
  );
  k.part(
    (p) => {
      p.box('steel_dark', 0.08, 0.05, 0.22, PJ_XW, PJ_CARRIER - 0.02, Z, { r: 0.01 });
      for (const sz of [-1, 1]) p.cyl('steel', 0.017, 0.07, PJ_XW, PJ_CARRIER - 0.03, Z + sz * 0.07, { segs: 6 });
      p.box('gunmetal', 0.06, 0.05, 0.06, PJ_XW, PJ_CARRIER + 0.03, Z, { r: 0.008 });
      p.cyl('chrome', 0.022, PJ_CARRIER - 0.48, PJ_XW, 0.5, Z, { segs: 10 });
    },
    [PJ_XW, 0, Z],
    (s, m) => A.move(m, 0, -PJ.rh * PJ.amp * Math.sin(s.clock * PJ.w), 0),
  );

  // wellhead under the horse head
  const W = PJ_XW;
  b.cyl('steel_dark', 0.16, 0.05, W, 0.16, Z, { segs: 16 });
  b.bolts('steel', W, 0.21, Z, 0.13, 6, 0.013);
  b.cyl('steel', 0.1, 0.19, W, 0.21, Z, { segs: 14 });
  b.cyl('steel_dark', 0.13, 0.03, W, 0.4, Z, { segs: 14 });
  b.cyl('steel', 0.075, 0.2, W, 0.43, Z, { segs: 12 });
  b.cyl('brass', 0.058, 0.18, W, 0.63, Z, { segs: 12 });
  b.cyl('chrome', 0.045, 0.04, W, 0.81, Z, { segs: 10 });
  b.cyl('steel', 0.04, 0.3, W, 0.52, Z - 0.15, { rx: Math.PI / 2, center: true, segs: 10 });
  b.cyl('gunmetal', 0.062, 0.09, W, 0.52, Z - 0.17, { rx: Math.PI / 2, center: true, segs: 10 });
  b.rod('steel', [W, 0.58, Z - 0.17], [W, 0.66, Z - 0.17], 0.01, 5);
  b.torus('paint_red', 0.05, 0.01, W, 0.66, Z - 0.17, { segs: 12, tubeSegs: 4 });
  b.rod('steel', [W, 0.52, Z], [W + 0.14, 0.52, Z], 0.015, 6);
  b.cyl('steel', 0.04, 0.02, W + 0.15, 0.52, Z, { rz: Math.PI / 2, center: true, segs: 10 });
  b.cyl('paint_white', 0.034, 0.008, W + 0.165, 0.52, Z, { rz: Math.PI / 2, center: true, segs: 10 });

  // flowline to the oil tank
  const TKX = -0.98;
  const TKZ = -0.98;
  b.pipe(
    'steel',
    [
      [W, 0.52, Z - 0.3],
      [W, 0.3, Z - 0.3],
      [W, 0.3, -0.42],
      [TKX, 0.3, -0.42],
      [TKX, 0.3, TKZ + 0.34],
    ],
    0.035,
    { radial: 8, bend: 0.1 },
  );
  for (const [x, z] of [
    [W, -0.2],
    [-1.15, -0.42],
  ])
    b.slab('steel_dark', 0.08, 0.12, 0.08, x, 0.16, z, { r: 0 });

  // oil tank
  b.lathe(
    'paint_olive',
    [
      [0, 0.16],
      [0.36, 0.16],
      [0.36, 1.18],
      [0.33, 1.26],
      [0.2, 1.32],
      [0, 1.34],
    ],
    TKX,
    0,
    TKZ,
    { segs: 24 },
  );
  for (const y of [0.3, 1.0]) b.cyl('paint_black', 0.366, 0.05, TKX, y, TKZ, { segs: 24, open: true });
  b.cyl('steel_dark', 0.09, 0.05, TKX + 0.1, 1.29, TKZ + 0.05, { segs: 12 });
  b.cyl('steel', 0.025, 0.22, TKX - 0.12, 1.26, TKZ - 0.08, { segs: 8 });
  b.cyl('steel_dark', 0.05, 0.03, TKX - 0.12, 1.48, TKZ - 0.08, { segs: 10 });
  b.box('brass', 0.03, 0.8, 0.03, TKX + 0.255, 0.68, TKZ + 0.255, { r: 0, ry: Math.PI / 4 });

  // barrel filler: roller table behind the chute, filling head fed from the tank
  b.slab('steel_dark', 0.42, 0.05, 0.7, 0, 0.37, -0.95, { r: 0.01 });
  for (const [x, z] of [
    [-0.18, -0.66],
    [0.18, -0.66],
    [-0.18, -1.22],
    [0.18, -1.22],
  ])
    b.slab('steel_dark', 0.04, 0.21, 0.04, x, 0.16, z, { r: 0 });
  for (let i = 0; i < 6; i++) b.cyl('chrome', 0.018, 0.38, 0, 0.432, -0.66 - i * 0.11, { rz: Math.PI / 2, center: true, segs: 8 });
  barrel(b, 0, 0.45, -0.86, 'paint_blue');
  b.slab('paint_black', 0.06, 0.92, 0.06, 0.25, 0.16, -0.86, { r: 0.01 });
  b.slab('paint_black', 0.32, 0.06, 0.06, 0.12, 1.08, -0.86, { r: 0.01 });
  b.box('gunmetal', 0.1, 0.1, 0.1, 0, 1.06, -0.86, { r: 0.015 });
  b.rod('chrome', [0, 1.0, -0.86], [0, 0.84, -0.86], 0.012, 6);
  b.box('glow_amber', 0.012, 0.03, 0.03, 0.052, 1.08, -0.86, { r: 0 });
  b.pipe(
    'steel',
    [
      [TKX + 0.36, 0.9, -0.86],
      [-0.12, 0.9, -0.86],
      [-0.05, 1.06, -0.86],
    ],
    0.025,
    { radial: 6, bend: 0.06 },
  );
  b.outputChute(0, -1.44);

  // barrels waiting on a pallet
  b.slab('steel_dark', 0.56, 0.05, 0.56, 0.84, 0.16, -0.98, { r: 0.01 });
  barrel(b, 0.71, 0.21, -1.11, 'paint_blue');
  barrel(b, 0.97, 0.21, -1.11, 'paint_red');
  barrel(b, 0.71, 0.21, -0.85, 'paint_black');
  barrel(b, 0.97, 0.21, -0.85, 'paint_blue');
  b.push(0.52, 0.28, -1.32, 0, 0, Math.PI / 2);
  barrel(b, 0, -0.17, 0, 'paint_red');
  b.pop();

  // control cabinet and cable to the motor
  b.slab('gunmetal', 0.36, 0.6, 0.22, -0.45, 0.16, 1.18, { r: 0.02 });
  b.slab('steel_dark', 0.42, 0.04, 0.28, -0.45, 0.76, 1.18, { r: 0.01 });
  b.box('glow_cyan', 0.18, 0.1, 0.008, -0.45, 0.6, 1.293, { r: 0 });
  b.box('glow_green', 0.03, 0.03, 0.008, -0.53, 0.45, 1.293, { r: 0 });
  b.box('glow_amber', 0.03, 0.03, 0.008, -0.45, 0.45, 1.293, { r: 0 });
  b.vent(-0.45, 0.32, 1.29, 0.24, 0.12);
  b.pipe(
    'rubber',
    [
      [-0.3, 0.2, 1.08],
      [0.9, 0.2, 1.0],
      [MX + 0.16, 0.2, Z + 0.42],
      [MX + 0.16, 0.2, Z + 0.04],
      [MX + 0.16, MY - 0.05, Z + 0.04],
    ],
    0.02,
    { radial: 6, bend: 0.08 },
  );
  b.slab('gunmetal', 0.08, 0.04, 0.08, -0.36, 0.8, 1.18, { r: 0 });
  k.lamp = [-0.36, 0.88, 1.18];

  k.emit('steam', [TKX - 0.12, 1.5, TKZ - 0.08], 0, 'cycle', 2);
  k.light([0, 0.05, -1.62], '#ffb35a', 1.1);
  return k.done();
}
