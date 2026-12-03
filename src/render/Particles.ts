import * as THREE from 'three';
import { getGlowTexture, getSmokeTexture } from './textures';
import type { EmitterKind } from './models/types';

// ---------------------------------------------------------------------------
// GPU-driven particles: the CPU writes a particle once when it spawns, the
// vertex shader integrates its motion. Two pools: alpha-blended and additive.
// ---------------------------------------------------------------------------

const vert = /* glsl */ `
attribute vec3 aPos;
attribute vec3 aVel;
attribute vec4 aData;   // birth, life, size0, size1
attribute vec4 aColor;  // rgb, alpha
attribute vec4 aParams; // gravity, drag, spin, stretch
uniform float uTime;
uniform vec3 uWind;
varying vec4 vColor;
varying vec2 vUv;
varying float vT;
void main() {
  float age = uTime - aData.x;
  float t = age / aData.y;
  if (t < 0.0 || t > 1.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  float drag = max(aParams.y, 0.0001);
  float k = (1.0 - exp(-drag * age)) / drag;
  vec3 p = aPos + aVel * k + vec3(0.0, 0.5 * aParams.x * age * age, 0.0) + uWind * age * age * 0.12;
  float size = mix(aData.z, aData.w, sqrt(t));
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  float ang = aParams.z * age + aData.x * 13.0;
  vec2 c = position.xy;
  if (aParams.w > 0.0) {
    // stretch along the projected velocity
    vec3 vel = aVel * exp(-drag * age) + vec3(0.0, aParams.x * age, 0.0);
    vec3 v2 = (modelViewMatrix * vec4(vel, 0.0)).xyz;
    vec2 dir = normalize(v2.xy + 1e-5);
    vec2 nrm = vec2(-dir.y, dir.x);
    float len = 1.0 + length(v2.xy) * aParams.w;
    mv.xy += dir * c.y * size * len + nrm * c.x * size;
  } else {
    float cs = cos(ang);
    float sn = sin(ang);
    mv.xy += vec2(c.x * cs - c.y * sn, c.x * sn + c.y * cs) * size;
  }
  gl_Position = projectionMatrix * mv;
  vColor = aColor;
  vUv = position.xy + 0.5;
  vT = t;
}`;

const fragAlpha = /* glsl */ `
uniform sampler2D uTex;
uniform vec3 uLight;
varying vec4 vColor;
varying vec2 vUv;
varying float vT;
void main() {
  float a = texture2D(uTex, vUv).a;
  float fade = smoothstep(0.0, 0.12, vT) * (1.0 - smoothstep(0.55, 1.0, vT));
  gl_FragColor = vec4(vColor.rgb * uLight, a * vColor.a * fade);
  if (gl_FragColor.a < 0.004) discard;
}`;

const fragAdd = /* glsl */ `
uniform sampler2D uTex;
varying vec4 vColor;
varying vec2 vUv;
varying float vT;
void main() {
  float a = texture2D(uTex, vUv).a;
  float fade = 1.0 - smoothstep(0.6, 1.0, vT);
  gl_FragColor = vec4(vColor.rgb * a * vColor.a * fade, 1.0);
}`;

class Pool {
  readonly mesh: THREE.Mesh;
  private aPos: THREE.InstancedBufferAttribute;
  private aVel: THREE.InstancedBufferAttribute;
  private aData: THREE.InstancedBufferAttribute;
  private aColor: THREE.InstancedBufferAttribute;
  private aParams: THREE.InstancedBufferAttribute;
  private head = 0;
  private dirtyMin = Infinity;
  private dirtyMax = -1;
  readonly material: THREE.ShaderMaterial;

