import * as THREE from 'three';
import { COLORS, type RGB } from '../render/Overlay';
import * as ui from '../ui/store';
import { B, BUILDINGS, type BuildingKey, rotatedSize, worldPorts } from './content/buildings';
import { bName, count, itemName, t } from '../i18n';
import type { RecipeDef } from './content/recipes';
import type { Game } from './Game';
import { fmt } from './Game';
import { Belt, type Entity, Machine } from './sim/entities';
import { lPath, type PathTile } from './sim/paths';
import { TUTORIAL } from './sim/tutorial';
import { inMap, SECTOR, SECTORS } from './sim/world';

type Drag =
  | { kind: 'belt'; sx: number; sy: number; horizontal: boolean | null }
  | { kind: 'demolish'; sx: number; sy: number }
  | { kind: 'pending'; x: number; y: number; ground: THREE.Vector3 | null }
  | { kind: 'pan'; ground: THREE.Vector3 }
  | { kind: 'orbit'; x: number; y: number; moved: boolean }
  | { kind: 'mpan'; x: number; y: number };

const HOTKEYS: Record<string, BuildingKey> = {};
for (const d of BUILDINGS) if (d.hotkey) HOTKEYS[d.hotkey] = d.key;

const _g = new THREE.Vector3();

export class Input {
  private mouse = { x: 0, y: 0, ndcX: 0, ndcY: 0, inside: false };
  private keys = new Set<string>();
  /** performance.now() of the last camera move by the player; the bot leaves the camera alone for a while after it. */
  camTouched = -1e9;
  private drag: Drag | null = null;
  /** Hovered tile and continuous ground point. */
  tx = -1;
  ty = -1;
  ground = new THREE.Vector3();
  hoverEntity: Entity | null = null;
  /** Recipe carried by the pipette for the next machine placed. */
  private carryRecipe: RecipeDef | null = null;
  private landHover = -1;

