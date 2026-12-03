import type { V3 } from '../geo';
import { A, ModelKit, slam, type ModelDef } from './types';

// Model space: footprint centred on the origin, ground at y = 0, the output
// side (rotation 0) faces -z. One tile = one unit.

/** Extractor: a drilling derrick with a spinning auger. 2 x 2. */
export function extractor(): ModelDef {
  const k = new ModelKit();
  const b = k.base;
  b.plinth(2, 2);
  b.slab('hazard', 1.9, 0.07, 0.02, 0, 0.05, 0.955, { r: 0 });
  b.slab('hazard', 1.9, 0.07, 0.02, 0, 0.05, -0.955, { r: 0 });

  const L = 0.7;
  const legs: [number, number][] = [
    [-L, -L],
    [L, -L],
    [-L, L],
    [L, L],
  ];
  for (const [x, z] of legs) {
    b.slab('paint_amber', 0.13, 1.86, 0.13, x, 0.16, z, { r: 0.02 });
    b.slab('steel_dark', 0.24, 0.06, 0.24, x, 0.16, z, { r: 0.01 });
    b.bolts('steel', x, 0.22, z, 0.09, 4, 0.015);
  }
  // cross bracing on all four faces
  const brace = (a: [number, number], c: [number, number]) => {
    b.beam('steel_dark', [a[0], 0.35, a[1]], [c[0], 1.55, c[1]], 0.045);
    b.beam('steel_dark', [c[0], 0.35, c[1]], [a[0], 1.55, a[1]], 0.045);
  };
  brace(legs[0], legs[1]);
  brace(legs[2], legs[3]);
  brace(legs[0], legs[2]);
  brace(legs[1], legs[3]);
  b.slab('steel_dark', 1.56, 0.06, 0.08, 0, 0.95, -L, { r: 0.01 });
  b.slab('steel_dark', 1.56, 0.06, 0.08, 0, 0.95, L, { r: 0.01 });

  // deck
  b.slab('steel_dark', 1.66, 0.12, 1.66, 0, 2.0, 0, { r: 0.03 });
  b.slab('paint_amber', 1.52, 0.05, 1.52, 0, 2.12, 0, { r: 0.01 });
  b.railing(
    [
      [-0.78, -0.78],
      [0.78, -0.78],
      [0.78, 0.78],
      [-0.78, 0.78],
      [-0.78, -0.2],
    ],
    2.15,
    0.32,
  );
  // gearbox and motor
  b.cyl('paint_amber', 0.33, 0.36, 0, 2.15, 0, { segs: 28 });
  b.cyl('gunmetal', 0.36, 0.06, 0, 2.5, 0, { segs: 28 });
  b.bolts('steel', 0, 2.56, 0, 0.3, 10, 0.016);
  b.cyl('gunmetal', 0.15, 0.48, 0.55, 2.38, 0.0, { rz: Math.PI / 2, center: true, segs: 18 });
  for (let i = 0; i < 6; i++) b.cyl('steel_dark', 0.165, 0.02, 0.38 + i * 0.065, 2.38, 0, { rz: Math.PI / 2, center: true, segs: 18 });
  b.box('glow_amber', 0.05, 0.05, 0.05, 0.82, 2.38, 0, { r: 0.01 });
  // hydraulic hoses
  b.pipe('rubber', [[0.2, 2.3, 0.25], [0.45, 2.24, 0.55], [0.7, 1.9, 0.7], [0.7, 1.2, 0.7]], 0.028);
  b.pipe('rubber', [[-0.2, 2.3, 0.25], [-0.45, 2.24, 0.55], [-0.7, 1.9, 0.7], [-0.7, 1.4, 0.7]], 0.028);
  // ore hopper over the output
  b.lathe('steel', [[0.08, 0.55], [0.3, 0.9], [0.32, 1.12], [0.3, 1.14]], -0.5, 0, -0.45, { segs: 4, ry: Math.PI / 4 });
  b.beam('steel_dark', [-0.5, 0.42, -0.45], [-0.5, 0.75, -0.8], 0.08);
  b.outputChute(-0.5, -0.94);
  // beacon housing
  b.cyl('gunmetal', 0.07, 0.08, L, 2.15, -L, { segs: 10 });
  b.cyl('glow_amber', 0.05, 0.08, L, 2.23, -L, { segs: 10 });

  // spinning auger
  k.part(
    (p) => {
      p.cyl('chrome', 0.065, 2.05, 0, 0.12, 0, { segs: 14 });
      const pts: V3[] = [];
      for (let i = 0; i <= 60; i++) {
        const t = i / 60;
        const a = t * Math.PI * 2 * 4;
        pts.push([Math.cos(a) * 0.15, 0.18 + t * 1.25, Math.sin(a) * 0.15]);
      }
      p.pipe('steel', pts, 0.035, { segs: 120, radial: 6, bend: 0.001 });
      p.cyl('steel_dark', 0.2, 0.22, 0, 0.0, 0, { r2: 0.05, segs: 12 });
      p.cyl('paint_amber', 0.11, 0.12, 0, 1.82, 0, { segs: 14 });
    },
    [0, 0, 0],
    (s, m) => A.rotY(m, s.clock * 5),
  );
  // pumping crosshead
  k.part(
    (p) => {
      p.slab('steel', 0.5, 0.08, 0.14, 0, 1.6, 0, { r: 0.02 });
      p.rod('chrome', [-0.2, 1.68, 0], [-0.2, 1.95, 0], 0.025);
      p.rod('chrome', [0.2, 1.68, 0], [0.2, 1.95, 0], 0.025);
    },
    [0, 0, 0],
    (s, m) => A.move(m, 0, Math.sin(s.clock * 3) * 0.12, 0),
  );
  k.lamp = [L, 2.4, -L];
  k.emit('dust', [0, 0.15, 0], 5);
  k.light([0, 0.05, -1.1], '#ffb35a', 1.1);
  return k.done();
}

