// Account avatars (0.3.29): small soft 3D creatures in the UI kit style — a rounded body with thickness, a warm
// highlight, no outlines, the mascot's graphite eyes. Deterministic from the account's address (the same account gets
// the same avatar on every device), pure SVG text, no network, no randomness.
//
// 9 hues × 5 shapes × 5 eyes × 4 mouths × 4 tops (none, bear ears, cat ears, a sprout) × cheeks × tilt.
// The hue also names the account: «Yellow Shark» gets a yellow avatar (lib/names). Hues are the kit's warm palette
// spread around the wheel so that 7+ accounts side by side differ in colour, shape or face.

export type HueId = 'yellow' | 'orange' | 'red' | 'pink' | 'purple' | 'blue' | 'teal' | 'green' | 'lime';

/** light (highlight side), base, dark (shade), edge (thickness). Yellow = the kit's brand yellow. */
export const HUES: Record<HueId, [string, string, string, string]> = {
  yellow: ['#ffe9a0', '#ffd56a', '#f1b332', '#c98a11'],
  orange: ['#ffd0a0', '#ffa95a', '#ef8430', '#bd5f17'],
  red:    ['#ffb3ab', '#f6746a', '#e0504a', '#a8312e'],
  pink:   ['#ffc8e0', '#f792bf', '#e36aa2', '#ad4479'],
  purple: ['#dcc8ff', '#b48ef5', '#946be0', '#6847ad'],
  blue:   ['#b9d3ff', '#7aa6f5', '#5683e0', '#3459ab'],
  teal:   ['#aeeee6', '#5fcfc0', '#36ae9f', '#1f7a70'],
  green:  ['#c2efb8', '#7fd47a', '#56b45a', '#347d3b'],
  lime:   ['#eaf7a6', '#cbe56b', '#a9c947', '#728a24'],
};
export const HUE_IDS = Object.keys(HUES) as HueId[];

const INK = '#292936';

const fmix = (x: number): number => {
  let h = x >>> 0;
  h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16;
  return h >>> 0;
};
/** 32-bit FNV-1a of the address, then per field a murmur3 finaliser of (hash + field): independent fields. */
export function seedHash(s: string, field: number): number { return hash(norm(s), field); }
function hash(s: string, field: number): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return fmix(fmix(h) + Math.imul(field, 0x9e3779b1));
}

/** EVM addresses are case-insensitive: one avatar for any spelling. */
const norm = (seed: string) => (/^0x[0-9a-f]{40}$/i.test(seed) ? seed.toLowerCase() : seed);

export const SHAPES = ['round', 'wallet', 'pebble', 'bean', 'bun'] as const;
export const EYES = ['bars', 'dots', 'happy', 'wink', 'shine'] as const;
export const MOUTHS = ['smile', 'grin', 'o', 'none'] as const;
/** A silhouette feature on top (readable even at 20 px, where faces are dots): none, bear ears, cat ears, a sprout. */
export const TOPS = ['none', 'bear', 'cat', 'sprout'] as const;

export interface AvatarSpec { hue: HueId; shape: typeof SHAPES[number]; eyes: typeof EYES[number]; mouth: typeof MOUTHS[number]; cheeks: boolean; tilt: number; top: typeof TOPS[number] }

export function hueOf(seed: string): HueId { return HUE_IDS[hash(norm(seed), 1) % HUE_IDS.length]; }

export function avatarSpec(seed: string): AvatarSpec {
  const s = norm(seed);
  const h = hash(s, 2);
  return {
    hue: hueOf(s),
    shape: SHAPES[h % SHAPES.length],
    eyes: EYES[(h >>> 8) % EYES.length],
    mouth: MOUTHS[(h >>> 16) % MOUTHS.length],
    cheeks: ((h >>> 24) & 3) !== 0,
    tilt: (((h >>> 26) % 5) - 2) * 2, // −4…4°: a little life, never upside down
    top: TOPS[hash(s, 3) % TOPS.length],
  };
}

// Bodies in a 64 box: face shape and the same shape lower = the thickness (as the kit's mark-small does).
const BODY: Record<AvatarSpec['shape'], (dy: number) => string> = {
  round: (dy) => `<circle cx="32" cy="${30 + dy}" r="25"/>`,
  wallet: (dy) => `<rect x="6" y="${10 + dy}" width="52" height="42" rx="15"/>`,
  pebble: (dy) => `<ellipse cx="32" cy="${32 + dy}" rx="28" ry="21.5"/>`,
  bean: (dy) => `<rect x="11" y="${5 + dy}" width="42" height="50" rx="20"/>`,
  bun: (dy) => `<path d="M6 ${44 + dy}C6 ${22 + dy} 17 ${7 + dy} 32 ${7 + dy}S58 ${22 + dy} 58 ${44 + dy}c0 6-3 9-9 9H15c-6 0-9-3-9-9z"/>`,
};
/** Top edge of each body (where ears and the sprout sit). */
const TOP_Y: Record<AvatarSpec['shape'], number> = { round: 5, wallet: 10, pebble: 10.5, bean: 5, bun: 7 };

