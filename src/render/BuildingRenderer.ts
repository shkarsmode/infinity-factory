import * as THREE from 'three';
import type { Sim } from '../game/sim/Sim';
import { type Entity, Generator, Status, Storage, STORAGE_CAP, TradePort } from '../game/sim/entities';
import { getMaterials, makeLampMaterial } from './materials';
import { getModel, type ModelKey } from './models/index';
import { type AnimState, type EmitterDef, type ModelDef, podLift } from './models/types';
import type { Particles } from './Particles';
import { getGlowTexture } from './textures';

// ---------------------------------------------------------------------------
// Instanced buildings: one InstancedMesh per material of each model's static
// geometry and of each animated part. All meshes of a type share one instance
// matrix layout per part and one colour attribute, written every frame for
// the visible instances only.
// ---------------------------------------------------------------------------

export const DROP_TIME = 0.42;
const DROP_HEIGHT = 7;
const SQUASH_TIME = 0.32;
const DIE_TIME = 0.3;

export interface Slot {
  entity: Entity | null;
  key: ModelKey;
  x: number;
  z: number;
  /** Current and target yaw (radians). */
  angle: number;
  targetAngle: number;
  radius: number;
  born: number;
  dying: number;
  landed: boolean;
  seed: number;
  clock: number;
  speed: number;
  prevProg: number;
  curProg: number;
  lastCycle: number;
  cycleAt: number;
  bursts: { at: number; em: EmitterDef }[];
  emitAcc: Float32Array;
  highlight: number;
}

export interface BuildingFx {
  onLand?(slot: Slot): void;
  onCycle?(slot: Slot): void;
}

const STATUS_COLOR: Record<number, [number, number, number, number]> = {
  // r, g, b, blink frequency (0 = steady)
  [Status.Working]: [0.25, 2.4, 0.7, 0],
  [Status.Idle]: [2.4, 1.35, 0.2, 0],
  [Status.Blocked]: [2.8, 0.7, 0.08, 1.6],
  [Status.NoRecipe]: [0.3, 1.1, 3.0, 1.1],
  [Status.NoResource]: [3.0, 0.22, 0.16, 1.1],
  [Status.Locked]: [1.8, 0.5, 3.0, 0.8],
  [Status.NoFuel]: [3.0, 0.22, 0.16, 2.6],
};

const _m = new THREE.Matrix4();
const _anim = new THREE.Matrix4();
const _t1 = new THREE.Matrix4();
const _t2 = new THREE.Matrix4();
const _v = new THREE.Vector3();
const _sphere = new THREE.Sphere();

function writeMatrix(arr: Float32Array, i: number, m: THREE.Matrix4) {
  arr.set(m.elements, i * 16);
}

class Batch {
  readonly group = new THREE.Group();
  cap = 0;
  slots: Slot[] = [];
  staticMeshes: THREE.InstancedMesh[] = [];
  partMeshes: THREE.InstancedMesh[][] = [];
  staticAttr!: THREE.InstancedBufferAttribute;
  partAttrs: THREE.InstancedBufferAttribute[] = [];
  colorAttr!: THREE.InstancedBufferAttribute;
  partFinal: THREE.Matrix4[];
  count = 0;

  constructor(
    readonly key: ModelKey,
    readonly model: ModelDef,
  ) {
    this.partFinal = model.parts.map(() => new THREE.Matrix4());
    this.allocate(16);
  }

  private makeMesh(geo: THREE.BufferGeometry, matKey: string, attr: THREE.InstancedBufferAttribute) {
    const mats = getMaterials() as Record<string, THREE.Material>;
    const mesh = new THREE.InstancedMesh(geo, mats[matKey], 0);
    mesh.instanceMatrix = attr;
    mesh.instanceColor = this.colorAttr;
    mesh.frustumCulled = false;
    mesh.castShadow = !matKey.startsWith('glow');
    mesh.receiveShadow = true;
    return mesh;
  }