  constructor(readonly size: number, additive: boolean, tex: THREE.Texture) {
    const g = new THREE.InstancedBufferGeometry();
    const quad = new THREE.PlaneGeometry(1, 1);
    g.index = quad.index;
    g.setAttribute('position', quad.attributes.position);
    const mk = (n: number) => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(size * n), n);
      a.setUsage(THREE.DynamicDrawUsage);
      return a;
    };
    this.aPos = mk(3);
    this.aVel = mk(3);
    this.aData = mk(4);
    this.aColor = mk(4);
    this.aParams = mk(4);
    // all dead initially
    for (let i = 0; i < size; i++) this.aData.setXYZW(i, -1e6, 1, 0, 0);
    g.setAttribute('aPos', this.aPos);
    g.setAttribute('aVel', this.aVel);
    g.setAttribute('aData', this.aData);
    g.setAttribute('aColor', this.aColor);
    g.setAttribute('aParams', this.aParams);
    g.instanceCount = size;
    this.material = new THREE.ShaderMaterial({
      vertexShader: vert,
      fragmentShader: additive ? fragAdd : fragAlpha,
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      uniforms: {
        uTime: { value: 0 },
        uWind: { value: new THREE.Vector3(0.6, 0, 0.25) },
        uTex: { value: tex },
        uLight: { value: new THREE.Color(1, 1, 1) },
      },
    });
    this.mesh = new THREE.Mesh(g, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = additive ? 20 : 10;
  }

  spawn(
    x: number, y: number, z: number,
    vx: number, vy: number, vz: number,
    birth: number, life: number, s0: number, s1: number,
    r: number, g: number, b: number, a: number,
    gravity: number, drag: number, spin: number, stretch: number,
  ) {
    const i = this.head;
    this.head = (this.head + 1) % this.size;
    this.aPos.setXYZ(i, x, y, z);
    this.aVel.setXYZ(i, vx, vy, vz);
    this.aData.setXYZW(i, birth, life, s0, s1);
    this.aColor.setXYZW(i, r, g, b, a);
    this.aParams.setXYZW(i, gravity, drag, spin, stretch);
    if (i < this.dirtyMin) this.dirtyMin = i;
    if (i > this.dirtyMax) this.dirtyMax = i;
  }

  flush(time: number) {
    this.material.uniforms.uTime.value = time;
    if (this.dirtyMax < 0) return;
    const start = this.dirtyMin;
    const count = this.dirtyMax - this.dirtyMin + 1;
    for (const [attr, n] of [
      [this.aPos, 3],
      [this.aVel, 3],
      [this.aData, 4],
      [this.aColor, 4],
      [this.aParams, 4],
    ] as [THREE.InstancedBufferAttribute, number][]) {
      attr.clearUpdateRanges();
      attr.addUpdateRange(start * n, count * n);
      attr.needsUpdate = true;
    }
    this.dirtyMin = Infinity;
    this.dirtyMax = -1;
  }
}

const rnd = (a: number, b: number) => a + Math.random() * (b - a);

export class Particles {
  readonly group = new THREE.Group();
  private alpha: Pool;
  private add: Pool;
  time = 0;
  density = 1;

  constructor() {
    this.alpha = new Pool(7000, false, getSmokeTexture());
    this.add = new Pool(5000, true, getGlowTexture());
    this.group.add(this.alpha.mesh, this.add.mesh);
  }

  setLight(color: THREE.Color) {
    this.alpha.material.uniforms.uLight.value.copy(color);
  }

