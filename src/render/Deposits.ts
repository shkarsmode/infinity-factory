import * as THREE from 'three';
import { ITEMS, I } from '../game/content/items';
import type { Sim } from '../game/sim/Sim';
import { MAP, type WorldMap } from '../game/sim/world';
import { depositGeometry } from './models/items';

// ---------------------------------------------------------------------------
// Rocks, crystals and oil seeps scattered on ore tiles so deposits read as
// physical places. Chunks under buildings are hidden.
// ---------------------------------------------------------------------------

type Kind = 'rock' | 'crystal' | 'puddle';

interface Deco {
  tile: number;
  kind: Kind;
  variant: number;
  m: THREE.Matrix4;
  c: THREE.Color;
}

function hash(n: number) {
  n = Math.imul(n ^ (n >>> 16), 0x45d9f3b);
  n = Math.imul(n ^ (n >>> 16), 0x45d9f3b);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

export class Deposits {
  readonly group = new THREE.Group();
  private decos: Deco[] = [];
  private meshes = new Map<string, THREE.InstancedMesh>();
  private revision = -1;

  constructor(world: WorldMap) {
    const rockMat = new THREE.MeshStandardMaterial({ roughness: 0.82, metalness: 0.08, flatShading: true });
    const crystalMat = new THREE.MeshStandardMaterial({ roughness: 0.12, metalness: 0.05, flatShading: true, envMapIntensity: 1.6 });
    const glowMat = new THREE.MeshStandardMaterial({ roughness: 0.2, metalness: 0, emissive: '#3fe6ff', emissiveIntensity: 1.6, flatShading: true });
    const oilMat = new THREE.MeshStandardMaterial({ roughness: 0.04, metalness: 0.35, color: '#050505', envMapIntensity: 2 });

    const counts = new Map<string, number>();
    for (let t = 0; t < MAP * MAP; t++) {
      const ore = world.ore[t];
      if (!ore) continue;
      const item = ore - 1;
      const x = t % MAP;
      const y = Math.floor(t / MAP);
      const purity = world.purity[t];
      const kind: Kind = item === I.crude ? 'puddle' : item === I.quartz || item === I.lumenite ? 'crystal' : 'rock';
      const n = kind === 'puddle' ? (hash(t * 7) < 0.45 ? 1 : 0) : (hash(t * 3) < 0.35 + purity * 0.2 ? 1 : 0) + (hash(t * 5) < 0.18 + purity * 0.12 ? 1 : 0);
      for (let k = 0; k < n; k++) {
        const h1 = hash(t * 31 + k * 977);
        const h2 = hash(t * 17 + k * 131);
        const h3 = hash(t * 13 + k * 71);
        const variant = Math.floor(h3 * 4);
        const s = kind === 'puddle' ? 0.8 + h1 * 0.6 : 0.55 + h1 * 0.6 + purity * 0.15;
        const m = new THREE.Matrix4().compose(
          new THREE.Vector3(x - 63.5 + (h1 - 0.5) * 0.6, 0, y - 63.5 + (h2 - 0.5) * 0.6),
          new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), h2 * Math.PI * 2),
          new THREE.Vector3(s, kind === 'rock' ? s * (0.7 + h3 * 0.6) : s, s),
        );
        const c = new THREE.Color(ITEMS[item].color);
        c.offsetHSL(0, -0.05, (h3 - 0.5) * 0.12);
        if (item === I.iron_ore) c.multiplyScalar(0.75);
        this.decos.push({ tile: t, kind, variant, m, c });
        const key = `${item === I.lumenite ? 'glow' : kind}:${variant}`;
        counts.set(key, (counts.get(key) ?? 0) + 1);
        (this.decos[this.decos.length - 1] as Deco & { key: string }).key = key;
      }
    }
    for (const [key, n] of counts) {
      const [kind, v] = key.split(':');
      const geo = depositGeometry((kind === 'glow' ? 'crystal' : kind) as Kind, Number(v));
      const mat = kind === 'glow' ? glowMat : kind === 'crystal' ? crystalMat : kind === 'puddle' ? oilMat : rockMat;
      const mesh = new THREE.InstancedMesh(geo, mat, n);
      mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3);
      mesh.castShadow = kind !== 'puddle';
      mesh.receiveShadow = true;
      this.meshes.set(key, mesh);
      this.group.add(mesh);
    }
  }

  /** Hide chunks under buildings when the entity set changes. */
  update(sim: Sim) {
    if (sim.revision === this.revision) return;
    this.revision = sim.revision;
    const n = new Map<string, number>();
    for (const d of this.decos as (Deco & { key: string })[]) {
      if (sim.grid[d.tile] !== 0) continue;
      const mesh = this.meshes.get(d.key)!;
      const i = n.get(d.key) ?? 0;
      n.set(d.key, i + 1);
      mesh.setMatrixAt(i, d.m);
      mesh.setColorAt(i, d.c);
    }
    for (const [key, mesh] of this.meshes) {
      mesh.count = n.get(key) ?? 0;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.computeBoundingSphere();
    }
  }
}
