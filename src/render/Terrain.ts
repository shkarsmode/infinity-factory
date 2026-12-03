import * as THREE from 'three';
import { getGroundNormal, getNoiseTexture } from './textures';
import { ITEMS } from '../game/content/items';
import { MAP, SECTORS, type WorldMap } from '../game/sim/world';

// ---------------------------------------------------------------------------
// The mesa: flat build plateau, red-rock cliffs, desert floor, distant mesas.
// ---------------------------------------------------------------------------

function hash1(n: number) {
  const s = Math.sin(n * 127.1) * 43758.5453;
  return s - Math.floor(s);
}
function noise1(x: number) {
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * (3 - 2 * f);
  return hash1(i) * (1 - u) + hash1(i + 1) * u;
}
function noise2(x: number, y: number) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const h = (a: number, b: number) => hash1(a * 157.31 + b * 311.7);
  const a = h(xi, yi);
  const b = h(xi + 1, yi);
  const c = h(xi, yi + 1);
  const d = h(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function fbm2(x: number, y: number, oct = 4) {
  let s = 0;
  let a = 0.5;
  let n = 0;
  for (let i = 0; i < oct; i++) {
    s += a * noise2(x, y);
    n += a;
    x *= 2.03;
    y *= 2.03;
    a *= 0.5;
  }
  return s / n;
}

const PLATEAU = 84;

/** Terrain height at world (x, z). The build area is exactly flat. */
export function terrainHeight(x: number, z: number): number {
  const p = 5;
  const d = Math.pow(Math.pow(Math.abs(x), p) + Math.pow(Math.abs(z), p), 1 / p);
  const ang = Math.atan2(z, x);
  const edge = PLATEAU + 9 * noise1(ang * 5 + 3.1) + 4 * noise1(ang * 13 + 7);
  if (d < edge) {
    if (Math.abs(x) < 68 && Math.abs(z) < 68) return 0;
    const rim = THREE.MathUtils.smoothstep(d, 68, edge);
    return rim * (fbm2(x * 0.08, z * 0.08) - 0.35) * 1.2;
  }
  const k = d - edge;
  // stepped cliff with ledges
  const drop = 46;
  let h = -drop * THREE.MathUtils.smoothstep(k, 0, 10);
  h += -3 * THREE.MathUtils.smoothstep(k, 2.5, 4) + 3 * THREE.MathUtils.smoothstep(k, 4, 6.5);
  h += (fbm2(x * 0.06, z * 0.06) - 0.5) * 6 * THREE.MathUtils.smoothstep(k, 0, 12);
  // desert floor dunes
  const far = THREE.MathUtils.smoothstep(k, 10, 60);
  h += far * (Math.sin(x * 0.021 + fbm2(x * 0.01, z * 0.01) * 6) * 2.5 + (fbm2(x * 0.012, z * 0.012) - 0.5) * 14);
  return h;
}

/** Map u in [-1, 1] to a world coordinate, dense near the centre. */
function warp(u: number): number {
  const a = Math.abs(u);
  const inner = 0.62;
  const R = 132;
  const v = a <= inner ? (a / inner) * R : R + (1100 - R) * Math.pow((a - inner) / (1 - inner), 2.2);
  return Math.sign(u) * v;
}

export interface TerrainUniforms {
  uGrid: { value: number };
  uLand: { value: number };
  uTime: { value: number };
  uNight: { value: number };
  uSectorTex: { value: THREE.DataTexture };
  uOreTex: { value: THREE.Texture };
  uNoiseTex: { value: THREE.Texture };
}

export class Terrain {
  readonly group = new THREE.Group();
  readonly material: THREE.MeshStandardMaterial;
  readonly uniforms: TerrainUniforms;
  private sectorData = new Uint8Array(SECTORS * SECTORS * 4);
  private sectorTex: THREE.DataTexture;

  constructor(world: WorldMap) {
    this.sectorTex = new THREE.DataTexture(this.sectorData, SECTORS, SECTORS, THREE.RGBAFormat);
    this.sectorTex.magFilter = THREE.NearestFilter;
    this.sectorTex.minFilter = THREE.NearestFilter;
    this.sectorTex.needsUpdate = true;

    this.uniforms = {
      uGrid: { value: 0 },
      uLand: { value: 0 },
      uTime: { value: 0 },
      uNight: { value: 0 },
      uSectorTex: { value: this.sectorTex },
      uOreTex: { value: this.makeOreTexture(world) },
      uNoiseTex: { value: getNoiseTexture() },
    };

    const normal = getGroundNormal();
    this.material = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.94,
      metalness: 0,
      normalMap: normal,
      normalScale: new THREE.Vector2(0.5, 0.5),
    });
    this.patchMaterial(this.material);

    const ground = new THREE.Mesh(this.buildGround(), this.material);
    ground.receiveShadow = true;
    this.group.add(ground);

    const mesas = new THREE.Mesh(this.buildMesas(), this.material);
    mesas.receiveShadow = false;
    this.group.add(mesas);
  }

  private buildGround(): THREE.BufferGeometry {
    const N = 300;
    const pos = new Float32Array((N + 1) * (N + 1) * 3);
    const uv = new Float32Array((N + 1) * (N + 1) * 2);
    for (let j = 0; j <= N; j++)
      for (let i = 0; i <= N; i++) {
        const x = warp((i / N) * 2 - 1);
        const z = warp((j / N) * 2 - 1);
        const k = j * (N + 1) + i;
        pos[k * 3] = x;
        pos[k * 3 + 1] = terrainHeight(x, z);
        pos[k * 3 + 2] = z;
        uv[k * 2] = x / 6;
        uv[k * 2 + 1] = z / 6;
      }
    const idx: number[] = [];
    for (let j = 0; j < N; j++)
      for (let i = 0; i < N; i++) {
        const a = j * (N + 1) + i;
        const b = a + 1;
        const c = a + N + 1;
        const d = c + 1;
        idx.push(a, c, b, b, c, d);
      }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  }

  private buildMesas(): THREE.BufferGeometry {
    const parts: THREE.BufferGeometry[] = [];
    let seed = 11;
    const rnd = () => hash1(seed++ * 9.13);
    const profile: [number, number][] = [
      [0, 1.75], [0.08, 1.5], [0.16, 1.24], [0.24, 1.06], [0.3, 1.0], [0.48, 0.985], [0.5, 0.94],
      [0.74, 0.93], [0.76, 0.9], [0.97, 0.885], [1, 0.8],
    ];
    const count = 30;
    for (let m = 0; m < count; m++) {
      const ang = (m / count) * Math.PI * 2 + rnd() * 0.18;
      const kind = m % 3;
      const dist = kind === 0 ? 280 + rnd() * 140 : 620 + rnd() * 600;
      const radius = kind === 0 ? 16 + rnd() * 22 : 60 + rnd() * 110;
      const height = kind === 0 ? 22 + rnd() * 30 : 80 + rnd() * 140;
      const cx = Math.cos(ang) * dist;
      const cz = Math.sin(ang) * dist;
      const base = terrainHeight(cx, cz) - 6;
      const seg = 44;
      const pos: number[] = [];
      const ph = rnd() * 100;
      const stretch = 0.55 + rnd() * 0.9;
      const rot = rnd() * Math.PI;
      for (let r = 0; r < profile.length; r++) {
        const [t, pm] = profile[r];
        const y = base + t * (height + 6);
        for (let sgm = 0; sgm < seg; sgm++) {
          const a = (sgm / seg) * Math.PI * 2;
          const n = 0.8 + 0.34 * noise1(a * 3 + ph) + 0.14 * noise1(a * 14 + ph + t * 4) + 0.05 * noise1(a * 37 + ph);
          const lx = Math.cos(a) * radius * pm * n * stretch;
          const lz = Math.sin(a) * radius * pm * n;
          pos.push(cx + lx * Math.cos(rot) - lz * Math.sin(rot), y, cz + lx * Math.sin(rot) + lz * Math.cos(rot));
        }
      }
      const rings = profile.length - 1;
      const topCenter = pos.length / 3;
      pos.push(cx, base + height + 6, cz);
      const idx: number[] = [];
      for (let r = 0; r < rings; r++)
        for (let sgm = 0; sgm < seg; sgm++) {
          const a = r * seg + sgm;
          const b = r * seg + ((sgm + 1) % seg);
          const c = (r + 1) * seg + sgm;
          const d = (r + 1) * seg + ((sgm + 1) % seg);
          idx.push(a, b, c, b, d, c);
        }
      for (let sgm = 0; sgm < seg; sgm++) idx.push(rings * seg + sgm, rings * seg + ((sgm + 1) % seg), topCenter);
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      const uvs = new Float32Array((pos.length / 3) * 2);
      for (let k = 0; k < pos.length / 3; k++) {
        uvs[k * 2] = pos[k * 3] / 6;
        uvs[k * 2 + 1] = pos[k * 3 + 1] / 6;
      }
      g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
      g.setIndex(idx);
      const ng = g.toNonIndexed();
      ng.computeVertexNormals();
      parts.push(ng);
    }
    return mergeSimple(parts);
  }

  private makeOreTexture(world: WorldMap): THREE.Texture {
    const S = 4; // px per tile
    const c = document.createElement('canvas');
    c.width = MAP * S;
    c.height = MAP * S;
    const g = c.getContext('2d')!;
    g.clearRect(0, 0, c.width, c.height);
    const stain: Record<string, string> = {
      iron_ore: '120,52,34',
      copper_ore: '46,104,88',
      stone: '196,184,154',
      coal: '24,22,24',
      quartz: '214,196,214',
      crude: '18,14,12',
      lumenite: '40,150,170',
    };
    for (let t = 0; t < MAP * MAP; t++) {
      const o = world.ore[t];
      if (!o) continue;
      const key = ITEMS[o - 1].key;
      const col = stain[key] ?? '0,0,0';
      const x = (t % MAP) * S + S / 2;
      const y = Math.floor(t / MAP) * S + S / 2;
      const grad = g.createRadialGradient(x, y, 0, x, y, S * 1.6);
      const a = key === 'crude' ? 0.85 : 0.6;
      grad.addColorStop(0, `rgba(${col},${a})`);
      grad.addColorStop(1, `rgba(${col},0)`);
      g.fillStyle = grad;
      g.fillRect(x - S * 2, y - S * 2, S * 4, S * 4);
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.flipY = false;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = false;
    return tex;
  }

  /** owned[s] = 1 owned; buyable highlights the sectors that can be bought. */
  setSectors(owned: Uint8Array, buyable: boolean[] | null, hover: number) {
    for (let s = 0; s < SECTORS * SECTORS; s++) {
      this.sectorData[s * 4] = owned[s] ? 255 : 0;
      this.sectorData[s * 4 + 1] = buyable && buyable[s] ? 255 : 0;
      this.sectorData[s * 4 + 2] = s === hover ? 255 : 0;
      this.sectorData[s * 4 + 3] = 255;
    }
    this.sectorTex.needsUpdate = true;
  }

  private patchMaterial(mat: THREE.MeshStandardMaterial) {
    const u = this.uniforms;
    mat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, u);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vTPos;\nvarying float vTNy;')
        .replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\nvTPos = (modelMatrix * vec4(position, 1.0)).xyz;\nvTNy = normal.y;',
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
varying vec3 vTPos;
varying float vTNy;
uniform sampler2D uSectorTex;
uniform sampler2D uOreTex;
uniform sampler2D uNoiseTex;
uniform float uGrid;
uniform float uLand;
uniform float uTime;
uniform float uNight;
float gridLine(vec2 p, float w) {
  vec2 g = abs(fract(p - 0.5) - 0.5) / fwidth(p);
  return 1.0 - min(min(g.x, g.y) / w, 1.0);
}
float ownedAt(vec2 g) {
  if (g.x < 0.0 || g.y < 0.0 || g.x >= 128.0 || g.y >= 128.0) return 0.0;
  return texture2D(uSectorTex, g / 128.0).r;
}
`,
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
vec2 wp = vTPos.xz;
float n1 = texture2D(uNoiseTex, wp * 0.011).r;
float n2 = texture2D(uNoiseTex, wp * 0.043).g;
float n3 = texture2D(uNoiseTex, wp * 0.19).b;
float n4 = texture2D(uNoiseTex, wp * 0.0071 + 0.37).a;
vec3 rust = vec3(0.40, 0.22, 0.12);
vec3 ochre = vec3(0.58, 0.39, 0.22);
vec3 dust = vec3(0.68, 0.53, 0.36);
vec3 col = mix(rust, ochre, smoothstep(0.22, 0.62, n1));
col = mix(col, dust, smoothstep(0.55, 0.85, 0.55 * n2 + 0.45 * n1) * 0.55);
col *= 0.9 + 0.16 * n2 + 0.05 * (n3 - 0.5);
// gravel beds and sparse pebbles
float gravel = smoothstep(0.3, 0.55, n4);
col = mix(col, col * vec3(0.8, 0.76, 0.74), gravel * 0.45);
col *= 1.0 - (0.06 + 0.1 * gravel) * smoothstep(0.74, 0.82, texture2D(uNoiseTex, wp * 0.9).b);
vec2 g = wp + 64.0;
float inMap = step(0.0, g.x) * step(0.0, g.y) * step(g.x, 128.0) * step(g.y, 128.0);
// rock: cliffs and below-plateau terrain
float steep = smoothstep(0.82, 0.5, vTNy);
float below = smoothstep(-0.8, -6.0, vTPos.y);
float strata = 0.5 + 0.5 * sin(vTPos.y * 0.62 + n2 * 3.0 + n1 * 2.0);
float fineStrata = 0.5 + 0.5 * sin(vTPos.y * 2.9 + n3 * 2.0);
vec3 rockCol = mix(vec3(0.22, 0.07, 0.035), vec3(0.45, 0.16, 0.07), strata) * (0.8 + 0.3 * n3) * (0.9 + 0.15 * fineStrata);
rockCol = mix(rockCol, vec3(0.55, 0.34, 0.2), smoothstep(0.88, 0.98, strata) * 0.35);
float streak = texture2D(uNoiseTex, vec2((wp.x + wp.y) * 0.045, vTPos.y * 0.012)).g;
rockCol *= 0.78 + 0.4 * streak;
col = mix(col, rockCol, clamp(max(steep, below * 0.55), 0.0, 1.0));
// compacted work area
col = mix(col, col * vec3(0.93, 0.9, 0.88), inMap * 0.6);
vec4 ore = texture2D(uOreTex, g / 128.0);
col = mix(col, ore.rgb, ore.a * inMap * 0.55);
float owned = ownedAt(g);
vec4 sec = texture2D(uSectorTex, g / 128.0);
// unowned land is dimmer
col *= mix(0.74, 1.0, max(owned, 1.0 - inMap));
// land mode: what cannot be bought sinks back, buyable sectors pulse,
// the hovered one lights up (red when it cannot be bought)
float pulse = 0.5 + 0.5 * sin(uTime * 3.0);
float lockedLand = (1.0 - owned) * (1.0 - sec.g) * inMap * uLand;
col *= 1.0 - 0.42 * lockedLand;
col = mix(col, vec3(1.0, 0.7, 0.25), sec.g * inMap * uLand * (0.2 + 0.14 * pulse));
col = mix(col, vec3(1.0, 0.86, 0.5), sec.b * sec.g * inMap * uLand * 0.4);
col = mix(col, vec3(0.9, 0.2, 0.15), sec.b * (1.0 - sec.g) * (1.0 - owned) * inMap * uLand * 0.3);
diffuseColor.rgb = col;
`,
        )
        .replace(
          '#include <fog_fragment>',
          `#include <fog_fragment>
#ifdef USE_FOG
gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, smoothstep(-4.0, -46.0, vTPos.y) * 0.32);
#endif
`,
        )
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
{
  vec2 gg = vTPos.xz + 64.0;
  float inM = step(0.0, gg.x) * step(0.0, gg.y) * step(gg.x, 128.0) * step(gg.y, 128.0);
  float own = ownedAt(gg);
  float fine = gridLine(gg, 1.0) * own * inM;
  float sector = gridLine(gg / 16.0, 1.6) * inM;
  // owned boundary
  float e = 0.6;
  float bnd = abs(own - ownedAt(gg + vec2(e, 0.0))) + abs(own - ownedAt(gg - vec2(e, 0.0))) + abs(own - ownedAt(gg + vec2(0.0, e))) + abs(own - ownedAt(gg - vec2(0.0, e)));
  bnd = clamp(bnd, 0.0, 1.0) * inM;
  float dash = step(0.5, fract((gg.x + gg.y) * 0.5));
  vec3 gridCol = vec3(0.35, 0.75, 0.95);
  totalEmissiveRadiance += gridCol * fine * uGrid * (0.18 + 0.25 * uNight);
  totalEmissiveRadiance += gridCol * sector * (uGrid * 0.35 + uLand * 0.5);
  totalEmissiveRadiance += vec3(1.0, 0.62, 0.18) * bnd * (0.25 + 0.6 * uNight + uLand * 0.6) * mix(0.6, 1.0, dash);
}
`,
        );
    };
    mat.customProgramCacheKey = () => 'terrain-v3';
  }

  update(time: number, night: number) {
    this.uniforms.uTime.value = time;
    this.uniforms.uNight.value = night;
  }
}

function mergeSimple(geoms: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let count = 0;
  for (const g of geoms) count += g.attributes.position.count;
  const pos = new Float32Array(count * 3);
  const nor = new Float32Array(count * 3);
  const uv = new Float32Array(count * 2);
  let o = 0;
  for (const g of geoms) {
    pos.set(g.attributes.position.array as Float32Array, o * 3);
    nor.set(g.attributes.normal.array as Float32Array, o * 3);
    uv.set(g.attributes.uv.array as Float32Array, o * 2);
    o += g.attributes.position.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return out;
}
