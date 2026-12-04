import { signal } from '@preact/signals';
import type { BuildingDef, Category } from '../game/content/buildings';
import { ITEMS } from '../game/content/items';
import { BOON, PHASES, type TechDef } from '../game/content/progression';
import { UK_BOONS, UK_BUILDINGS, UK_CATEGORIES, UK_ITEMS, UK_PHASES, UK_STATUS, UK_TECHS, UK_TUTORIAL, UK_UI } from './uk';

// ---------------------------------------------------------------------------
// Interface language. English text is the key; Ukrainian is looked up and
// falls back to English when a line is missing.
// ---------------------------------------------------------------------------

export type Lang = 'uk' | 'en';
const LANG_KEY = 'infinity-factory:lang';

function initialLang(): Lang {
  try {
    const v = localStorage.getItem(LANG_KEY);
    if (v === 'uk' || v === 'en') return v;
  } catch {
    /* storage unavailable */
  }
  return 'uk';
}

export const lang = signal<Lang>(initialLang());

export function setLang(l: Lang) {
  lang.value = l;
  try {
    localStorage.setItem(LANG_KEY, l);
  } catch {
    /* ignore */
  }
  if (typeof document !== 'undefined') document.documentElement.lang = l;
}

type Params = Record<string, string | number>;

const fill = (s: string, p?: Params) => (p ? s.replace(/\{(\w+)\}/g, (m, k: string) => (k in p ? String(p[k]) : m)) : s);

const uk = () => lang.value === 'uk';

/** Translate an interface string; {name} placeholders are filled from params. */
export function t(en: string, p?: Params): string {
  return fill(uk() ? (UK_UI[en] ?? en) : en, p);
}

// ---------------------------------------------------------------------------
// Counted nouns
// ---------------------------------------------------------------------------

const NOUNS = {
  tile: { en: ['tile', 'tiles'], uk: ['клітинка', 'клітинки', 'клітинок'] },
  conveyor: { en: ['conveyor', 'conveyors'], uk: ['конвеєр', 'конвеєри', 'конвеєрів'] },
  structure: { en: ['structure', 'structures'], uk: ['споруда', 'споруди', 'споруд'] },
  item: { en: ['item', 'items'], uk: ['предмет', 'предмети', 'предметів'] },
  junction: { en: ['junction', 'junctions'], uk: ['перехрестя', 'перехрестя', 'перехресть'] },
} as const;

export type Noun = keyof typeof NOUNS;

function ukForm(n: number, forms: readonly string[]) {
  const a = Math.abs(Math.round(n)) % 100;
  const b = a % 10;
  if (a > 10 && a < 20) return forms[2];
  if (b === 1) return forms[0];
  if (b >= 2 && b <= 4) return forms[1];
  return forms[2];
}

/** "4 tiles" or "4 клітинки". */
export function count(n: number, noun: Noun): string {
  const w = uk() ? ukForm(n, NOUNS[noun].uk) : NOUNS[noun].en[Math.round(n) === 1 ? 0 : 1];
  return `${n} ${w}`;
}

// ---------------------------------------------------------------------------
// Content names
// ---------------------------------------------------------------------------

export const itemName = (id: number) => (uk() ? UK_ITEMS[ITEMS[id].key] : undefined) ?? ITEMS[id].name;
export const bName = (def: BuildingDef) => (uk() ? UK_BUILDINGS[def.key]?.[0] : undefined) ?? def.name;
export const bDesc = (def: BuildingDef) => (uk() ? UK_BUILDINGS[def.key]?.[1] : undefined) ?? def.desc;
export const catName = (key: Category, en: string) => (uk() ? UK_CATEGORIES[key] : undefined) ?? en;
export const techName = (t: TechDef) => (uk() ? UK_TECHS[t.key]?.[0] : undefined) ?? t.name;
export const techEffect = (t: TechDef) => (uk() ? UK_TECHS[t.key]?.[1] : undefined) ?? t.effect;
export const techDesc = (t: TechDef) => (uk() ? UK_TECHS[t.key]?.[2] : undefined) ?? t.desc;
export const phaseName = (i: number) => (uk() ? UK_PHASES[i]?.[0] : undefined) ?? PHASES[i]?.name ?? '';
export const phaseFlavor = (i: number) => (uk() ? UK_PHASES[i]?.[1] : undefined) ?? PHASES[i]?.flavor ?? '';
export const phaseUnlocks = (i: number) => (uk() ? UK_PHASES[i]?.[2] : undefined) ?? PHASES[i]?.unlocks ?? [];
export const boonName = (key: string) => (uk() ? UK_BOONS[key]?.[0] : undefined) ?? BOON[key]?.name ?? key;
export const boonDesc = (key: string) => (uk() ? UK_BOONS[key]?.[1] : undefined) ?? BOON[key]?.desc ?? '';
export const statusLabel = (s: number, en: string) => (uk() ? UK_STATUS[s] : undefined) ?? en;
export const tutTitle = (step: { key: string; title: string }) => (uk() ? UK_TUTORIAL[step.key]?.[0] : undefined) ?? step.title;
export const tutHint = (step: { key: string; hint: string }) => (uk() ? UK_TUTORIAL[step.key]?.[1] : undefined) ?? step.hint;
