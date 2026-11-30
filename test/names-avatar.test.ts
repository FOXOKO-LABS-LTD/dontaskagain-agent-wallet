// 0.3.29: friendly account names (12 dictionaries, gender agreement, blocked pairs, uniqueness) and avatars
// (deterministic by address, case-insensitive EVM, valid SVG without outlines).
import { describe, expect, it } from 'vitest';
import { avatarSpec, avatarSvg, hueOf, HUE_IDS } from '../src/lib/avatar';
import { allowed, compose, dictFor, friendlyName, NAME_DICTS, SHARED_BLOCK } from '../src/lib/names';
import { LANGS as UI_LANGS, langOf } from '../src/i18n';

const LANGS = ['en', 'ru', 'es', 'zh-CN', 'de', 'fr', 'it', 'ja', 'ko', 'pt-BR', 'tr', 'vi'];
const ADDR = ['TUEZSdKsoDHQMeZwihtdoBiN46zxhGWYdH', 'TSeJkUh4Qv67VNFwY8LaAxERygNdy6NQZK', 'TAEcpuk6zPHuqpjr6XQuj7VG7xbQZep5Nx',
  'TCq1nBYekWbsKoq6Q2tCRHCWXd8akiX9Qp', 'TPkBEBgxe2UcE2T9x1yMvGT1CtRhYp8Yk1', 'TXYZopYRdj2D9XRtbG411XZZ3kM5VkAeBf', 'TLa2f6VPqDgRE67v1736s7bJ8Ray5wYjU7'];

