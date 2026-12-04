import * as THREE from 'three';
import { del, get, set } from 'idb-keyval';
import { AudioEngine, type MachineMix, type Sfx } from '../audio/AudioEngine';
import { BeltRenderer } from '../render/BeltRenderer';
import { BuildingRenderer, type Slot } from '../render/BuildingRenderer';
import { CameraRig } from '../render/CameraRig';
import { Deposits } from '../render/Deposits';
import { EngineRenderer } from '../render/EngineRenderer';
import { Environment } from '../render/Environment';
import { IconFactory } from '../render/Icons';
import { updateMaterials } from '../render/materials';
import { Overlay } from '../render/Overlay';
import { Particles } from '../render/Particles';
import { QUALITY, Renderer } from '../render/Renderer';
import { Terrain } from '../render/Terrain';
import * as ui from '../ui/store';
import { boonDesc, boonName, itemName, phaseName, phaseUnlocks, t, techEffect, techName, tutTitle } from '../i18n';
import { Bot } from './bot/Bot';
import { PHASES, TECH } from './content/progression';
import { ITEMS } from './content/items';
import { Input } from './Input';
import { EngineCore, Status, TradePort } from './sim/entities';
import { applyOffline, deserialize, type SaveData, serialize } from './sim/save';
import { Sim, type SimEvent } from './sim/Sim';
import { SECTOR, SECTORS, TICK } from './sim/world';
import { fmt } from './format';

const SAVE_KEY = 'infinity-factory:save';
const BACKUP_KEY = 'infinity-factory:backup';
const AUTOSAVE_SECONDS = 30;

interface Floater {
  el: HTMLDivElement;
  pos: THREE.Vector3;
  t0: number;
  life: number;
}

const FAMILY = new Map<string, keyof MachineMix>([
  ['extractor', 'extractor'],
  ['pumpjack', 'extractor'],
  ['smelter', 'smelter'],
  ['constructor', 'press'],
  ['foundry', 'foundry'],
  ['assembler', 'assembler'],
  ['refinery', 'refinery'],
  ['fabricator', 'assembler'],
  ['coal_gen', 'generator'],
  ['fusion', 'fusion'],
  ['trade_port', 'port'],
]);

const _v = new THREE.Vector3();

export class Game {
  readonly rig: CameraRig;
  readonly renderer: Renderer;
  readonly env: Environment;
  readonly particles = new Particles();
  readonly overlay = new Overlay();
  readonly belts: BeltRenderer;
  readonly audio = new AudioEngine();
  sim!: Sim;
  terrain!: Terrain;
  deposits!: Deposits;
  buildings!: BuildingRenderer;
  engine!: EngineRenderer;
  input!: Input;

  worldTime = 0;
  realTime = 0;
  playTime = 0;
  private acc = 0;
  private alpha = 0;
  private last = 0;
  private frustum = new THREE.Frustum();
  private projView = new THREE.Matrix4();
  private lastSave = 0;
  private uiTimer = 0;
  private audioTimer = 0;
  private saleTimer = 0;
  private fpsFrames = 0;
  private fpsTime = 0;
  private needSync = false;
  private shadowFrame = 0;
  private floaters: Floater[] = [];
  private floatLayer: HTMLElement;
  private mix: MachineMix = { extractor: 0, smelter: 0, press: 0, foundry: 0, assembler: 0, generator: 0, refinery: 0, fusion: 0, port: 0, belts: 0, engine: 0 };
  private intensity = 0;
  private lastSfx = new Map<string, number>();
  private botLine = 0;
  readonly bot: Bot;
  inGame = false;

