import { ITEMS } from '../game/content/items';
import { PHASES } from '../game/content/progression';
import { perMinute, recipesFor } from '../game/content/recipes';
import { fmt } from '../game/Game';
import { EngineCore, Extractor, Generator, Junction, Machine, Router, Solar, STATUS_LABEL, Storage, STORAGE_CAP, TradePort } from '../game/sim/entities';
import { Glyph } from './glyphs';
import { Icon, itemIcon } from './hud';
import { ref } from './ref';
import * as ui from './store';

function Chip({ item, text, sub }: { item: number; text: string; sub?: string }) {
  return (
    <span class="chip" title={ITEMS[item].name}>
      <Icon k={itemIcon(item)} size={26} />
      <span class="num">{text}</span>
      {sub ? <span class="sub">{sub}</span> : null}
    </span>
  );
}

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
          <span class="label">Recipe</span>
          <div class="recipes">
            {all.map((rc) => {
              const ok = sim.recipeUnlocked(rc);
              return (
                <button
                  key={rc.key}
                  class={`recipe ${rc === r ? 'on' : ''} ${ok ? '' : 'locked'}`}
                  title={ok ? ITEMS[rc.output[0]].name : 'Locked: complete more Engine phases'}
                  onClick={() => {
                    if (!ok) return game.play('ui_error');
                    sim.setRecipe(e.id, rc);
                    game.play('ui_click');
                  }}
                >
                  <Icon k={itemIcon(rc.output[0])} size={36} />
                  {ITEMS[rc.output[0]].name}
                </button>
              );
            })}
          </div>
        </div>
        {r ? (
          <div class="section">
            <span class="label">
              Production  {(r.time / mult).toFixed(1)} s per cycle
            </span>
            <div class="flow">
              {r.inputs.map(([it, n], k) => (
                <Chip key={it} item={it} text={`${e.inv[k] ?? 0}/${n}`} sub={`${fmt(perMinute(r, n) * mult)}/min`} />
              ))}
              <span class="arrow">
                <Glyph name="play" size={14} />
              </span>
              <Chip item={r.output[0]} text={`x${r.output[1]}`} sub={`${fmt(perMinute(r, r.output[1]) * mult)}/min`} />
            </div>
            <div class="bar green" style={{ marginTop: '10px' }}>
              <i style={{ width: `${e.cycleProgress() * 100}%`, transition: 'none' }} />
            </div>
            <div class="kv" style={{ marginTop: '10px' }}>
              <span>Output buffer</span>
              <span>
                {e.out} / {e.outCap}
              </span>
              <span>Crafted</span>
              <span>{fmt(e.crafted)}</span>
              <span>Power</span>
              <span>{def.power} MW</span>
            </div>
          </div>
        ) : null}
      </>
    );
  } else if (e instanceof Extractor) {
    const res = e.resource;
    body = (
      <div class="section">
        <span class="label">Extraction</span>
        {res >= 0 ? (
          <div class="flow">
            <Chip item={res} text={ITEMS[res].name} sub={`${e.tiles} tiles`} />
          </div>
        ) : (
          <p style={{ color: '#ff5f4d' }}>No ore under this extractor.</p>
        )}
        <div class="kv" style={{ marginTop: '10px' }}>
          <span>Rate</span>
          <span>{fmt(e.rate(sim) * 60 * (e.drawing ? sim.powerSat : 1))}/min</span>
          <span>Buffer</span>
          <span>
            {e.out} / {e.outCap}
          </span>
          <span>Power</span>
          <span>{def.power} MW</span>
        </div>
      </div>
    );
  } else if (e instanceof Generator) {
    body = (
      <div class="section">
        <span class="label">Generator</span>
        <div class="flow">
          <Chip item={e.fuelItem} text={`${e.fuel} / ${e.fuelCap}`} sub="fuel" />
        </div>
        <div class="bar" style={{ marginTop: '10px' }}>
          <i style={{ width: `${(e.fuel / e.fuelCap) * 100}%` }} />
        </div>
        <div class="kv" style={{ marginTop: '10px' }}>
          <span>Output</span>
          <span>{fmt(def.powerGen * sim.mods.powerMult)} MW</span>
          <span>Load</span>
          <span>{Math.round(e.load * 100)}%</span>
          <span>Burn time</span>
          <span>{e.burnTime} s per unit</span>
        </div>
      </div>
    );
  } else if (e instanceof Storage) {
    const contents = [...e.contents().entries()].sort((a, b) => b[1] - a[1]);
    body = (
      <div class="section">
        <span class="label">
          Contents {e.count} / {STORAGE_CAP}
        </span>
        <div class="bar cyan">
          <i style={{ width: `${(e.count / STORAGE_CAP) * 100}%` }} />
        </div>
        <div class="flow" style={{ marginTop: '10px' }}>
          {contents.length ? contents.map(([it, n]) => <Chip key={it} item={it} text={String(n)} />) : <span style={{ color: '#9a958c' }}>Empty</span>}
        </div>
      </div>
    );
  } else if (e instanceof TradePort) {
    body = (
      <div class="section">
        <span class="label">Cargo</span>
        <div class="kv">
          <span>In the next pod</span>
          <span>{e.pending} items</span>
          <span>Pod value</span>
          <span>${fmt(e.pendingValue)}</span>
          <span>Launches</span>
          <span>{e.launches}</span>
        </div>
        <p style={{ color: '#9a958c', fontSize: '12.5px', lineHeight: 1.4 }}>Every item is sold the moment it arrives, at the current market price.</p>
      </div>
    );
  } else if (e instanceof EngineCore) {
    const reqs = sim.currentReqs();
    const phase = PHASES[sim.phase];
    body = (
      <div class="section">
        <span class="label">{phase ? `Phase ${phase.numeral}: ${phase.name}` : `Resonance ${sim.resonance + 1}`}</span>
        {phase ? <p style={{ color: '#cfc9bf', margin: '0 0 8px', lineHeight: 1.4 }}>{phase.flavor}</p> : null}
        {reqs.map(([it, n], i) => (
          <div key={it} style={{ marginBottom: '8px' }}>
            <div class="flow">
              <Chip item={it} text={`${fmt(Math.min(n, sim.progress[i] ?? 0))} / ${fmt(n)}`} sub={ITEMS[it].name} />
            </div>
            <div class="bar">
              <i style={{ width: `${(Math.min(n, sim.progress[i] ?? 0) / n) * 100}%` }} />
            </div>
          </div>
        ))}
        {phase ? (
          <div class="kv" style={{ marginTop: '8px' }}>
            <span>Unlocks</span>
            <span style={{ fontSize: '12.5px' }}>{phase.unlocks.join(', ')}</span>
          </div>
        ) : null}
        <div class="kv" style={{ marginTop: '8px' }}>
          <span>Grid contribution</span>
          <span>{fmt(sim.mods.engineBasePower * sim.mods.powerMult)} MW</span>
        </div>
      </div>
    );
  } else if (e instanceof Router || e instanceof Junction || e instanceof Solar) {
    body = (
      <div class="section">
        <p style={{ color: '#cfc9bf', lineHeight: 1.45, margin: 0 }}>{def.desc}</p>
        {e instanceof Router ? (
          <div class="kv" style={{ marginTop: '10px' }}>
            <span>Belts in</span>
            <span>{e.inputs.length}</span>
            <span>Belts out</span>
            <span>{e.outputs.length}</span>
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div class="panel inspector" key={id}>
      <div class="head">
        <Icon k={def.key} size={64} />
        <div>
          <h2>{def.name}</h2>
          <div class={`status s${e.status}`}>
            <i />
            {def.key === 'engine'
              ? `${sim.phase < PHASES.length ? `Phase ${PHASES[sim.phase].numeral}` : `Resonance ${sim.resonance + 1}`}  ${Math.floor(sim.phaseFraction() * 100)}% built`
              : STATUS_LABEL[e.status]}
          </div>
        </div>
        <button class="icon-btn" style={{ marginLeft: 'auto', alignSelf: 'flex-start' }} onClick={() => (ui.selected.value = 0)} title="Close (Esc)">
          <Glyph name="close" size={16} />
        </button>
      </div>
      {body}
      {def.buildable ? (
        <div class="row-btns">
          <button class="btn" onClick={() => sim.rotate(e.id)} title="Rotate (R)">
            <Glyph name="rotate" size={16} /> Rotate
          </button>
          <button
            class="btn"
            onClick={() => {
              ui.setTool({ kind: 'build', key: def.key });
              ui.rotation.value = e.rot;
              ui.selected.value = 0;
            }}
            title="Build another (C)"
          >
            <Glyph name="copy" size={16} /> Copy
          </button>
          <button
            class="btn danger"
            onClick={() => {
              sim.remove(e.id);
              ui.selected.value = 0;
            }}
            title="Demolish (Del), full refund"
          >
            <Glyph name="demolish" size={16} /> ${fmt(def.cost)}
          </button>
        </div>
      ) : null}
    </div>
  );
}
