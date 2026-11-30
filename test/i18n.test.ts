// UI language : both dictionaries have the same keys, plural forms and placeholders; the code outside
// the dictionaries has no Cyrillic (except comments and the white list); language detection, plurals, live switch.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ru } from '../src/i18n/ru';
import { en } from '../src/i18n/en';
import { both, DICTS, fmtNum, getLang, groupSep, initI18n, LANG_NAMES, LANGS, langOf, onLangChange, setLangPref, t, ta, tl, type Entry, type Lang } from '../src/i18n';
import { fmtAmount, fmtExact, fmtUsd } from '../src/lib/portfolio';
import { guideUrl } from '../src/lib/guide';

const SRC = join(__dirname, '..', 'src');
const CYR = /[Ѐ-ӿ]/;
const placeholders = (e: Entry) => new Set([...(typeof e === 'string' ? [e] : Object.values(e)).join(' ').matchAll(/\{(\w+)\}/g)].map((m) => m[1]));

describe('dictionaries', () => {
  it('every ru key exists in en and vice versa', () => {
    const r = Object.keys(ru), e = Object.keys(en);
    expect(r.filter((k) => !(k in en)), 'missing in en').toEqual([]);
    expect(e.filter((k) => !(k in ru)), 'missing in ru').toEqual([]);
    expect(r.length).toBeGreaterThan(300);
  });
  it('no empty texts; plural forms complete (ru one/few/many/other, en one/other)', () => {
    for (const [d, need] of [[ru, ['one', 'few', 'many', 'other']], [en, ['one', 'other']]] as const) {
      for (const [k, v] of Object.entries(d as Record<string, Entry>)) {
        if (typeof v === 'string') { expect(v.trim(), k).not.toBe(''); continue; }
        for (const f of need) expect((v as any)[f], `${k}.${f}`).toBeTruthy();
      }
    }
  });
  it('the same placeholders in both languages', () => {
    const bad = Object.keys(ru).filter((k) => {
      const a = placeholders((ru as any)[k]), b = placeholders((en as any)[k]);
      return a.size !== b.size || [...a].some((x) => !b.has(x));
    });
    expect(bad).toEqual([]);
  });
  it('English has no Cyrillic', () => {
    const bad = Object.entries(en as Record<string, Entry>).filter(([, v]) => CYR.test(JSON.stringify(v))).map(([k]) => k);
    expect(bad).toEqual([]);
  });
});

// ---- the ten languages added in i18n-12-langs (I18N_LANG=de runs the checks of one language only) ----
const NEW = (LANGS.filter((l) => l !== 'en' && l !== 'ru') as Lang[]).filter((l) => !process.env.I18N_LANG || process.env.I18N_LANG === l);
/** Words that stay as they are in every language: product and protocol names, tickers, networks, formats. */
const NAMES = /Don't Ask Again|FOXOKO LABS LTD|Apache License 2\.0|GitHub|Signer|Telegram|Chrome|MCP|x402|CCTP|USDT0|USDT|USDC|TRX|ETH|TRON|EVM|CoW|LayerZero|Chainlink|sun\.io|OAuth|Claude(?:\.ai)?|ChatGPT|Codex|Ethereum|Arbitrum|Optimism|Base|Polygon|BNB Chain|BNB|Avalanche|AVAX|POL|Circle|npm|npx|JSON|HTTP|API|URL|ID|txid|nonce|ERC-20|TRC-20|SUN|Gwei|gwei|OK|PIN|QR/g;
const letters = (s: string) => s.replace(/\{\w+\}/g, '').replace(NAMES, '').replace(/[^\p{L}]/gu, '');
/** Per language: keys whose text is rightly the same as in English (each listed in src/i18n/<lang>/same.ts with why). */
const sameOf = async (l: Lang): Promise<Set<string>> => {
  if (!existsSync(join(SRC, 'i18n', l, 'same.ts'))) return new Set();
  return new Set(((await import(`../src/i18n/${l}/same.ts`)) as { sameAsEn: string[] }).sameAsEn);
};
/** CLDR plural categories a dictionary must give for its language (`many` of es/fr/it/pt-BR = millions → `other`). */
const PLURAL_NEED: Record<string, string[]> = { ru: ['one', 'few', 'many', 'other'] };
const pluralNeed = (l: Lang) => PLURAL_NEED[l] ?? ['one', 'other'];