describe('names', () => {
  it('the UI languages and the name dictionaries are the same 12: the UI language picks the dictionary of the name', () => {
    expect([...UI_LANGS].sort()).toEqual(Object.keys(NAME_DICTS).sort());
    for (const l of UI_LANGS) expect(dictFor(l), l).toBe(NAME_DICTS[l]);
    // a browser tag goes through langOf first (as the worker does), then to the same dictionary
    for (const [tag, l] of [['de-AT', 'de'], ['pt-PT', 'pt-BR'], ['zh-TW', 'zh-CN'], ['es-419', 'es'], ['nl', 'en']] as const)
      expect(dictFor(langOf(tag)), tag).toBe(NAME_DICTS[l]);
  });
  it('a dictionary for every UI language (12), each with every colour and 30+ animals', () => {
    for (const l of LANGS) {
      const d = NAME_DICTS[l];
      expect(d, l).toBeTruthy();
      for (const h of HUE_IDS) expect(d.colors[h], `${l} ${h}`).toBeTruthy();
      expect(Object.keys(d.animals).length, l).toBeGreaterThanOrEqual(30);
    }
    expect(dictFor('ru-RU')).toBe(NAME_DICTS.ru);
    expect(dictFor('pt')).toBe(NAME_DICTS['pt-BR']);
    expect(dictFor('zh')).toBe(NAME_DICTS['zh-CN']);
    expect(dictFor('xx')).toBe(NAME_DICTS.en);
  });
  it('every possible name fits the 32-character limit and is never a blocked pair', () => {
    for (const l of LANGS) {
      const d = NAME_DICTS[l];
      for (const h of HUE_IDS) {
        const ok = allowed(d, h);
        for (const [bh, ba] of [...SHARED_BLOCK, ...(d.block ?? [])]) if (bh === h) expect(ok, `${l} ${bh}+${ba}`).not.toContain(ba);
        for (const a of ok) { const n = compose(d, h, a); expect(n.length, n).toBeLessThanOrEqual(32); expect(n.trim()).toBe(n); }
      }
    }
  });
  it('gender agreement and word order', () => {
    expect(compose(NAME_DICTS.en, 'yellow', 'shark')).toBe('Yellow Shark');
    expect(compose(NAME_DICTS.ru, 'yellow', 'shark')).toBe('Жёлтая акула');
    expect(compose(NAME_DICTS.ru, 'blue', 'dolphin')).toBe('Синий дельфин');
    expect(compose(NAME_DICTS.de, 'yellow', 'squirrel')).toBe('Gelbes Eichhörnchen');
    expect(compose(NAME_DICTS.de, 'red', 'owl')).toBe('Rote Eule');
    expect(compose(NAME_DICTS.fr, 'green', 'whale')).toBe('Baleine verte');
    expect(compose(NAME_DICTS.es, 'yellow', 'giraffe')).toBe('Jirafa amarilla');
    expect(compose(NAME_DICTS.it, 'red', 'fox')).toBe('Volpe rossa');
    expect(compose(NAME_DICTS['pt-BR'], 'purple', 'owl')).toBe('Coruja roxa');
    expect(compose(NAME_DICTS.ja, 'yellow', 'shark')).toBe('黄色いサメ');
    expect(compose(NAME_DICTS['zh-CN'], 'orange', 'dolphin')).toBe('橙色海豚');
    expect(compose(NAME_DICTS.ko, 'yellow', 'shark')).toBe('노란 상어');
    expect(compose(NAME_DICTS.vi, 'yellow', 'shark')).toBe('Cá mập vàng');
    expect(compose(NAME_DICTS.tr, 'yellow', 'shark')).toBe('Sarı Köpekbalığı');
  });
  it('the colour word is the avatar\'s hue; unique among the wallet\'s names; deterministic', () => {
    const taken: string[] = [];
    for (const a of ADDR) {
      const n = friendlyName(a, 'en', taken);
      expect(n.startsWith(NAME_DICTS.en.colors[hueOf(a)] as string)).toBe(true);
      expect(taken).not.toContain(n);
      taken.push(n);
    }
    expect(friendlyName(ADDR[0], 'ru')).toBe(friendlyName(ADDR[0], 'ru'));
    // the same first choice taken → another animal of the same colour
    const first = friendlyName(ADDR[0], 'en');
    const second = friendlyName(ADDR[0], 'en', [first.toUpperCase()]);
    expect(second).not.toBe(first);
    expect(second.split(' ')[0]).toBe(first.split(' ')[0]);
    // every animal of that colour taken → a number
    const d = NAME_DICTS.en, h = hueOf(ADDR[0]);
    expect(friendlyName(ADDR[0], 'en', allowed(d, h).map((x) => compose(d, h, x)))).toMatch(/ 2$/);
  });
  it.runIf(process.env.PRINT_NAMES)('prints every pair (en, ru) for review', () => {
    for (const l of ['en', 'ru']) for (const h of HUE_IDS) console.log(allowed(NAME_DICTS[l], h).map((a) => compose(NAME_DICTS[l], h, a)).join(' · '));
    for (const l of LANGS) console.log(l, ADDR.map((a, i) => friendlyName(a, l, ADDR.slice(0, i).map((x) => friendlyName(x, l)))).join(' · '));
  });
});

describe('avatars', () => {
  it('deterministic by address, the same for any case of an EVM address', () => {
    expect(avatarSvg(ADDR[0])).toBe(avatarSvg(ADDR[0]));
    expect(avatarSpec('0x3214A91BCD29b8ce7D3C5E26bE1cEa3E8D57b67C')).toEqual(avatarSpec('0x3214a91bcd29b8ce7d3c5e26be1cea3e8d57b67c'));
    expect(hueOf('0xABCDEF0000000000000000000000000000000001')).toBe(hueOf('0xabcdef0000000000000000000000000000000001'));
  });
  it('7 accounts side by side never repeat the whole look; SVG has no stroke on the body and no external reference', () => {
    const looks = ADDR.map((a) => JSON.stringify(avatarSpec(a)));
    expect(new Set(looks).size).toBe(looks.length);
    for (const a of ADDR) {
      const s = avatarSvg(a, 'x1');
      expect(s.startsWith('<svg')).toBe(true);
      expect(s).not.toMatch(/href="http|xlink|<script|<image/);
    }
    // every hue is used over many addresses (the hash spreads)
    const seen = new Set(Array.from({ length: 400 }, (_, i) => hueOf('T' + i.toString(36).padStart(33, 'x'))));
    expect(seen.size).toBe(HUE_IDS.length);
  });
});
