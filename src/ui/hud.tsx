import { useEffect, useRef, useState } from 'preact/hooks';
import { B, BUILDINGS, type BuildingDef, type BuildingKey, CATEGORIES, type Category } from '../game/content/buildings';
import { ITEMS } from '../game/content/items';
import { PHASES, TECHS } from '../game/content/progression';
import { recipesFor } from '../game/content/recipes';
import { fmt } from '../game/Game';
import { TUTORIAL } from '../game/sim/tutorial';
import { ref } from './ref';
import * as ui from './store';
import { Glyph } from './glyphs';

export function Icon({ k, size = 28 }: { k: string; size?: number }) {
  const src = ui.icons.value[k];
  return src ? <img src={src} width={size} height={size} alt="" draggable={false} /> : <span style={{ width: size, height: size, display: 'inline-block' }} />;
}

export function itemIcon(id: number) {
  return 'item:' + ITEMS[id].key;
}

/** Sparkline from a series. */
export function Spark({ data, w = 90, h = 22, color = '#6ee391' }: { data: number[]; w?: number; h?: number; color?: string }) {
  if (data.length < 2) return <svg class="spark" width={w} height={h} />;
  const max = Math.max(1e-6, ...data);
  const pts = data.map((v, i) => `${((i / (data.length - 1)) * w).toFixed(1)},${(h - 2 - (v / max) * (h - 4)).toFixed(1)}`).join(' ');
  return (
    <svg class="spark" width={w} height={h}>
      <polyline points={pts} fill="none" stroke={color} stroke-width="1.6" stroke-linejoin="round" />
    </svg>
  );
}

// ---------------------------------------------------------------------------
// Top bar
// ---------------------------------------------------------------------------