describe.each(NEW)('dictionary %s', (l) => {
  const d = DICTS[l] as Record<string, Entry>;
  it('has every key of ru/en and nothing else', () => {
    expect(Object.keys(ru).filter((k) => !(k in d)), 'missing').toEqual([]);
    expect(Object.keys(d).filter((k) => !(k in ru)), 'extra').toEqual([]);
  });
  it('no empty texts; plural forms complete', () => {
    for (const [k, v] of Object.entries(d)) {
      if (typeof v === 'string') { expect(v.trim(), k).not.toBe(''); continue; }
      expect(typeof (en as any)[k], `${k}: plural only where en has plural`).toBe('object');
      for (const f of pluralNeed(l)) expect((v as any)[f], `${k}.${f}`).toBeTruthy();
    }
    for (const [k, v] of Object.entries(en as Record<string, Entry>)) if (typeof v === 'object') expect(typeof d[k], `${k}: en has plural forms`).toBe('object');
  });
  it('the same placeholders as en', () => {
    const bad = Object.keys(en).filter((k) => {
      const a = placeholders((en as any)[k]), b = placeholders(d[k]);
      return a.size !== b.size || [...a].some((x) => !b.has(x));
    });
    expect(bad).toEqual([]);
  });
  it('no Cyrillic', () => {
    expect(Object.entries(d).filter(([, v]) => CYR.test(JSON.stringify(v))).map(([k]) => k)).toEqual([]);
  });
  it('translated: no text equal to en, except names/tickers only and the keys in same.ts', async () => {
    const same = await sameOf(l);
    const bad = Object.keys(en).filter((k) => JSON.stringify(d[k]) === JSON.stringify((en as any)[k])
      && letters(JSON.stringify(d[k])) !== '' && !same.has(k));
    expect(bad).toEqual([]);
    // same.ts lists only keys that really are equal (no stale entries)
    expect([...same].filter((k) => JSON.stringify(d[k]) !== JSON.stringify((en as any)[k]))).toEqual([]);
  });
  it('the product name stays «Don\'t Ask Again» where en has it', () => {
    const bad = Object.keys(en).filter((k) => JSON.stringify((en as any)[k]).includes("Don't Ask Again") && !JSON.stringify(d[k]).includes("Don't Ask Again"));
    expect(bad).toEqual([]);
  });
});

/** Code without comments (block, JSX and line comments); string contents stay. */
function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .split('\n').map((l) => l.replace(/(^|[\s;,(){}\]])\/\/.*$/, '$1')).join('\n');
}
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx)$/.test(f) ? [p] : [];
  });
}
// What may keep Cyrillic outside the dictionaries: data, not UI text.
const WHITE: { file: string; line: RegExp; why: string }[] = [
  { file: 'lib/agentConnect.ts', line: /^\s*(?:[а-яё]: '[a-z]*',\s*)+$/, why: 'transliteration table for agent slugs' },
  { file: 'lib/crypto/password.ts', line: /^\s*'(?:йцукен|пароль)'|^const ROWS = |^\s*const classes = /, why: 'weak-password lists (keyboard rows, common words) and letter classes — data, not UI text' },
];