  allocate(cap: number) {
    const oldStatic = this.staticMeshes;
    const oldParts = this.partMeshes;
    this.cap = cap;
    const mk = (n: number) => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(cap * n), n);
      a.setUsage(THREE.DynamicDrawUsage);
      return a;
    };
    this.staticAttr = mk(16);
    this.colorAttr = mk(3);
    this.partAttrs = this.model.parts.map(() => mk(16));
    this.staticMeshes = [];
    for (const [matKey, geo] of this.model.static) this.staticMeshes.push(this.makeMesh(geo, matKey, this.staticAttr));
    this.partMeshes = this.model.parts.map((p, i) => {
      const list: THREE.InstancedMesh[] = [];
      for (const [matKey, geo] of p.geoms) list.push(this.makeMesh(geo, matKey, this.partAttrs[i]));
      return list;
    });
    for (const m of [...oldStatic, ...oldParts.flat()]) {
      this.group.remove(m);
      m.dispose();
    }
    for (const m of [...this.staticMeshes, ...this.partMeshes.flat()]) this.group.add(m);
  }

  setCount(n: number) {
    this.count = n;
    const vis = n > 0;
    for (const m of this.staticMeshes) {
      m.count = n;
      m.visible = vis;
    }
    for (const list of this.partMeshes)
      for (const m of list) {
        m.count = n;
        m.visible = vis;
      }
    if (vis) {
      this.staticAttr.clearUpdateRanges();
      this.staticAttr.addUpdateRange(0, n * 16);
      this.staticAttr.needsUpdate = true;
      this.colorAttr.clearUpdateRanges();
      this.colorAttr.addUpdateRange(0, n * 3);
      this.colorAttr.needsUpdate = true;
      for (const a of this.partAttrs) {
        a.clearUpdateRanges();
        a.addUpdateRange(0, n * 16);
        a.needsUpdate = true;
      }
    }
  }

  setShadows(on: boolean) {
    for (const m of [...this.staticMeshes, ...this.partMeshes.flat()]) m.castShadow = on && !(m.material as THREE.Material).userData.glow;
  }
}

/** Simple growable instanced mesh used for lamps and light pools. */
class Pool {
  mesh: THREE.InstancedMesh;
  count = 0;
  constructor(
    private geo: THREE.BufferGeometry,
    private mat: THREE.Material,
    private parent: THREE.Object3D,
    private cap = 256,
  ) {
    this.mesh = this.create(cap);
  }
  private create(cap: number) {
    const m = new THREE.InstancedMesh(this.geo, this.mat, cap);
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
    m.instanceColor.setUsage(THREE.DynamicDrawUsage);
    m.frustumCulled = false;
    m.count = 0;
    this.parent.add(m);
    return m;
  }
  begin() {
    this.count = 0;
  }
  push(m: THREE.Matrix4, r: number, g: number, b: number) {
    if (this.count >= this.cap) {
      const old = this.mesh;
      this.cap *= 2;
      this.mesh = this.create(this.cap);
      this.mesh.renderOrder = old.renderOrder;
      (this.mesh.instanceMatrix.array as Float32Array).set(old.instanceMatrix.array as Float32Array);
      (this.mesh.instanceColor!.array as Float32Array).set(old.instanceColor!.array as Float32Array);
      this.parent.remove(old);
      old.dispose();
    }
    const i = this.count++;
    writeMatrix(this.mesh.instanceMatrix.array as Float32Array, i, m);
    (this.mesh.instanceColor!.array as Float32Array).set([r, g, b], i * 3);
  }
  end() {
    const m = this.mesh;
    m.count = this.count;
    m.visible = this.count > 0;
    m.instanceMatrix.clearUpdateRanges();
    m.instanceMatrix.addUpdateRange(0, this.count * 16);
    m.instanceMatrix.needsUpdate = true;
    m.instanceColor!.clearUpdateRanges();
    m.instanceColor!.addUpdateRange(0, this.count * 3);
    m.instanceColor!.needsUpdate = true;
  }
}

export interface FrameInfo {
  time: number;
  dt: number;
  /** Fraction of the way to the next sim tick. */
  alpha: number;
  frustum: THREE.Frustum;
  camPos: THREE.Vector3;
  sunDir: THREE.Vector3;
  night: number;
  powerSat: number;
  hoverId: number;
  selectedId: number;
  /** Max camera distance for particle emitters and part animation. */
  detailDist: number;
}

export class BuildingRenderer {
  readonly group = new THREE.Group();
  private batches = new Map<ModelKey, Batch>();
  private slots = new Map<number, Slot>();
  private dying: Slot[] = [];
  private lamps: Pool;
  private pools: Pool;
  private trails: { x: number; z: number; t0: number }[] = [];
  private anim: AnimState = {
    t: 0,
    progress: 0,
    working: false,
    since: 0,
    seed: 0,
    speed: 0,
    fill: 0,
    sun: new THREE.Vector3(),
    clock: 0,
    stage: 0,
  };
  shadows = true;