function Credits() {
  ui.tick.value;
  const sim = ref.game.sim;
  const el = useRef<HTMLSpanElement>(null);
  const shown = useRef(sim.credits);
  useEffect(() => {
    let raf = 0;
    const step = () => {
      const target = ref.game.sim.credits;
      const d = target - shown.current;
      shown.current = Math.abs(d) < 0.5 ? target : shown.current + d * 0.18;
      if (el.current) el.current.textContent = Math.round(shown.current).toLocaleString('en-US');
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, []);
  const inc = sim.stats.incomePerMin();
  const hist = sim.stats.series(sim.stats.incomeHist).slice(-36);
  return (
    <div class="panel credits">
      <div class="label">Credits</div>
      <div class="amount num">
        <span class="cur">$</span>
        <span ref={el}>{Math.round(sim.credits).toLocaleString('en-US')}</span>
      </div>
      <div class="rate num">
        <span>+${fmt(inc)}</span>
        <span class="dim">/ min</span>
        <Spark data={hist} />
      </div>
    </div>
  );
}

function EngineCard() {
  ui.tick.value;
  const sim = ref.game.sim;
  const reqs = sim.currentReqs();
  const phase = PHASES[sim.phase];
  const frac = sim.phaseFraction();
  const title = phase ? `Phase ${phase.numeral}: ${phase.name}` : `Resonance ${sim.resonance + 1}`;
  return (
    <div class="panel engine-card" onClick={() => ref.game.focusEngine()} title="Infinity Engine (F to focus)">
      <div class="head">
        <span class="label" style={{ color: '#ffd36b' }}>
          Infinity Engine
        </span>
        <span class="phase">{title}</span>
        <span class="pct num">{Math.floor(frac * 100)}%</span>
      </div>
      <div class="reqs">
        {reqs.map(([item, n], i) => {
          const have = Math.min(n, sim.progress[i] ?? 0);
          return (
            <div class="req" key={item} title={`${ITEMS[item].name}: ${have} / ${n}`}>
              <div class="row">
                <Icon k={itemIcon(item)} size={22} />
                <span class="name">{ITEMS[item].name}</span>
                <span class="n num">
                  {fmt(have)}/{fmt(n)}
                </span>
              </div>
              <div class="bar">
                <i style={{ width: `${(have / n) * 100}%` }} />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function Power() {
  ui.tick.value;
  const sim = ref.game.sim;
  const supply = sim.powerSupply;
  const demand = sim.powerDemand;
  const low = sim.powerSat < 0.999 && demand > 0;
  const use = supply > 0 ? Math.min(1, demand / supply) : demand > 0 ? 1 : 0;
  return (
    <div class="panel power" title="Power grid: demand / supply">
      <div class="row">
        <span style={{ color: low ? '#ff5f4d' : '#59d6ff' }}>
          <Glyph name="power" size={18} />
        </span>
        <span class="label">Power</span>
        <span class={`mw num ${low ? 'low' : ''}`} style={{ marginLeft: 'auto' }}>
          {fmt(demand)} / {fmt(supply)} MW
        </span>
      </div>
      <div class={`bar ${low ? 'red' : 'cyan'}`}>
        <i style={{ width: `${use * 100}%` }} />
      </div>
    </div>
  );
}

function Clock() {
  ui.tick.value;
  const t = ref.game.env.dayTime;
  const hours = (6 + t * 24) % 24;
  const h = Math.floor(hours);
  const m = Math.floor((hours - h) * 60);
  return (
    <span class="clock num">
      {String(h).padStart(2, '0')}:{String(m).padStart(2, '0')}
    </span>
  );
}

function Speed() {
  const p = ui.paused.value;
  const s = ui.speed.value;
  return (
    <div class="panel speed">
      <Clock />
      <button class={`icon-btn ${p ? 'on' : ''}`} title="Pause (Space)" onClick={() => (ui.paused.value = !p)}>
        <Glyph name={p ? 'play' : 'pause'} size={16} />
      </button>
      {[1, 2, 3].map((v) => (
        <button
          key={v}
          class={`icon-btn ${!p && s === v ? 'on' : ''}`}
          title={`Speed x${v}`}
          onClick={() => {
            ui.speed.value = v;
            ui.paused.value = false;
          }}
        >
          x{v}
        </button>
      ))}
    </div>
  );
}

function Toolbar() {
  ui.tick.value;
  const panel = ui.panel.value;
  const tool = ui.tool.value;
  const sim = ref.game.sim;
  const step = TUTORIAL[sim.tutorialStep];
  const open = (p: ui.Panel) => {
    ui.panel.value = panel === p ? 'none' : p;
    ref.game.play(panel === p ? 'ui_close' : 'ui_open');
  };
  const affordable = TECHS.some((t) => sim.techState(t) === 'available' && sim.credits >= t.cost);
  const btn = (p: ui.Panel, glyph: string, title: string, key: string, attention = false) => (
    <button class={`icon-btn ${panel === p ? 'on' : ''} ${attention ? 'attention' : ''}`} title={`${title} (${key})`} onClick={() => open(p)}>
      <Glyph name={glyph} />
      <span class="key">{key}</span>
    </button>
  );
  return (
    <div class="panel toolbar">
      {btn('research', 'research', 'Research', 'T', step?.key === 'research' || (affordable && sim.tutorialStep > 6))}
      {btn('market', 'market', 'Market', 'M')}
      {btn('contracts', 'contracts', 'Contracts', 'K', sim.orders.list.length > 0 && panel !== 'contracts' && false)}
      {btn('stats', 'stats', 'Statistics', 'G')}
      <button
        class={`icon-btn ${tool.kind === 'land' ? 'on' : ''} ${step?.key === 'land' ? 'attention' : ''}`}
        title="Buy land (L)"
        onClick={() => ref.game.input.toggle({ kind: 'land' })}
      >
        <Glyph name="land" />
        <span class="key">L</span>
      </button>
      {btn('help', 'help', 'Controls', 'H')}
      {btn('settings', 'settings', 'Settings', 'Esc')}
    </div>
  );
}

export function TopBar() {
  return (
    <div class="hud-top">
      <Credits />
      <EngineCard />
      <div class="right-cluster">
        <div style={{ display: 'flex', gap: '8px' }}>
          <Speed />
          <Toolbar />
        </div>
        <Power />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Objective
// ---------------------------------------------------------------------------

export function Objective() {
  ui.tick.value;
  const sim = ref.game.sim;
  const i = sim.tutorialStep;
  const step = TUTORIAL[i];
  const [hidden, setHidden] = useState(false);
  if (!step || hidden) return null;
  return (
    <div class="panel objective" key={step.key} onDblClick={() => setHidden(true)}>
      <div class="step">
        Objective {i + 1} / {TUTORIAL.length}
      </div>
      <h3>{step.title}</h3>
      <p>{step.hint}</p>
      {step.reward ? <div class="reward">Reward +${fmt(step.reward)}</div> : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Build bar
// ---------------------------------------------------------------------------

function lockReason(def: BuildingDef): string {
  const sim = ref.game.sim;
  if (def.unlock.tier > sim.phase) return `Complete Engine Phase ${PHASES[def.unlock.tier - 1]?.numeral ?? def.unlock.tier}`;
  if (def.unlock.tech && !sim.techs.has(def.unlock.tech)) {
    const t = TECHS.find((x) => x.key === def.unlock.tech);
    return `Research ${t?.name ?? def.unlock.tech}`;
  }
  return '';
}

function BuildCard({ def }: { def: BuildingDef }) {
  const sim = ref.game.sim;
  const tool = ui.tool.value;
  const [tip, setTip] = useState(false);
  const unlocked = sim.isUnlocked(def);
  const on = tool.kind === 'build' && tool.key === def.key;
  const step = TUTORIAL[sim.tutorialStep];
  const attention = step?.highlight === def.key && !on && unlocked;
  const recipes = def.kind === 'machine' ? recipesFor(def.key) : [];
  return (
    <button
      class={`card ${on ? 'on' : ''} ${unlocked ? '' : 'locked'} ${attention ? 'attention' : ''}`}
      onClick={() => (unlocked ? ref.game.input.pickTool(def.key) : ref.game.play('ui_error'))}
      onMouseEnter={() => {
        setTip(true);
        ref.game.play('ui_hover');
      }}
      onMouseLeave={() => setTip(false)}
    >
      {def.hotkey ? <span class="hk">{def.hotkey}</span> : null}
      <Icon k={def.key} size={74} />
      {!unlocked ? (
        <span class="lock">
          <Glyph name="lock" size={22} />
        </span>
      ) : null}
      <span class="nm">{def.name}</span>
      <span class={`cost num ${sim.credits < def.cost ? 'short' : ''}`}>${fmt(def.cost)}</span>
      {tip ? (
        <div class="panel tip">
          <h4>{def.name}</h4>
          <p>{def.desc}</p>
          {!unlocked ? <p style={{ color: '#ffb347' }}>Locked: {lockReason(def)}</p> : null}
          <div class="meta">
            <span>
              Cost <b>${fmt(def.cost)}</b>
            </span>
            <span>
              Size{' '}
              <b>
                {def.w}x{def.h}
              </b>
            </span>
            {def.power ? (
              <span>
                Power <b>{def.power} MW</b>
              </span>
            ) : null}
            {def.powerGen ? (
              <span>
                Output <b>{def.powerGen} MW</b>
              </span>
            ) : null}
          </div>
          {recipes.length ? (
            <div style={{ display: 'flex', gap: '4px', marginTop: '8px', flexWrap: 'wrap' }}>
              {recipes.map((r) => (
                <span key={r.key} style={{ opacity: sim.recipeUnlocked(r) ? 1 : 0.3 }} title={ITEMS[r.output[0]].name}>
                  <Icon k={itemIcon(r.output[0])} size={30} />
                </span>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </button>
  );
}

export function BuildBar() {
  ui.tick.value;
  const tool = ui.tool.value;
  const [cat, setCat] = useState<Category>('logistics');
  const activeKey = tool.kind === 'build' ? tool.key : null;
  useEffect(() => {
    if (activeKey) {
      const c = B[activeKey].category;
      if (c) setCat(c);
    }
  }, [activeKey]);
  const sim = ref.game.sim;
  const step = TUTORIAL[sim.tutorialStep];
  const highlightCat = step?.highlight ? B[step.highlight as BuildingKey]?.category : null;
  const defs = BUILDINGS.filter((d) => d.category === cat && d.buildable);
  return (
    <div class="buildbar">
      <div class="cats">
        {CATEGORIES.map((c) => (
          <button
            key={c.key}
            class={`cat ${cat === c.key ? 'on' : ''}`}
            style={highlightCat === c.key && cat !== c.key ? { color: '#ffd36b' } : undefined}
            onClick={() => {
              setCat(c.key);
              ref.game.play('ui_click');
            }}
          >
            {c.name}
          </button>
        ))}
      </div>
      <div class="panel cards">
        {defs.map((d) => (
          <BuildCard key={d.key} def={d} />
        ))}
        <div style={{ width: '10px' }} />
        <button
          class={`card tool demolish ${tool.kind === 'demolish' ? 'on' : ''}`}
          title="Demolish (X): click or drag. Full refund."
          onClick={() => ref.game.input.toggle({ kind: 'demolish' })}
        >
          <Glyph name="demolish" />
          <span class="nm">Demolish</span>
          <span class="hk">X</span>
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Cursor hint, notifications, banners
// ---------------------------------------------------------------------------

export function Hint() {
  const h = ui.hint.value;
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const move = (e: PointerEvent) => {
      if (el.current) el.current.style.transform = `translate(${e.clientX + 18}px, ${e.clientY + 20}px)`;
    };
    addEventListener('pointermove', move);
    return () => removeEventListener('pointermove', move);
  }, []);
  const p = ref.game.input?.pointer;
  return (
    <div
      ref={el}
      class={`hint ${h?.bad ? 'bad' : ''}`}
      style={{ display: h && p?.inside ? 'block' : 'none', transform: p ? `translate(${p.x + 18}px, ${p.y + 20}px)` : undefined }}
    >
      {h?.text}
    </div>
  );
}

export function Notes() {
  const list = ui.notes.value;
  return (
    <div class="notes passthru">
      {list.map((n) => (
        <div class={`panel note ${n.kind}`} key={n.id}>
          {n.icon ? <Icon k={n.icon} size={34} /> : null}
          <div>
            <div class="t">{n.title}</div>
            {n.text ? <div class="x">{n.text}</div> : null}
          </div>
        </div>
      ))}
    </div>
  );
}

export function PhaseBanner() {
  const b = ui.phaseBanner.value;
  if (!b) return null;
  return (
    <div class="banner" key={b.phase}>
      <div class="k">{b.kicker ?? `Phase ${PHASES[b.phase - 1]?.numeral ?? b.phase} complete`}</div>
      <h1>{b.name}</h1>
      <div class="line" />
    </div>
  );
}
