import type { ComponentChildren } from 'preact';
import { useRef } from 'preact/hooks';
import { ITEMS } from '../game/content/items';
import { PHASES, TECH, TECHS } from '../game/content/progression';
import { fmt } from '../game/Game';
import { boonDesc, boonName, itemName, type Lang, lang, setLang, t, techDesc, techEffect, techName } from '../i18n';
import { Glyph } from './glyphs';
import { Icon, itemIcon, Spark } from './hud';
import { ref } from './ref';
import * as ui from './store';

function Window({ title, sub, children, width }: { title: string; sub?: string; children: ComponentChildren; width?: number }) {
  const close = () => {
    ui.panel.value = 'none';
    ref.game.play('ui_close');
  };
  return (
    <div class="backdrop" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div class="panel window" style={width ? { width: `min(${width}px, calc(100vw - 60px))` } : undefined}>
        <header>
          <h2>{title}</h2>
          {sub ? <span class="sub">{sub}</span> : null}
          <button class="icon-btn close" onClick={close} title={t('Close (Esc)')}>
            <Glyph name="close" size={16} />
          </button>
        </header>
        <div class="body">{children}</div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Research
// ---------------------------------------------------------------------------

function Research() {
  ui.tick.value;
  const game = ref.game;
  const sim = game.sim;
  const tiers = [0, 1, 2, 3];
  return (
    <Window title={t('Research')} sub={t('Spend credits on permanent upgrades. Tiers open as the Engine grows. Balance ${amount}', { amount: fmt(sim.credits) })}>
      <div class="tiers">
        {tiers.map((tier) => {
          const locked = tier > sim.phase;
          return (
            <div class="tier-row" key={tier}>
              <div class={`tier-name ${locked ? 'locked' : ''}`}>
                {t('Tier')}
                <b>{['0', 'I', 'II', 'III'][tier]}</b>
                {locked ? t('After Phase {n}', { n: PHASES[tier - 1].numeral }) : t('Available')}
              </div>
              <div class="techs">
                {TECHS.filter((x) => x.tier === tier).map((tech) => {
                  const st = sim.techState(tech);
                  const afford = sim.credits >= tech.cost;
                  const cls = st === 'done' ? 'done' : st === 'locked' ? 'locked' : afford ? 'affordable' : '';
                  return (
                    <button
                      key={tech.key}
                      class={`tech ${cls}`}
                      onClick={() => {
                        if (st !== 'available') return;
                        if (!game.research(tech.key))
                          ui.notify({ kind: 'bad', title: t('Not enough credits'), text: t('{name} costs ${cost}', { name: techName(tech), cost: fmt(tech.cost) }) });
                      }}
                    >
                      <h4>{techName(tech)}</h4>
                      <div class="eff">{techEffect(tech)}</div>
                      <p>{techDesc(tech)}</p>
                      {tech.requires && st === 'locked' && !locked ? (
                        <p style={{ color: '#ffb347', margin: '-16px 0 18px' }}>{t('Needs {list}', { list: tech.requires.map((k) => (TECH[k] ? techName(TECH[k]) : k)).join(', ') })}</p>
                      ) : null}
                      <span class={`price num ${st === 'available' && !afford ? 'short' : ''}`}>{st === 'done' ? t('Researched') : `$${fmt(tech.cost)}`}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </Window>
  );
}

// ---------------------------------------------------------------------------
// Market
// ---------------------------------------------------------------------------

function Market() {
  ui.tick.value;
  const sim = ref.game.sim;
  const m = sim.market;
  const ev = m.event;
  const rows = ITEMS.filter((it) => it.tier <= Math.max(sim.phase, 0) || sim.stats.lifetimeProduced[it.id] > 0);
  return (
    <Window title={t('Market')} sub={t('Selling floods a market and lowers its price; it recovers over time. Spread your sales.')}>
      {ev ? (
        <div class="panel" style={{ padding: '10px 14px', marginBottom: '12px', display: 'flex', gap: '10px', alignItems: 'center' }}>
          <Icon k={itemIcon(ev.item)} size={34} />
          <div>
            <div class="title" style={{ color: ev.kind === 'surge' ? '#6ee391' : '#ff5f4d' }}>
              {ev.kind === 'surge' ? t('Demand surge') : t('Market glut')}: {itemName(ev.item)} x{ev.mult.toFixed(1)}
            </div>
            <div style={{ color: '#9a958c', fontSize: '12.5px' }}>{t('Ends in {s} s', { s: Math.max(0, Math.round(ev.until - sim.time)) })}</div>
          </div>
        </div>
      ) : null}
      <div class="scroll-y">
        <table class="grid">
          <thead>
            <tr>
              <th>{t('Item')}</th>
              <th class="r">{t('Base')}</th>
              <th class="r">{t('Price now')}</th>
              <th>{t('Trend (10 min)')}</th>
              <th>{t('Demand')}</th>
              <th class="r">{t('Sold / min')}</th>
              <th class="r">{t('Made / min')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((it) => {
              const p = m.price(sim, it.id);
              const d = m.demand(it.id);
              const series = m.series(it.id);
              const rel = p / (it.price * sim.mods.priceMult);
              return (
                <tr key={it.id} class={sim.stats.lifetimeProduced[it.id] > 0 ? '' : 'muted'}>
                  <td>
                    <div class="it">
                      <Icon k={itemIcon(it.id)} size={28} />
                      {itemName(it.id)}
                    </div>
                  </td>
                  <td class="r num">${it.price}</td>
                  <td class={`r num ${rel > 1.02 ? 'up' : rel < 0.9 ? 'down' : ''}`}>${p.toFixed(p < 10 ? 2 : 1)}</td>
                  <td>
                    <Spark data={series} w={110} h={22} color={rel < 0.9 ? '#ff5f4d' : '#ffb347'} />
                  </td>
                  <td style={{ width: '120px' }}>
                    <div class={`bar ${d < 0.5 ? 'red' : 'green'}`}>
                      <i style={{ width: `${Math.round(d * 100)}%` }} />
                    </div>
                  </td>
                  <td class="r num">{fmt(sim.stats.ratePerMin('sold', it.id))}</td>
                  <td class="r num">{fmt(sim.stats.ratePerMin('produced', it.id))}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Window>
  );
}

// ---------------------------------------------------------------------------
// Statistics
// ---------------------------------------------------------------------------

function Chart({ series, colors, labels }: { series: number[][]; colors: string[]; labels: string[] }) {
  const w = 600;
  const h = 200;
  const max = Math.max(1, ...series.flat());
  return (
    <svg class="chart" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none">
      {[0.25, 0.5, 0.75].map((f) => (
        <line key={f} x1="0" x2={w} y1={h * f} y2={h * f} stroke="rgba(255,255,255,0.06)" />
      ))}
      {series.map((s, k) => {
        if (s.length < 2) return null;
        const pts = s.map((v, i) => `${((i / (s.length - 1)) * w).toFixed(1)},${(h - 4 - (v / max) * (h - 12)).toFixed(1)}`);
        return (
          <g key={k}>
            {k === 0 ? <polygon points={`0,${h} ${pts.join(' ')} ${w},${h}`} fill={colors[k]} opacity="0.12" /> : null}
            <polyline points={pts.join(' ')} fill="none" stroke={colors[k]} stroke-width="2" vector-effect="non-scaling-stroke" />
          </g>
        );
      })}
      {labels.map((l, k) => (
        <text key={l} x={10 + k * 110} y="16" fill={colors[k]} font-size="12" font-family="Barlow Condensed, Fira Sans Condensed, sans-serif">
          {l}
        </text>
      ))}
      <text x={w - 8} y="16" fill="rgba(255,255,255,0.4)" font-size="11" text-anchor="end" font-family="Barlow Condensed, Fira Sans Condensed, sans-serif">
        {t('max {v}', { v: fmt(max) })}
      </text>
    </svg>
  );
}

function Stats() {
  ui.tick.value;
  const game = ref.game;
  const sim = game.sim;
  const st = sim.stats;
  const income = st.series(st.incomeHist).map((v) => v * 6);
  const supply = st.series(st.supplyHist);
  const demand = st.series(st.demandHist);
  const rows = ITEMS.filter((it) => st.lifetimeProduced[it.id] > 0 || st.ratePerMin('consumed', it.id) > 0);
  const hours = Math.floor(game.playTime / 3600);
  const mins = Math.floor((game.playTime % 3600) / 60);
  return (
    <Window title={t('Statistics')} sub={t('Last 30 minutes')}>
      <div class="stat-tiles">
        <div class="stat-tile">
          <div class="label">{t('Income')}</div>
          <div class="v num" style={{ color: '#6ee391' }}>
            {t('${v}/min', { v: fmt(st.incomePerMin()) })}
          </div>
        </div>
        <div class="stat-tile">
          <div class="label">{t('Total earned')}</div>
          <div class="v num">${fmt(sim.earned)}</div>
        </div>
        <div class="stat-tile">
          <div class="label">{t('Structures')}</div>
          <div class="v num">{sim.entities.size - 1}</div>
        </div>
        <div class="stat-tile">
          <div class="label">{t('Play time')}</div>
          <div class="v num">{t('{h}h {m}m', { h: hours, m: String(mins).padStart(2, '0') })}</div>
        </div>
      </div>
      <div class="two">
        <div>
          <span class="label">{t('Income per minute')}</span>
          <Chart series={[income]} colors={['#6ee391']} labels={[t('Income')]} />
          <span class="label" style={{ display: 'block', marginTop: '14px' }}>
            {t('Power (MW)')}
          </span>
          <Chart series={[supply, demand]} colors={['#59d6ff', '#ffb347']} labels={[t('Supply'), t('Demand')]} />
        </div>
        <div class="scroll-y">
          <table class="grid">
            <thead>
              <tr>
                <th>{t('Item')}</th>
                <th class="r">{t('Made/min')}</th>
                <th class="r">{t('Used/min')}</th>
                <th class="r">{t('Sold/min')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((it) => (
                <tr key={it.id}>
                  <td>
                    <div class="it">
                      <Icon k={itemIcon(it.id)} size={24} />
                      {itemName(it.id)}
                    </div>
                  </td>
                  <td class="r num">{fmt(st.ratePerMin('produced', it.id))}</td>
                  <td class="r num">{fmt(st.ratePerMin('consumed', it.id))}</td>
                  <td class="r num">{fmt(st.ratePerMin('sold', it.id))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </Window>
  );
}

// ---------------------------------------------------------------------------
// Contracts
// ---------------------------------------------------------------------------

function Contracts() {
  ui.tick.value;
  const sim = ref.game.sim;
  const list = sim.orders.list;
  return (
    <Window
      title={t('Contracts')}
      sub={t('Buyers pay a bonus for deliveries sold anywhere before the deadline. Fulfilled: {n}', { n: sim.orders.completed })}
      width={900}
    >
      {list.length === 0 ? <p style={{ color: '#9a958c' }}>{t('No open contracts. New offers arrive every few minutes.')}</p> : null}
      <div class="orders">
        {list.map((o) => {
          const left = Math.max(0, o.expiresAt - sim.time);
          return (
            <div class="order" key={o.id}>
              <div class="top">
                <Icon k={itemIcon(o.item)} size={44} />
                <div>
                  <div class="q num">
                    {o.delivered} / {o.qty}
                  </div>
                  <div style={{ color: '#9a958c' }}>{itemName(o.item)}</div>
                </div>
                <div class="time num">
                  {Math.floor(left / 60)}:{String(Math.floor(left % 60)).padStart(2, '0')}
                </div>
              </div>
              <div class="bar green" style={{ marginTop: '10px' }}>
                <i style={{ width: `${(o.delivered / o.qty) * 100}%` }} />
              </div>
              <div class="rw num" style={{ marginTop: '8px' }}>
                {t('Bonus +${amount}', { amount: fmt(o.reward) })}
              </div>
            </div>
          );
        })}
      </div>
    </Window>
  );
}

// ---------------------------------------------------------------------------
// Settings and help
// ---------------------------------------------------------------------------

function Seg<T extends string>({ value, options, onChange }: { value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div class="seg">
      {options.map(([v, label]) => (
        <button key={v} class={v === value ? 'on' : ''} onClick={() => onChange(v)}>
          {label}
        </button>
      ))}
    </div>
  );
}

/** Ukrainian / English switch, shown on the title screen and in Settings. */
export function LangSwitch() {
  return (
    <Seg<Lang>
      value={lang.value}
      options={[
        ['uk', 'Українська'],
        ['en', 'English'],
      ]}
      onChange={(v) => {
        setLang(v);
        ref.game?.play('ui_click');
      }}
    />
  );
}

export function SettingsBody({ inGame }: { inGame: boolean }) {
  const s = ui.settings.value;
  const game = ref.game;
  const file = useRef<HTMLInputElement>(null);
  const set = (patch: Partial<ui.Settings>) => {
    ui.updateSettings(patch);
    game.applySettings(ui.settings.value);
  };
  const slider = (key: 'master' | 'sfx' | 'music' | 'ambience', label: string) => (
    <div class="field">
      <span class="label">
        {label} {Math.round(s[key] * 100)}%
      </span>
      <input type="range" min="0" max="1" step="0.01" value={s[key]} onInput={(e) => set({ [key]: Number((e.target as HTMLInputElement).value) })} />
    </div>
  );
  return (
    <div class="settings">
      <div class="field">
        <span class="label">{t('Language')}</span>
        <LangSwitch />
      </div>
      <div class="field">
        <span class="label">{t('Graphics quality')}</span>
        <Seg
          value={s.quality}
          options={[
            ['low', t('Low')],
            ['medium', t('Medium')],
            ['high', t('High')],
            ['ultra', t('Ultra')],
          ]}
          onChange={(v) => set({ quality: v })}
        />
      </div>
      <div class="field">
        <span class="label">{t('Time of day')}</span>
        <Seg
          value={s.timeMode}
          options={[
            ['cycle', t('Cycle')],
            ['golden', t('Golden')],
            ['noon', t('Noon')],
            ['night', t('Night')],
          ]}
          onChange={(v) => set({ timeMode: v })}
        />
      </div>
      {slider('master', t('Master volume'))}
      {slider('music', t('Music'))}
      {slider('sfx', t('Effects'))}
      {slider('ambience', t('Ambience and machines'))}
      <label class="toggle">
        <input type="checkbox" checked={s.edgePan} onChange={(e) => set({ edgePan: (e.target as HTMLInputElement).checked })} />
        {t('Scroll the map at screen edges')}
      </label>
      <label class="toggle">
        <input type="checkbox" checked={s.invertOrbit} onChange={(e) => set({ invertOrbit: (e.target as HTMLInputElement).checked })} />
        {t('Invert camera rotation')}
      </label>
      <label class="toggle">
        <input type="checkbox" checked={s.showFps} onChange={(e) => set({ showFps: (e.target as HTMLInputElement).checked })} />
        {t('Show frame rate')}
      </label>
      {inGame ? (
        <div class="field" style={{ gridColumn: '1 / -1' }}>
          <span class="label">{t('Save')}</span>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <button
              class="btn"
              onClick={async () => {
                const ok = await game.save();
                ui.notify({ kind: ok ? 'good' : 'bad', title: ok ? t('Game saved') : t('Save failed') });
              }}
            >
              <Glyph name="save" size={16} /> {t('Save now')}
            </button>
            <button
              class="btn"
              onClick={() => {
                const blob = new Blob([game.exportSave()], { type: 'application/json' });
                const a = document.createElement('a');
                a.href = URL.createObjectURL(blob);
                a.download = `infinity-factory-${new Date().toISOString().slice(0, 10)}.json`;
                a.click();
                setTimeout(() => URL.revokeObjectURL(a.href), 2000);
              }}
            >
              {t('Export file')}
            </button>
            <button class="btn" onClick={() => file.current?.click()}>
              {t('Import file')}
            </button>
            <input
              ref={file}
              type="file"
              accept="application/json,.json"
              style={{ display: 'none' }}
              onChange={async (e) => {
                const f = (e.target as HTMLInputElement).files?.[0];
                if (f) game.importSave(await f.text());
              }}
            />
          </div>
          <p style={{ color: '#9a958c', fontSize: '12.5px' }}>{t('The game saves itself every 30 seconds and when you leave. Progress stays in this browser.')}</p>
        </div>
      ) : null}
    </div>
  );
}

function Settings() {
  return (
    <Window title={t('Settings')} width={760}>
      <SettingsBody inGame />
    </Window>
  );
}

function Help() {
  const keys: [string[], string][] = [
    [['W', 'A', 'S', 'D'], t('Move the camera (hold Shift for faster)')],
    [[t('Right drag')], t('Rotate the camera; right click cancels')],
    [[t('Wheel')], t('Zoom toward the cursor')],
    [[t('Left drag')], t('Pan the map when no tool is selected')],
    [['Q', 'E'], t('Turn the camera')],
    [['1', '...', '0'], t('Pick a building (see the build bar)')],
    [['R'], t('Rotate the building being placed, or the selected one')],
    [['C'], t('Copy the building under the cursor, with its recipe')],
    [['X'], t('Demolish tool: click or drag an area, full refund')],
    [['L'], t('Land view: buy sectors next to yours')],
    [['T', 'M', 'K', 'G'], t('Research, Market, Contracts, Statistics')],
    [['B'], t('Bot: plays by itself and explains each step')],
    [[t('Space')], t('Pause; [ and ] change game speed')],
    [['F'], t('Fly to the Infinity Engine')],
    [['Esc'], t('Cancel, close windows')],
  ];
  const para = (head: string, body: string, first = false) => (
    <p style={first ? { marginTop: 0 } : undefined}>
      <b style={{ color: '#ffd36b' }}>{head}</b> {body}
    </p>
  );
  return (
    <Window title={t('Controls')} sub={t('How to build')} width={820}>
      <div class="two">
        <div class="keys">
          {keys.map(([k, d]) => (
            <>
              <span>
                {k.map((x) => (
                  <kbd key={x}>{x}</kbd>
                ))}
              </span>
              <span style={{ color: '#cfc9bf' }}>{d}</span>
            </>
          ))}
        </div>
        <div style={{ color: '#cfc9bf', lineHeight: 1.55, fontSize: '13.5px' }}>
          {para(
            t('The goal.'),
            t('The Infinity Engine in the middle of the canyon asks for goods in five phases. Each phase unlocks new machines, recipes and research.'),
            true,
          )}
          {para(
            t('Belts.'),
            t('Machines accept items from any side and push products out of the side with the glowing arrow. A belt pointing into a belt from the side merges into it.'),
          )}
          {para(t('Money.'), t('Anything that reaches the Engine or a Trade Port is sold. Prices drop when you flood one market, so make many different goods.'))}
          {para(t('Status lights.'), t('Green working, amber waiting for input, orange output blocked, blue no recipe, red no resource or fuel.'))}
        </div>
      </div>
    </Window>
  );
}

export function Windows() {
  const p = ui.panel.value;
  if (p === 'research') return <Research />;
  if (p === 'market') return <Market />;
  if (p === 'stats') return <Stats />;
  if (p === 'contracts') return <Contracts />;
  if (p === 'settings') return <Settings />;
  if (p === 'help') return <Help />;
  return null;
}

// ---------------------------------------------------------------------------
// Modals
// ---------------------------------------------------------------------------

export function BoonChoice() {
  const opts = ui.boonChoice.value;
  if (!opts) return null;
  return (
    <div class="backdrop">
      <div style={{ textAlign: 'center' }}>
        <div class="label" style={{ color: '#b48cff', fontSize: '14px' }}>
          {t('Resonance {n}', { n: ref.game.sim.resonance })}
        </div>
        <h1 class="title" style={{ fontSize: '44px', margin: '6px 0 24px' }}>
          {t('Choose a boon')}
        </h1>
        <div class="boons">
          {opts.map((k) => (
            <button key={k} class="boon" onClick={() => ref.game.chooseBoon(k)}>
              <h3>{boonName(k)}</h3>
              <p>{boonDesc(k)}</p>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

export function Welcome() {
  const w = ui.welcome.value;
  if (!w || ui.screen.value !== 'game') return null;
  const h = Math.floor(w.seconds / 3600);
  const m = Math.floor((w.seconds % 3600) / 60);
  return (
    <div class="backdrop">
      <div class="panel window welcome" style={{ width: '520px', textAlign: 'center' }}>
        <div class="body" style={{ padding: '30px' }}>
          <div class="label">{t('While you were away')}</div>
          <div style={{ color: '#cfc9bf', margin: '8px 0 4px' }}>
            {h > 0 ? t('{h} h ', { h }) : ''}
            {t('{m} min of production', { m })}
            {w.capped ? t(' (offline limit reached)') : ''}
          </div>
          <div class="big num">+${fmt(w.credits)}</div>
          <p style={{ color: '#9a958c', fontSize: '13px' }}>{t('Research Night Shift to earn more while away.')}</p>
          <button class="btn primary" style={{ marginTop: '10px', width: '200px' }} onClick={() => (ui.welcome.value = null)}>
            {t('Collect')}
          </button>
        </div>
      </div>
    </div>
  );
}