describe('no UI text outside the dictionaries', () => {
  it('no Cyrillic in src/ (comments, src/i18n and the white list aside)', () => {
    const hits: string[] = [];
    for (const f of files(SRC)) {
      const rel = relative(SRC, f).replace(/\\/g, '/');
      if (rel.startsWith('i18n/') || rel.startsWith('lib/names/')) continue; // 0.3.29: name dictionaries are words of every language
      stripComments(readFileSync(f, 'utf8')).split('\n').forEach((l, i) => {
        if (!CYR.test(l)) return;
        if (WHITE.some((w) => w.file === rel && w.line.test(l))) return;
        hits.push(`${rel}:${i + 1}: ${l.trim().slice(0, 120)}`);
      });
    }
    expect(hits).toEqual([]);
  });
  it('every literal key used in the code exists', () => {
    const used = new Set<string>();
    for (const f of files(SRC)) {
      for (const m of readFileSync(f, 'utf8').matchAll(/\b(?:t|ta|both)\(\s*'([a-zA-Z0-9_]+\.[a-zA-Z0-9_.]+)'/g)) used.add(m[1]);
    }
    expect(used.size).toBeGreaterThan(100);
    expect([...used].filter((k) => !(k in ru))).toEqual([]);
  });
});

describe('language', () => {
  it('browser tag → our language; anything we do not have → en', () => {
    for (const x of ['ru', 'ru-RU', 'ru_RU', 'RU-ru']) expect(langOf(x), x).toBe('ru');
    for (const x of ['en', 'en-US', 'uk', 'be-BY', 'pl', 'nl', '', undefined, 'rus']) expect(langOf(x as any), String(x)).toBe('en');
    const cases: [string, Lang][] = [['de', 'de'], ['de-AT', 'de'], ['es-419', 'es'], ['es_ES', 'es'], ['fr-CA', 'fr'], ['it', 'it'],
      ['ja', 'ja'], ['ko-KR', 'ko'], ['pt', 'pt-BR'], ['pt-PT', 'pt-BR'], ['pt_BR', 'pt-BR'], ['tr-TR', 'tr'], ['vi', 'vi'],
      ['zh', 'zh-CN'], ['zh-CN', 'zh-CN'], ['zh_CN', 'zh-CN'], ['zh-TW', 'zh-CN'], ['zh-Hans-CN', 'zh-CN']];
    for (const [x, want] of cases) expect(langOf(x), x).toBe(want);
  });
  it('the language list: twelve languages, each by its own name; guide links keep the site paths', () => {
    expect(LANGS).toHaveLength(12);
    expect(LANG_NAMES.de).toBe('Deutsch');
    expect(LANG_NAMES['zh-CN']).toBe('简体中文');
    expect(LANG_NAMES.ja).toBe('日本語');
    expect(guideUrl('faq', 'en')).toBe('https://dontaskagain.xyz/guide/#faq');
    expect(guideUrl('faq', 'ru')).toBe('https://dontaskagain.xyz/ru/guide/#faq');
    expect(guideUrl('faq', 'pt-BR')).toBe('https://dontaskagain.xyz/pt-br/guide/#faq');
    expect(guideUrl('faq', 'zh-CN')).toBe('https://dontaskagain.xyz/zh-cn/guide/#faq');
  });
  it('plurals and placeholders', () => {
    const k = 'settings.bookCount' as const;
    expect([1, 2, 5, 11, 21, 22, 25].map((n) => tl('ru', k, { n }))).toEqual(['1 адрес', '2 адреса', '5 адресов', '11 адресов', '21 адрес', '22 адреса', '25 адресов']);
    expect([1, 2, 5].map((n) => tl('en', k, { n }))).toEqual(['1 address', '2 addresses', '5 addresses']);
    expect(tl('en', 'book.removeConfirm', { label: 'Office' })).toBe('Remove “Office” from the book?');
  });
  it('switches at once without a reload; agent texts stay in the fixed language', async () => {
    const store: Record<string, any> = {};
    const changed: ((c: any, area: string) => void)[] = [];
    (globalThis as any).chrome = { storage: { local: { get: async (k: string) => ({ [k]: store[k] }), set: async (v: any) => { Object.assign(store, v); } }, onChanged: { addListener: (f: any) => changed.push(f) } } };
    await initI18n();
    expect(getLang()).toBe('ru');
    const seen: string[] = [];
    const off = onLangChange((l) => seen.push(l));
    await setLangPref('en');
    expect(store.ui_lang).toBe('en');
    expect(getLang()).toBe('en');
    expect(t('err.LOCKED')).toBe('The wallet is locked');
    // 0.3.12: agents get English whatever the UI language (the human's language never leaks into agent answers)
    expect(ta('err.LOCKED')).toBe('The wallet is locked');
    expect(both('err.LOCKED')).toEqual({ message: 'The wallet is locked', text: 'The wallet is locked' });
    // another view changed it: storage.onChanged
    for (const f of changed) f({ ui_lang: { newValue: 'ru' } }, 'local');
    expect(getLang()).toBe('ru');
    for (const f of changed) f({ ui_lang: { newValue: 'auto' } }, 'local'); // like the browser (here ru-RU)
    expect(getLang()).toBe('ru');
    expect(seen).toEqual(['en', 'ru']);
    off();
    delete (globalThis as any).chrome;
  });
});

describe('agent texts (0.3.12)', () => {
  it('are English while the UI is Russian', async () => {
    const { ta: agent, both: b, t: human, AGENT_LANG } = await import('../src/i18n');
    expect(AGENT_LANG).toBe('en');
    expect(agent('e2e.refuelL2Note')).toMatch(/^credited on L2/);
    expect(b('blk.balance', { asset: 'USDT', have: '1', need: '2' }).message).toBe('USDT: have 1, need 2');
    void human;
  });
});

describe('amounts and numbers in every language', () => {
  it('token amounts keep every digit; the decimal mark is «.»; grouping never reads as a decimal mark', async () => {
    for (const l of LANGS) {
      await setLangPref(l);
      const g = groupSep();
      expect(g === ',' || g === ' ', `${l}: «${g}»`).toBe(true);
      if (g === ',') expect(['en', 'zh-CN', 'ja', 'ko']).toContain(l);
      expect(fmtAmount('1234567.123456789'), l).toBe(`1${g}234${g}567.123456`);
      expect(fmtExact('1234567.123456789012345678'), l).toBe(`1${g}234${g}567.123456789012345678`);
      expect(fmtExact('0.000000000000000001'), l).toBe('0.000000000000000001');
      expect(fmtAmount('999.9999999'), l).toBe('999.999999'); // cut, never rounded up to 1 000
      expect(fmtUsd(1234.5), l).toBe(`$1${g}234.50`);
      expect(fmtNum(65000), l).toBe(`65${g}000`);
      expect(fmtNum(0.25, { maximumFractionDigits: 2 }), l).toBe('0.25');
    }
    await setLangPref('auto');
  });
});
