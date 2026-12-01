// Friendly account names (12 dictionaries, gender agreement, blocked pairs, uniqueness; 0.3.30: picked by
// unique-names-generator, seeded by the address) and avatars (0.3.30: DiceBear Rings, one gamut per phrase).
import { describe, expect, it } from 'vitest';
import { assignGamuts, avatarSvg, gamutIndexOf, gamutOf, GAMUTS } from '../src/lib/avatar';
import { allowed, COLOR_IDS, compose, dictFor, friendlyName, friendlyNameAt, NAME_DICTS, nameSeed, pairAt, SHARED_BLOCK } from '../src/lib/names';
import { LANGS as UI_LANGS, langOf } from '../src/i18n';

const LANGS = ['en', 'ru', 'es', 'zh-CN', 'de', 'fr', 'it', 'ja', 'ko', 'pt-BR', 'tr', 'vi'];
const ADDR = ['TUEZSdKsoDHQMeZwihtdoBiN46zxhGWYdH', 'TSeJkUh4Qv67VNFwY8LaAxERygNdy6NQZK', 'TAEcpuk6zPHuqpjr6XQuj7VG7xbQZep5Nx',
  'TCq1nBYekWbsKoq6Q2tCRHCWXd8akiX9Qp', 'TPkBEBgxe2UcE2T9x1yMvGT1CtRhYp8Yk1', 'TXYZopYRdj2D9XRtbG411XZZ3kM5VkAeBf', 'TLa2f6VPqDgRE67v1736s7bJ8Ray5wYjU7'];
const many = (n: number) => Array.from({ length: n }, (_, i) => 'T' + (i * 2654435761 >>> 0).toString(36).padStart(33, 'x'));

