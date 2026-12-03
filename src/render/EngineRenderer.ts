import * as THREE from 'three';
import { getMaterials } from './materials';
import { getEngineModel } from './models/index';
import type { AnimState, ModelDef } from './models/types';
import { makeHoloMaterial, mergeModel } from './holo';
import type { Particles } from './Particles';
import { getGlowTexture } from './textures';

// ---------------------------------------------------------------------------
// The Infinity Engine at the centre of the map: a base plus one segment per
// completed phase, a hologram of the next segment that fills with progress,
// a core flare that pulses on deliveries and a sky beam at completion.
// ---------------------------------------------------------------------------

const _t1 = new THREE.Matrix4();
const _t2 = new THREE.Matrix4();
const _v = new THREE.Vector3();

class ModelInstance {
  readonly group = new THREE.Group();
  private partGroups: THREE.Group[] = [];
  private finals: THREE.Matrix4[];
  private emitAcc: number[];

  constructor(readonly model: ModelDef) {
    const mats = getMaterials() as Record<string, THREE.Material>;
    const add = (parent: THREE.Object3D, geoms: Map<string, THREE.BufferGeometry>) => {
      for (const [k, g] of geoms) {
        const m = new THREE.Mesh(g, mats[k]);
        m.castShadow = !k.startsWith('glow');
        m.receiveShadow = true;
        parent.add(m);
      }
    };
    add(this.group, model.static);
    for (const p of model.parts) {
      const pg = new THREE.Group();
      pg.matrixAutoUpdate = false;
      add(pg, p.geoms);
      this.group.add(pg);
      this.partGroups.push(pg);
    }
    this.finals = model.parts.map(() => new THREE.Matrix4());
    this.emitAcc = model.emitters.map(() => 0);
  }

  animate(s: AnimState) {
    const parts = this.model.parts;
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      const fin = this.finals[i];
      fin.identity();
      p.anim(s, fin);
      const pv = p.pivot;
      if (pv[0] || pv[1] || pv[2]) {
        _t1.makeTranslation(pv[0], pv[1], pv[2]);
        _t2.makeTranslation(-pv[0], -pv[1], -pv[2]);
        fin.premultiply(_t1).multiply(_t2);
      }
      if (p.parent !== undefined) fin.premultiply(this.finals[p.parent]);
      this.partGroups[i].matrix.copy(fin);
      this.partGroups[i].matrixWorldNeedsUpdate = true;
    }
  }

  emit(particles: Particles, dt: number, rise: number) {
    const ems = this.model.emitters;
    for (let i = 0; i < ems.length; i++) {
      const em = ems[i];
      if (em.when === 'cycle' || em.rate <= 0) continue;
      this.emitAcc[i] += em.rate * dt * particles.density;
      if (this.emitAcc[i] >= 1) {
        const n = Math.floor(this.emitAcc[i]);
        this.emitAcc[i] -= n;
        _v.set(em.at[0], em.at[1] + rise, em.at[2]);
        particles.emit(em.kind, _v.x, _v.y, _v.z, n);
      }
    }
  }
}

