// UI language: twelve languages, like the site. Our own small dictionary instead of chrome.i18n
// messages.json — that one cannot switch on the fly. The default follows the browser (langOf: ru* → ru, de* → de,
// zh* → zh-CN, pt* → pt-BR, …; anything we do not have → en);
// the choice in Settings is kept in chrome.storage.local (`ui_lang`) and every open view (popup, side panel, sign
// window) and the worker switch at once through storage.onChanged — no reload.
//
// Texts that the AGENT sees (reject details we send to the Signer) are not localized: they are always built with
// `ta()` (AGENT_LANG), and the human copy of the same text goes next to them (`both()`).
import { ru } from './ru';
import { en } from './en';
import { es } from './es';
import { zhCN } from './zh-CN';
import { de } from './de';
import { fr } from './fr';
import { it } from './it';
import { ja } from './ja';
import { ko } from './ko';
import { ptBR } from './pt-BR';
import { tr } from './tr';
import { vi } from './vi';

export type Lang = 'en' | 'ru' | 'es' | 'zh-CN' | 'de' | 'fr' | 'it' | 'ja' | 'ko' | 'pt-BR' | 'tr' | 'vi';
export type LangPref = Lang | 'auto';
/** Plural forms (CLDR categories): ru needs one/few/many/other, en/de/es/fr/it/pt-BR/tr one/other, zh-CN/ja/ko/vi only
 * `other` (their `one` repeats it). `other` is the fallback of every language (fr/es/it/pt «many» = millions). */
export interface Forms { one: string; two?: string; few?: string; many?: string; other: string }
export type Entry = string | Forms;
export type Key = keyof typeof ru;
export type Params = Record<string, string | number | bigint | null | undefined>;

/** Order of the language list in Settings (English first, then Latin-script languages, then CJK). */
export const LANGS: Lang[] = ['en', 'ru', 'es', 'pt-BR', 'de', 'fr', 'it', 'tr', 'vi', 'zh-CN', 'ja', 'ko'];
/** Every language by its own name (the list must be readable whatever the current UI language). */
export const LANG_NAMES: Record<Lang, string> = {
  en: 'English', ru: 'Русский', es: 'Español', 'pt-BR': 'Português (Brasil)', de: 'Deutsch', fr: 'Français',
  it: 'Italiano', tr: 'Türkçe', vi: 'Tiếng Việt', 'zh-CN': '简体中文', ja: '日本語', ko: '한국어',
};
export const DICTS: Record<Lang, Record<string, Entry>> = { ru, en, es, 'zh-CN': zhCN, de, fr, it, ja, ko, 'pt-BR': ptBR, tr, vi };
export const isLang = (x: unknown): x is Lang => typeof x === 'string' && (LANGS as string[]).includes(x);
/** The language of texts that go to agents (reject details): fixed, never the human's UI language. */
export const AGENT_LANG: Lang = 'en'; // 0.3.12: agents get English, whatever the human's UI language
export const STORAGE_KEY = 'ui_lang';

const chromeApi = (): any => (typeof chrome !== 'undefined' ? chrome : undefined);

/** A browser language tag → our language: ru, ru-RU, ru_RU → ru; de-AT → de; es-419 → es; pt, pt-PT → pt-BR;
 * zh, zh-CN, zh-TW, zh-Hant → zh-CN (the only Chinese we have); anything else (and nothing) → en. */
export function langOf(tag: string | undefined | null): Lang {
  const m = /^([a-z]{2,3})(?:[-_]|$)/i.exec(String(tag ?? '').trim());
  const base = m?.[1].toLowerCase() ?? '';
  if (base === 'zh') return 'zh-CN';
  if (base === 'pt') return 'pt-BR';
  return base !== 'en' && isLang(base) ? base : 'en';
}
export function detectLang(): Lang {
  let tag = '';
  try { tag = chromeApi()?.i18n?.getUILanguage?.() ?? ''; } catch { /* not in an extension */ }
  if (!tag && typeof navigator !== 'undefined') tag = navigator.language ?? '';
  return langOf(tag);
}

let pref: LangPref = 'auto';
let lang: Lang = detectLang();
const listeners = new Set<(l: Lang) => void>();

export const getLang = (): Lang => lang;
export const getLangPref = (): LangPref => pref;
const LOCALES: Record<Lang, string> = {
  en: 'en-US', ru: 'ru-RU', es: 'es', 'zh-CN': 'zh-CN', de: 'de-DE', fr: 'fr-FR', it: 'it-IT', ja: 'ja-JP', ko: 'ko-KR',
  'pt-BR': 'pt-BR', tr: 'tr-TR', vi: 'vi-VN',
};
/** The Intl locale of a UI language (dates, plurals, numbers). */
export const locale = (l: Lang = lang): string => LOCALES[l] ?? 'en-US';

function apply(p: LangPref): void {
  pref = isLang(p) ? p : 'auto';
  const next = pref === 'auto' ? detectLang() : pref;
  if (typeof document !== 'undefined') document.documentElement.lang = next;
  if (next === lang) return;
  lang = next;
  listeners.forEach((f) => { try { f(lang); } catch { /* a listener must not break the others */ } });
}

