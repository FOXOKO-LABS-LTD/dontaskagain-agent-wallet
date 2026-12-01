// Account avatars (0.3.30): DiceBear «Rings» (design CC0 1.0, code MIT), built into the extension — no request to the
// DiceBear API, no network, pure SVG text.
//
// One tone per recovery phrase: every account of a phrase draws its colours from the same gamut (a background and three
// ring colours); the gamut is picked from the phrase's FIRST address (TRON, index 0 — public, never the phrase or its
// words: no secret takes part in any hash of the UI). Accounts inside a phrase differ by the ring pattern: the pattern
// seed is the account's own address. An imported key (no phrase) takes the gamut of its own address.
import { createAvatar } from '@dicebear/core';
import * as rings from '@dicebear/rings';

/** A gamut: the background (a mid tint that reads on both themes) and three ring colours of the same family, deep to mid (no pale ring: a pale avatar fades into a light page). */
export interface Gamut { id: string; bg: string; ring: [string, string, string] }

// The UI kit's yellow, blue, green and red (#FFD56A, #225EB2/#A2C5FF, #236346/#8FD3AA, #B12B31/#FF9B9F) and six more
// families spread around the wheel; neighbours in the list differ in hue, so two phrases rarely look alike.
export const GAMUTS: Gamut[] = [
  { id: 'yellow', bg: 'ffd56a', ring: ['8a5a00', 'c98a11', 'e0960b'] },
  { id: 'blue',   bg: 'a2c5ff', ring: ['225eb2', '0e3a75', '3f7fdb'] },
  { id: 'green',  bg: '8fd3aa', ring: ['236346', '145037', '2e9a63'] },
  { id: 'red',    bg: 'ff9b9f', ring: ['b12b31', '7a1a1f', 'd9534f'] },
  { id: 'violet', bg: 'c9b5ff', ring: ['5b3fb5', '3a2580', '7e5fe0'] },
  { id: 'teal',   bg: '8ee3d8', ring: ['0f7a6e', '0a5148', '1fa392'] },
  { id: 'orange', bg: 'ffbd85', ring: ['c2560f', '8a3a07', 'e8762a'] },
  { id: 'pink',   bg: 'f7a8cf', ring: ['a8336f', '701f49', 'd65595'] },
  { id: 'slate',  bg: 'c3c8d4', ring: ['3a4152', '222734', '5d6679'] },
  { id: 'lime',   bg: 'd6ec8e', ring: ['5e7a12', '3e520a', '7fa31c'] },
];

/** EVM addresses are case-insensitive: one avatar for any spelling. */
const norm = (s: string) => (/^0x[0-9a-f]{40}$/i.test(s) ? s.toLowerCase() : s);

/** 32-bit FNV-1a then a murmur3 finaliser: a stable spread of an address over the gamuts. */
function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16;
  return h >>> 0;
}

/** The gamut of a phrase (by its first address) or of an imported key (by its own address). */
export function gamutOf(tone: string): Gamut { return GAMUTS[gamutIndexOf(tone)]; }
export const gamutIndexOf = (tone: string): number => hash(norm(tone)) % GAMUTS.length;

/**
 * The gamuts of a wallet's phrases, in the wallet's order of phrases (their first addresses): each takes the gamut of
 * its address, or — when an earlier phrase of the wallet already has it — the next free one, so the phrases of one
 * wallet never share a tone while there are gamuts left. Still only public addresses go in.
 */
export function assignGamuts(tones: string[]): number[] {
  const used = new Set<number>();
  return tones.map((t) => {
    let i = gamutIndexOf(t);
    if (used.size < GAMUTS.length) while (used.has(i)) i = (i + 1) % GAMUTS.length;
    used.add(i);
    return i;
  });
}

const cache = new Map<string, string>();

/**
 * The avatar as an SVG document: the ring pattern from `addr`, the colours from `gamut` (the phrase's, assignGamuts) or
 * the gamut of `tone` (the phrase's first address; the account's own address when omitted). No ids inside (nothing collides when many are inline),
 * no text from outside (the address only seeds the generator).
 */
export function avatarSvg(addr: string, tone: string = addr, gamut?: number): string {
  const g = gamut !== undefined && GAMUTS[gamut] ? GAMUTS[gamut] : gamutOf(tone);
  const key = `${norm(addr)}|${g.id}`;
  const hit = cache.get(key);
  if (hit) return hit;
  // the background is our own rect (the library's one comes with a mask id); the licence metadata is left out (the
  // design is CC0, credited in NOTICE) — a smaller inline SVG
  const raw = createAvatar(rings, { seed: norm(addr), ringColor: [...g.ring], clip: false, radius: 0 }).toString();
  const svg = raw.replace(/<metadata[\s\S]*?<\/metadata>/, `<rect width="100" height="100" fill="#${g.bg}"/>`);
  if (cache.size > 500) cache.clear();
  cache.set(key, svg);
  return svg;
}
