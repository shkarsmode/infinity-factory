import { PHASES } from '../game/content/progression';
import { perMinute, recipesFor } from '../game/content/recipes';
import { fmt } from '../game/Game';
import { EngineCore, Extractor, Generator, Junction, Machine, Router, Solar, STATUS_LABEL, Storage, STORAGE_CAP, TradePort } from '../game/sim/entities';
import { bDesc, bName, count, itemName, phaseFlavor, phaseName, phaseUnlocks, statusLabel, t } from '../i18n';
import { Glyph } from './glyphs';
import { Icon, itemIcon } from './hud';
import { ref } from './ref';
import * as ui from './store';

function Chip({ item, text, sub }: { item: number; text: string; sub?: string }) {
  return (
    <span class="chip" title={itemName(item)}>
      <Icon k={itemIcon(item)} size={26} />
      <span class="num">{text}</span>
      {sub ? <span class="sub">{sub}</span> : null}
    </span>
  );
}

const perMin = (v: number) => t('{v}/min', { v: fmt(v) });
const mw = (v: number) => t('{n} MW', { n: fmt(v) });

export function Inspector() {
  ui.tick.value;
  const id = ui.selected.value;
  const game = ref.game;
  const sim = game.sim;
  const e = id ? sim.entities.get(id) : undefined;
  if (!e) return null;
  const def = e.def;
  const mult = sim.mods.machineMult * (e.drawing ? sim.powerSat : 1);

  let body = null;
  if (e instanceof Machine) {
    const all = recipesFor(def.key);
    const r = e.recipe;
    body = (
      <>
        <div class="section">
          <span class="label">{t('Recipe')}</span>
          <div class="recipes">
            {all.map((rc) => {
              const ok = sim.recipeUnlocked(rc);
              return (
                <button
                  key={rc.key}
                  class={`recipe ${rc === r ? 'on' : ''} ${ok ? '' : 'locked'}`}
                  title={ok ? itemName(rc.output[0]) : t('Locked: complete more Engine phases')}
                  onClick={() => {
                    if (!ok) return game.play('ui_error');
                    sim.setRecipe(e.id, rc);
                    game.play('ui_click');
                  }}
                >
                  <Icon k={itemIcon(rc.output[0])} size={36} />
                  {itemName(rc.output[0])}
                </button>
              );
            })}
          </div>
        </div>
        {r ? (
          <div class="section">
            <span class="label">{t('Production  {s} s per cycle', { s: (r.time / mult).toFixed(1) })}</span>
            <div class="flow">
              {r.inputs.map(([it, n], k) => (
                <Chip key={it} item={it} text={`${e.inv[k] ?? 0}/${n}`} sub={perMin(perMinute(r, n) * mult)} />
              ))}
              <span class="arrow">
                <Glyph name="play" size={14} />
              </span>
              <Chip item={r.output[0]} text={`x${r.output[1]}`} sub={perMin(perMinute(r, r.output[1]) * mult)} />
            </div>
            <div class="bar green" style={{ marginTop: '10px' }}>
              <i style={{ width: `${e.cycleProgress() * 100}%`, transition: 'none' }} />
            </div>
            <div class="kv" style={{ marginTop: '10px' }}>
              <span>{t('Output buffer')}</span>
              <span>
                {e.out} / {e.outCap}
              </span>
              <span>{t('Crafted')}</span>
              <span>{fmt(e.crafted)}</span>
              <span>{t('Power')}</span>
              <span>{mw(def.power)}</span>
            </div>
          </div>
        ) : null}
      </>
    );
  } else if (e instanceof Extractor) {
    const res = e.resource;
    body = (
      <div class="section">
        <span class="label">{t('Extraction')}</span>
        {res >= 0 ? (
          <div class="flow">
            <Chip item={res} text={itemName(res)} sub={count(e.tiles, 'tile')} />
          </div>
        ) : (
          <p style={{ color: '#ff5f4d' }}>{t('No ore under this extractor.')}</p>
        )}
        <div class="kv" style={{ marginTop: '10px' }}>
          <span>{t('Rate')}</span>
          <span>{perMin(e.rate(sim) * 60 * (e.drawing ? sim.powerSat : 1))}</span>
          <span>{t('Buffer')}</span>
          <span>
            {e.out} / {e.outCap}
          </span>
          <span>{t('Power')}</span>
          <span>{mw(def.power)}</span>
        </div>
      </div>
    );
  } else if (e instanceof Generator) {
    body = (
      <div class="section">
        <span class="label">{t('Generator')}</span>
        <div class="flow">
          <Chip item={e.fuelItem} text={`${e.fuel} / ${e.fuelCap}`} sub={t('fuel')} />
        </div>
        <div class="bar" style={{ marginTop: '10px' }}>
          <i style={{ width: `${(e.fuel / e.fuelCap) * 100}%` }} />
        </div>
        <div class="kv" style={{ marginTop: '10px' }}>
          <span>{t('Output')}</span>
          <span>{mw(def.powerGen * sim.mods.powerMult)}</span>
          <span>{t('Load')}</span>
          <span>{Math.round(e.load * 100)}%</span>
          <span>{t('Burn time')}</span>
          <span>{t('{s} s per unit', { s: e.burnTime })}</span>
        </div>
      </div>
    );
  } else if (e instanceof Storage) {
    const contents = [...e.contents().entries()].sort((a, b) => b[1] - a[1]);
    body = (
      <div class="section">
        <span class="label">{t('Contents {n} / {cap}', { n: e.count, cap: STORAGE_CAP })}</span>
        <div class="bar cyan">
          <i style={{ width: `${(e.count / STORAGE_CAP) * 100}%` }} />
        </div>
        <div class="flow" style={{ marginTop: '10px' }}>
          {contents.length ? contents.map(([it, n]) => <Chip key={it} item={it} text={String(n)} />) : <span style={{ color: '#9a958c' }}>{t('Empty')}</span>}
        </div>
      </div>
    );
  } else if (e instanceof TradePort) {
    body = (
      <div class="section">
        <span class="label">{t('Cargo')}</span>
        <div class="kv">
          <span>{t('In the next pod')}</span>
          <span>{count(e.pending, 'item')}</span>
          <span>{t('Pod value')}</span>
          <span>${fmt(e.pendingValue)}</span>
          <span>{t('Launches')}</span>
          <span>{e.launches}</span>
        </div>
        <p style={{ color: '#9a958c', fontSize: '12.5px', lineHeight: 1.4 }}>{t('Every item is sold the moment it arrives, at the current market price.')}</p>
      </div>
    );
  } else if (e instanceof EngineCore) {
    const reqs = sim.currentReqs();
    const phase = PHASES[sim.phase];
    body = (
      <div class="section">
        <span class="label">{phase ? t('Phase {n}: {name}', { n: phase.numeral, name: phaseName(sim.phase) }) : t('Resonance {n}', { n: sim.resonance + 1 })}</span>
        {phase ? <p style={{ color: '#cfc9bf', margin: '0 0 8px', lineHeight: 1.4 }}>{phaseFlavor(sim.phase)}</p> : null}
        {reqs.map(([it, n], i) => (
          <div key={it} style={{ marginBottom: '8px' }}>
            <div class="flow">
              <Chip item={it} text={`${fmt(Math.min(n, sim.progress[i] ?? 0))} / ${fmt(n)}`} sub={itemName(it)} />
            </div>
            <div class="bar">
              <i style={{ width: `${(Math.min(n, sim.progress[i] ?? 0) / n) * 100}%` }} />
            </div>
          </div>
        ))}
        {phase ? (
          <div class="kv" style={{ marginTop: '8px' }}>
            <span>{t('Unlocks')}</span>
            <span style={{ fontSize: '12.5px' }}>{phaseUnlocks(sim.phase).join(', ')}</span>
          </div>
        ) : null}
        <div class="kv" style={{ marginTop: '8px' }}>
          <span>{t('Grid contribution')}</span>
          <span>{mw(sim.mods.engineBasePower * sim.mods.powerMult)}</span>
        </div>
      </div>
    );
  } else if (e instanceof Router || e instanceof Junction || e instanceof Solar) {
    body = (
      <div class="section">
        <p style={{ color: '#cfc9bf', lineHeight: 1.45, margin: 0 }}>{bDesc(def)}</p>
        {e instanceof Router ? (
          <div class="kv" style={{ marginTop: '10px' }}>
            <span>{t('Belts in')}</span>
            <span>{e.inputs.length}</span>
            <span>{t('Belts out')}</span>
            <span>{e.outputs.length}</span>
          </div>
        ) : null}
      </div>
    );
  }

  const engineStatus = () =>
    t('{phase}  {pct}% built', {
      phase: sim.phase < PHASES.length ? t('Phase {n}', { n: PHASES[sim.phase].numeral }) : t('Resonance {n}', { n: sim.resonance + 1 }),
      pct: Math.floor(sim.phaseFraction() * 100),
    });

  return (
    <div class="panel inspector" key={id}>
      <div class="head">
        <Icon k={def.key} size={64} />
        <div>
          <h2>{bName(def)}</h2>
          <div class={`status s${e.status}`}>
            <i />
            {def.key === 'engine' ? engineStatus() : statusLabel(e.status, STATUS_LABEL[e.status])}
          </div>
        </div>
        <button class="icon-btn" style={{ marginLeft: 'auto', alignSelf: 'flex-start' }} onClick={() => (ui.selected.value = 0)} title={t('Close (Esc)')}>
          <Glyph name="close" size={16} />
        </button>
      </div>
      {body}
      {def.buildable ? (
        <div class="row-btns">
          <button class="btn" onClick={() => sim.rotate(e.id)} title={t('Rotate (R)')}>
            <Glyph name="rotate" size={16} /> {t('Rotate')}
          </button>
          <button
            class="btn"
            onClick={() => {
              ui.setTool({ kind: 'build', key: def.key });
              ui.rotation.value = e.rot;
              ui.selected.value = 0;
            }}
            title={t('Build another (C)')}
          >
            <Glyph name="copy" size={16} /> {t('Copy')}
          </button>
          <button
            class="btn danger"
            onClick={() => {
              sim.remove(e.id);
              ui.selected.value = 0;
            }}
            title={t('Demolish (Del), full refund')}
          >
            <Glyph name="demolish" size={16} /> ${fmt(def.cost)}
          </button>
        </div>
      ) : null}
    </div>
  );
}