  constructor(
    private particles: Particles,
    private fx: BuildingFx = {},
  ) {
    const lampGeo = new THREE.SphereGeometry(0.075, 10, 8);
    this.lamps = new Pool(lampGeo, makeLampMaterial(), this.group);
    const poolGeo = new THREE.PlaneGeometry(1, 1);
    poolGeo.rotateX(-Math.PI / 2);
    const poolMat = new THREE.MeshBasicMaterial({
      map: getGlowTexture(),
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.pools = new Pool(poolGeo, poolMat, this.group);
    this.pools.mesh.renderOrder = 5;
  }

  private batch(key: ModelKey): Batch {
    let b = this.batches.get(key);
    if (!b) {
      b = new Batch(key, getModel(key));
      b.setShadows(this.shadows);
      this.batches.set(key, b);
      this.group.add(b.group);
    }
    return b;
  }

  setShadows(on: boolean) {
    this.shadows = on;
    for (const b of this.batches.values()) b.setShadows(on);
  }

  slotOf(id: number): Slot | undefined {
    return this.slots.get(id);
  }

  /**
   * Reconcile with the sim's entity set. New entities drop in when animate is
   * true (player built), removed ones collapse with debris.
   */
  sync(sim: Sim, time: number, animate: boolean) {
    for (const e of sim.entities.values()) {
      if (e.def.kind === 'belt' || e.def.kind === 'engine') continue;
      const s = this.slots.get(e.id);
      if (!s) this.add(e, time, animate);
      else if (s.entity !== e) s.entity = e;
    }
    for (const [id, s] of this.slots) {
      if (sim.entities.get(id) === s.entity) continue;
      this.slots.delete(id);
      s.entity = null;
      s.dying = time;
      this.dying.push(s);
      this.particles.demolish(s.x, s.z, s.radius);
    }
  }

  private add(e: Entity, time: number, animate: boolean) {
    const key = e.def.key as ModelKey;
    const model = getModel(key);
    const angle = -e.rot * (Math.PI / 2);
    const s: Slot = {
      entity: e,
      key,
      x: e.x + e.w / 2 - 64,
      z: e.y + e.h / 2 - 64,
      angle,
      targetAngle: angle,
      radius: Math.max(e.w, e.h) * 0.5,
      born: animate ? time : -1,
      dying: -1,
      landed: !animate,
      seed: ((e.id * 2654435761) >>> 0) / 4294967296,
      clock: Math.random() * 10,
      speed: 0,
      prevProg: e.cycleProgress(),
      curProg: e.cycleProgress(),
      lastCycle: e.lastCycle,
      cycleAt: -100,
      bursts: [],
      emitAcc: new Float32Array(model.emitters.length),
      highlight: 0,
    };
    this.slots.set(e.id, s);
    this.batch(key).slots.push(s);
  }

  /** Called after every sim tick: snapshot cycle progress for interpolation. */
  snapshot() {
    for (const s of this.slots.values()) {
      const e = s.entity!;
      s.prevProg = s.curProg;
      s.curProg = e.cycleProgress();
    }
  }

  /** Smoothly turn after a rotate command. */
  rotated(e: Entity) {
    const s = this.slots.get(e.id);
    if (!s) return;
    s.x = e.x + e.w / 2 - 64;
    s.z = e.y + e.h / 2 - 64;
    let target = -e.rot * (Math.PI / 2);
    while (target - s.angle > Math.PI) target -= Math.PI * 2;
    while (target - s.angle < -Math.PI) target += Math.PI * 2;
    s.targetAngle = target;
  }

  update(f: FrameInfo) {
    const { time, dt } = f;
    // retire finished collapses
    for (let i = this.dying.length - 1; i >= 0; i--) {
      const s = this.dying[i];
      if (time - s.dying > DIE_TIME) {
        this.dying.splice(i, 1);
        const b = this.batches.get(s.key)!;
        const idx = b.slots.indexOf(s);
        if (idx >= 0) {
          b.slots[idx] = b.slots[b.slots.length - 1];
          b.slots.pop();
        }
      }
    }

    this.lamps.begin();
    this.pools.begin();
    for (const b of this.batches.values()) this.updateBatch(b, f);
    this.lamps.end();
    this.pools.end();
    this.updateTrails(time, dt);
  }

  private updateBatch(b: Batch, f: FrameInfo) {
    const { time, dt, frustum } = f;
    const model = b.model;
    if (b.slots.length > b.cap) {
      let cap = b.cap;
      while (cap < b.slots.length) cap *= 2;
      b.allocate(cap);
      b.setShadows(this.shadows);
    }
    const st = b.staticAttr.array as Float32Array;
    const col = b.colorAttr.array as Float32Array;
    const parts = model.parts;
    const nParts = parts.length;
    const a = this.anim;
    a.t = time;
    let n = 0;
    const height = 3;

    for (const s of b.slots) {
      const e = s.entity;
      // --- base transform with drop-in, squash and collapse
      let y = 0;
      let sxz = 1;
      let sy = 1;
      if (s.dying >= 0) {
        const u = Math.min(1, (time - s.dying) / DIE_TIME);
        sxz = 1 - u * u * 0.9;
        sy = 1 - u * 0.97;
        y = -0.25 * u;
      } else if (s.born >= 0) {
        const age = time - s.born;
        if (age < DROP_TIME) {
          const u = age / DROP_TIME;
          y = DROP_HEIGHT * (1 - u * u);
        } else {
          if (!s.landed) {
            s.landed = true;
            this.particles.landing(s.x, s.z, s.radius + 0.3);
            this.fx.onLand?.(s);
          }
          const u = (age - DROP_TIME) / SQUASH_TIME;
          if (u < 1) {
            const k = Math.sin(Math.PI * u) * (1 - u);
            sy = 1 - 0.14 * k;
            sxz = 1 + 0.07 * k;
          } else s.born = -1;
        }
      }
      if (s.angle !== s.targetAngle) {
        const d = s.targetAngle - s.angle;
        s.angle = Math.abs(d) < 0.002 ? s.targetAngle : s.angle + d * Math.min(1, dt * 14);
      }

      // --- activity bookkeeping runs for every instance (keeps clocks continuous)
      const working = !!e && e.status === Status.Working;
      const targetSpeed = working ? (e!.drawing ? f.powerSat : 1) : 0;
      s.speed += (targetSpeed - s.speed) * Math.min(1, dt * (working ? 3 : 1.4));
      s.clock += dt * s.speed;
      if (e && e.lastCycle !== s.lastCycle) {
        s.lastCycle = e.lastCycle;
        s.cycleAt = time;
        for (const em of model.emitters) if (em.when === 'cycle') s.bursts.push({ at: time + (em.delay ?? 0), em });
        this.fx.onCycle?.(s);
        if (b.key === 'trade_port') this.trails.push({ x: s.x, z: s.z, t0: time });
      }

      // --- visibility
      _sphere.center.set(s.x, height * 0.5 + y, s.z);
      _sphere.radius = s.radius * 1.5 + height + 3;
      if (!frustum.intersectsSphere(_sphere)) {
        s.bursts.length = 0;
        continue;
      }

      const c = Math.cos(s.angle);
      const sn = Math.sin(s.angle);
      _m.set(c * sxz, 0, sn * sxz, s.x, 0, sy, 0, y, -sn * sxz, 0, c * sxz, s.z, 0, 0, 0, 1);
      writeMatrix(st, n, _m);

      // colour: hover / selection / collapse tint
      let r = 1;
      let g = 1;
      let bl = 1;
      if (s.dying >= 0) {
        r = 2.2;
        g = 0.7;
        bl = 0.5;
      } else if (e && e.id === f.selectedId) {
        r = 1.25;
        g = 1.4;
        bl = 1.6;
      } else if (e && e.id === f.hoverId) {
        r = g = bl = 1.3;
      }
      col[n * 3] = r;
      col[n * 3 + 1] = g;
      col[n * 3 + 2] = bl;

      const camDist = _v.set(s.x, 0, s.z).distanceTo(f.camPos);
      const near = camDist < f.detailDist;

      // --- animated parts
      if (nParts) {
        a.working = working;
        a.speed = s.speed;
        a.clock = s.clock;
        a.seed = s.seed;
        a.since = time - s.cycleAt;
        let p0 = s.prevProg;
        let p1 = s.curProg;
        if (p1 < p0) p1 += 1;
        let p = p0 + (p1 - p0) * f.alpha;
        if (p >= 1) p -= 1;
        a.progress = p;
        a.fill = 0;
        if (e instanceof Storage) a.fill = e.count / STORAGE_CAP;
        else if (e instanceof Generator) a.fill = e.fuel / e.fuelCap;
        else if (e instanceof TradePort) a.fill = Math.min(1, e.pending / 24);
        // sun direction in model space: rotate by the inverse yaw
        const sd = f.sunDir;
        a.sun.set(c * sd.x - sn * sd.z, sd.y, sn * sd.x + c * sd.z);
        for (let i = 0; i < nParts; i++) {
          const part = parts[i];
          _anim.identity();
          part.anim(a, _anim);
          const pv = part.pivot;
          const fin = b.partFinal[i];
          if (pv[0] !== 0 || pv[1] !== 0 || pv[2] !== 0) {
            _t1.makeTranslation(pv[0], pv[1], pv[2]);
            _t2.makeTranslation(-pv[0], -pv[1], -pv[2]);
            fin.multiplyMatrices(_t1, _anim).multiply(_t2);
          } else fin.copy(_anim);
          if (part.parent !== undefined) fin.premultiply(b.partFinal[part.parent]);
        }
        for (let i = 0; i < nParts; i++) {
          _t1.multiplyMatrices(_m, b.partFinal[i]);
          writeMatrix(b.partAttrs[i].array as Float32Array, n, _t1);
        }
      }

      // --- status lamp
      if (e && s.dying < 0) {
        const sc = STATUS_COLOR[e.status] ?? STATUS_COLOR[Status.Idle];
        let k = 1;
        if (sc[3] > 0) k = 0.35 + 0.65 * (Math.sin(time * sc[3] * Math.PI * 2) > 0 ? 1 : 0.15);
        if (working && f.powerSat < 0.999 && e.drawing) k *= 0.55 + 0.45 * Math.abs(Math.sin(time * 9 + s.seed * 7));
        _v.set(model.lamp[0], model.lamp[1], model.lamp[2]).applyMatrix4(_m);
        _t1.makeTranslation(_v.x, _v.y, _v.z);
        this.lamps.push(_t1, sc[0] * k, sc[1] * k, sc[2] * k);
      }

      // --- night light pools
      if (f.night > 0.05 && model.lights.length && s.dying < 0) {
        const act = 0.35 + 0.65 * s.speed;
        for (const L of model.lights) {
          _v.set(L.at[0], 0, L.at[2]).applyMatrix4(_m);
          const d = L.radius * 2.6;
          _t1.makeScale(d, 1, d).setPosition(_v.x, 0.03, _v.z);
          const lc = this.color(L.color);
          const k = f.night * act * 0.55;
          this.pools.push(_t1, lc.r * k, lc.g * k, lc.b * k);
        }
      }

      // --- particles
      if (near && e && s.dying < 0 && s.landed) {
        const ems = model.emitters;
        for (let i = 0; i < ems.length; i++) {
          const em = ems[i];
          if (em.when === 'cycle') continue;
          const rate = em.when === 'always' ? em.rate : em.rate * s.speed;
          if (rate <= 0) continue;
          s.emitAcc[i] += rate * dt * this.particles.density;
          if (s.emitAcc[i] >= 1) {
            const cnt = Math.floor(s.emitAcc[i]);
            s.emitAcc[i] -= cnt;
            _v.set(em.at[0], em.at[1], em.at[2]).applyMatrix4(_m);
            this.particles.emit(em.kind, _v.x, _v.y, _v.z, cnt);
          }
        }
        for (let i = s.bursts.length - 1; i >= 0; i--) {
          const bu = s.bursts[i];
          if (time < bu.at) continue;
          s.bursts.splice(i, 1);
          const cnt = Math.max(1, Math.round((bu.em.burst ?? 1) * this.particles.density));
          _v.set(bu.em.at[0], bu.em.at[1], bu.em.at[2]).applyMatrix4(_m);
          this.particles.emit(bu.em.kind, _v.x, _v.y, _v.z, cnt);
        }
      } else s.bursts.length = 0;
      n++;
    }
    b.setCount(n);
  }

  private colorCache = new Map<string, THREE.Color>();
  private color(hex: string): THREE.Color {
    let c = this.colorCache.get(hex);
    if (!c) this.colorCache.set(hex, (c = new THREE.Color(hex)));
    return c;
  }

  /** Cargo pod flight trails. */
  private updateTrails(time: number, dt: number) {
    for (let i = this.trails.length - 1; i >= 0; i--) {
      const tr = this.trails[i];
      const age = time - tr.t0;
      const h = podLift(age);
      if (age > 3.2 || Number.isNaN(h)) {
        this.trails.splice(i, 1);
        continue;
      }
      if (age < 0.35) continue;
      const n = Math.max(1, Math.round(70 * dt * this.particles.density));
      this.particles.emit('exhaust', tr.x, 0.95 + h, tr.z, n);
    }
  }

  stats() {
    let instances = 0;
    for (const b of this.batches.values()) instances += b.count;
    return { types: this.batches.size, instances };
  }
}