  constructor(readonly canvas: HTMLCanvasElement, floatLayer: HTMLElement) {
    this.floatLayer = floatLayer;
    const game = this;
    this.bot = new Bot({
      get sim() {
        return game.sim;
      },
      say: (text) => game.botSay(text),
      focus: (tx, ty) => game.botFocus(tx, ty),
      research: (key) => game.research(key),
      chooseBoon: (key) => game.chooseBoon(key),
    });
    this.rig = new CameraRig(innerWidth / innerHeight);
    this.renderer = new Renderer(canvas, this.rig.camera);
    this.env = new Environment(this.renderer.renderer, this.renderer.scene);
    this.belts = new BeltRenderer();
    const scene = this.renderer.scene;
    scene.add(this.particles.group, this.overlay.group, this.belts.group);
    this.applySettings(ui.settings.value);
    this.renderer.resize(innerWidth, innerHeight);
    addEventListener('resize', () => this.renderer.resize(innerWidth, innerHeight));
    document.addEventListener('visibilitychange', () => {
      this.audio.setSuspended(document.hidden);
      if (document.hidden && this.inGame) void this.save();
    });
    addEventListener('beforeunload', () => {
      if (this.inGame) this.saveBackupSync();
    });
    const unlock = () => this.audio.unlock();
    addEventListener('pointerdown', unlock);
    addEventListener('keydown', unlock);
  }

  // -------------------------------------------------------------------------
  // Boot, new game, save and load
  // -------------------------------------------------------------------------

  async boot() {
    const step = (progress: number, label: string) => {
      ui.loading.value = { progress, label };
      return new Promise((r) => setTimeout(r, 0));
    };
    await step(0.05, 'Reading save');
    let data: SaveData | null = null;
    try {
      data = ((await get(SAVE_KEY)) as SaveData | undefined) ?? null;
      const backup = this.readBackup();
      if (backup && (!data || backup.savedAt > data.savedAt)) data = backup;
    } catch {
      data = this.readBackup();
    }
    ui.hasSave.value = !!data;
    let sim: Sim;
    let offline: ReturnType<typeof applyOffline> = null;
    try {
      sim = data ? deserialize(data) : new Sim(this.newSeed());
      if (data) {
        this.playTime = data.playTime ?? 0;
        offline = applyOffline(sim, data);
      }
    } catch (err) {
      console.warn('Save could not be loaded, starting fresh', err);
      sim = new Sim(this.newSeed());
      ui.hasSave.value = false;
    }
    await step(0.2, 'Shaping the canyon');
    this.setSim(sim);
    await step(0.55, 'Compiling shaders');
    this.input = new Input(this);
    this.rig.cinematic = true;
    this.rig.focus(0, 0, 62);
    this.rig.goalPitch = 0.46;
    // Light the scene first (sun, sky and its environment map), so materials
    // compile once with their final defines. Then compile every material in
    // parallel where the browser allows it, and warm up the post-processing
    // chain and shadows with one render.
    this.env.update(0, this.worldTime, this.rig.target, Math.min(110, 30 + this.rig.distance * 0.75));
    const gl = this.renderer.renderer;
    try {
      await gl.compileAsync(this.renderer.scene, this.rig.camera);
    } catch {
      /* compile on first use instead */
    }
    await step(0.9, 'Compiling shaders');
    this.renderer.render(0.016);
    await step(1, 'Ready');
    if (offline) ui.welcome.value = offline;
    ui.screen.value = 'title';
    this.last = performance.now();
    requestAnimationFrame(this.frame);
    // Interface icons are rendered from the real models once the title has
    // faded in, one per frame, so they never hold up the first screen.
    await new Promise((r) => setTimeout(r, 1300));
    const icons = new IconFactory(gl);
    ui.icons.value = await icons.renderAll(() => {});
  }

  private newSeed() {
    return (Math.random() * 0x7fffffff) | 0;
  }

  /** Replace the running world (new game or load). */
  setSim(sim: Sim) {
    const scene = this.renderer.scene;
    if (this.terrain) scene.remove(this.terrain.group);
    if (this.deposits) scene.remove(this.deposits.group);
    if (this.buildings) scene.remove(this.buildings.group);
    if (this.engine) scene.remove(this.engine.group);
    this.sim = sim;
    this.terrain = new Terrain(sim.world);
    this.deposits = new Deposits(sim.world);
    this.buildings = new BuildingRenderer(this.particles, {
      onLand: (s) => this.onLand(s),
    });
    this.buildings.setShadows(true);
    this.engine = new EngineRenderer(this.particles);
    scene.add(this.terrain.group, this.deposits.group, this.buildings.group, this.engine.group);
    this.terrain.setSectors(sim.owned, null, -1);
    this.buildings.sync(sim, this.worldTime, false);
    this.engine.setStage(Math.min(5, sim.phase), this.worldTime, false);
    this.acc = 0;
    ui.selected.value = 0;
    ui.victory.value = sim.phase >= 5;
  }

