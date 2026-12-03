import * as THREE from 'three';
import type { BuildingKey } from '../game/content/buildings';
import { makeHoloMaterial, mergeModel } from './holo';
import { getModel, type ModelKey } from './models/index';

// ---------------------------------------------------------------------------
// Immediate-mode overlays redrawn every frame: placement ghosts, tile
// highlights, belt arrows, selection brackets and objective markers.
// ---------------------------------------------------------------------------

export type RGB = [number, number, number];

function canvasTex(size: number, draw: (g: CanvasRenderingContext2D, s: number) => void): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d')!;
  draw(g, size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

class FlatPool {
  mesh: THREE.InstancedMesh;
  n = 0;
  private cap: number;
  constructor(
    private geo: THREE.BufferGeometry,
    private mat: THREE.Material,
    private parent: THREE.Object3D,
    cap = 128,
  ) {
    this.cap = cap;
    this.mesh = this.make(cap);
  }
  private make(cap: number) {
    const m = new THREE.InstancedMesh(this.geo, this.mat, cap);
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
    m.frustumCulled = false;
    m.renderOrder = 30;
    this.parent.add(m);
    return m;
  }
  push(m: THREE.Matrix4, c: RGB, k = 1) {
    if (this.n >= this.cap) {
      const old = this.mesh;
      this.cap *= 2;
      this.mesh = this.make(this.cap);
      (this.mesh.instanceMatrix.array as Float32Array).set(old.instanceMatrix.array as Float32Array);
      (this.mesh.instanceColor!.array as Float32Array).set(old.instanceColor!.array as Float32Array);
      this.parent.remove(old);
      old.dispose();
    }
    const i = this.n++;
    this.mesh.setMatrixAt(i, m);
    (this.mesh.instanceColor!.array as Float32Array).set([c[0] * k, c[1] * k, c[2] * k], i * 3);
  }
  flush() {
    this.mesh.count = this.n;
    this.mesh.visible = this.n > 0;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.instanceColor!.needsUpdate = true;
    this.n = 0;
  }
}

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const _e = new THREE.Euler();

export const COLORS: Record<string, RGB> = {
  ok: [0.25, 0.85, 1.0],
  bad: [1.0, 0.28, 0.2],
  warn: [1.0, 0.7, 0.2],
  hover: [0.9, 0.9, 0.9],
  select: [0.35, 0.9, 1.0],
  demolish: [1.0, 0.25, 0.2],
  marker: [1.0, 0.78, 0.3],
  land: [0.4, 1.0, 0.6],
};

export class Overlay {
  readonly group = new THREE.Group();
  private tiles: FlatPool;
  private arrows: FlatPool;
  private corners: FlatPool;
  private rings: FlatPool;
  private ghosts = new Map<string, THREE.Mesh>();
  private holoOk = makeHoloMaterial('#4fd8ff');
  private holoBad = makeHoloMaterial('#ff5a40');
  private activeGhost: THREE.Mesh | null = null;
  private wanted: { key: ModelKey; x: number; z: number; angle: number; ok: boolean } | null = null;
  time = 0;

  constructor() {
    const additive = (map: THREE.Texture) =>
      new THREE.MeshBasicMaterial({
        map,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -4,
      });
    const tileTex = canvasTex(64, (g, s) => {
      g.strokeStyle = 'rgba(255,255,255,1)';
      g.lineWidth = 5;
      g.beginPath();
      g.roundRect(5, 5, s - 10, s - 10, 9);
      g.stroke();
      g.fillStyle = 'rgba(255,255,255,0.22)';
      g.fill();
    });
    const arrowTex = canvasTex(64, (g) => {
      g.fillStyle = 'rgba(255,255,255,1)';
      g.beginPath();
      g.moveTo(32, 8);
      g.lineTo(54, 34);
      g.lineTo(41, 34);
      g.lineTo(41, 56);
      g.lineTo(23, 56);
      g.lineTo(23, 34);
      g.lineTo(10, 34);
      g.closePath();
      g.fill();
    });
    const cornerTex = canvasTex(64, (g) => {
      g.fillStyle = 'rgba(255,255,255,1)';
      g.fillRect(0, 0, 64, 12);
      g.fillRect(0, 0, 12, 64);
    });
    const ringTex = canvasTex(128, (g) => {
      g.strokeStyle = 'rgba(255,255,255,1)';
      g.lineWidth = 7;
      g.beginPath();
      g.arc(64, 64, 56, 0, Math.PI * 2);
      g.stroke();
      g.lineWidth = 3;
      g.setLineDash([10, 8]);
      g.beginPath();
      g.arc(64, 64, 44, 0, Math.PI * 2);
      g.stroke();
    });
    const plane = new THREE.PlaneGeometry(1, 1);
    plane.rotateX(-Math.PI / 2);
    this.tiles = new FlatPool(plane, additive(tileTex), this.group);
    this.arrows = new FlatPool(plane, additive(arrowTex), this.group);
    const cornerGeo = new THREE.PlaneGeometry(1, 1);
    cornerGeo.rotateX(-Math.PI / 2);
    cornerGeo.translate(0.5, 0, 0.5);
    this.corners = new FlatPool(cornerGeo, additive(cornerTex), this.group);
    this.rings = new FlatPool(plane, additive(ringTex), this.group);
  }

  /** Highlight one tile. */
  tile(tx: number, ty: number, c: RGB, k = 1, y = 0.04) {
    _m.makeScale(0.96, 1, 0.96).setPosition(tx - 63.5, y, ty - 63.5);
    this.tiles.push(_m, c, k);
  }

  /** Direction arrow on a tile (0 N, 1 E, 2 S, 3 W). */
  arrow(tx: number, ty: number, dir: number, c: RGB, k = 1, y = 0.42, size = 0.7) {
    _e.set(0, -dir * (Math.PI / 2), 0);
    _q.setFromEuler(_e);
    _p.set(tx - 63.5, y, ty - 63.5);
    _s.set(size, 1, size);
    _m.compose(_p, _q, _s);
    this.arrows.push(_m, c, k);
  }

  /** Animated corner brackets around a tile rectangle. */
  brackets(x: number, y: number, w: number, h: number, c: RGB, k = 1, height = 0.05) {
    const pad = 0.12 + 0.05 * Math.sin(this.time * 5);
    const x0 = x - 64 - pad;
    const z0 = y - 64 - pad;
    const x1 = x + w - 64 + pad;
    const z1 = y + h - 64 + pad;
    const size = Math.min(0.7, 0.25 + 0.12 * Math.min(w, h));
    const corner = (px: number, pz: number, rot: number) => {
      _e.set(0, rot, 0);
      _q.setFromEuler(_e);
      _p.set(px, height, pz);
      _s.set(size, 1, size);
      _m.compose(_p, _q, _s);
      this.corners.push(_m, c, k);
    };
    corner(x0, z0, 0);
    corner(x1, z0, -Math.PI / 2);
    corner(x1, z1, Math.PI);
    corner(x0, z1, Math.PI / 2);
  }

  /** Pulsing objective ring. */
  marker(x: number, z: number, radius: number, c: RGB = COLORS.marker) {
    const s = radius * 2 * (1 + 0.08 * Math.sin(this.time * 4));
    _e.set(0, this.time * 0.6, 0);
    _q.setFromEuler(_e);
    _p.set(x, 0.06, z);
    _s.set(s, 1, s);
    _m.compose(_p, _q, _s);
    this.rings.push(_m, c, 1.2);
  }

  /** Placement ghost for a building (null hides it). */
  ghost(key: BuildingKey | null, x = 0, z = 0, angle = 0, ok = true) {
    this.wanted = key && key !== 'belt' && key !== 'engine' ? { key, x, z, angle, ok } : null;
  }

  private ghostMesh(key: ModelKey): THREE.Mesh {
    let g = this.ghosts.get(key);
    if (!g) {
      g = new THREE.Mesh(mergeModel(getModel(key)), this.holoOk);
      g.renderOrder = 31;
      g.frustumCulled = false;
      this.ghosts.set(key, g);
      this.group.add(g);
    }
    return g;
  }

  flush(time: number) {
    this.time = time;
    this.tiles.flush();
    this.arrows.flush();
    this.corners.flush();
    this.rings.flush();
    for (const mat of [this.holoOk, this.holoBad]) mat.uniforms.uTime.value = time;
    const w = this.wanted;
    const next = w ? this.ghostMesh(w.key) : null;
    if (this.activeGhost && this.activeGhost !== next) this.activeGhost.visible = false;
    this.activeGhost = next;
    if (next && w) {
      next.visible = true;
      next.material = w.ok ? this.holoOk : this.holoBad;
      next.position.set(w.x, 0.02 + 0.05 * Math.sin(time * 3), w.z);
      next.rotation.y = w.angle;
    }
  }
}
