import * as THREE from 'three';
import { getGrimeTexture, getHazardTexture, getNoiseTexture, getPanelNormal } from './textures';

// ---------------------------------------------------------------------------
// Shared PBR material library. Every model refers to materials by key so that
// geometry can be merged per material and instanced.
// ---------------------------------------------------------------------------

export type MatKey =
  | 'concrete'
  | 'concrete_dark'
  | 'steel'
  | 'steel_dark'
  | 'gunmetal'
  | 'chrome'
  | 'copper'
  | 'brass'
  | 'rubber'
  | 'glass'
  | 'window'
  | 'brick'
  | 'hazard'
  | 'paint_amber'
  | 'paint_red'
  | 'paint_blue'
  | 'paint_teal'
  | 'paint_white'
  | 'paint_navy'
  | 'paint_olive'
  | 'paint_yellow'
  | 'paint_grey'
  | 'paint_black'
  | 'paint_orange'
  | 'solar'
  | 'glow_orange'
  | 'glow_cyan'
  | 'glow_white'
  | 'glow_green'
  | 'glow_red'
  | 'glow_violet'
  | 'glow_gold'
  | 'glow_amber';

/** Uniforms shared by every patched material. */
export const shared = {
  uTime: { value: 0 },
  uNight: { value: 0 },
  uFlicker: { value: 1 },
  uGrimeTex: { value: null as THREE.Texture | null },
  uDust: { value: new THREE.Color('#b08a62') },
};

interface GrimeOpts {
  /** 0..1 dirt near the ground. */
  dirt: number;
  /** 0..1 desert dust on upward faces. */
  dust: number;
}

