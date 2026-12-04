import { signal } from '@preact/signals';
import type { BuildingKey } from '../game/content/buildings';
import type { QualityName } from '../render/Renderer';
import type { TimeMode } from '../render/Environment';

// ---------------------------------------------------------------------------
// UI state shared between the game and the Preact interface.
// The sim itself is read directly; `tick` re-renders panels a few times/s.
// ---------------------------------------------------------------------------

export type Tool = { kind: 'none' } | { kind: 'build'; key: BuildingKey } | { kind: 'demolish' } | { kind: 'land' };
export type Panel = 'none' | 'research' | 'market' | 'stats' | 'contracts' | 'settings' | 'help';
export type Screen = 'loading' | 'title' | 'game';

export interface Note {
  id: number;
  title: string;
  text?: string;
  kind: 'info' | 'good' | 'bad' | 'phase' | 'research' | 'order';
  icon?: string;
  at: number;
}

export interface Settings {
  quality: QualityName;
  master: number;
  sfx: number;
  music: number;
  ambience: number;
  timeMode: TimeMode;
  edgePan: boolean;
  showFps: boolean;
  invertOrbit: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  quality: 'high',
  master: 0.8,
  sfx: 0.8,
  music: 0.45,
  ambience: 0.6,
  timeMode: 'cycle',
  edgePan: false,
  showFps: false,
  invertOrbit: false,
};

const SETTINGS_KEY = 'infinity-factory:settings';

function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch {
    /* ignore */
  }
  return { ...DEFAULT_SETTINGS };
}

export const settings = signal<Settings>(loadSettings());
export function updateSettings(patch: Partial<Settings>) {
  settings.value = { ...settings.value, ...patch };
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings.value));
  } catch {
    /* ignore */
  }
}

export const screen = signal<Screen>('loading');
export const loading = signal({ progress: 0, label: 'Starting' });
export const tool = signal<Tool>({ kind: 'none' });
export const rotation = signal(0);
export const selected = signal(0);
export const hovered = signal(0);
export const panel = signal<Panel>('none');
/** Bumped a few times per second so panels re-read the sim. */
export const tick = signal(0);
export const notes = signal<Note[]>([]);
export const boonChoice = signal<string[] | null>(null);
export const welcome = signal<{ seconds: number; credits: number; capped: boolean } | null>(null);
export const hint = signal<{ text: string; bad?: boolean } | null>(null);
export const paused = signal(false);
export const speed = signal(1);
export const fps = signal(0);
export const hasSave = signal(false);
export const icons = signal<Record<string, string>>({});
export const victory = signal(false);
export const phaseBanner = signal<{ phase: number; name: string; kicker?: string } | null>(null);
/** Autoplay bot: whether it is on and its latest captions, oldest first. */
export const bot = signal<{ on: boolean; lines: { id: number; text: string }[] }>({ on: false, lines: [] });

let noteId = 1;
export function notify(n: Omit<Note, 'id' | 'at'>) {
  const note: Note = { ...n, id: noteId++, at: performance.now() };
  const list = [...notes.value, note].slice(-5);
  notes.value = list;
  setTimeout(() => {
    notes.value = notes.value.filter((x) => x.id !== note.id);
  }, n.kind === 'phase' ? 9000 : 5200);
}

export function setTool(t: Tool) {
  tool.value = t;
  hint.value = null;
}