  /** Leave the title screen. */
  start(fresh: boolean) {
    if (fresh) {
      this.setSim(new Sim(this.newSeed()));
      this.playTime = 0;
      void del(SAVE_KEY);
      try {
        localStorage.removeItem(BACKUP_KEY);
      } catch {
        /* ignore */
      }
    }
    this.inGame = true;
    this.rig.cinematic = false;
    this.rig.focus(-2, 6, 44);
    this.rig.goalPitch = 0.86;
    this.rig.goalYaw = 0.75;
    ui.screen.value = 'game';
    ui.hasSave.value = true;
    this.play('ui_open');
    if (fresh) {
      setTimeout(() => {
        ui.phaseBanner.value = { phase: 0, name: phaseName(0), kicker: 'The Engine awaits  /  Phase I' };
        this.play('phase', undefined, undefined, 0.5);
      }, 900);
      setTimeout(() => {
        if (ui.phaseBanner.value?.phase === 0) ui.phaseBanner.value = null;
      }, 5600);
    }
    void this.save();
  }

  async save(): Promise<boolean> {
    try {
      const data = serialize(this.sim, this.playTime);
      await set(SAVE_KEY, data);
      this.lastSave = this.realTime;
      return true;
    } catch (err) {
      console.warn('Save failed', err);
      return false;
    }
  }

  private saveBackupSync() {
    try {
      localStorage.setItem(BACKUP_KEY, JSON.stringify(serialize(this.sim, this.playTime)));
    } catch {
      /* quota or private mode */
    }
  }

  private readBackup(): SaveData | null {
    try {
      const raw = localStorage.getItem(BACKUP_KEY);
      return raw ? (JSON.parse(raw) as SaveData) : null;
    } catch {
      return null;
    }
  }

  exportSave(): string {
    return JSON.stringify(serialize(this.sim, this.playTime));
  }

  importSave(text: string): boolean {
    try {
      const data = JSON.parse(text) as SaveData;
      const sim = deserialize(data);
      this.playTime = data.playTime ?? 0;
      this.setSim(sim);
      void this.save();
      ui.notify({ kind: 'good', title: t('Save imported') });
      return true;
    } catch {
      ui.notify({ kind: 'bad', title: t('Could not read that save file') });
      return false;
    }
  }

  applySettings(s: ui.Settings) {
    this.renderer.setQuality(s.quality);
    const q = QUALITY[s.quality];
    this.env.setShadowMapSize(q.shadowMap);
    this.particles.density = q.particles;
    this.env.mode = s.timeMode;
    this.audio.setVolume('master', s.master);
    this.audio.setVolume('sfx', s.sfx);
    this.audio.setVolume('music', s.music);
    this.audio.setVolume('ambience', s.ambience);
    const lowShadows = s.quality === 'low';
    this.belts.setShadows(!lowShadows);
    this.buildings?.setShadows(true);
  }

  // -------------------------------------------------------------------------
  // Frame loop
  // -------------------------------------------------------------------------