/** Subscribe to language changes; returns the unsubscribe function. */
export function onLangChange(f: (l: Lang) => void): () => void { listeners.add(f); return () => { listeners.delete(f); }; }

let inited: Promise<void> | null = null;
/** Read the saved choice and follow its changes (pages and the worker call it once at start). */
export function initI18n(): Promise<void> {
  inited ??= (async () => {
    const c = chromeApi();
    try {
      const got = await c?.storage?.local?.get?.(STORAGE_KEY);
      apply(got?.[STORAGE_KEY] ?? 'auto');
    } catch { apply('auto'); }
    try {
      c?.storage?.onChanged?.addListener?.((ch: Record<string, { newValue?: unknown }>, area: string) => {
        if (area === 'local' && ch[STORAGE_KEY]) apply((ch[STORAGE_KEY].newValue as LangPref) ?? 'auto');
      });
    } catch { /* no events (tests) */ }
  })();
  return inited;
}

/** Settings → «Language»: applied here at once, saved for every other view and the worker. */
export async function setLangPref(p: LangPref): Promise<void> {
  apply(p);
  await chromeApi()?.storage?.local?.set?.({ [STORAGE_KEY]: pref });
}

const rules = new Map<Lang, Intl.PluralRules>();
export function pluralForm(l: Lang, n: number, f: Forms): string {
  let r = rules.get(l);
  if (!r) { r = new Intl.PluralRules(locale(l)); rules.set(l, r); }
  const cat = r.select(Math.abs(n)) as keyof Forms;
  return f[cat] ?? f.other;
}

/** A text of language `l`: `{name}` → params.name; an entry with plural forms picks one by `params.n`. */
export function tl(l: Lang, key: Key, p?: Params): string {
  const e = DICTS[l]?.[key] ?? DICTS.en[key] ?? DICTS.ru[key];
  if (e === undefined) return String(key);
  const s = typeof e === 'string' ? e : pluralForm(l, Number(p?.n ?? 0), e);
  return p ? s.replace(/\{(\w+)\}/g, (m, k: string) => (p[k] === undefined || p[k] === null ? m : String(p[k]))) : s;
}
/** A text in the human's language. */
export const t = (key: Key, p?: Params): string => tl(lang, key, p);
/** A text for the agent (fixed language, see AGENT_LANG). */
export const ta = (key: Key, p?: Params): string => tl(AGENT_LANG, key, p);
/** The same text for both: `message` goes to the agent, `text` is shown to the human. */
export const both = (key: Key, p?: Params): { message: string; text: string } => ({ message: ta(key, p), text: t(key, p) });
/** Dynamic keys (`status.${s}`): a key that may not exist. */
export const hasKey = (key: string): key is Key => key in DICTS.ru;
export const tk = (key: string, fallback: string, p?: Params): string => (hasKey(key) ? t(key, p) : fallback);

// ---- numbers, dates, times by the language ----
// Money and counts: the decimal mark is always «.» (as in the amounts agents send, the amount field and the explorers),
// so the thousands separator may never be «.» or «,» where the language writes «,» for decimals: «1.500» would read as
// one and a half in English and as fifteen hundred in German. Languages whose Intl grouping is «,» with a «.» decimal
// mark (en, zh-CN, ja, ko) keep «,»; every other language groups with a thin space (U+2009), as ru did since 0.3.12.
const seps = new Map<Lang, string>();
/** The thousands separator of amounts in language `l`. */
export function groupSep(l: Lang = lang): string {
  let g = seps.get(l);
  if (g === undefined) {
    const parts = new Intl.NumberFormat(locale(l)).formatToParts(1234567.5);
    const grp = parts.find((p) => p.type === 'group')?.value, dec = parts.find((p) => p.type === 'decimal')?.value;
    g = grp === ',' && dec === '.' ? ',' : '\u2009';
    seps.set(l, g);
  }
  return g;
}
/** A number (not a token amount — those stay strings, see fmtAmount): Intl digits and rounding of the language, our
 * separators (group by groupSep, decimal «.»), grouping from 1 000 in every language (es groups only from 10 000). */
export const fmtNum = (x: number, o?: Intl.NumberFormatOptions): string =>
  new Intl.NumberFormat(locale(), { useGrouping: 'always', ...o } as Intl.NumberFormatOptions).formatToParts(x)
    .map((p) => (p.type === 'group' ? groupSep() : p.type === 'decimal' ? '.' : p.value)).join('');
export function fmtDateTime(d: Date | string | number, o: Intl.DateTimeFormatOptions = { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' }): string {
  const x = d instanceof Date ? d : new Date(d);
  return Number.isNaN(x.getTime()) ? '' : x.toLocaleString(locale(), o);
}
export function fmtClock(d: Date | string | number): string {
  const x = d instanceof Date ? d : new Date(d);
  return Number.isNaN(x.getTime()) ? '' : x.toLocaleTimeString(locale());
}