const beamVert = /* glsl */ `
varying vec2 vUv;
varying vec3 vW;
void main() {
  vUv = uv;
  vec4 w = modelMatrix * vec4(position, 1.0);
  vW = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
const beamFrag = /* glsl */ `
uniform float uTime;
uniform float uPower;
varying vec2 vUv;
varying vec3 vW;
void main() {
  float edge = sin(vUv.x * 3.14159);
  float core = pow(edge, 6.0);
  float flow = 0.6 + 0.4 * sin(vW.y * 0.08 - uTime * 6.0) * sin(vUv.x * 18.0 + uTime);
  float fade = smoothstep(0.0, 0.02, vUv.y) * (1.0 - smoothstep(0.35, 1.0, vUv.y));
  vec3 col = mix(vec3(1.0, 0.62, 0.22), vec3(1.0, 0.95, 0.8), core);
  gl_FragColor = vec4(col * (core * 3.0 + edge * 0.6 * flow) * fade * uPower, 1.0);
}`;

export class EngineRenderer {
  readonly group = new THREE.Group();
  private base: ModelInstance;
  private stages: ModelInstance[];
  private stageTop: number[];
  private holos: THREE.Mesh[];
  private holoMat = makeHoloMaterial('#ffc46b');
  private appearAt: number[] = [-1, -1, -1, -1, -1];
  private shown = -1;
  private flare: THREE.Sprite;
  private beam: THREE.Mesh;
  private beamMat: THREE.ShaderMaterial;
  private lastDelivery = -100;
  private anim: AnimState = {
    t: 0,
    progress: 0,
    working: true,
    since: 100,
    seed: 0.5,
    speed: 1,
    fill: 0,
    sun: new THREE.Vector3(0, 1, 0),
    clock: 0,
    stage: 0,
  };
  /** Height of the tallest built segment, for camera framing. */
  height = 3;

  constructor(private particles: Particles) {
    const em = getEngineModel();
    this.base = new ModelInstance(em.base);
    this.group.add(this.base.group);
    this.stages = em.stages.map((m) => {
      const inst = new ModelInstance(m);
      inst.group.visible = false;
      this.group.add(inst.group);
      return inst;
    });
    this.stageTop = em.stages.map((m) => {
      let top = 0;
      for (const g of m.static.values()) top = Math.max(top, g.boundingBox?.max.y ?? 0);
      return top;
    });
    this.holos = em.stages.map((m) => {
      const mesh = new THREE.Mesh(mergeModel(m), this.holoMat);
      mesh.visible = false;
      mesh.renderOrder = 15;
      this.group.add(mesh);
      return mesh;
    });

    const flareMat = new THREE.SpriteMaterial({
      map: getGlowTexture(),
      color: new THREE.Color(1.0, 0.7, 0.3).multiplyScalar(2.2),
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      transparent: true,
      toneMapped: false,
    });
    this.flare = new THREE.Sprite(flareMat);
    this.flare.position.set(0, 2.2, 0);
    this.flare.scale.setScalar(3);
    this.flare.renderOrder = 16;
    this.group.add(this.flare);

    this.beamMat = new THREE.ShaderMaterial({
      vertexShader: beamVert,
      fragmentShader: beamFrag,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: { uTime: { value: 0 }, uPower: { value: 0 } },
    });
    const beamGeo = new THREE.CylinderGeometry(0.9, 0.9, 600, 24, 1, true);
    beamGeo.translate(0, 300, 0);
    this.beam = new THREE.Mesh(beamGeo, this.beamMat);
    this.beam.visible = false;
    this.beam.frustumCulled = false;
    this.beam.renderOrder = 17;
    this.group.add(this.beam);
  }

  /** An item was delivered into the engine. */
  pulse(time: number) {
    this.lastDelivery = time;
  }

  /** Set the number of completed phases; animate=true raises the new segment. */
  setStage(phase: number, time: number, animate: boolean) {
    if (phase === this.shown) return;
    for (let i = 0; i < this.stages.length; i++) {
      const built = i < phase;
      if (built && !this.stages[i].group.visible) this.appearAt[i] = animate ? time : -1;
      this.stages[i].group.visible = built;
    }
    this.shown = phase;
  }

  update(time: number, dt: number, progress: number, night: number, detail: boolean) {
    const a = this.anim;
    a.t = time;
    a.clock += dt;
    a.stage = Math.max(0, this.shown);
    a.since = time - this.lastDelivery;
    a.progress = progress;
    this.base.animate(a);
    if (detail) this.base.emit(this.particles, dt, 0);

    let top = 3;
    for (let i = 0; i < this.stages.length; i++) {
      const st = this.stages[i];
      if (!st.group.visible) continue;
      let rise = 0;
      const t0 = this.appearAt[i];
      if (t0 >= 0) {
        const u = (time - t0) / 2.4;
        if (u >= 1) this.appearAt[i] = -1;
        else {
          const e = 1 - Math.pow(1 - u, 3);
          rise = -6 * (1 - e);
          st.group.scale.setScalar(0.85 + 0.15 * e);
          if (Math.random() < dt * 30) this.particles.emit('sparks', (Math.random() - 0.5) * 5, 0.5, (Math.random() - 0.5) * 5, 4);
        }
      }
      if (this.appearAt[i] < 0) st.group.scale.setScalar(1);
      st.group.position.y = rise;
      st.animate(a);
      if (detail) st.emit(this.particles, dt, rise);
      top = Math.max(top, this.stageTop[i]);
    }
    this.height = top;

    // hologram of the next segment, filling bottom-up with phase progress
    const next = this.shown;
    for (let i = 0; i < this.holos.length; i++) this.holos[i].visible = i === next;
    if (next >= 0 && next < this.holos.length) {
      const h = this.holos[next];
      const bb = h.geometry.boundingBox ?? (h.geometry.computeBoundingBox(), h.geometry.boundingBox!);
      const u = this.holoMat.uniforms;
      u.uTime.value = time;
      u.uOpacity.value = 0.55 + 0.25 * Math.sin(time * 2.2) + 0.3 * night;
      u.uFillY.value = bb.min.y + (bb.max.y - bb.min.y) * progress;
    }

    // core flare: breathes, flashes on deliveries
    const since = time - this.lastDelivery;
    const flash = Math.exp(-since * 5);
    const s = 2.6 + 0.25 * Math.sin(time * 2) + flash * 2.2 + this.shown * 0.4;
    this.flare.scale.setScalar(s);
    (this.flare.material as THREE.SpriteMaterial).opacity = 0.45 + 0.35 * night + flash * 0.4;

    // completion beam
    const done = this.shown >= 5;
    this.beam.visible = done;
    if (done) {
      this.beamMat.uniforms.uTime.value = time;
      this.beamMat.uniforms.uPower.value = Math.min(1, this.beamMat.uniforms.uPower.value + dt * 0.4);
    }
  }
}