  private frame = (now: number) => {
    requestAnimationFrame(this.frame);
    const dt = Math.min(0.1, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    this.realTime += dt;
    this.fpsFrames++;
    this.fpsTime += dt;
    if (this.fpsTime >= 0.5) {
      ui.fps.value = Math.round(this.fpsFrames / this.fpsTime);
      this.fpsFrames = 0;
      this.fpsTime = 0;
    }

    const running = this.inGame && !ui.paused.value && !ui.boonChoice.value;
    const speed = ui.speed.value;
    let simDt = 0;
    if (running) {
      this.playTime += dt;
      this.acc += dt * speed;
      let n = 0;
      while (this.acc >= TICK && n < 16) {
        this.sim.tick();
        this.buildings.snapshot();
        this.acc -= TICK;
        n++;
      }
      if (n === 16) this.acc = 0;
      simDt = dt * speed;
    } else if (!this.inGame) {
      // title screen: keep the world alive at normal speed
      this.acc += dt;
      while (this.acc >= TICK) {
        this.sim.tick();
        this.buildings.snapshot();
        this.acc -= TICK;
      }
      simDt = dt;
    }
    if (this.inGame && !ui.paused.value) this.bot.update(dt);
    this.alpha = this.acc / TICK;
    this.worldTime += simDt;
    this.drainEvents();
    if (this.needSync) {
      this.needSync = false;
      this.buildings.sync(this.sim, this.worldTime, true);
    }

    // camera, environment, picking
    this.input?.update(dt);
    this.rig.update(dt);
    const cam = this.rig.camera;
    cam.updateMatrixWorld();
    this.projView.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.projView);
    this.env.update(simDt > 0 ? simDt : 0, this.worldTime, this.rig.target, Math.min(110, 30 + this.rig.distance * 0.75));
    this.env.followCamera(cam);
    this.terrain.update(this.realTime, this.env.night);
    updateMaterials(this.worldTime, this.env.night);
    this.deposits.update(this.sim);

    this.buildings.update({
      time: this.worldTime,
      dt: simDt,
      alpha: this.alpha,
      frustum: this.frustum,
      camPos: cam.position,
      sunDir: this.env.sunDir,
      night: this.env.night,
      powerSat: this.sim.powerSat,
      hoverId: ui.hovered.value,
      selectedId: ui.selected.value,
      detailDist: 95,
    });
    this.belts.update(this.sim, this.worldTime, simDt, this.alpha, this.frustum);
    const req = this.sim.currentReqs();
    let frac = 0;
    for (let i = 0; i < req.length; i++) frac += Math.min(1, (this.sim.progress[i] ?? 0) / req[i][1]);
    this.engine.update(this.worldTime, simDt, req.length ? frac / req.length : 0, this.env.night, cam.position.length() < 160);
    this.particles.setLight(this.particleLight());
    this.particles.update(this.worldTime);
    this.overlay.flush(this.realTime);

    // The sun moves slowly, so the shadow map is redrawn every second frame
    // unless its frustum moved (Ultra redraws it every frame).
    const sm = this.renderer.renderer.shadowMap;
    sm.autoUpdate = false;
    sm.needsUpdate = this.env.shadowMoved || this.renderer.qualityName === 'ultra' || (++this.shadowFrame & 1) === 0;
    this.env.shadowMoved = false;
    this.renderer.render(dt);
    this.updateFloaters(dt);

    // periodic work
    this.saleTimer += simDt;
    if (this.saleTimer > 1.1) {
      this.saleTimer = 0;
      this.collectSales();
    }
    this.uiTimer += dt;
    if (this.uiTimer > 0.15) {
      this.uiTimer = 0;
      ui.tick.value++;
    }
    this.audioTimer += dt;
    if (this.audioTimer > 0.25) {
      this.audioTimer = 0;
      this.computeMix();
    }
    this.audio.update(dt, {
      mix: this.mix,
      night: this.env.night,
      zoom: THREE.MathUtils.clamp((this.rig.distance - 15) / 140, 0, 1),
      intensity: this.intensity,
      phase: Math.min(5, this.sim.phase),
      paused: !running && this.inGame,
    });
    if (this.inGame && this.realTime - this.lastSave > AUTOSAVE_SECONDS) {
      this.lastSave = this.realTime;
      void this.save();
    }
  };

  private particleLight(): THREE.Color {
    const c = this.env.sun.color.clone().multiplyScalar(Math.min(1, this.env.sun.intensity / 3));
    const h = this.env.night;
    c.lerp(new THREE.Color(0.32, 0.36, 0.48), h);
    c.r = Math.max(c.r, 0.25);
    c.g = Math.max(c.g, 0.25);
    c.b = Math.max(c.b, 0.3);
    return c;
  }

