// Friendly account names (0.3.29): «colour + animal» in the UI language at the moment the account is created —
// «Yellow Shark», «Жёлтая акула», «Requin jaune», «黄色いサメ». The colour is the hue of the account's avatar (the same
// address hash, lib/avatar), so the name and the picture match. Stored as typed afterwards: changing the language
// never renames an account; the human renames it at will. Unique among the wallet's names (case ignored).
import { hueOf, seedHash, HUE_IDS, type HueId } from '../avatar';
import type { Adj, Gender, NameDict, Noun } from './types';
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

export function allowed(d: NameDict, hue: HueId): string[] {
  const bad = new Set([...SHARED_BLOCK, ...(d.block ?? [])].filter(([h]) => h === hue).map(([, a]) => a));
  return Object.keys(d.animals).filter((a) => !bad.has(a));
}

/**
 * A new name for the account with this address (TRON, else EVM). Same address and language → the same first choice;
 * a name already in `taken` → the next animal of the same colour; all taken → «… 2», «… 3».
 */
export function friendlyName(seed: string, lang: string, taken: Iterable<string> = []): string {
  const d = dictFor(lang);
  const hue = hueOf(seed);
  const used = new Set([...taken].map((x) => x.trim().toLocaleLowerCase()));
  const list = allowed(d, hue);
  const start = seedHash(seed, 11) % list.length;
  for (let i = 0; i < list.length; i++) {
    const n = compose(d, hue, list[(start + i) % list.length]);
    if (!used.has(n.toLocaleLowerCase())) return n;
  }
  const first = compose(d, hue, list[start]);
  for (let k = 2; ; k++) if (!used.has(`${first} ${k}`.toLocaleLowerCase())) return `${first} ${k}`;
}

export { HUE_IDS };
