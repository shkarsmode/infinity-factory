import { useState } from 'preact/hooks';
import { InfinityMark } from './glyphs';
import { BuildBar, Hint, Notes, Objective, PhaseBanner, TopBar } from './hud';
import { Inspector } from './inspector';
import { ref } from './ref';
import * as ui from './store';
import { BoonChoice, SettingsBody, Welcome, Windows } from './windows';

function Loading() {
  const l = ui.loading.value;
  return (
    <div class="loading">
      <div class="box">
        <InfinityMark />
        <div class="logo" style={{ marginTop: '14px' }}>
          <span class="a" style={{ fontSize: '40px' }}>
            Infinity{' '}
          </span>
          <span class="b" style={{ fontSize: '40px' }}>
            Factory
          </span>
        </div>
        <div class="bar">
          <i style={{ width: `${l.progress * 100}%` }} />
        </div>
        <div class="lbl">{l.label}</div>
      </div>
    </div>
  );
}

function Title() {
  const [confirm, setConfirm] = useState(false);
  const [settings, setSettings] = useState(false);
  const has = ui.hasSave.value;
  const game = ref.game;
  return (
    <div class="title-screen">
      <div class="logo">
        <div class="a">Infinity</div>
        <div class="b">Factory</div>
      </div>
      <p class="tagline">Drill the canyon, smelt, press and assemble. Wire a factory that never sleeps, and feed the Engine that builds infinity.</p>
      <div class="menu">
        {has ? (
          <button class="btn primary" onClick={() => game.start(false)}>
            Continue
          </button>
        ) : null}
        {confirm ? (
          <div class="panel" style={{ padding: '14px 16px' }}>
            <div style={{ marginBottom: '10px', color: '#cfc9bf' }}>Start over? Your current factory will be replaced.</div>
            <div style={{ display: 'flex', gap: '8px' }}>
              <button class="btn danger" style={{ flex: 1 }} onClick={() => game.start(true)}>
                New game
              </button>
              <button class="btn" style={{ flex: 1 }} onClick={() => setConfirm(false)}>
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <button class={`btn ${has ? '' : 'primary'}`} onClick={() => (has ? setConfirm(true) : game.start(true))}>
            New game
          </button>
        )}
        <button class="btn" onClick={() => setSettings(true)}>
          Settings
        </button>
      </div>
      <div class="foot">Open source. Every model, texture and sound is generated in your browser. Progress saves automatically.</div>
      {settings ? (
        <div class="backdrop" onMouseDown={(e) => e.target === e.currentTarget && setSettings(false)}>
          <div class="panel window" style={{ width: 'min(760px, calc(100vw - 60px))' }}>
            <header>
              <h2>Settings</h2>
              <button class="btn close" style={{ marginLeft: 'auto' }} onClick={() => setSettings(false)}>
                Done
              </button>
            </header>
            <div class="body">
              <SettingsBody inGame={false} />
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function Fps() {
  if (!ui.settings.value.showFps) return null;
  return <div class="fps">{ui.fps.value} FPS</div>;
}

export function App() {
  const s = ui.screen.value;
  if (s === 'loading') return <Loading />;
  if (s === 'title') return <Title />;
  return (
    <>
      <TopBar />
      <Objective />
      <Inspector />
      <Notes />
      <BuildBar />
      <PhaseBanner />
      {ui.paused.value ? <div class="paused-tag">PAUSED</div> : null}
      <Windows />
      <BoonChoice />
      <Welcome />
      <Hint />
      <Fps />
    </>
  );
}