  // -------------------------------------------------------------------------
  // Events
  // -------------------------------------------------------------------------

  private drainEvents() {
    const evs = this.sim.events;
    if (!evs.length) return;
    this.sim.events = [];
    for (const e of evs) this.handle(e);
  }

  private handle(e: SimEvent) {
    const sim = this.sim;
    switch (e.type) {
      case 'built': {
        const ent = sim.entities.get(e.id);
        if (!ent) break;
        if (ent.def.kind === 'belt') {
          this.belts.pop(ent.id, this.worldTime);
          this.play('belt', ent.x, ent.y, 0.6);
        } else {
          this.needSync = true;
          this.play('place', ent.cx, ent.cy);
          this.float(ent.cx, ent.cy, 2, `-$${fmt(ent.def.cost)}`, 'cost');
        }
        break;
      }
      case 'removed': {
        if (e.def.kind === 'belt') {
          this.particles.emit('dust', e.x - 63.5, 0.3, e.y - 63.5, 4);
        } else {
          this.needSync = true;
          this.play('remove', e.x + e.w / 2, e.y + e.h / 2);
          this.rig.shake(0.15);
        }
        if (e.id === ui.selected.value) ui.selected.value = 0;
        break;
      }
      case 'rotated': {
        const ent = sim.entities.get(e.id);
        if (ent && ent.def.kind !== 'belt') this.buildings.rotated(ent);
        if (ent) this.play('rotate', ent.cx, ent.cy);
        break;
      }
      case 'launch': {
        const ent = sim.entities.get(e.id);
        if (ent) this.play('launch', ent.cx, ent.cy, 1);
        break;
      }
      case 'delivered':
        this.engine.pulse(this.worldTime);
        this.play('deliver', 64, 64, 0.5);
        break;
      case 'phase': {
        const p = e.phase;
        this.engine.setStage(Math.min(5, p), this.worldTime, true);
        this.rig.shake(0.6);
        this.play('phase');
        if (e.resonance === 0) {
          const def = PHASES[p - 1];
          ui.phaseBanner.value = { phase: p, name: def ? phaseName(p - 1) : t('Resonance {n}', { n: 1 }) };
          setTimeout(() => (ui.phaseBanner.value = null), 6500);
          ui.notify({
            kind: 'phase',
            title: t('Phase {n} complete: {name}', { n: def?.numeral ?? p, name: phaseName(p - 1) }),
            text: def ? t('Unlocked: {list}', { list: phaseUnlocks(p - 1).join(', ') }) : undefined,
          });
          if (p === 5) ui.victory.value = true;
        } else {
          ui.notify({ kind: 'phase', title: t('Resonance {n} reached', { n: e.resonance }) });
        }
        void this.save();
        break;
      }
      case 'boons':
        ui.boonChoice.value = e.options;
        this.play('boon');
        break;
      case 'research': {
        const tech = TECH[e.key];
        this.play('research');
        ui.notify({ kind: 'research', title: t('Research complete: {name}', { name: tech ? techName(tech) : e.key }), text: tech ? techEffect(tech) : undefined });
        break;
      }
      case 'sector':
        this.terrain.setSectors(sim.owned, ui.tool.value.kind === 'land' ? this.buyable() : null, -1);
        this.play('sector');
        this.float(e.sx * SECTOR + SECTOR / 2, e.sy * SECTOR + SECTOR / 2, 3, t('Land acquired'), 'good');
        break;
      case 'market':
        ui.notify({
          kind: e.good ? 'good' : 'bad',
          title: t('Market news'),
          text:
            e.item === undefined
              ? t(e.text)
              : t(e.good ? 'Demand surge: {item} pays x1.8 for 3:00' : 'Glut: {item} pays x0.6 for 3:00', { item: itemName(e.item) }),
          icon: e.item !== undefined ? 'item:' + ITEMS[e.item].key : undefined,
        });
        this.play('notify');
        break;
      case 'order_new':
        ui.notify({
          kind: 'order',
          title: t('New contract'),
          text: t('{qty} x {item} for ${reward} bonus', { qty: e.qty, item: itemName(e.item), reward: fmt(e.reward) }),
          icon: 'item:' + ITEMS[e.item].key,
        });
        this.play('order_new');
        break;
      case 'order_done':
        ui.notify({ kind: 'good', title: t('Contract fulfilled'), text: `+$${fmt(e.reward)}`, icon: 'item:' + ITEMS[e.item].key });
        this.play('order_done');
        break;
      case 'order_expired':
        ui.notify({ kind: 'bad', title: t('Contract expired'), text: itemName(e.item) });
        break;
      case 'tutorial':
        ui.notify({ kind: 'good', title: t('Objective complete: {title}', { title: tutTitle(e) }), text: e.reward ? `+$${fmt(e.reward)}` : undefined });
        this.play('tutorial');
        break;
      case 'power':
        if (!e.ok) ui.notify({ kind: 'bad', title: t('Power shortage'), text: t('Machines slow down. Build generators or research Engine Capacitors.') });
        this.play(e.ok ? 'power_up' : 'power_down');
        break;
      default:
        break;
    }
  }

