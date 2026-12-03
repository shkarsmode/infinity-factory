import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { BUILDINGS } from '../game/content/buildings';
import { ITEMS } from '../game/content/items';
import { getMaterials } from './materials';
import { getEngineModel, getModel, type ModelKey } from './models/index';
import { itemGeometry } from './models/items';
import type { ModelDef } from './models/types';

// ---------------------------------------------------------------------------
// Renders every building and item once into small transparent PNG icons for
// the interface, using the game's own models and materials.
// ---------------------------------------------------------------------------

const SIZE = 112;

function aces(x: number) {
  const a = 2.51;
  const b = 0.03;
  const c = 2.43;
  const d = 0.59;
  const e = 0.14;
  return Math.min(1, Math.max(0, (x * (a * x + b)) / (x * (c * x + d) + e)));
}
function srgb(x: number) {
  return x <= 0.0031308 ? 12.92 * x : 1.055 * Math.pow(x, 1 / 2.4) - 0.055;
}

export class IconFactory {
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(26, 1, 0.1, 200);
  private rt: THREE.WebGLRenderTarget;
  private canvas = document.createElement('canvas');
  private ctx: CanvasRenderingContext2D;
  private pixels = new Float32Array(SIZE * SIZE * 4);
  private holder = new THREE.Group();

  constructor(private renderer: THREE.WebGLRenderer) {
    this.rt = new THREE.WebGLRenderTarget(SIZE, SIZE, { type: THREE.FloatType, samples: 4 });
    this.canvas.width = this.canvas.height = SIZE;
    this.ctx = this.canvas.getContext('2d')!;
    const pmrem = new THREE.PMREMGenerator(renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.55;
    const key = new THREE.DirectionalLight('#ffe2bf', 3.2);
    key.position.set(-4, 8, 6);
    const rim = new THREE.DirectionalLight('#9fc8ff', 2.0);
    rim.position.set(6, 4, -6);
    this.scene.add(key, rim, new THREE.HemisphereLight('#b9cbe6', '#4a3a2c', 0.8), this.holder);
  }

  private shoot(obj: THREE.Object3D, pitch = 0.62, yaw = 0.78, pad = 1.06): string {
    this.holder.clear();
    this.holder.add(obj);
    const box = new THREE.Box3().setFromObject(obj);
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    const dist = (sphere.radius * pad) / Math.sin(THREE.MathUtils.degToRad(this.camera.fov / 2));
    const dir = new THREE.Vector3(Math.cos(pitch) * Math.sin(yaw), Math.sin(pitch), Math.cos(pitch) * Math.cos(yaw));
    this.camera.position.copy(sphere.center).addScaledVector(dir, dist);
    this.camera.near = dist * 0.1;
    this.camera.far = dist * 4;
    this.camera.lookAt(sphere.center);
    this.camera.updateProjectionMatrix();

    const r = this.renderer;
    const prevTarget = r.getRenderTarget();
    const prevClear = r.getClearColor(new THREE.Color());
    const prevAlpha = r.getClearAlpha();
    r.setRenderTarget(this.rt);
    r.setClearColor(0x000000, 0);
    r.clear();
    r.render(this.scene, this.camera);
    r.readRenderTargetPixels(this.rt, 0, 0, SIZE, SIZE, this.pixels);
    r.setRenderTarget(prevTarget);
    r.setClearColor(prevClear, prevAlpha);

    const img = this.ctx.createImageData(SIZE, SIZE);
    const px = this.pixels;
    for (let y = 0; y < SIZE; y++)
      for (let x = 0; x < SIZE; x++) {
        const si = ((SIZE - 1 - y) * SIZE + x) * 4;
        const di = (y * SIZE + x) * 4;
        const a = Math.min(1, px[si + 3]);
        const inv = a > 0.0001 ? 1 / a : 0;
        img.data[di] = srgb(aces(px[si] * inv * 1.1)) * 255;
        img.data[di + 1] = srgb(aces(px[si + 1] * inv * 1.1)) * 255;
        img.data[di + 2] = srgb(aces(px[si + 2] * inv * 1.1)) * 255;
        img.data[di + 3] = a * 255;
      }
    this.ctx.putImageData(img, 0, 0);
    return this.canvas.toDataURL('image/png');
  }

  private modelObject(model: ModelDef): THREE.Object3D {
    const mats = getMaterials() as Record<string, THREE.Material>;
    const g = new THREE.Group();
    for (const [k, geo] of model.static) g.add(new THREE.Mesh(geo, mats[k]));
    for (const p of model.parts) for (const [k, geo] of p.geoms) g.add(new THREE.Mesh(geo, mats[k]));
    return g;
  }

  /** Render all icons, one per animation frame so the game keeps running meanwhile. */
  async renderAll(onProgress: (f: number) => void): Promise<Record<string, string>> {
    const out: Record<string, string> = {};
    const jobs: (() => void)[] = [];
    for (const def of BUILDINGS) {
      if (def.key === 'belt' || def.key === 'engine') continue;
      jobs.push(() => {
        out[def.key] = this.shoot(this.modelObject(getModel(def.key as ModelKey)));
      });
    }
    jobs.push(() => {
      out.belt = this.shoot(this.beltObject(), 0.75, 0.6, 1.0);
    });
    jobs.push(() => {
      // the Engine as it will stand when complete
      const em = getEngineModel();
      const g = new THREE.Group();
      g.add(this.modelObject(em.base));
      for (const s of em.stages) g.add(this.modelObject(s));
      out.engine = this.shoot(g, 0.42, 0.78, 1.0);
    });
    const metal = new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.85, roughness: 0.35 });
    const matte = new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0, roughness: 0.7 });
    const glow = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });
    for (const it of ITEMS) {
      jobs.push(() => {
        const g = itemGeometry(it.key);
        const grp = new THREE.Group();
        if (g.metal) grp.add(new THREE.Mesh(g.metal, metal));
        if (g.matte) grp.add(new THREE.Mesh(g.matte, matte));
        if (g.glow) grp.add(new THREE.Mesh(g.glow, glow));
        out['item:' + it.key] = this.shoot(grp, 0.85, 0.7, 1.0);
      });
    }
    for (let i = 0; i < jobs.length; i++) {
      jobs[i]();
      onProgress((i + 1) / jobs.length);
      await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
    }
    this.holder.clear();
    this.rt.dispose();
    onProgress(1);
    return out;
  }

  private beltObject(): THREE.Object3D {
    const g = new THREE.Group();
    const frame = new THREE.MeshStandardMaterial({ color: '#2b2f35', metalness: 0.8, roughness: 0.4 });
    const rail = new THREE.MeshStandardMaterial({ color: '#d38a1f', metalness: 0.2, roughness: 0.45 });
    const belt = new THREE.MeshStandardMaterial({ color: '#1c1c1e', roughness: 0.8 });
    for (let i = 0; i < 3; i++) {
      const z = (i - 1) * 1;
      const b = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.05, 1), belt);
      b.position.set(0, 0.28, z);
      g.add(b);
      for (const x of [-0.35, 0.35]) {
        const r = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.16, 1), frame);
        r.position.set(x, 0.24, z);
        const t = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.035, 1), rail);
        t.position.set(x, 0.33, z);
        g.add(r, t);
      }
    }
    return g;
  }
}
