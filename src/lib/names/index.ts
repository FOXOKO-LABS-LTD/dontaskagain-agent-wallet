// Friendly account names: «colour + animal» in the UI language at the moment the account is created — «Yellow Shark»,
// «Жёлтая акула», «Requin jaune», «黄色いサメ». Stored as typed afterwards: changing the language (or this generator)
// never renames an account; the human renames it at will. Unique among the wallet's names (case ignored).
// 0.3.30: the words are picked by unique-names-generator (MIT) from our own 12 dictionaries, seeded by the account's
// address: the animal first, then the colour, whose form follows the animal's gender (ru/de/fr/es/it/pt-BR). The same
// address gives the same name by default; «Suggest a name» walks on to the next pair of the same sequence. The colour
// is no longer the avatar's (avatars are coloured by their phrase since 0.3.30).
import { uniqueNamesGenerator } from 'unique-names-generator';
import { COLOR_IDS, type Adj, type Gender, type HueId, type NameDict, type Noun } from './types';
import { en } from './en';
import { ru } from './ru';
import { de } from './de';
import { fr } from './fr';
import { es } from './es';
import { it } from './it';
import { ptBR } from './pt-BR';
import { tr } from './tr';
import { vi } from './vi';
import { ja } from './ja';
import { ko } from './ko';
import { zhCN } from './zh-CN';

export const NAME_DICTS: Record<string, NameDict> = { en, ru, de, fr, es, it, 'pt-BR': ptBR, tr, vi, ja, ko, 'zh-CN': zhCN };

/** Pairs that read badly in any language (a «game» of self-harm, idioms of drunkenness, party symbols). */
export const SHARED_BLOCK: [HueId, string][] = [['blue', 'whale'], ['pink', 'elephant'], ['red', 'elephant'], ['blue', 'elephant'], ['red', 'eagle']];

/** en, ru, ru-RU, pt_BR, zh → the dictionary; unknown → English. */
export function dictFor(lang: string): NameDict {
  const tag = String(lang ?? '').replace('_', '-');
  if (NAME_DICTS[tag]) return NAME_DICTS[tag];
  const base = tag.split('-')[0].toLowerCase();
  const hit = Object.keys(NAME_DICTS).find((k) => k.split('-')[0].toLowerCase() === base);
  return hit ? NAME_DICTS[hit] : en;
}

const adjFor = (a: Adj, g: Gender): string => (typeof a === 'string' ? a : g === 'f' ? a[1] : g === 'n' ? a[2] ?? a[0] : a[0]);
const nounOf = (n: Noun): [string, Gender] => (typeof n === 'string' ? [n, 'm'] : n);
const cap = (s: string) => s.charAt(0).toLocaleUpperCase() + s.slice(1);

export function compose(d: NameDict, hue: HueId, animal: string): string {
  const [word, g] = nounOf(d.animals[animal]);
  const adj = adjFor(d.colors[hue], g);
  return cap(d.order === 'adj-noun' ? `${adj}${d.sep}${word}` : `${word}${d.sep}${adj}`);
}

/** EVM addresses are case-insensitive: one name for any spelling. */
const norm = (s: string) => (/^0x[0-9a-f]{40}$/i.test(s) ? s.toLowerCase() : s);

/**
 * The generator's seed for the n-th name of an address: FNV-1a of the address, then a murmur3 finaliser of (hash + n).
 * Never 0 (the generator would take Math.random for a 0 seed). The library's own string seed (a sum of character codes)
 * is not used: many addresses would share it.
 */
export function nameSeed(addr: string, n = 0): number {
  const a = norm(addr);
  let h = 0x811c9dc5;
  for (let i = 0; i < a.length; i++) { h ^= a.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  h = (h + Math.imul(n + 1, 0x9e3779b1)) | 0;
  h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16;
  return (h >>> 0) || 1;
}

/** The n-th «colour + animal» pair of an address in a dictionary: the animal first, then the colour (for its gender). */
export function pairAt(d: NameDict, addr: string, n: number): [HueId, string] {
  const out = uniqueNamesGenerator({ dictionaries: [Object.keys(d.animals), [...COLOR_IDS]], separator: '|', length: 2, seed: nameSeed(addr, n) });
  const [animal, hue] = out.split('|');
  return [hue as HueId, animal];
}

const blocked = (d: NameDict, hue: HueId, animal: string) => [...SHARED_BLOCK, ...(d.block ?? [])].some(([h, a]) => h === hue && a === animal);

export function allowed(d: NameDict, hue: HueId): string[] {
  const bad = new Set([...SHARED_BLOCK, ...(d.block ?? [])].filter(([h]) => h === hue).map(([, a]) => a));
  return Object.keys(d.animals).filter((a) => !bad.has(a));
}

/** How far «Suggest a name» walks the sequence before falling back to a number (every pair taken or blocked). */
const WALK = 600;

/**
 * A name for the account with this address (TRON, else EVM), starting at the `from`-th pair of its sequence: the first
 * pair that is not blocked and not in `taken` (case ignored). `next` — where the next suggestion starts. All taken →
 * «… 2», «… 3».
 */
export function friendlyNameAt(seed: string, lang: string, taken: Iterable<string> = [], from = 0): { name: string; next: number } {
  const d = dictFor(lang);
  const used = new Set([...taken].map((x) => x.trim().toLocaleLowerCase()));
  let first = '';
  for (let n = from; n < from + WALK; n++) {
    const [hue, animal] = pairAt(d, seed, n);
    if (blocked(d, hue, animal)) continue;
    const name = compose(d, hue, animal);
    first ||= name;
    if (!used.has(name.toLocaleLowerCase())) return { name, next: n + 1 };
  }
  for (let k = 2; ; k++) if (!used.has(`${first} ${k}`.toLocaleLowerCase())) return { name: `${first} ${k}`, next: from + WALK };
}

/** A new name for the account with this address: the first free one of its sequence (the same address → the same name). */
export function friendlyName(seed: string, lang: string, taken: Iterable<string> = []): string {
  return friendlyNameAt(seed, lang, taken).name;
}

export { COLOR_IDS };
export type { HueId };