/** Smelter: brick furnace with a glowing mouth and chimney. 2 x 2. */
export function smelter(): ModelDef {
  const k = new ModelKit();
  const b = k.base;
  b.plinth(2, 2);
  // furnace body
  b.slab('brick', 1.46, 1.12, 1.24, 0.12, 0.16, 0.16, { r: 0.05 });
  for (const [x, z] of [
    [-0.62, -0.47],
    [0.86, -0.47],
    [-0.62, 0.79],
    [0.86, 0.79],
  ] as [number, number][])
    b.slab('steel_dark', 0.12, 1.22, 0.12, x, 0.16, z, { r: 0.02 });
  b.slab('paint_red', 1.6, 0.1, 1.38, 0.12, 0.62, 0.16, { r: 0.02 });
  b.slab('paint_red', 1.6, 0.12, 1.38, 0.12, 1.2, 0.16, { r: 0.02 });
  // hood
  b.lathe('paint_red', [[0.98, 0], [0.92, 0.12], [0.55, 0.45], [0.3, 0.55], [0.0, 0.55]], 0.12, 1.32, 0.16, { segs: 4, ry: Math.PI / 4 });
  // chimney
  b.cyl('steel_dark', 0.16, 1.7, 0.42, 1.6, 0.42, { segs: 20 });
  b.cyl('paint_red', 0.185, 0.14, 0.42, 2.7, 0.42, { segs: 20 });
  b.cyl('paint_white', 0.185, 0.14, 0.42, 2.84, 0.42, { segs: 20 });
  b.cyl('gunmetal', 0.21, 0.06, 0.42, 3.28, 0.42, { segs: 20 });
  b.ladder(0.42, 1.85, 0.62, 1.3);
  // furnace mouth
  b.box('steel_dark', 0.78, 0.56, 0.08, 0.12, 0.62, -0.5, { r: 0.02 });
  b.box('gunmetal', 0.64, 0.42, 0.06, 0.12, 0.62, -0.47, { r: 0.01 });
  b.box('glow_orange', 0.56, 0.34, 0.02, 0.12, 0.6, -0.52, { r: 0 });
  // lip and pour channel
  b.slab('steel', 0.36, 0.06, 0.3, 0.12, 0.36, -0.62, { r: 0.01 });
  b.slab('glow_orange', 0.2, 0.012, 0.22, 0.12, 0.42, -0.62, { r: 0 });
  // control station
  b.slab('gunmetal', 0.32, 0.62, 0.24, -0.78, 0.16, 0.62, { r: 0.02 });
  b.box('glow_green', 0.2, 0.12, 0.01, -0.78, 0.6, 0.495, { r: 0 });
  b.box('glow_red', 0.04, 0.04, 0.01, -0.86, 0.45, 0.495, { r: 0 });
  // gas pipes
  b.pipe('copper', [[-0.78, 0.78, 0.62], [-0.78, 1.0, 0.62], [-0.55, 1.0, 0.62]], 0.035);
  b.pipe('paint_yellow', [[0.95, 0.2, -0.2], [0.95, 0.9, -0.2], [0.85, 0.9, -0.2]], 0.04);
  b.vent(0.86, 0.95, 0.16, 0.5, 0.3, Math.PI / 2);
  b.outputChute(-0.5, -0.94);
  k.lamp = [-0.78, 0.88, 0.62];
  k.emit('smoke', [0.42, 3.35, 0.42], 2.2);
  k.emit('embers', [0.12, 0.62, -0.58], 3);
  k.light([0.12, 0.05, -1.0], '#ff6a20', 1.6);
  return k.done();
}

