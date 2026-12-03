import * as THREE from 'three';

// ---------------------------------------------------------------------------
// Art-directed sky, sun/moon, fog and image-based lighting with a day cycle.
// ---------------------------------------------------------------------------

const skyVert = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww;
}`;

const skyFrag = /* glsl */ `
precision highp float;
varying vec3 vDir;
uniform vec3 uSunDir;
uniform vec3 uMoonDir;
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uGround;
uniform vec3 uGlow;
uniform vec3 uSunColor;
uniform float uStars;
uniform float uTime;
uniform float uCloud;
uniform float uSunVis;

float hash13(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2(1, 0)), u.x), mix(hash12(i + vec2(0, 1)), hash12(i + vec2(1, 1)), u.x), u.y);
}
float fbm(vec2 p) {
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < 5; i++) {
    s += a * noise(p);
    p = p * 2.03 + vec2(17.1, 9.2);
    a *= 0.5;
  }
  return s;
}

void main() {
  vec3 d = normalize(vDir);
  float h = d.y;
  float up = clamp(h, 0.0, 1.0);
  vec3 col = mix(uHorizon, uZenith, pow(up, 0.5));
  // Below the horizon fade into ground haze.
  col = mix(col, uGround, smoothstep(0.0, -0.12, h));
  // Bright haze band hugging the horizon.
  col += uHorizon * 0.18 * exp(-abs(h) * 14.0);

  float sd = dot(d, uSunDir);
  float s = max(sd, 0.0);
  col += uGlow * (pow(s, 6.0) * 0.45 + pow(s, 48.0) * 0.9) * uSunVis;
  // Sun disk, HDR so it blooms.
  float disk = smoothstep(0.99955, 0.99975, sd);
  col += uSunColor * disk * 40.0 * uSunVis;

  // Moon
  float md = dot(d, uMoonDir);
  col += vec3(0.75, 0.82, 1.0) * smoothstep(0.99965, 0.9998, md) * 3.0 * uStars;
  col += vec3(0.12, 0.16, 0.26) * pow(max(md, 0.0), 24.0) * uStars;

  // Stars
  if (uStars > 0.01 && h > 0.0) {
    vec3 p = d * 220.0;
    vec3 cell = floor(p);
    float r = hash13(cell);
    if (r > 0.985) {
      vec3 c = cell + 0.5 + (vec3(hash13(cell + 1.7), hash13(cell + 4.1), hash13(cell + 8.3)) - 0.5) * 0.7;
      float dist = length(p - c);
      float tw = 0.65 + 0.35 * sin(uTime * (1.0 + r * 3.0) + r * 40.0);
      float b = smoothstep(0.16, 0.0, dist) * tw * (r - 0.985) * 66.0;
      col += vec3(0.85, 0.9, 1.0) * b * uStars * smoothstep(0.0, 0.2, h);
    }
    // Faint galactic band
    float band = exp(-pow(dot(d, normalize(vec3(0.3, 0.5, -0.8))), 2.0) * 18.0);
    col += vec3(0.05, 0.06, 0.09) * band * fbm(d.xz * 8.0) * uStars;
  }

  // High thin clouds
  if (h > 0.0 && uCloud > 0.0) {
    vec2 uv = d.xz / (h + 0.12) * 0.9 + vec2(uTime * 0.004, uTime * 0.0015);
    float c = fbm(uv * 1.3);
    c = smoothstep(0.52, 0.85, c) * uCloud * smoothstep(0.0, 0.25, h);
    vec3 cloudCol = mix(uHorizon * 1.05, uGlow * 1.2 + uHorizon * 0.4, pow(s, 3.0));
    col = mix(col, cloudCol, c * 0.55);
  }

  gl_FragColor = vec4(col, 1.0);
}`;

interface Key {
  e: number;
  zenith: string;
  horizon: string;
  ground: string;
  glow: string;
  sun: string;
  light: string;
  lightI: number;
  hemiSky: string;
  hemiGround: string;
  hemiI: number;
  envI: number;
  fog: string;
  emissive: number;
}

// Palette keyed by sun elevation in degrees.
const KEYS: Key[] = [
  { e: -20, zenith: '#02040a', horizon: '#0a1222', ground: '#06070a', glow: '#000000', sun: '#000000', light: '#8aa2d8', lightI: 0.0, hemiSky: '#2a3a5c', hemiGround: '#0b0b0e', hemiI: 0.35, envI: 0.22, fog: '#0b111b', emissive: 1 },
  { e: -6, zenith: '#0a1430', horizon: '#3b2f45', ground: '#121115', glow: '#5a2e28', sun: '#ff6a30', light: '#8aa2d8', lightI: 0.0, hemiSky: '#3d4766', hemiGround: '#141215', hemiI: 0.45, envI: 0.3, fog: '#231e2a', emissive: 0.85 },
  { e: 0, zenith: '#24355e', horizon: '#e08250', ground: '#2a201e', glow: '#ff7a38', sun: '#ff8a44', light: '#ff8a50', lightI: 0.9, hemiSky: '#7d7b98', hemiGround: '#3a2a22', hemiI: 0.55, envI: 0.55, fog: '#a8735a', emissive: 0.55 },
  { e: 7, zenith: '#33549a', horizon: '#f2ad78', ground: '#4a3426', glow: '#ffa060', sun: '#ffb070', light: '#ffb57a', lightI: 2.6, hemiSky: '#9cb2d6', hemiGround: '#5a4030', hemiI: 0.6, envI: 0.8, fog: '#c99a78', emissive: 0.2 },
  { e: 20, zenith: '#3a68b0', horizon: '#dcc4a6', ground: '#6a5040', glow: '#ffd2a0', sun: '#ffe0b8', light: '#ffe2c0', lightI: 3.4, hemiSky: '#a8c4e8', hemiGround: '#6e5440', hemiI: 0.65, envI: 0.95, fog: '#cfb9a0', emissive: 0.0 },
  { e: 55, zenith: '#2f62ad', horizon: '#c9d3dc', ground: '#7a6250', glow: '#fff0d8', sun: '#fff4e4', light: '#fff4e6', lightI: 3.8, hemiSky: '#b4cdea', hemiGround: '#7a6048', hemiI: 0.7, envI: 1.0, fog: '#c8c8c4', emissive: 0.0 },
];

const tmpA = new THREE.Color();
const tmpB = new THREE.Color();
function lerpHex(a: string, b: string, t: number, out: THREE.Color) {
  tmpA.set(a);
  tmpB.set(b);
  return out.copy(tmpA).lerp(tmpB, t);
}

export type TimeMode = 'cycle' | 'golden' | 'noon' | 'night';

export class Environment {
  readonly sky: THREE.Mesh;
  readonly sun: THREE.DirectionalLight;
  readonly hemi: THREE.HemisphereLight;
  readonly fog: THREE.FogExp2;
  private skyMat: THREE.ShaderMaterial;
  private envScene = new THREE.Scene();
  private envSky: THREE.Mesh;
  private pmrem: THREE.PMREMGenerator;
  private envRT: THREE.WebGLRenderTarget | null = null;
  private lastEnvSun = new THREE.Vector3(0, -1, 0);
  private lastEnvTime = -100;

  /** 0..1 position in the day cycle. */
  dayTime = 0.06;
  /** Seconds per full cycle. */
  cycleLength = 20 * 60;
  mode: TimeMode = 'cycle';
  readonly sunDir = new THREE.Vector3();
  /** 0 at day, 1 at night: drives emissive windows and lamps. */
  night = 0;
  /** Sun elevation in degrees. */
  elevation = 10;
  readonly fogColor = new THREE.Color();
  /** Set when the shadow frustum moved since the last shadow map render. */
  shadowMoved = true;
  private shadowFx = NaN;
  private shadowFz = NaN;
  private shadowExt = NaN;

  constructor(renderer: THREE.WebGLRenderer, private scene: THREE.Scene) {
    this.skyMat = new THREE.ShaderMaterial({
      vertexShader: skyVert,
      fragmentShader: skyFrag,
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: true,
      uniforms: {
        uSunDir: { value: new THREE.Vector3(0, 1, 0) },
        uMoonDir: { value: new THREE.Vector3(0, 1, 0) },
        uZenith: { value: new THREE.Color() },
        uHorizon: { value: new THREE.Color() },
        uGround: { value: new THREE.Color() },
        uGlow: { value: new THREE.Color() },
        uSunColor: { value: new THREE.Color() },
        uStars: { value: 0 },
        uTime: { value: 0 },
        uCloud: { value: 1 },
        uSunVis: { value: 1 },
      },
    });
    const geo = new THREE.SphereGeometry(1, 48, 24);
    this.sky = new THREE.Mesh(geo, this.skyMat);
    this.sky.scale.setScalar(4000);
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -1000;
    scene.add(this.sky);

    this.envSky = new THREE.Mesh(geo, this.skyMat);
    this.envSky.scale.setScalar(100);
    this.envScene.add(this.envSky);
    this.pmrem = new THREE.PMREMGenerator(renderer);

    this.sun = new THREE.DirectionalLight(0xffffff, 3);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.04;
    this.sun.shadow.radius = 2.5;
    const sc = this.sun.shadow.camera;
    sc.near = 1;
    sc.far = 400;
    scene.add(this.sun, this.sun.target);

    this.hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 0.6);
    scene.add(this.hemi);

    this.fog = new THREE.FogExp2(0xc0a080, 0.0006);
    scene.fog = this.fog;
  }

  setShadowMapSize(size: number) {
    if (this.sun.shadow.mapSize.x === size) return;
    this.sun.shadow.mapSize.set(size, size);
    this.sun.shadow.map?.dispose();
    this.sun.shadow.map = null as unknown as THREE.WebGLRenderTarget;
  }

  /** Map cycle time to sun angle; nights take a quarter of the cycle. */
  private sunAngle(t: number): number {
    const tt = ((t % 1) + 1) % 1;
    if (tt < 0.75) return (tt / 0.75) * Math.PI;
    return Math.PI + ((tt - 0.75) / 0.25) * Math.PI;
  }

  update(dt: number, time: number, focus: THREE.Vector3, shadowExtent: number) {
    if (this.mode === 'cycle') this.dayTime = (this.dayTime + dt / this.cycleLength) % 1;
    else if (this.mode === 'golden') this.dayTime = 0.065;
    else if (this.mode === 'noon') this.dayTime = 0.375;
    else this.dayTime = 0.875;

    const phi = this.sunAngle(this.dayTime);
    const tilt = THREE.MathUtils.degToRad(58);
    this.sunDir.set(Math.cos(phi), Math.sin(phi) * Math.sin(tilt), Math.sin(phi) * Math.cos(tilt) * 0.85 + 0.25).normalize();
    const elev = THREE.MathUtils.radToDeg(Math.asin(this.sunDir.y));
    this.elevation = elev;

    // Palette interpolation.
    let i = 0;
    while (i < KEYS.length - 2 && elev > KEYS[i + 1].e) i++;
    const a = KEYS[i];
    const b = KEYS[i + 1];
    const t = THREE.MathUtils.clamp((elev - a.e) / (b.e - a.e), 0, 1);
    const u = this.skyMat.uniforms;
    lerpHex(a.zenith, b.zenith, t, u.uZenith.value);
    lerpHex(a.horizon, b.horizon, t, u.uHorizon.value);
    lerpHex(a.ground, b.ground, t, u.uGround.value);
    lerpHex(a.glow, b.glow, t, u.uGlow.value);
    lerpHex(a.sun, b.sun, t, u.uSunColor.value);
    u.uSunDir.value.copy(this.sunDir);
    const moonDir = new THREE.Vector3(-this.sunDir.x, Math.max(0.25, -this.sunDir.y), -this.sunDir.z).normalize();
    u.uMoonDir.value.copy(moonDir);
    const night = THREE.MathUtils.clamp((-elev - 2) / 10, 0, 1);
    this.night = THREE.MathUtils.lerp(a.emissive, b.emissive, t);
    u.uStars.value = night;
    u.uTime.value = time;
    u.uSunVis.value = THREE.MathUtils.clamp((elev + 3) / 4, 0, 1);

    // Sun by day, moon by night: fade through zero around the horizon to hide the switch.
    const sunI = THREE.MathUtils.lerp(a.lightI, b.lightI, t);
    const lightDir = elev > -3 ? this.sunDir : moonDir;
    if (elev > -3) {
      lerpHex(a.light, b.light, t, this.sun.color);
      this.sun.intensity = sunI * THREE.MathUtils.clamp((elev + 3) / 5, 0, 1);
    } else {
      this.sun.color.set('#9fb4e8');
      this.sun.intensity = 0.55 * night;
    }
    lerpHex(a.hemiSky, b.hemiSky, t, this.hemi.color);
    lerpHex(a.hemiGround, b.hemiGround, t, this.hemi.groundColor);
    this.hemi.intensity = THREE.MathUtils.lerp(a.hemiI, b.hemiI, t);
    lerpHex(a.fog, b.fog, t, this.fogColor);
    this.fog.color.copy(this.fogColor);
    this.scene.environmentIntensity = THREE.MathUtils.lerp(a.envI, b.envI, t);

    // Shadow camera follows the focus point, snapped to texels to avoid shimmer.
    const ext = shadowExtent;
    const sc = this.sun.shadow.camera;
    sc.left = -ext;
    sc.right = ext;
    sc.top = ext;
    sc.bottom = -ext;
    sc.updateProjectionMatrix();
    const texel = (2 * ext) / this.sun.shadow.mapSize.x;
    const fx = Math.round(focus.x / texel) * texel;
    const fz = Math.round(focus.z / texel) * texel;
    // A moved or resized shadow frustum must be redrawn this frame, otherwise
    // the old map would be sampled with the new matrix.
    if (fx !== this.shadowFx || fz !== this.shadowFz || ext !== this.shadowExt) {
      this.shadowFx = fx;
      this.shadowFz = fz;
      this.shadowExt = ext;
      this.shadowMoved = true;
    }
    const ldir = lightDir.clone();
    if (ldir.y < 0.12) ldir.y = 0.12;
    ldir.normalize();
    this.sun.target.position.set(fx, 0, fz);
    this.sun.position.set(fx + ldir.x * 200, ldir.y * 200, fz + ldir.z * 200);
    this.sun.target.updateMatrixWorld();

    // Refresh the environment map when the sky changed enough.
    if (this.sunDir.angleTo(this.lastEnvSun) > 0.01 || time - this.lastEnvTime > 20) this.refreshEnv(time);
  }

  refreshEnv(time: number) {
    this.lastEnvSun.copy(this.sunDir);
    this.lastEnvTime = time;
    const clouds = this.skyMat.uniforms.uCloud.value;
    this.skyMat.uniforms.uCloud.value = 0;
    const rt = this.pmrem.fromScene(this.envScene, 0, 0.1, 1000, { size: 128 });
    this.skyMat.uniforms.uCloud.value = clouds;
    this.envRT?.dispose();
    this.envRT = rt;
    this.scene.environment = rt.texture;
  }

  followCamera(camera: THREE.Camera) {
    this.sky.position.copy(camera.position);
  }
}