/** Ears in the body's colours (drawn behind it, with the same thickness); the sprout in the kit's green. */
function top(kind: AvatarSpec['top'], ty: number, fill: string, edge: string): string {
  const ears = (d: (dy: number) => string) => `<g fill="${edge}">${d(3.2)}</g><g fill="${fill}">${d(0)}</g>`;
  switch (kind) {
    case 'bear': return ears((dy) => `<circle cx="15" cy="${ty + 5 + dy}" r="8"/><circle cx="49" cy="${ty + 5 + dy}" r="8"/>`);
    case 'cat': return ears((dy) => `<path d="M9 ${ty + 13 + dy}Q8 ${ty - 7 + dy} 12 ${ty - 6 + dy}Q16 ${ty - 5 + dy} 26 ${ty + 5 + dy}z"/><path d="M55 ${ty + 13 + dy}Q56 ${ty - 7 + dy} 52 ${ty - 6 + dy}Q48 ${ty - 5 + dy} 38 ${ty + 5 + dy}z"/>`);
    case 'sprout': return `<path d="M32 ${ty + 3}v-6" stroke="#347d3b" stroke-width="2.6" stroke-linecap="round"/>`
      + `<path d="M32 ${ty - 3}c0-6 5-9 11-8 0 6-5 9-11 8z" fill="#7fd47a"/><path d="M32 ${ty - 2}c0-5-4-7-9-6 0 5 4 7 9 6z" fill="#56b45a"/>`;
    default: return '';
  }
}

/** Vertical centre of the face per shape (features sit a bit below the middle, like the mascot). */
const FACE_Y: Record<AvatarSpec['shape'], number> = { round: 31, wallet: 32, pebble: 33, bean: 31, bun: 36 };

function eyes(kind: AvatarSpec['eyes'], y: number): string {
  const L = 22.5, R = 41.5;
  const bar = (x: number) => `<rect x="${x - 2.6}" y="${y - 6}" width="5.2" height="11" rx="2.6" fill="${INK}"/>`;
  const dot = (x: number) => `<circle cx="${x}" cy="${y}" r="3.6" fill="${INK}"/>`;
  const arc = (x: number) => `<path d="M${x - 4.6} ${y + 1.6}q4.6-6.4 9.2 0" stroke="${INK}" stroke-width="3.4" stroke-linecap="round" fill="none"/>`;
  const shine = (x: number) => `<ellipse cx="${x}" cy="${y}" rx="3.9" ry="4.8" fill="${INK}"/><circle cx="${x + 1.3}" cy="${y - 1.7}" r="1.4" fill="#fff"/>`;
  switch (kind) {
    case 'bars': return bar(L) + bar(R);
    case 'dots': return dot(L) + dot(R);
    case 'happy': return arc(L) + arc(R);
    case 'wink': return bar(L) + arc(R);
    default: return shine(L) + shine(R);
  }
}

function mouth(kind: AvatarSpec['mouth'], y: number): string {
  const my = y + 9.5;
  switch (kind) {
    case 'smile': return `<path d="M27 ${my}q5 4.6 10 0" stroke="${INK}" stroke-width="3" stroke-linecap="round" fill="none"/>`;
    case 'grin': return `<path d="M26.5 ${my - 1}h11a5.5 5.5 0 0 1-11 0z" fill="${INK}"/>`;
    case 'o': return `<ellipse cx="32" cy="${my + 0.6}" rx="2.6" ry="3" fill="${INK}"/>`;
    default: return '';
  }
}

/** The avatar as an SVG document (a 64 box). `uid` keeps gradient ids apart when several are inline on one page. */
export function avatarSvg(seed: string, uid = 'a' + hash(norm(seed), 7).toString(36)): string {
  const sp = avatarSpec(seed);
  const [light, base, dark, edge] = HUES[sp.hue];
  const p = uid.replace(/[^a-zA-Z0-9_-]/g, '');
  const fy = FACE_Y[sp.shape];
  const shape = BODY[sp.shape];
  const cheeks = sp.cheeks ? `<ellipse cx="15.5" cy="${fy + 6}" rx="4.4" ry="2.8" fill="#ff7a8a" opacity=".38"/><ellipse cx="48.5" cy="${fy + 6}" rx="4.4" ry="2.8" fill="#ff7a8a" opacity=".38"/>` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none" aria-hidden="true">`
    + `<defs><linearGradient id="${p}f" x1="0" x2="0" y1="6" y2="56" gradientUnits="userSpaceOnUse"><stop stop-color="${light}"/><stop offset=".42" stop-color="${base}"/><stop offset="1" stop-color="${dark}"/></linearGradient>`
    + `<radialGradient id="${p}h" cx="24" cy="14" r="22" gradientUnits="userSpaceOnUse"><stop stop-color="#fffbea" stop-opacity=".8"/><stop offset=".6" stop-color="#fffbea" stop-opacity=".15"/><stop offset="1" stop-color="#fffbea" stop-opacity="0"/></radialGradient>`
    + `<clipPath id="${p}c">${shape(0)}</clipPath></defs>`
    // with something on top the creature is drawn 10 % smaller and a bit lower, so the top stays inside the box
    + `<g transform="rotate(${sp.tilt} 32 34)${sp.top === 'none' ? '' : ' translate(32 37) scale(.88) translate(-32 -34)'}">`
    + top(sp.top, TOP_Y[sp.shape], `url(#${p}f)`, edge)
    + `<g fill="${edge}">${shape(3.2)}</g><g fill="url(#${p}f)">${shape(0)}</g>`
    + `<g clip-path="url(#${p}c)"><rect width="64" height="64" fill="url(#${p}h)"/></g>`
    + cheeks + eyes(sp.eyes, fy) + mouth(sp.mouth, fy)
    + `</g></svg>`;
}
