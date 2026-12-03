import * as THREE from 'three';
import type { ModelDef } from './models/types';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// ---------------------------------------------------------------------------
// Hologram material for placement ghosts and the next Infinity Engine stage:
// fresnel rim, moving scanlines and a soft fill, additive.
// ---------------------------------------------------------------------------

const vert = /* glsl */ `
varying vec3 vN;
varying vec3 vV;
varying vec3 vW;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vW = w.xyz;
  vN = normalize(mat3(modelMatrix) * normal);
  vV = cameraPosition - w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const frag = /* glsl */ `
uniform vec3 uColor;
uniform float uTime;
uniform float uOpacity;
uniform float uBaseY;
uniform float uFillY;
varying vec3 vN;
varying vec3 vV;
varying vec3 vW;
void main() {
  vec3 n = normalize(vN);
  vec3 v = normalize(vV);
  float fres = pow(1.0 - abs(dot(n, v)), 2.2);
  float scan = smoothstep(0.35, 0.5, abs(fract((vW.y - uBaseY) * 9.0 - uTime * 1.6) - 0.5));
  float band = smoothstep(0.0, 0.04, abs(fract((vW.y - uBaseY) * 0.6 - uTime * 0.35) - 0.5) - 0.44);
  float a = 0.07 + fres * 0.75 + scan * 0.06 + band * 0.35;
  a *= vW.y < uFillY ? 1.0 : 0.32;
  gl_FragColor = vec4(uColor * a * uOpacity, 1.0);
}`;

export function makeHoloMaterial(color = '#4fd8ff'): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: vert,
    fragmentShader: frag,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uColor: { value: new THREE.Color(color).multiplyScalar(1.6) },
      uTime: { value: 0 },
      uOpacity: { value: 1 },
      uBaseY: { value: 0 },
      uFillY: { value: 1e4 },
    },
  });
}

/** One merged position+normal geometry for a whole model at rest, for ghosts. */
export function mergeModel(model: ModelDef): THREE.BufferGeometry {
  const list: THREE.BufferGeometry[] = [];
  const take = (g: THREE.BufferGeometry) => {
    const c = new THREE.BufferGeometry();
    c.setAttribute('position', g.attributes.position);
    c.setAttribute('normal', g.attributes.normal);
    if (g.index) c.setIndex(g.index);
    list.push(g.index ? c.toNonIndexed() : c);
  };
  for (const [key, g] of model.static) if (!key.startsWith('glow')) take(g);
  for (const p of model.parts) for (const g of p.geoms.values()) take(g);
  const merged = mergeGeometries(list, false) ?? new THREE.BufferGeometry();
  merged.computeBoundingSphere();
  return merged;
}
