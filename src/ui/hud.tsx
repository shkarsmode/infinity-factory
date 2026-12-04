import { useEffect, useRef, useState } from 'preact/hooks';
import { B, BUILDINGS, type BuildingDef, type BuildingKey, CATEGORIES, type Category } from '../game/content/buildings';
import { ITEMS } from '../game/content/items';
import { PHASES, TECH, TECHS } from '../game/content/progression';
import { recipesFor } from '../game/content/recipes';
import { fmt } from '../game/Game';
import { TUTORIAL } from '../game/sim/tutorial';
import { bDesc, bName, catName, itemName, phaseName, t, techName, tutHint, tutTitle } from '../i18n';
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
      <div class="label">{t('Credits')}</div>
      <div class="amount num">
        <span class="cur">$</span>
        <span ref={el}>{Math.round(sim.credits).toLocaleString('en-US')}</span>
      </div>
      <div class="rate num">
        <span>+${fmt(inc)}</span>
        <span class="dim">{t('/ min')}</span>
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
  const title = phase ? t('Phase {n}: {name}', { n: phase.numeral, name: phaseName(sim.phase) }) : t('Resonance {n}', { n: sim.resonance + 1 });
  return (
    <div class="panel engine-card" onClick={() => ref.game.focusEngine()} title={t('Infinity Engine (F to focus)')}>
      <div class="head">
        <span class="label" style={{ color: '#ffd36b' }}>
          {t('Infinity Engine')}
        </span>
        <span class="phase">{title}</span>
        <span class="pct num">{Math.floor(frac * 100)}%</span>
      </div>
      <div class="reqs">
        {reqs.map(([item, n], i) => {
          const have = Math.min(n, sim.progress[i] ?? 0);
          return (
            <div class="req" key={item} title={`${itemName(item)}: ${have} / ${n}`}>
              <div class="row">
                <Icon k={itemIcon(item)} size={22} />
                <span class="name">{itemName(item)}</span>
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
    <div class="panel power" title={t('Power grid: demand / supply')}>
      <div class="row">
        <span style={{ color: low ? '#ff5f4d' : '#59d6ff' }}>
          <Glyph name="power" size={18} />
        </span>
        <span class="label">{t('Power')}</span>
        <span class={`mw num ${low ? 'low' : ''}`} style={{ marginLeft: 'auto' }}>
          {t('{a} / {b} MW', { a: fmt(demand), b: fmt(supply) })}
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
  const time = ref.game.env.dayTime;
  const hours = (6 + time * 24) % 24;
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
      <button class={`icon-btn ${p ? 'on' : ''}`} title={t('Pause (Space)')} onClick={() => (ui.paused.value = !p)}>
        <Glyph name={p ? 'play' : 'pause'} size={16} />
      </button>
      {[1, 2, 3].map((v) => (
        <button
          key={v}
          class={`icon-btn ${!p && s === v ? 'on' : ''}`}
          title={t('Speed x{n}', { n: v })}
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
  const botOn = ui.bot.value.on;
  const sim = ref.game.sim;
  const step = TUTORIAL[sim.tutorialStep];
  const open = (p: ui.Panel) => {
    ui.panel.value = panel === p ? 'none' : p;
    ref.game.play(panel === p ? 'ui_close' : 'ui_open');
  };
  const affordable = TECHS.some((x) => sim.techState(x) === 'available' && sim.credits >= x.cost);
  const btn = (p: ui.Panel, glyph: string, title: string, key: string, attention = false) => (
    <button class={`icon-btn ${panel === p ? 'on' : ''} ${attention ? 'attention' : ''}`} title={`${title} (${key})`} onClick={() => open(p)}>
      <Glyph name={glyph} />
      <span class="key">{key}</span>
    </button>
  );
  return (
    <div class="panel toolbar">
      <button class={`icon-btn bot-btn ${botOn ? 'on' : ''}`} title={botOn ? t('Stop the bot (B)') : t('Start the bot (B)')} onClick={() => ref.game.toggleBot()}>
        <Glyph name="bot" />
        <span class="key">B</span>
      </button>
      {btn('research', 'research', t('Research'), 'T', step?.key === 'research' || (affordable && sim.tutorialStep > 6))}
      {btn('market', 'market', t('Market'), 'M')}
      {btn('contracts', 'contracts', t('Contracts'), 'K')}
      {btn('stats', 'stats', t('Statistics'), 'G')}
      <button
        class={`icon-btn ${tool.kind === 'land' ? 'on' : ''} ${step?.key === 'land' ? 'attention' : ''}`}
        title={`${t('Buy land')} (L)`}
        onClick={() => ref.game.input.toggle({ kind: 'land' })}
      >
        <Glyph name="land" />
        <span class="key">L</span>
      </button>
      {btn('help', 'help', t('Controls'), 'H')}
      {btn('settings', 'settings', t('Settings'), 'Esc')}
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
      <div class="step">{t('Objective {i} / {n}', { i: i + 1, n: TUTORIAL.length })}</div>
      <h3>{tutTitle(step)}</h3>
      <p>{tutHint(step)}</p>
      {step.reward ? <div class="reward">{t('Reward +${amount}', { amount: fmt(step.reward) })}</div> : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Bot captions
// ---------------------------------------------------------------------------

/** What the autoplay bot is doing, as subtitles above the build bar. */
export function BotPanel() {
  const b = ui.bot.value;
  if (!b.on) return null;
  const lines = b.lines.slice(-3);
  return (
    <div class="panel bot-panel">
      <div class="head">
        <span class="dot" />
        <span class="label">{t('Bot is playing')}</span>
        <button class="btn small" onClick={() => ref.game.toggleBot(false)} title={t('Stop the bot (B)')}>
          {t('Stop the bot')}
        </button>
      </div>
      <div class="lines">
        {lines.map((l, k) => (
          <div key={l.id} class={`line ${k === lines.length - 1 ? 'now' : ''}`}>
            {l.text}
          </div>
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Build bar
// ---------------------------------------------------------------------------

function lockReason(def: BuildingDef): string {
  const sim = ref.game.sim;
  if (def.unlock.tier > sim.phase) return t('Complete Engine Phase {n}', { n: PHASES[def.unlock.tier - 1]?.numeral ?? def.unlock.tier });
  if (def.unlock.tech && !sim.techs.has(def.unlock.tech)) {
    const tech = TECH[def.unlock.tech];
    return t('Research {name}', { name: tech ? techName(tech) : def.unlock.tech });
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
      <span class="nm">{bName(def)}</span>
      <span class={`cost num ${sim.credits < def.cost ? 'short' : ''}`}>${fmt(def.cost)}</span>
      {tip ? (
        <div class="panel tip">
          <h4>{bName(def)}</h4>
          <p>{bDesc(def)}</p>
          {!unlocked ? <p style={{ color: '#ffb347' }}>{t('Locked: {reason}', { reason: lockReason(def) })}</p> : null}
          <div class="meta">
            <span>
              {t('Cost')} <b>${fmt(def.cost)}</b>
            </span>
            <span>
              {t('Size')}{' '}
              <b>
                {def.w}x{def.h}
              </b>
            </span>
            {def.power ? (
              <span>
                {t('Power')} <b>{t('{n} MW', { n: def.power })}</b>
              </span>
            ) : null}
            {def.powerGen ? (
              <span>
                {t('Output')} <b>{t('{n} MW', { n: def.powerGen })}</b>
              </span>
            ) : null}
          </div>
          {recipes.length ? (
            <div style={{ display: 'flex', gap: '4px', marginTop: '8px', flexWrap: 'wrap' }}>
              {recipes.map((r) => (
                <span key={r.key} style={{ opacity: sim.recipeUnlocked(r) ? 1 : 0.3 }} title={itemName(r.output[0])}>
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
  // A new objective opens the tab that holds the building it asks for.
  useEffect(() => {
    if (highlightCat) setCat(highlightCat);
  }, [step?.key]);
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
            {catName(c.key, c.name)}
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
          title={t('Demolish (X): click or drag. Full refund.')}
          onClick={() => ref.game.input.toggle({ kind: 'demolish' })}
        >
          <Glyph name="demolish" />
          <span class="nm">{t('Demolish')}</span>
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
      <div class="k">{b.kicker ? t(b.kicker) : t('Phase {n} complete', { n: PHASES[b.phase - 1]?.numeral ?? b.phase })}</div>
      <h1>{b.name}</h1>
      <div class="line" />
    </div>
  );
}