  /** Buildings that just landed shake the camera a little when close. */
  private onLand(s: Slot) {
    const d = _v.set(s.x, 0, s.z).distanceTo(this.rig.target);
    const k = Math.max(0, 1 - d / 60);
    this.rig.shake(0.1 + 0.25 * k * Math.min(1.5, s.radius));
    this.play('land', s.x + 64, s.z + 64);
  }

  buyable(): boolean[] {
    const out: boolean[] = [];
    for (let sy = 0; sy < SECTORS; sy++) for (let sx = 0; sx < SECTORS; sx++) out.push(this.sim.canBuySector(sx, sy));
    return out;
  }

  // -------------------------------------------------------------------------
  // Audio helpers
  // -------------------------------------------------------------------------

  /** Play a sound; with tile coordinates it is panned and attenuated. */
  play(name: Sfx, tx?: number, ty?: number, gain = 1) {
    const now = this.realTime;
    const last = this.lastSfx.get(name) ?? -1;
    if (now - last < 0.03) return;
    this.lastSfx.set(name, now);
    if (tx === undefined || ty === undefined) {
      this.audio.play(name, { gain });
      return;
    }
    _v.set(tx - 64, 0, ty - 64);
    const cam = this.rig.camera;
    const d = _v.distanceTo(this.rig.target);
    const att = Math.max(0.12, 1 / (1 + (d * d) / 900)) * Math.max(0.35, 1 - this.rig.distance / 300);
    _v.project(cam);
    const pan = THREE.MathUtils.clamp(_v.x * 0.7, -0.9, 0.9);
    this.audio.play(name, { gain: gain * att, pan, pitch: 0.96 + Math.random() * 0.08 });
  }

  private computeMix() {
    const m = this.mix;
    for (const k of Object.keys(m) as (keyof MachineMix)[]) m[k] = 0;
    const tx = this.rig.target.x;
    const tz = this.rig.target.z;
    const reach = 16 + this.rig.distance * 0.35;
    let working = 0;
    let total = 0;
    for (const e of this.sim.others) {
      const fam = e instanceof EngineCore ? 'engine' : FAMILY.get(e.def.key);
      if (!fam) continue;
      total++;
      if (e.status !== Status.Working && !(e instanceof EngineCore)) continue;
      working++;
      const dx = e.cx - 64 - tx;
      const dz = e.cy - 64 - tz;
      const d2 = dx * dx + dz * dz;
      m[fam] += 1 / (1 + d2 / (reach * reach * 0.25));
    }
    let belts = 0;
    for (const b of this.sim.belts) {
      if (!b.items.length) continue;
      const dx = b.x - 63.5 - tx;
      const dz = b.y - 63.5 - tz;
      belts += 1 / (1 + (dx * dx + dz * dz) / (reach * reach * 0.12));
    }
    m.belts = belts * 0.08;
    for (const k of Object.keys(m) as (keyof MachineMix)[]) m[k] = 1 - Math.exp(-m[k] * 0.7);
    m.engine = Math.max(m.engine, 0.25 + 0.1 * Math.min(5, this.sim.phase));
    this.intensity = total ? Math.min(1, (working / Math.max(8, total)) * Math.min(1, total / 25)) : 0;
  }