/** Constructor: a hydraulic press. 2 x 2. */
export function constructorModel(): ModelDef {
  const k = new ModelKit();
  const b = k.base;
  b.plinth(2, 2);
  // bed
  b.slab('steel_dark', 1.36, 0.52, 1.1, 0.16, 0.16, 0.12, { r: 0.04 });
  b.slab('steel', 0.86, 0.14, 0.72, 0.16, 0.68, 0.12, { r: 0.02 });
  b.slab('hazard', 1.38, 0.08, 0.02, 0.16, 0.5, -0.44, { r: 0 });
  // columns and crown
  for (const x of [-0.48, 0.8]) {
    b.slab('paint_blue', 0.24, 1.92, 0.36, x, 0.16, 0.12, { r: 0.03 });
    b.slab('steel_dark', 0.3, 0.08, 0.42, x, 0.16, 0.12, { r: 0.01 });
  }
  b.slab('paint_blue', 1.56, 0.4, 0.46, 0.16, 2.0, 0.12, { r: 0.04 });
  b.cyl('gunmetal', 0.19, 0.42, 0.16, 2.4, 0.12, { segs: 24 });
  b.cyl('steel', 0.21, 0.05, 0.16, 2.82, 0.12, { segs: 24 });
  b.bolts('steel', 0.16, 2.86, 0.12, 0.15, 8, 0.014);
  // guide rails
  b.slab('chrome', 0.04, 1.2, 0.04, -0.3, 0.8, 0.12, { r: 0 });
  b.slab('chrome', 0.04, 1.2, 0.04, 0.62, 0.8, 0.12, { r: 0 });
  // control cabinet
  b.slab('gunmetal', 0.34, 0.9, 0.3, -0.72, 0.16, 0.72, { r: 0.02 });
  b.box('glow_cyan', 0.2, 0.14, 0.01, -0.72, 0.85, 0.565, { r: 0 });
  b.box('glow_green', 0.04, 0.04, 0.01, -0.8, 0.66, 0.565, { r: 0 });
  b.box('glow_amber', 0.04, 0.04, 0.01, -0.64, 0.66, 0.565, { r: 0 });
  b.pipe('rubber', [[-0.72, 1.06, 0.72], [-0.72, 2.2, 0.6], [-0.1, 2.5, 0.35]], 0.03);
  b.pipe('rubber', [[-0.6, 1.06, 0.72], [-0.5, 2.1, 0.62], [0.05, 2.62, 0.3]], 0.025);
  b.outputChute(-0.5, -0.94);
  // ram
  k.part(
    (p) => {
      p.cyl('chrome', 0.075, 0.7, 0.16, 1.38, 0.12, { segs: 16 });
      p.slab('steel_dark', 0.78, 0.3, 0.64, 0.16, 1.12, 0.12, { r: 0.04 });
      p.slab('hazard', 0.8, 0.07, 0.66, 0.16, 1.36, 0.12, { r: 0 });
      p.slab('steel', 0.6, 0.06, 0.5, 0.16, 1.07, 0.12, { r: 0.01 });
    },
    [0, 0, 0],
    (s, m) => A.move(m, 0, -0.27 * (s.working ? slam(s.progress) : 0), 0),
  );
  k.lamp = [-0.72, 1.12, 0.72];
  k.emit('sparks', [0.16, 0.86, 0.12], 0, 'cycle', 16);
  k.emit('steam', [0.16, 2.7, 0.12], 0, 'cycle', 2, 0.05);
  k.light([0.16, 0.05, -0.2], '#9fd8ff', 0.9);
  return k.done();
}

