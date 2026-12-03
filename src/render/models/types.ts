import * as THREE from 'three';
import { Builder, type V3 } from '../geo';
import type { MatKey } from '../materials';

export interface AnimState {
  /** Render time, seconds. */
  t: number;
  /** 0..1 progress of the current cycle. */
  progress: number;
  working: boolean;
  /** Seconds since the last completed cycle. */
  since: number;
  /** Stable 0..1 random per instance. */
  seed: number;
  /** Activity multiplier (power and upgrades). */
  speed: number;
  /** 0..1 fill level (storage, fuel). */
  fill: number;
  /** Sun direction in model space (for trackers). */
  sun: THREE.Vector3;
  /** Integrated animation clock that only advances while working (spins down smoothly). */
  clock: number;
  /** Infinity Engine: number of completed phases (0..5). 0 for other buildings. */
  stage: number;
}

export interface PartDef {
  geoms: Map<MatKey, THREE.BufferGeometry>;
  pivot: V3;
  parent?: number;
  anim: (s: AnimState, m: THREE.Matrix4) => void;
}

export type EmitterKind = 'smoke' | 'darksmoke' | 'steam' | 'dust' | 'sparks' | 'embers' | 'flame' | 'exhaust' | 'arc';

export interface EmitterDef {
  kind: EmitterKind;
  at: V3;
  /** Particles per second. */
  rate: number;
  /** working: while working; cycle: burst when a cycle completes; always. */
  when: 'working' | 'cycle' | 'always';
  burst?: number;
  /** Delay after the cycle completes, seconds (for cycle bursts). */
  delay?: number;
}

export interface ModelDef {
  static: Map<MatKey, THREE.BufferGeometry>;
  parts: PartDef[];
  emitters: EmitterDef[];
  /** Status lamp position. */
  lamp: V3;
  /** Glow pools cast on the ground at night. */
  lights: { at: V3; color: string; radius: number }[];
}

const q = new THREE.Quaternion();
const e = new THREE.Euler();
const p = new THREE.Vector3();
const one = new THREE.Vector3(1, 1, 1);
const sc = new THREE.Vector3();

/** Helpers to write part transforms. */
export const A = {
  rotY(m: THREE.Matrix4, a: number) {
    return m.makeRotationY(a);
  },
  rotX(m: THREE.Matrix4, a: number) {
    return m.makeRotationX(a);
  },
  rotZ(m: THREE.Matrix4, a: number) {
    return m.makeRotationZ(a);
  },
  move(m: THREE.Matrix4, x: number, y: number, z: number) {
    return m.makeTranslation(x, y, z);
  },
  trs(m: THREE.Matrix4, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, s = 1) {
    e.set(rx, ry, rz);
    q.setFromEuler(e);
    p.set(x, y, z);
    sc.copy(one).multiplyScalar(s);
    return m.compose(p, q, sc);
  },
  scale(m: THREE.Matrix4, x: number, y: number, z: number) {
    return m.makeScale(x, y, z);
  },
};

export class ModelKit {
  readonly base = new Builder();
  readonly parts: PartDef[] = [];
  readonly emitters: EmitterDef[] = [];
  readonly lights: ModelDef['lights'] = [];
  lamp: V3 = [0, 1, 0];

  part(build: (b: Builder) => void, pivot: V3, anim: PartDef['anim'], parent?: number): number {
    const b = new Builder();
    build(b);
    this.parts.push({ geoms: b.build(), pivot, anim, parent });
    return this.parts.length - 1;
  }

  emit(kind: EmitterKind, at: V3, rate: number, when: EmitterDef['when'] = 'working', burst?: number, delay?: number) {
    this.emitters.push({ kind, at, rate, when, burst, delay });
  }

  light(at: V3, color: string, radius: number) {
    this.lights.push({ at, color, radius });
  }

  done(): ModelDef {
    return { static: this.base.build(), parts: this.parts, emitters: this.emitters, lamp: this.lamp, lights: this.lights };
  }
}

/** Press stroke: 0 up, 1 at impact. Impact lands exactly when a cycle completes. */
export function slam(progress: number): number {
  if (progress < 0.12) return 1 - ease.out(progress / 0.12);
  if (progress < 0.8) return 0;
  return Math.pow((progress - 0.8) / 0.2, 2.2);
}

/**
 * Trade port cargo pod height offset over time since the last launch.
 * 0 while it sits on the pad, rising after ignition, hidden (NaN) while
 * away, then a new pod rises out of the silo.
 */
export function podLift(since: number): number {
  const u = since - 0.35;
  if (u < 0) return 0;
  if (u < 2.6) return 4.2 * Math.pow(u, 2.4);
  if (since < 3.6) return NaN;
  if (since < 4.8) return -1.6 * (1 - ease.out((since - 3.6) / 1.2));
  return 0;
}

/** The Infinity Engine is the centrepiece: a base plus one segment per phase. */
export interface EngineModel {
  /** Always present: foundation, intakes, core frame. */
  base: ModelDef;
  /** stages[i] is built when phase i + 1 is completed (5 segments). */
  stages: ModelDef[];
}

export const ease = {
  inOut: (t: number) => t * t * (3 - 2 * t),
  out: (t: number) => 1 - Math.pow(1 - t, 3),
  in: (t: number) => t * t * t,
};