  /** Spawn n particles of a kind at a world position. */
  emit(kind: EmitterKind, x: number, y: number, z: number, n = 1) {
    const t = this.time;
    for (let k = 0; k < n; k++) {
      switch (kind) {
        case 'smoke': {
          const c = rnd(0.62, 0.78);
          this.alpha.spawn(x + rnd(-0.08, 0.08), y, z + rnd(-0.08, 0.08), rnd(-0.15, 0.15), rnd(0.9, 1.3), rnd(-0.15, 0.15), t, rnd(5, 7.5), rnd(0.35, 0.5), rnd(2.2, 3.2), c, c, c * 0.97, 0.32, 0.05, 0.25, rnd(-0.4, 0.4), 0);
          break;
        }
        case 'darksmoke': {
          const c = rnd(0.2, 0.32);
          this.alpha.spawn(x + rnd(-0.12, 0.12), y, z + rnd(-0.12, 0.12), rnd(-0.2, 0.2), rnd(1.2, 1.7), rnd(-0.2, 0.2), t, rnd(6, 8.5), rnd(0.5, 0.7), rnd(3, 4.5), c, c, c, 0.42, 0.04, 0.22, rnd(-0.3, 0.3), 0);
          break;
        }
        case 'steam': {
          this.alpha.spawn(x + rnd(-0.06, 0.06), y, z + rnd(-0.06, 0.06), rnd(-0.25, 0.25), rnd(1.4, 2.2), rnd(-0.25, 0.25), t, rnd(1.4, 2.2), rnd(0.2, 0.3), rnd(1.0, 1.5), 0.95, 0.96, 0.98, 0.38, 0.3, 0.9, rnd(-1, 1), 0);
          break;
        }
        case 'dust': {
          const a = Math.random() * Math.PI * 2;
          const s = rnd(0.3, 0.9);
          this.alpha.spawn(x + Math.cos(a) * 0.3, y, z + Math.sin(a) * 0.3, Math.cos(a) * s, rnd(0.2, 0.6), Math.sin(a) * s, t, rnd(0.9, 1.6), rnd(0.15, 0.25), rnd(0.6, 1.0), 0.74, 0.58, 0.42, 0.42, -0.2, 1.6, rnd(-1, 1), 0);
          break;
        }
        case 'sparks': {
          const a = Math.random() * Math.PI * 2;
          const s = rnd(1.5, 4.2);
          const heat = rnd(0.6, 1);
          this.add.spawn(x, y, z, Math.cos(a) * s, rnd(1.2, 3.8), Math.sin(a) * s, t, rnd(0.35, 0.75), 0.045, 0.02, 6 * heat, 2.6 * heat, 0.6 * heat, 1, -9.8, 0.6, 0, 0.06);
          break;
        }
        case 'embers': {
          this.add.spawn(x + rnd(-0.2, 0.2), y, z + rnd(-0.1, 0.1), rnd(-0.2, 0.2), rnd(0.4, 1.0), rnd(-0.3, -0.05), t, rnd(1.0, 1.8), 0.04, 0.015, 5, 1.6, 0.3, 1, 0.3, 0.5, 0, 0.02);
          break;
        }
        case 'flame': {
          this.add.spawn(x + rnd(-0.05, 0.05), y, z + rnd(-0.05, 0.05), rnd(-0.1, 0.1), rnd(1.2, 2), rnd(-0.1, 0.1), t, rnd(0.3, 0.5), rnd(0.25, 0.4), 0.05, 4, 1.4, 0.35, 1, 0.5, 1.2, rnd(-2, 2), 0);
          break;
        }
        case 'exhaust': {
          this.add.spawn(x + rnd(-0.08, 0.08), y, z + rnd(-0.08, 0.08), rnd(-0.3, 0.3), rnd(-3, -1.5), rnd(-0.3, 0.3), t, rnd(0.25, 0.45), rnd(0.35, 0.55), 0.08, 5, 2.4, 0.9, 1, 0, 2, 0, 0);
          this.alpha.spawn(x, y - 0.3, z, rnd(-0.6, 0.6), rnd(-0.6, 0.2), rnd(-0.6, 0.6), t, rnd(1.5, 2.6), 0.5, rnd(2, 3), 0.8, 0.78, 0.75, 0.3, 0.2, 1.0, rnd(-1, 1), 0);
          break;
        }
        case 'arc': {
          const a = Math.random() * Math.PI * 2;
          this.add.spawn(x, y, z, Math.cos(a) * 1.5, rnd(-0.5, 1.5), Math.sin(a) * 1.5, t, rnd(0.15, 0.3), 0.06, 0.02, 1.2, 3.5, 6, 1, 0, 3, 0, 0.12);
          break;
        }
      }
    }
  }

  /** Ring of dust when a building lands. */
  landing(x: number, z: number, radius: number) {
    const t = this.time;
    const n = Math.round(18 + radius * 10);
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2 + Math.random() * 0.2;
      const s = rnd(1.2, 2.6);
      this.alpha.spawn(x + Math.cos(a) * radius, 0.1, z + Math.sin(a) * radius, Math.cos(a) * s, rnd(0.1, 0.5), Math.sin(a) * s, t, rnd(0.8, 1.4), rnd(0.3, 0.5), rnd(1.0, 1.6), 0.72, 0.58, 0.44, 0.5, -0.3, 2.4, rnd(-1, 1), 0);
    }
  }

  /** Debris and sparks when a building is demolished. */
  demolish(x: number, z: number, radius: number) {
    this.landing(x, z, radius * 0.8);
    this.emit('sparks', x, 0.6, z, 20);
  }

  update(time: number) {
    this.time = time;
    this.alpha.flush(time);
    this.add.flush(time);
  }
}