/** Inject world-space grime: dirty bottoms, dusty tops, subtle variation. */
function addGrime(mat: THREE.MeshStandardMaterial, key: string, opts: GrimeOpts) {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uGrimeTex = shared.uGrimeTex;
    shader.uniforms.uDust = shared.uDust;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vGPos;\nvarying vec3 vGNrm;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
{
  vec4 gw = vec4(transformed, 1.0);
  vec3 gn = objectNormal;
  #ifdef USE_INSTANCING
  gw = instanceMatrix * gw;
  gn = mat3(instanceMatrix) * gn;
  #endif
  gw = modelMatrix * gw;
  vGPos = gw.xyz;
  vGNrm = normalize(mat3(modelMatrix) * gn);
}`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vGPos;
varying vec3 vGNrm;
uniform sampler2D uGrimeTex;
uniform vec3 uDust;`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
{
  vec3 an = abs(vGNrm);
  vec2 tp = an.y > 0.6 ? vGPos.xz : (an.x > an.z ? vGPos.zy : vGPos.xy);
  float g1 = texture2D(uGrimeTex, tp * 0.21).r;
  float g2 = texture2D(uGrimeTex, tp * 0.9).g;
  float streak = texture2D(uGrimeTex, vec2(tp.x * 0.6, vGPos.y * 0.15)).b;
  float low = 1.0 - smoothstep(0.0, 0.9 + g1 * 0.6, vGPos.y);
  diffuseColor.rgb *= mix(1.0, 0.55 + 0.25 * g2, low * ${opts.dirt.toFixed(2)});
  diffuseColor.rgb *= 1.0 - streak * 0.25 * ${opts.dirt.toFixed(2)} * (1.0 - an.y);
  diffuseColor.rgb *= 0.92 + 0.16 * g1;
  float dustAmt = smoothstep(0.55, 0.95, vGNrm.y) * smoothstep(0.35, 0.75, g1 * 0.7 + g2 * 0.5) * ${opts.dust.toFixed(2)};
  diffuseColor.rgb = mix(diffuseColor.rgb, uDust, dustAmt);
}`,
      );
  };
  mat.customProgramCacheKey = () => `grime-${key}`;
}

/** Emissive material that brightens at night and can flicker. */
function glow(color: string, day: number, night: number, flicker = false): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ color: '#111111', emissive: color, emissiveIntensity: day, roughness: 0.6, metalness: 0 });
  m.userData.glow = { day, night, flicker };
  return m;
}

let library: Record<MatKey, THREE.MeshStandardMaterial> | null = null;

export function getMaterials(): Record<MatKey, THREE.MeshStandardMaterial> {
  if (library) return library;
  shared.uGrimeTex.value = getGrimeTexture();
  const panel = getPanelNormal();
  const grime = getGrimeTexture();
  const noise = getNoiseTexture();

  const paint = (key: string, color: string, rough = 0.52) => {
    const m = new THREE.MeshStandardMaterial({
      color,
      roughness: rough,
      metalness: 0.18,
      normalMap: panel,
      normalScale: new THREE.Vector2(0.45, 0.45),
    });
    addGrime(m, key, { dirt: 0.8, dust: 0.55 });
    return m;
  };
  const metal = (key: string, color: string, rough: number, metalness = 1, dirt = 0.5) => {
    const m = new THREE.MeshStandardMaterial({ color, roughness: rough * 1.6, metalness, roughnessMap: grime });
    addGrime(m, key, { dirt, dust: 0.35 });
    return m;
  };

  const concrete = new THREE.MeshStandardMaterial({ color: '#8d877d', roughness: 0.92, metalness: 0, roughnessMap: noise, bumpMap: grime, bumpScale: 1.2 });
  addGrime(concrete, 'concrete', { dirt: 0.6, dust: 0.6 });
  const concreteDark = new THREE.MeshStandardMaterial({ color: '#5a554f', roughness: 0.9, metalness: 0, bumpMap: grime, bumpScale: 1 });
  addGrime(concreteDark, 'concrete_dark', { dirt: 0.5, dust: 0.5 });
  const brick = new THREE.MeshStandardMaterial({ color: '#5e2f22', roughness: 0.88, metalness: 0, normalMap: panel, normalScale: new THREE.Vector2(0.9, 0.9) });
  addGrime(brick, 'brick', { dirt: 0.7, dust: 0.3 });

  const hazardTex = getHazardTexture();
  const hazard = new THREE.MeshStandardMaterial({ map: hazardTex, roughness: 0.6, metalness: 0.1 });
  addGrime(hazard, 'hazard', { dirt: 0.6, dust: 0.4 });

  const window = new THREE.MeshStandardMaterial({ color: '#0b1216', roughness: 0.08, metalness: 0.2, emissive: '#ffc27a', emissiveIntensity: 0 });
  window.userData.glow = { day: 0.0, night: 2.4, flicker: false };
  const glass = new THREE.MeshStandardMaterial({ color: '#0f1a20', roughness: 0.04, metalness: 0.1, envMapIntensity: 1.6 });

  const solar = new THREE.MeshStandardMaterial({ color: '#0d1d3a', roughness: 0.18, metalness: 0.6, envMapIntensity: 1.4 });

  library = {
    concrete,
    concrete_dark: concreteDark,
    steel: metal('steel', '#9ea4aa', 0.3),
    steel_dark: metal('steel_dark', '#4a5058', 0.36, 0.9),
    gunmetal: metal('gunmetal', '#2b3036', 0.4, 0.75),
    chrome: metal('chrome', '#dfe4e8', 0.08, 1, 0.1),
    copper: metal('copper', '#c47a45', 0.28),
    brass: metal('brass', '#c09a48', 0.28),
    rubber: (() => {
      const m = new THREE.MeshStandardMaterial({ color: '#1a1a1c', roughness: 0.85, metalness: 0 });
      addGrime(m, 'rubber', { dirt: 0.2, dust: 0.4 });
      return m;
    })(),
    glass,
    window,
    brick,
    hazard,
    paint_amber: paint('paint_amber', '#d38a1f'),
    paint_red: paint('paint_red', '#9c3324'),
    paint_blue: paint('paint_blue', '#2f5f86'),
    paint_teal: paint('paint_teal', '#1f7470'),
    paint_white: paint('paint_white', '#d9d6cf', 0.45),
    paint_navy: paint('paint_navy', '#26344d'),
    paint_olive: paint('paint_olive', '#5b6538'),
    paint_yellow: paint('paint_yellow', '#e2a823', 0.48),
    paint_grey: paint('paint_grey', '#7b8086'),
    paint_black: paint('paint_black', '#1d1f22', 0.5),
    paint_orange: paint('paint_orange', '#d2541e'),
    solar,
    glow_orange: glow('#ff6a1c', 4.0, 5.0, true),
    glow_cyan: glow('#36d8ff', 2.2, 3.6),
    glow_white: glow('#fff1da', 2.0, 4.5),
    glow_green: glow('#53ff8a', 1.6, 2.6),
    glow_red: glow('#ff2e22', 2.4, 3.8),
    glow_violet: glow('#a66bff', 3.0, 4.5),
    glow_gold: glow('#ffc046', 3.0, 4.2),
    glow_amber: glow('#ffa63a', 1.8, 3.4),
  };
  return library;
}

/** Per-frame update of shared uniforms and night-dependent emissives. */
export function updateMaterials(time: number, night: number) {
  shared.uTime.value = time;
  shared.uNight.value = night;
  const flicker = 0.85 + 0.1 * Math.sin(time * 13.1) + 0.05 * Math.sin(time * 31.7 + 1.3);
  shared.uFlicker.value = flicker;
  if (!library) return;
  for (const m of Object.values(library)) {
    const g = m.userData.glow as { day: number; night: number; flicker: boolean } | undefined;
    if (!g) continue;
    m.emissiveIntensity = THREE.MathUtils.lerp(g.day, g.night, night) * (g.flicker ? flicker : 1);
  }
}

/** Unlit status lamp material using per-instance colours. */
export function makeLampMaterial(): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
}