  constructor(private game: Game) {
    const c = game.canvas;
    c.addEventListener('pointerdown', this.onDown);
    addEventListener('pointermove', this.onMove);
    addEventListener('pointerup', this.onUp);
    c.addEventListener('pointerenter', () => (this.mouse.inside = true));
    c.addEventListener('pointerleave', () => (this.mouse.inside = false));
    c.addEventListener('wheel', this.onWheel, { passive: false });
    c.addEventListener('contextmenu', (e) => e.preventDefault());
    addEventListener('keydown', this.onKey);
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => this.keys.clear());
  }

  private get sim() {
    return this.game.sim;
  }

  // -------------------------------------------------------------------------
  // Picking
  // -------------------------------------------------------------------------

  private pick() {
    const rig = this.game.rig;
    const hit = rig.groundPoint(this.mouse.ndcX, this.mouse.ndcY, this.ground);
    if (!hit) {
      this.tx = this.ty = -1;
      this.hoverEntity = null;
      return;
    }
    this.tx = Math.floor(this.ground.x + 64);
    this.ty = Math.floor(this.ground.z + 64);
    // march down the ray to find tall buildings in front of the ground tile
    const ray = rig.ray(this.mouse.ndcX, this.mouse.ndcY);
    const top = 14;
    const t0 = (top - ray.origin.y) / ray.direction.y;
    const t1 = -ray.origin.y / ray.direction.y;
    let found: Entity | null = null;
    const steps = 90;
    for (let i = 0; i <= steps; i++) {
      const t = t0 + ((t1 - t0) * i) / steps;
      const x = ray.origin.x + ray.direction.x * t;
      const y = ray.origin.y + ray.direction.y * t;
      const z = ray.origin.z + ray.direction.z * t;
      const tx = Math.floor(x + 64);
      const ty = Math.floor(z + 64);
      if (!inMap(tx, ty)) continue;
      const e = this.sim.entityAt(tx, ty);
      if (!e) continue;
      const h = e.def.key === 'engine' ? 3 + this.game.engine.height * 0.7 : e.def.height;
      if (y <= h) {
        found = e;
        break;
      }
    }
    this.hoverEntity = found;
  }

  // -------------------------------------------------------------------------
  // Mouse
  // -------------------------------------------------------------------------

  private setMouse(e: PointerEvent | WheelEvent) {
    const r = this.game.canvas.getBoundingClientRect();
    this.mouse.x = e.clientX;
    this.mouse.y = e.clientY;
    this.mouse.ndcX = ((e.clientX - r.left) / r.width) * 2 - 1;
    this.mouse.ndcY = -((e.clientY - r.top) / r.height) * 2 + 1;
  }

  private onDown = (e: PointerEvent) => {
    if (!this.game.inGame) return;
    this.setMouse(e);
    this.pick();
    this.game.canvas.setPointerCapture?.(e.pointerId);
    const tool = ui.tool.value;
    if (e.button === 2) {
      this.drag = { kind: 'orbit', x: e.clientX, y: e.clientY, moved: false };
      return;
    }
    if (e.button === 1) {
      e.preventDefault();
      this.drag = { kind: 'mpan', x: e.clientX, y: e.clientY };
      return;
    }
    if (e.button !== 0) return;
    if (tool.kind === 'build' && tool.key === 'belt') {
      if (this.tx >= 0) this.drag = { kind: 'belt', sx: this.tx, sy: this.ty, horizontal: null };
    } else if (tool.kind === 'build') {
      this.placeBuilding(tool.key);
    } else if (tool.kind === 'demolish') {
      if (this.tx >= 0) this.drag = { kind: 'demolish', sx: this.tx, sy: this.ty };
    } else if (tool.kind === 'land') {
      this.buyLand();
    } else {
      this.drag = { kind: 'pending', x: e.clientX, y: e.clientY, ground: this.tx >= 0 ? this.ground.clone() : null };
    }
  };

  private onMove = (e: PointerEvent) => {
    this.setMouse(e);
    const d = this.drag;
    if (!d) return;
    const rig = this.game.rig;
    if (d.kind === 'orbit') {
      const dx = e.clientX - d.x;
      const dy = e.clientY - d.y;
      if (Math.abs(dx) + Math.abs(dy) > 2) d.moved = true;
      const inv = ui.settings.value.invertOrbit ? -1 : 1;
      rig.orbit(-dx * 0.006 * inv, dy * 0.004 * inv);
      this.camTouched = performance.now();
      d.x = e.clientX;
      d.y = e.clientY;
    } else if (d.kind === 'mpan') {
      const k = rig.distance * 0.0016;
      rig.pan((-(e.clientX - d.x) * k) / 1.0, (-(e.clientY - d.y) * k) / 1.0);
      this.camTouched = performance.now();
      d.x = e.clientX;
      d.y = e.clientY;
    } else if (d.kind === 'pending') {
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 6 && d.ground) this.drag = { kind: 'pan', ground: d.ground };
    } else if (d.kind === 'pan') {
      const now = rig.groundPoint(this.mouse.ndcX, this.mouse.ndcY, _g);
      if (now) rig.panWorld(d.ground.x - now.x, d.ground.z - now.z);
      this.camTouched = performance.now();
    }
  };

  private onUp = (e: PointerEvent) => {
    const d = this.drag;
    this.drag = null;
    if (!d || !this.game.inGame) return;
    this.setMouse(e);
    if (d.kind === 'orbit' && !d.moved) this.cancel();
    else if (d.kind === 'belt') this.finishBelt(d);
    else if (d.kind === 'demolish') this.finishDemolish(d);
    else if (d.kind === 'pending') this.select();
  };

  private onWheel = (e: WheelEvent) => {
    e.preventDefault();
    if (!this.game.inGame) return;
    this.setMouse(e);
    const factor = Math.exp(Math.sign(e.deltaY) * Math.min(1, Math.abs(e.deltaY) / 100) * 0.16);
    const p = this.game.rig.groundPoint(this.mouse.ndcX, this.mouse.ndcY, _g);
    this.game.rig.zoom(factor, p ?? undefined);
    this.camTouched = performance.now();
  };

  // -------------------------------------------------------------------------
  // Keyboard
  // -------------------------------------------------------------------------

  private onKey = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
    this.keys.add(e.code);
    if (!this.game.inGame || e.repeat) {
      if (e.code === 'KeyR' && e.repeat) return;
      if (!this.game.inGame) return;
    }
    const k = e.key.toLowerCase();
    const sim = this.sim;
    if (HOTKEYS[e.key] && !e.ctrlKey && !e.metaKey) {
      const key = HOTKEYS[e.key];
      if (sim.isUnlocked(B[key])) this.pickTool(key);
      else this.game.play('ui_error');
      return;
    }
    switch (k) {
      case 'escape':
        if (ui.panel.value !== 'none') ui.panel.value = 'none';
        else this.cancel();
        break;
      case 'r': {
        const tool = ui.tool.value;
        if (tool.kind === 'build') {
          ui.rotation.value = (ui.rotation.value + (e.shiftKey ? 3 : 1)) & 3;
          this.game.play('rotate');
        } else {
          const target = ui.selected.value ? sim.entities.get(ui.selected.value) : this.hoverEntity;
          if (target && target.def.buildable) sim.rotate(target.id);
        }
        break;
      }
      case 'x':
        this.toggle({ kind: 'demolish' });
        break;
      case 'delete':
      case 'backspace': {
        const id = ui.selected.value;
        if (id && sim.remove(id)) ui.selected.value = 0;
        break;
      }
      case 'c':
        this.pipette();
        break;
      case 'l':
        this.toggle({ kind: 'land' });
        break;
      case 't':
        this.togglePanel('research');
        break;
      case 'm':
        this.togglePanel('market');
        break;
      case 'k':
        this.togglePanel('contracts');
        break;
      case 'g':
        this.togglePanel('stats');
        break;
      case 'h':
      case 'f1':
        e.preventDefault();
        this.togglePanel('help');
        break;
      case 'f':
        this.game.focusEngine();
        break;
      case 'b':
        this.game.toggleBot();
        break;
      case ' ':
        e.preventDefault();
        ui.paused.value = !ui.paused.value;
        break;
      case '[':
        ui.speed.value = Math.max(1, ui.speed.value - 1);
        break;
      case ']':
        ui.speed.value = Math.min(3, ui.speed.value + 1);
        break;
      default:
        break;
    }
  };

  private togglePanel(p: ui.Panel) {
    ui.panel.value = ui.panel.value === p ? 'none' : p;
    this.game.play(ui.panel.value === 'none' ? 'ui_close' : 'ui_open');
  }

  toggle(t: ui.Tool) {
    const cur = ui.tool.value;
    if (cur.kind === t.kind) this.cancel();
    else {
      ui.setTool(t);
      ui.selected.value = 0;
      this.game.play('ui_click');
    }
    this.refreshLand();
  }

  pickTool(key: BuildingKey) {
    const cur = ui.tool.value;
    if (cur.kind === 'build' && cur.key === key) {
      this.cancel();
      return;
    }
    this.carryRecipe = null;
    ui.setTool({ kind: 'build', key });
    ui.selected.value = 0;
    this.game.play('ui_click');
    this.refreshLand();
  }

  cancel() {
    if (ui.tool.value.kind !== 'none') {
      ui.setTool({ kind: 'none' });
      this.game.play('ui_close');
    } else if (ui.selected.value) {
      ui.selected.value = 0;
    }
    this.carryRecipe = null;
    this.refreshLand();
  }

  private refreshLand() {
    const land = ui.tool.value.kind === 'land';
    this.game.terrain.uniforms.uLand.value = land ? 1 : 0;
    this.game.terrain.setSectors(this.sim.owned, land ? this.game.buyable() : null, land ? this.landHover : -1);
  }

  // -------------------------------------------------------------------------
  // Actions
  // -------------------------------------------------------------------------

  private anchor(key: BuildingKey): [number, number, number] {
    const def = B[key];
    const rot = ui.rotation.value;
    const [w, h] = rotatedSize(def, rot);
    const x = Math.round(this.ground.x + 64 - w / 2);
    const y = Math.round(this.ground.z + 64 - h / 2);
    return [x, y, rot];
  }

  private placeBuilding(key: BuildingKey) {
    if (this.tx < 0) return;
    const def = B[key];
    const [x, y, rot] = this.anchor(key);
    const check = this.sim.canPlace(def, x, y, rot);
    if (!check.ok) {
      this.game.play('ui_error');
      ui.hint.value = { text: t(check.reason ?? 'Cannot build here'), bad: true };
      return;
    }
    this.sim.place(def, x, y, rot, this.carryRecipe);
  }

  private beltPath(d: { sx: number; sy: number; horizontal: boolean | null }): PathTile[] {
    if (this.tx < 0) return [];
    const ex = this.tx;
    const ey = this.ty;
    if (d.horizontal === null && (ex !== d.sx || ey !== d.sy)) d.horizontal = Math.abs(ex - d.sx) >= Math.abs(ey - d.sy);
    if (ex === d.sx && ey === d.sy) return [{ x: d.sx, y: d.sy, dir: ui.rotation.value }];
    return lPath(d.sx, d.sy, ex, ey, d.horizontal ?? true);
  }

  private finishBelt(d: { sx: number; sy: number; horizontal: boolean | null }) {
    this.pick();
    const path = this.beltPath(d);
    let placed = 0;
    let short = false;
    for (const p of path) {
      if (!this.sim.canPlaceBelt(p.x, p.y).ok) continue;
      const before = this.sim.credits;
      const b = this.sim.placeBelt(p.x, p.y, p.dir);
      if (!b) {
        short = true;
        break;
      }
      if (this.sim.credits < before) placed++;
    }
    if (path.length === 1) ui.rotation.value = path[0].dir;
    if (short) {
      this.game.play('ui_error');
      ui.notify({ kind: 'bad', title: t('Not enough credits'), text: t('Placed {list}.', { list: count(placed, 'conveyor') }) });
    }
  }

  private finishDemolish(d: { sx: number; sy: number }) {
    this.pick();
    const ids = new Set<number>();
    if (this.tx === d.sx && this.ty === d.sy) {
      const e = this.hoverEntity ?? this.sim.entityAt(d.sx, d.sy);
      if (e) ids.add(e.id);
    } else {
      const [x0, x1] = [Math.min(d.sx, this.tx), Math.max(d.sx, this.tx)];
      const [y0, y1] = [Math.min(d.sy, this.ty), Math.max(d.sy, this.ty)];
      for (let y = y0; y <= y1; y++)
        for (let x = x0; x <= x1; x++) {
          const e = this.sim.entityAt(x, y);
          if (e) ids.add(e.id);
        }
    }
    let n = 0;
    for (const id of ids) if (this.sim.remove(id)) n++;
    if (n > 3) ui.notify({ kind: 'info', title: t('Demolished {list}', { list: count(n, 'structure') }), text: t('Full refund.') });
  }

  private select() {
    const e = this.hoverEntity;
    ui.selected.value = e ? e.id : 0;
    if (e) this.game.play('ui_click');
  }

  private pipette() {
    const e = this.hoverEntity ?? (ui.selected.value ? this.sim.entities.get(ui.selected.value) : undefined);
    if (!e || !e.def.buildable) return;
    if (!this.sim.isUnlocked(e.def)) return;
    ui.setTool({ kind: 'build', key: e.def.key });
    ui.rotation.value = e instanceof Belt ? e.dir : e.rot;
    this.carryRecipe = e instanceof Machine ? e.recipe : null;
    ui.selected.value = 0;
    this.game.play('ui_click');
  }

  private buyLand() {
    if (this.tx < 0) return;
    const sx = Math.floor(this.tx / SECTOR);
    const sy = Math.floor(this.ty / SECTOR);
    const sim = this.sim;
    if (sim.owned[sy * SECTORS + sx]) return;
    if (!sim.canBuySector(sx, sy)) {
      this.game.play('ui_error');
      ui.hint.value = { text: t('Must border land you own'), bad: true };
      return;
    }
    if (!sim.buySector(sx, sy)) {
      this.game.play('ui_error');
      ui.hint.value = { text: t('Need ${cost}', { cost: fmt(sim.sectorCost()) }), bad: true };
      return;
    }
    this.refreshLand();
  }

  // -------------------------------------------------------------------------
  // Per-frame: camera keys and overlays
  // -------------------------------------------------------------------------

  update(dt: number) {
    const game = this.game;
    if (!game.inGame) return;
    const rig = game.rig;
    // keyboard pan and orbit
    let px = 0;
    let pz = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) pz -= 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) pz += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) px -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) px += 1;
    if (ui.settings.value.edgePan && this.mouse.inside && !this.drag) {
      const m = 6;
      if (this.mouse.x < m) px -= 1;
      if (this.mouse.x > innerWidth - m) px += 1;
      if (this.mouse.y < m) pz -= 1;
      if (this.mouse.y > innerHeight - m) pz += 1;
    }
    if (px || pz) {
      const fast = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') ? 2.2 : 1;
      rig.pan(px * dt * 0.85 * fast, pz * dt * 0.85 * fast);
      this.camTouched = performance.now();
    }
    if (this.keys.has('KeyQ')) rig.orbit(dt * 1.6, 0);
    if (this.keys.has('KeyE')) rig.orbit(-dt * 1.6, 0);
    if (this.keys.has('KeyQ') || this.keys.has('KeyE')) this.camTouched = performance.now();

    if (!this.mouse.inside && !this.drag) {
      this.hoverEntity = null;
      ui.hovered.value = 0;
      game.overlay.ghost(null);
      if (ui.hint.value) ui.hint.value = null;
      this.drawPersistent();
      return;
    }
    this.pick();
    const tool = ui.tool.value;
    ui.hovered.value = tool.kind === 'none' && this.hoverEntity && this.hoverEntity.def.key !== 'belt' ? this.hoverEntity.id : 0;
    game.overlay.ghost(null);
    if (tool.kind === 'build') this.drawBuild(tool.key);
    else if (tool.kind === 'demolish') this.drawDemolish();
    else if (tool.kind === 'land') this.drawLand();
    else {
      const e = this.hoverEntity;
      if (e && e.id !== ui.selected.value) game.overlay.brackets(e.x, e.y, e.w, e.h, COLORS.hover, 0.6);
      if (ui.hint.value) ui.hint.value = null;
    }
    this.drawPersistent();
  }

  private drawPersistent() {
    const game = this.game;
    const sim = this.sim;
    const sel = ui.selected.value ? sim.entities.get(ui.selected.value) : undefined;
    if (sel) {
      game.overlay.brackets(sel.x, sel.y, sel.w, sel.h, COLORS.select, 1.1);
      for (const p of sel.ports) game.overlay.arrow(p.tx, p.ty, p.dir, COLORS.select, 0.8, 0.06, 0.6);
    }
    const step = TUTORIAL[sim.tutorialStep];
    if (step?.target && ui.tool.value.kind !== 'land') {
      const t = step.target(sim);
      if (t) game.overlay.marker(t.x - 64 + 0.5, t.y - 64 + 0.5, step.key === 'connect' || step.key === 'deliver' || step.key === 'phase1' ? 4.4 : 2.2);
    }
  }

  private drawBuild(key: BuildingKey) {
    const game = this.game;
    const sim = this.sim;
    const ov = game.overlay;
    if (this.tx < 0) return;
    if (key === 'belt') {
      const d = this.drag && this.drag.kind === 'belt' ? this.drag : null;
      const path = d ? this.beltPath(d) : [{ x: this.tx, y: this.ty, dir: ui.rotation.value }];
      let cost = 0;
      let credits = sim.credits;
      for (const p of path) {
        const ok = sim.canPlaceBelt(p.x, p.y).ok;
        const existing = sim.entityAt(p.x, p.y);
        let c: RGB = ok ? COLORS.ok : COLORS.bad;
        if (ok && !(existing instanceof Belt)) {
          if (credits < B.belt.cost) c = COLORS.bad;
          credits -= B.belt.cost;
          cost += B.belt.cost;
        }
        ov.tile(p.x, p.y, c, 0.55);
        ov.arrow(p.x, p.y, p.dir, c, 1.1);
      }
      ui.hint.value = { text: d ? `${count(path.length, 'tile')}  $${fmt(cost)}` : t('Conveyor ${cost}  drag to lay a line, R to rotate', { cost: B.belt.cost }), bad: credits < 0 };
      return;
    }
    const def = B[key];
    const [x, y, rot] = this.anchor(key);
    const [w, h] = rotatedSize(def, rot);
    const check = sim.canPlace(def, x, y, rot);
    const c = check.ok ? COLORS.ok : COLORS.bad;
    for (let ty = y; ty < y + h; ty++)
      for (let tx = x; tx < x + w; tx++) {
        let k = 0.5;
        let col = c;
        const ore = sim.oreAt(tx, ty);
        if ((def.kind === 'extractor' || def.kind === 'pumpjack') && ore >= 0 && sim.canMine(def, ore)) {
          col = COLORS.land;
          k = 0.9;
        }
        if (check.ok && check.replaces && sim.entityAt(tx, ty)?.def.kind === 'belt') {
          col = COLORS.warn;
          k = 0.8;
        }
        ov.tile(tx, ty, col, k);
      }
    for (const p of worldPorts(def, x, y, rot)) ov.arrow(p.tx, p.ty, p.dir, COLORS.warn, 1.2, 0.08, 0.75);
    ov.ghost(key, x + w / 2 - 64, y + h / 2 - 64, -rot * (Math.PI / 2), check.ok);
    let text = `${bName(def)}  $${fmt(def.cost)}`;
    if (check.resource !== undefined && check.resource >= 0)
      text = `${itemName(check.resource)}  ${count(check.tiles ?? 0, 'tile')}  ${t('{v}/min', { v: Math.round(check.rate ?? 0) })}  $${fmt(def.cost)}`;
    if (check.replaces) text += t('  replaces conveyor');
    if (!check.ok) text = t(check.reason ?? 'Cannot build here');
    ui.hint.value = { text, bad: !check.ok };
  }

  private drawDemolish() {
    const ov = this.game.overlay;
    const d = this.drag && this.drag.kind === 'demolish' ? this.drag : null;
    if (d && this.tx >= 0) {
      const [x0, x1] = [Math.min(d.sx, this.tx), Math.max(d.sx, this.tx)];
      const [y0, y1] = [Math.min(d.sy, this.ty), Math.max(d.sy, this.ty)];
      let n = 0;
      for (let y = y0; y <= y1; y++)
        for (let x = x0; x <= x1; x++) {
          const e = this.sim.entityAt(x, y);
          ov.tile(x, y, COLORS.demolish, e && e.def.buildable ? 1 : 0.25);
          if (e && e.def.buildable) n++;
        }
      ui.hint.value = { text: t('Demolish {list} (full refund)', { list: count(n, 'tile') }), bad: true };
      return;
    }
    const e = this.hoverEntity;
    if (e && e.def.buildable) {
      for (let y = e.y; y < e.y + e.h; y++) for (let x = e.x; x < e.x + e.w; x++) ov.tile(x, y, COLORS.demolish, 1);
      ov.brackets(e.x, e.y, e.w, e.h, COLORS.demolish, 1.2);
      ui.hint.value = { text: t('Demolish {name}  +${cost}', { name: bName(e.def), cost: fmt(e.def.cost) }), bad: true };
    } else ui.hint.value = { text: t('Click a structure or drag an area to demolish'), bad: true };
  }

  private drawLand() {
    if (this.tx < 0) return;
    const sim = this.sim;
    const sx = Math.floor(this.tx / SECTOR);
    const sy = Math.floor(this.ty / SECTOR);
    const s = sy * SECTORS + sx;
    if (s !== this.landHover) {
      this.landHover = s;
      this.refreshLand();
    }
    if (sim.owned[s]) ui.hint.value = { text: t('Owned') };
    else if (!sim.canBuySector(sx, sy)) ui.hint.value = { text: t('Must border land you own'), bad: true };
    else {
      const cost = sim.sectorCost();
      ui.hint.value = { text: t('Buy this sector  ${cost}', { cost: fmt(cost) }), bad: sim.credits < cost };
    }
  }

  get pointer() {
    return this.mouse;
  }
}