describe('names', () => {
  it('the UI languages and the name dictionaries are the same 12: the UI language picks the dictionary of the name', () => {
    expect([...UI_LANGS].sort()).toEqual(Object.keys(NAME_DICTS).sort());
    for (const l of UI_LANGS) expect(dictFor(l), l).toBe(NAME_DICTS[l]);
    for (const [tag, l] of [['de-AT', 'de'], ['pt-PT', 'pt-BR'], ['zh-TW', 'zh-CN'], ['es-419', 'es'], ['nl', 'en']] as const)
      expect(dictFor(langOf(tag)), tag).toBe(NAME_DICTS[l]);
  });
  it('a dictionary for every UI language (12), each with every colour and 30+ animals', () => {
    for (const l of LANGS) {
      const d = NAME_DICTS[l];
      expect(d, l).toBeTruthy();
      for (const h of COLOR_IDS) expect(d.colors[h], `${l} ${h}`).toBeTruthy();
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
      for (const h of COLOR_IDS) {
        const ok = allowed(d, h);
        for (const [bh, ba] of [...SHARED_BLOCK, ...(d.block ?? [])]) if (bh === h) expect(ok, `${l} ${bh}+${ba}`).not.toContain(ba);
        for (const a of ok) { const n = compose(d, h, a); expect(n.length, n).toBeLessThanOrEqual(32); expect(n.trim()).toBe(n); }
      }
      // the generator never returns a blocked pair either
      for (const a of many(300)) {
        const n = friendlyName(a, l);
        for (const [bh, ba] of [...SHARED_BLOCK, ...(d.block ?? [])]) if (d.animals[ba]) expect(n, l).not.toBe(compose(d, bh, ba));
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
  it('every generated name agrees in gender (ru, de, fr, es, it, pt-BR): the colour form follows the animal', () => {
    const endings: Record<string, Record<'m' | 'f' | 'n', RegExp>> = {
      ru: { m: /(ый|ий|ой)$/, f: /(ая|яя)$/, n: /(ое|ее)$/ },
      de: { m: /er$/, f: /e$/, n: /es$/ },
    };
    for (const l of ['ru', 'de', 'fr', 'es', 'it', 'pt-BR']) {
      const d = NAME_DICTS[l];
      for (const a of many(400)) {
        const [hue, animal] = pairAt(d, a, 0);
        const [, g] = d.animals[animal] as [string, 'm' | 'f' | 'n'];
        const c = d.colors[hue];
        const name = compose(d, hue, animal);
        const adj = typeof c === 'string' ? c : g === 'f' ? c[1] : g === 'n' ? c[2] ?? c[0] : c[0];
        expect(name.toLocaleLowerCase(), `${l} ${name}`).toContain(adj.toLocaleLowerCase());
        if (endings[l] && typeof c !== 'string') expect(adj, `${l} ${name}`).toMatch(endings[l][g]);
      }
    }
  });
  it('seeded by the address: the same address → the same name; unique among the wallet; «Suggest» walks on', () => {
    const taken: string[] = [];
    for (const a of ADDR) {
      const n = friendlyName(a, 'en', taken);
      expect(taken).not.toContain(n);
      taken.push(n);
    }
    for (const l of LANGS) expect(friendlyName(ADDR[0], l)).toBe(friendlyName(ADDR[0], l));
    expect(friendlyName('0xABCDEF0000000000000000000000000000000001', 'ru')).toBe(friendlyName('0xabcdef0000000000000000000000000000000001', 'ru'));
    expect(nameSeed(ADDR[0])).not.toBe(0);
    // the first choice taken → the next pair of the same sequence
    const first = friendlyNameAt(ADDR[0], 'en');
    const second = friendlyName(ADDR[0], 'en', [first.name.toUpperCase()]);
    expect(second).not.toBe(first.name);
    // «Suggest a name» clicked again and again: no ping-pong between two names
    const seen = new Set<string>();
    let at = 0;
    for (let i = 0; i < 6; i++) { const r = friendlyNameAt(ADDR[0], 'ru', [], at); seen.add(r.name); at = r.next; }
    expect(seen.size).toBeGreaterThanOrEqual(5);
    // every pair taken → a number
    const d = NAME_DICTS.en;
    const all = COLOR_IDS.flatMap((h) => allowed(d, h).map((x) => compose(d, h, x)));
    expect(friendlyName(ADDR[0], 'en', all)).toMatch(/ 2$/);
  });
  it('names repeat rarely: 7 accounts of a wallet get 7 different first choices in most wallets', () => {
    const addrs = many(700);
    let clash = 0;
    for (let w = 0; w < 100; w++) {
      const names = addrs.slice(w * 7, w * 7 + 7).map((a) => friendlyName(a, 'en'));
      if (new Set(names).size < 7) clash++;
    }
    expect(clash).toBeLessThan(25); // ~300 pairs: a clash in a wallet of 7 is about 7 %; the wallet then takes the next pair
  });
  it.runIf(process.env.PRINT_NAMES)('prints every pair for review', () => {
    for (const l of (process.env.PRINT_NAMES === '1' ? ['en', 'ru'] : process.env.PRINT_NAMES!.split(',')))
      for (const h of COLOR_IDS) console.log(l, allowed(NAME_DICTS[l], h).map((a) => compose(NAME_DICTS[l], h, a)).join(' · '));
  });
});

describe('avatars', () => {
  it('deterministic by address and tone, the same for any case of an EVM address', () => {
    expect(avatarSvg(ADDR[0])).toBe(avatarSvg(ADDR[0]));
    expect(avatarSvg('0x3214A91BCD29b8ce7D3C5E26bE1cEa3E8D57b67C')).toBe(avatarSvg('0x3214a91bcd29b8ce7d3c5e26be1cea3e8d57b67c'));
    expect(gamutOf('0xABCDEF0000000000000000000000000000000001')).toBe(gamutOf('0xabcdef0000000000000000000000000000000001'));
  });
  it('one phrase, one gamut: every account of a phrase uses only its colours; the pattern differs per account', () => {
    const tone = ADDR[0];
    const g = gamutOf(tone);
    const svgs = ADDR.map((a) => avatarSvg(a, tone));
    expect(new Set(svgs).size).toBe(svgs.length);
    const allowedColours = new Set([g.bg, ...g.ring, 'fff', 'ffffff']);
    for (const s of svgs) for (const m of s.matchAll(/#([0-9a-fA-F]{3,6})\b/g)) expect(allowedColours, m[1]).toContain(m[1].toLowerCase());
    // another phrase (another first address) — most likely another gamut; over many phrases every gamut is used
    const seen = new Set(many(400).map((a) => gamutOf(a).id));
    expect(seen.size).toBe(GAMUTS.length);
  });
  it('phrases of one wallet never share a gamut while gamuts are left; the first keeps its own; deterministic', () => {
    const tones = many(40);
    // find two addresses with the same gamut: the second phrase moves on to the next free one
    const a = tones[0];
    const b = tones.find((x, i) => i > 0 && gamutIndexOf(x) === gamutIndexOf(a))!;
    const [ga, gb] = assignGamuts([a, b]);
    expect(ga).toBe(gamutIndexOf(a));
    expect(gb).not.toBe(ga);
    const ten = assignGamuts(tones.slice(0, GAMUTS.length));
    expect(new Set(ten).size).toBe(GAMUTS.length);
    expect(assignGamuts(tones.slice(0, 15))).toEqual(assignGamuts(tones.slice(0, 15)));
    // the given gamut wins over the tone's own
    expect(avatarSvg(ADDR[0], ADDR[0], (gamutIndexOf(ADDR[0]) + 1) % GAMUTS.length)).not.toBe(avatarSvg(ADDR[0], ADDR[0]));
  });
  it('safe inline SVG: no script, no external reference, no ids that could collide when many are on one page', () => {
    for (const a of ADDR) {
      const s = avatarSvg(a, ADDR[1]);
      expect(s.startsWith('<svg')).toBe(true);
      expect(s).not.toMatch(/<script|href=|xlink|<image|<foreignObject|\bon[a-z]+=/i);
      expect(s).not.toMatch(/\bid="/);
      expect(s).not.toContain(a); // the address only seeds the generator
    }
  });
  it('gamuts: 8–12 families, each a background and three ring colours, all different', () => {
    expect(GAMUTS.length).toBeGreaterThanOrEqual(8);
    expect(GAMUTS.length).toBeLessThanOrEqual(12);
    const bgs = GAMUTS.map((g) => g.bg);
    expect(new Set(bgs).size).toBe(bgs.length);
    for (const g of GAMUTS) { expect(new Set([g.bg, ...g.ring]).size, g.id).toBe(4); for (const c of [g.bg, ...g.ring]) expect(c).toMatch(/^[0-9a-f]{6}$/); }
  });
});
