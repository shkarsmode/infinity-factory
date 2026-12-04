import '@fontsource/barlow/400.css';
import '@fontsource/barlow/500.css';
import '@fontsource/barlow/600.css';
import '@fontsource/barlow-condensed/500.css';
import '@fontsource/barlow-condensed/600.css';
import '@fontsource/barlow-condensed/700.css';
import '@fontsource/barlow-condensed/800.css';
// Barlow has no Cyrillic; Fira Sans fills in the Ukrainian letters.
import '@fontsource/fira-sans/cyrillic-400.css';
import '@fontsource/fira-sans/cyrillic-500.css';
import '@fontsource/fira-sans/cyrillic-600.css';
import '@fontsource/fira-sans-condensed/cyrillic-500.css';
import '@fontsource/fira-sans-condensed/cyrillic-600.css';
import '@fontsource/fira-sans-condensed/cyrillic-700.css';
import '@fontsource/fira-sans-condensed/cyrillic-800.css';
import './ui/style.css';
import { render } from 'preact';
import { Game } from './game/Game';
import { lang, t } from './i18n';
import { App } from './ui/App';
import { ref } from './ui/ref';

document.documentElement.lang = lang.value;
const canvas = document.getElementById('view') as HTMLCanvasElement;
const uiRoot = document.getElementById('ui')!;
const floaters = document.createElement('div');
floaters.id = 'floaters';
document.body.insertBefore(floaters, uiRoot);

render(<App />, uiRoot);

try {
  const game = new Game(canvas, floaters);
  ref.game = game;
  if (import.meta.env.DEV) (window as unknown as { game: Game }).game = game;
  game.boot().catch((err) => fail(err));
} catch (err) {
  fail(err);
}

function fail(err: unknown) {
  console.error(err);
  uiRoot.innerHTML = `<div class="loading"><div class="box"><div class="logo"><span class="a" style="font-size:40px">Infinity </span><span class="b" style="font-size:40px">Factory</span></div><p style="color:#cfc9bf;margin-top:24px;line-height:1.5">${t('This game needs WebGL 2. Please try a recent Chrome, Edge, Firefox or Safari with hardware acceleration enabled.')}</p><p style="color:#5f5b55;font-size:12px">${String((err as Error)?.message ?? err).replace(/</g, '&lt;')}</p></div></div>`;
}