  // -------------------------------------------------------------------------
  // Floating text
  // -------------------------------------------------------------------------

  float(tx: number, ty: number, height: number, text: string, kind: 'money' | 'cost' | 'good' | 'info' = 'money') {
    if (this.floaters.length > 40) return;
    const el = document.createElement('div');
    el.className = `floater floater-${kind}`;
    el.textContent = text;
    this.floatLayer.appendChild(el);
    this.floaters.push({ el, pos: new THREE.Vector3(tx - 64, height, ty - 64), t0: this.realTime, life: kind === 'good' ? 2.6 : 1.7 });
  }

  private updateFloaters(_dt: number) {
    const cam = this.rig.camera;
    const w = innerWidth;
    const h = innerHeight;
    for (let i = this.floaters.length - 1; i >= 0; i--) {
      const f = this.floaters[i];
      const age = this.realTime - f.t0;
      if (age > f.life) {
        f.el.remove();
        this.floaters.splice(i, 1);
        continue;
      }
      _v.copy(f.pos);
      _v.y += age * 1.4;
      _v.project(cam);
      if (_v.z > 1) {
        f.el.style.opacity = '0';
        continue;
      }
      const x = (_v.x * 0.5 + 0.5) * w;
      const y = (-_v.y * 0.5 + 0.5) * h;
      const u = age / f.life;
      f.el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%) scale(${(0.9 + 0.2 * Math.min(1, age * 6)).toFixed(3)})`;
      f.el.style.opacity = String(u < 0.75 ? 1 : 1 - (u - 0.75) / 0.25);
    }
  }

  private collectSales() {
    for (const e of this.sim.others) {
      if (e.saleAccum <= 0) continue;
      if (e instanceof TradePort || e instanceof EngineCore) {
        const v = Math.round(e.saleAccum);
        if (v >= 1 && this.inGame) {
          this.float(e.cx, e.cy, e instanceof EngineCore ? 5 : 2.6, `+$${fmt(v)}`, 'money');
          this.play('cash', e.cx, e.cy, 0.5);
        }
      }
      e.saleAccum = 0;
    }
  }

  // -------------------------------------------------------------------------
  // Player actions used by the interface
  // -------------------------------------------------------------------------

  research(key: string) {
    if (this.sim.research(key)) return true;
    this.play('ui_error');
    return false;
  }

  chooseBoon(key: string) {
    if (this.sim.chooseBoon(key)) {
      ui.boonChoice.value = this.sim.pendingBoons;
      this.play('boon');
      ui.notify({ kind: 'good', title: t('Boon: {name}', { name: boonName(key) }), text: boonDesc(key) });
    }
  }

  focusEngine() {
    this.rig.focus(0, 0, 40);
  }

  // -------------------------------------------------------------------------
  // Autoplay bot
  // -------------------------------------------------------------------------

  toggleBot(on = !this.bot.on) {
    if (on === this.bot.on) return;
    this.bot.setOn(on);
    ui.bot.value = { on, lines: on ? ui.bot.value.lines.slice(-1) : [] };
    this.play(on ? 'ui_open' : 'ui_close');
    if (on) ui.paused.value = false;
    else ui.notify({ kind: 'info', title: t('Bot is off. The factory is yours again.') });
  }

  private botSay(text: string) {
    const lines = [...ui.bot.value.lines, { id: ++this.botLine, text }].slice(-4);
    ui.bot.value = { on: this.bot.on, lines };
  }

  /** Follow the bot with the camera, unless the player moved it a moment ago. */
  private botFocus(tx: number, ty: number) {
    if (performance.now() - (this.input?.camTouched ?? -1e9) < 8000) return;
    this.rig.focus(tx - 63.5, ty - 63.5, Math.max(34, Math.min(this.rig.goalDistance, 58)));
  }
}

export { fmt } from './format';
