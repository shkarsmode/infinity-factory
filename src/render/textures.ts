import * as THREE from 'three';

// Procedural textures generated once at load time.

function hash(x: number, y: number, seed: number): number {
  let h = (x * 374761393 + y * 668265263 + seed * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Tileable value noise sampled on a period. */
function valueNoise(x: number, y: number, period: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const p = (a: number) => ((a % period) + period) % period;
  const a = hash(p(xi), p(yi), seed);
  const b = hash(p(xi + 1), p(yi), seed);
  const c = hash(p(xi), p(yi + 1), seed);
  const d = hash(p(xi + 1), p(yi + 1), seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

export function fbmTile(x: number, y: number, size: number, baseFreq: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let f = baseFreq;
  for (let o = 0; o < octaves; o++) {
    sum += amp * valueNoise((x / size) * f, (y / size) * f, f, seed + o * 17);
    norm += amp;
    amp *= 0.5;
    f *= 2;
  }
  return sum / norm;
}

let noiseTex: THREE.DataTexture | null = null;

/** RGBA tileable noise: R low freq, G mid, B high, A cellular-ish. */
export function getNoiseTexture(): THREE.DataTexture {
  if (noiseTex) return noiseTex;
  const N = 256;
  const data = new Uint8Array(N * N * 4);
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const i = (y * N + x) * 4;
      data[i] = fbmTile(x, y, N, 4, 5, 1) * 255;
      data[i + 1] = fbmTile(x, y, N, 8, 4, 2) * 255;
      data[i + 2] = fbmTile(x, y, N, 24, 3, 3) * 255;
      data[i + 3] = Math.pow(fbmTile(x, y, N, 6, 4, 4), 2) * 255;
    }
  noiseTex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  noiseTex.wrapS = noiseTex.wrapT = THREE.RepeatWrapping;
  noiseTex.magFilter = THREE.LinearFilter;
  noiseTex.minFilter = THREE.LinearMipmapLinearFilter;
  noiseTex.generateMipmaps = true;
  noiseTex.needsUpdate = true;
  return noiseTex;
}

/** Normal map from a height function on a tile. */
function normalFromHeight(size: number, height: (x: number, y: number) => number, strength: number): THREE.DataTexture {
  const h = new Float32Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) h[y * size + x] = height(x, y);
  const data = new Uint8Array(size * size * 4);
  const at = (x: number, y: number) => h[((y + size) % size) * size + ((x + size) % size)];
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * strength;
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
      const len = Math.hypot(dx, dy, 1);
      const i = (y * size + x) * 4;
      data[i] = ((-dx / len) * 0.5 + 0.5) * 255;
      data[i + 1] = ((dy / len) * 0.5 + 0.5) * 255;
      data[i + 2] = ((1 / len) * 0.5 + 0.5) * 255;
      data[i + 3] = 255;
    }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

let groundNormal: THREE.DataTexture | null = null;
export function getGroundNormal(): THREE.DataTexture {
  if (!groundNormal)
    groundNormal = normalFromHeight(
      256,
      (x, y) => {
        // Wind ripples bent by low-frequency noise, over soft lumps and a little grit.
        const bend = fbmTile(x, y, 256, 4, 3, 13);
        const ripple = Math.sin(((9 * x + 3 * y) / 256) * Math.PI * 2 + bend * 9);
        return 0.9 * fbmTile(x, y, 256, 6, 4, 11) + 0.06 * ripple + 0.1 * fbmTile(x, y, 256, 48, 2, 12);
      },
      4,
    );
  return groundNormal;
}

let panelNormal: THREE.DataTexture | null = null;
/** Industrial panelling: seams on a 1 m grid, rivets and fine noise. 256 px = 1 m. */
export function getPanelNormal(): THREE.DataTexture {
  if (panelNormal) return panelNormal;
  const N = 256;
  panelNormal = normalFromHeight(
    N,
    (x, y) => {
      let hgt = fbmTile(x, y, N, 32, 2, 21) * 0.08;
      const sx = Math.min(x % 128, 128 - (x % 128));
      const sy = Math.min(y % 256, 256 - (y % 256));
      if (sx < 2 || sy < 2) hgt -= 0.6;
      // rivets along seams
      const rx = x % 32;
      const ry = y % 128;
      const near = (a: number, c: number) => Math.abs(a - c) < 3;
      if ((near(sx, 7) && near(ry, 64)) || (near(sy, 7) && near(rx, 16))) hgt += 0.5;
      return hgt;
    },
    3,
  );
  return panelNormal;
}

let grimeTex: THREE.DataTexture | null = null;
/** Grayscale grime/wear mask. */
export function getGrimeTexture(): THREE.DataTexture {
  if (grimeTex) return grimeTex;
  const N = 256;
  const data = new Uint8Array(N * N * 4);
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const i = (y * N + x) * 4;
      const a = fbmTile(x, y, N, 6, 5, 31);
      const b = fbmTile(x, y, N, 40, 3, 32);
      data[i] = a * 255;
      data[i + 1] = b * 255;
      data[i + 2] = Math.pow(fbmTile(x, y * 0.25, N, 12, 3, 33), 3) * 255;
      data[i + 3] = 255;
    }
  grimeTex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  grimeTex.wrapS = grimeTex.wrapT = THREE.RepeatWrapping;
  grimeTex.minFilter = THREE.LinearMipmapLinearFilter;
  grimeTex.magFilter = THREE.LinearFilter;
  grimeTex.generateMipmaps = true;
  grimeTex.needsUpdate = true;
  return grimeTex;
}

function canvasTexture(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void, srgb = true): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d')!;
  draw(g);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

let hazard: THREE.CanvasTexture | null = null;
export function getHazardTexture(): THREE.CanvasTexture {
  if (hazard) return hazard;
  hazard = canvasTexture(128, 128, (g) => {
    g.fillStyle = '#1a1a1a';
    g.fillRect(0, 0, 128, 128);
    g.fillStyle = '#e0a526';
    for (let k = -2; k < 4; k++) {
      g.beginPath();
      g.moveTo(k * 64, 0);
      g.lineTo(k * 64 + 32, 0);
      g.lineTo(k * 64 + 32 + 128, 128);
      g.lineTo(k * 64 + 128, 128);
      g.closePath();
      g.fill();
    }
    // wear
    for (let i = 0; i < 400; i++) {
      g.fillStyle = `rgba(60,50,40,${Math.random() * 0.25})`;
      g.fillRect(Math.random() * 128, Math.random() * 128, 1 + Math.random() * 3, 1 + Math.random() * 2);
    }
  });
  return hazard;
}

let beltTex: { map: THREE.CanvasTexture; normal: THREE.DataTexture } | null = null;
/** Rubber belt with chevron ribs; v runs along the belt (1 tile = 1 repeat). */
export function getBeltTextures() {
  if (beltTex) return beltTex;
  const map = canvasTexture(64, 128, (g) => {
    g.fillStyle = '#1d1d1f';
    g.fillRect(0, 0, 64, 128);
    for (let k = 0; k < 4; k++) {
      const y = k * 32;
      g.strokeStyle = '#2c2c2f';
      g.lineWidth = 5;
      g.beginPath();
      g.moveTo(4, y + 18);
      g.lineTo(32, y + 6);
      g.lineTo(60, y + 18);
      g.stroke();
    }
    for (let i = 0; i < 300; i++) {
      g.fillStyle = `rgba(90,80,70,${Math.random() * 0.18})`;
      g.fillRect(Math.random() * 64, Math.random() * 128, 1, 1);
    }
  });
  const normal = normalFromHeight(
    64,
    (x, y) => {
      const yy = (y * 2) % 32;
      const ch = Math.abs(x - 32) * (12 / 28);
      const d = Math.abs(yy - (18 - ch));
      return d < 3 ? 0.8 : 0;
    },
    2,
  );
  beltTex = { map, normal };
  return beltTex;
}

let smokeTex: THREE.CanvasTexture | null = null;
export function getSmokeTexture(): THREE.CanvasTexture {
  if (smokeTex) return smokeTex;
  smokeTex = canvasTexture(
    128,
    128,
    (g) => {
      const img = g.createImageData(128, 128);
      for (let y = 0; y < 128; y++)
        for (let x = 0; x < 128; x++) {
          const dx = (x - 64) / 64;
          const dy = (y - 64) / 64;
          const r = Math.sqrt(dx * dx + dy * dy);
          const n = fbmTile(x, y, 128, 4, 4, 77);
          const a = Math.max(0, 1 - r) ** 1.6 * (0.55 + 0.9 * n);
          const i = (y * 128 + x) * 4;
          img.data[i] = img.data[i + 1] = img.data[i + 2] = 255;
          img.data[i + 3] = Math.min(255, a * 255);
        }
      g.putImageData(img, 0, 0);
    },
    false,
  );
  smokeTex.wrapS = smokeTex.wrapT = THREE.ClampToEdgeWrapping;
  return smokeTex;
}

let glowTex: THREE.CanvasTexture | null = null;
export function getGlowTexture(): THREE.CanvasTexture {
  if (glowTex) return glowTex;
  glowTex = canvasTexture(
    64,
    64,
    (g) => {
      const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
      grad.addColorStop(0, 'rgba(255,255,255,1)');
      grad.addColorStop(0.25, 'rgba(255,255,255,0.55)');
      grad.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = grad;
      g.fillRect(0, 0, 64, 64);
    },
    false,
  );
  glowTex.wrapS = glowTex.wrapT = THREE.ClampToEdgeWrapping;
  return glowTex;
}
