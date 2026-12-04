import { describe, expect, it } from 'vitest';
import { BUILDINGS, CATEGORIES } from '../src/game/content/buildings';
import { ITEMS } from '../src/game/content/items';
import { BOON, PHASES, TECHS } from '../src/game/content/progression';
import { STATUS_LABEL } from '../src/game/sim/entities';
import { TUTORIAL } from '../src/game/sim/tutorial';
import { count, setLang, t } from '../src/i18n';
import { UK_BOONS, UK_BUILDINGS, UK_CATEGORIES, UK_ITEMS, UK_PHASES, UK_STATUS, UK_TECHS, UK_TUTORIAL, UK_UI } from '../src/i18n/uk';

// Every interface string the code passes to t() needs a Ukrainian line, and
// every piece of content needs a name. Read the sources as text to find them.
const sources = import.meta.glob('../src/**/*.{ts,tsx}', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

function keysInSource(): Map<string, string> {
  const found = new Map<string, string>();
  const add = (re: RegExp, file: string, text: string) => {
    for (const m of text.matchAll(re)) found.set(m[1].replace(/\\'/g, "'"), file);
  };
  for (const [file, text] of Object.entries(sources)) {
    if (file.includes('/i18n/')) continue;
    add(/\bt\(\s*'((?:[^'\\]|\\.)*)'/g, file, text);
    // Strings that reach t() through a variable.
    add(/\bstep\([\d.]+,\s*'([^']+)'/g, file, text);
    add(/\bkicker: '([^']+)'/g, file, text);
    add(/\breason: '([^']+)'/g, file, text);
    add(/\blabel: '([^']+)'/g, file, text);
  }
  return found;
}

const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe('Ukrainian translation', () => {
  it('has a line for every interface string', () => {
    const keys = keysInSource();
    expect(keys.size).toBeGreaterThan(150);
    const missing = [...keys].filter(([k]) => !(k in UK_UI)).map(([k, f]) => `${f}: ${k}`);
    expect(missing).toEqual([]);
  });

  it('keeps every placeholder', () => {
    const bad = Object.entries(UK_UI)
      .filter(([en, uk]) => placeholders(en).join() !== placeholders(uk).join())
      .map(([en]) => en);
    expect(bad).toEqual([]);
  });

  it('names every item, building, category, tech, phase, boon, status and objective', () => {
    expect(ITEMS.filter((i) => !UK_ITEMS[i.key]).map((i) => i.key)).toEqual([]);
    expect(BUILDINGS.filter((b) => !UK_BUILDINGS[b.key]).map((b) => b.key)).toEqual([]);
    expect(CATEGORIES.filter((c) => !UK_CATEGORIES[c.key]).map((c) => c.key)).toEqual([]);
    expect(TECHS.filter((x) => !UK_TECHS[x.key]).map((x) => x.key)).toEqual([]);
    expect(UK_PHASES.length).toBe(PHASES.length);
    PHASES.forEach((p, i) => expect(UK_PHASES[i][2].length).toBe(p.unlocks.length));
    expect(Object.keys(BOON).filter((k) => !UK_BOONS[k])).toEqual([]);
    expect(UK_STATUS.length).toBe(Object.keys(STATUS_LABEL).length);
    expect(TUTORIAL.filter((s) => !UK_TUTORIAL[s.key]).map((s) => s.key)).toEqual([]);
  });

  it('uses plain hyphens, never long dashes', () => {
    const all = JSON.stringify([UK_UI, UK_ITEMS, UK_BUILDINGS, UK_CATEGORIES, UK_TECHS, UK_PHASES, UK_BOONS, UK_STATUS, UK_TUTORIAL]);
    // En dash and em dash, spelled by code point so this file holds neither.
    const dashes = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`);
    expect(all).not.toMatch(dashes);
  });

  it('fills placeholders and counts nouns in both languages', () => {
    setLang('uk');
    expect(t('Need ${cost}', { cost: '1,200' })).toBe('Потрібно $1,200');
    expect([1, 2, 5, 11, 21, 104].map((n) => count(n, 'tile'))).toEqual([
      '1 клітинка',
      '2 клітинки',
      '5 клітинок',
      '11 клітинок',
      '21 клітинка',
      '104 клітинки',
    ]);
    setLang('en');
    expect(t('Need ${cost}', { cost: '1,200' })).toBe('Need $1,200');
    expect(count(1, 'conveyor')).toBe('1 conveyor');
    expect(count(3, 'conveyor')).toBe('3 conveyors');
    setLang('uk');
  });
});
