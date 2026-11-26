// 0.3.16: what the encrypted profile of one phrase holds and how two copies are merged.
// Merge rule: «the newer change wins», per entry where entries are independent — each account (by scheme/index),
// each address book entry (by network + address, deletions kept as tombstones), the phrase's name, the UI settings as
// one entry. So two devices that renamed different accounts both keep their change; the same account renamed on both
// keeps the later name. Pure: the worker builds the local copy and applies the plan.
import type { Scheme } from '../wallet/derive';

export interface ProfileAccount {
  /** `${scheme}/${index}` — stable on every device (account ids `acc_…` are per device) */
  k: string;
  name: string;
  tron: string; evm: string;
  hidden?: boolean;
  at: string;
}
export interface ProfileBookEntry { k: string; label: string; network: string; address: string; memo?: string; deleted?: boolean; at: string }
export interface ProfileUI { lang?: string; theme?: string; at: string }
export interface ProfileContent {
  v: 1;
  seed?: { name: string; at: string };
  accounts: ProfileAccount[];
  /** only in the profile of the first phrase (the wallet's book) */
  book?: ProfileBookEntry[];
  ui?: ProfileUI;
}

export const EPOCH = '1970-01-01T00:00:00Z';
export const accKey = (scheme: Scheme | undefined, index: number) => `${scheme ?? 'std'}/${index}`;
export function parseAccKey(k: string): { scheme: Scheme; index: number } | null {
  const m = /^(std|ledger_live)\/(\d{1,5})$/.exec(k);
  return m ? { scheme: m[1] as Scheme, index: Number(m[2]) } : null;
}
export const bookKey = (network: string, address: string) => `${network}|${network === 'tron' ? address : address.toLowerCase()}`;

/** a newer than b (ISO times; equal → a deterministic order by content so both devices pick the same) */
function newer<T extends { at: string }>(a: T, b: T): boolean {
  if (a.at !== b.at) return a.at > b.at;
  return JSON.stringify(a) > JSON.stringify(b);
}

function mergeBy<T extends { k: string; at: string }>(a: T[] = [], b: T[] = []): T[] {
  const m = new Map<string, T>();
  for (const x of [...a, ...b]) { const cur = m.get(x.k); if (!cur || newer(x, cur)) m.set(x.k, x); }
  return [...m.values()].sort((x, y) => (x.k < y.k ? -1 : x.k > y.k ? 1 : 0));
}

const pickNewer = <T extends { at: string }>(a?: T, b?: T): T | undefined => (!a ? b : !b ? a : newer(b, a) ? b : a);

/** Validate a decrypted profile (it is authenticated, but a newer client may add fields: keep only what we know). */
export function normalizeContent(x: any): ProfileContent {
  const str = (v: unknown, max: number) => (typeof v === 'string' && v.length <= max ? v : undefined);
  const at = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(v) && v.length <= 40 ? v : EPOCH);
  const accounts: ProfileAccount[] = [];
  for (const a of Array.isArray(x?.accounts) ? x.accounts.slice(0, 2000) : []) {
    const k = str(a?.k, 24), name = str(a?.name, 32), tron = str(a?.tron, 64), evm = str(a?.evm, 64);
    if (!k || !parseAccKey(k) || !name?.trim() || !tron || !evm) continue;
    accounts.push({ k, name, tron, evm, ...(a.hidden === true ? { hidden: true } : {}), at: at(a.at) });
  }
  const out: ProfileContent = { v: 1, accounts };
  const sn = str(x?.seed?.name, 32);
  if (sn?.trim()) out.seed = { name: sn, at: at(x.seed.at) };
  if (Array.isArray(x?.book)) {
    out.book = [];
    for (const e of x.book.slice(0, 2000)) {
      const network = str(e?.network, 32), address = str(e?.address, 64), label = str(e?.label, 64) ?? '';
      if (!network || !address) continue;
      out.book.push({ k: bookKey(network, address), label, network, address, ...(str(e.memo, 256) ? { memo: e.memo } : {}), ...(e.deleted === true ? { deleted: true } : {}), at: at(e.at) });
    }
  }
  if (x?.ui && typeof x.ui === 'object') {
    const lang = str(x.ui.lang, 8), theme = str(x.ui.theme, 16);
    out.ui = { ...(lang ? { lang } : {}), ...(theme ? { theme } : {}), at: at(x.ui.at) };
  }
  return out;
}

export function mergeProfiles(a: ProfileContent, b: ProfileContent): ProfileContent {
  const out: ProfileContent = { v: 1, accounts: mergeBy(a.accounts, b.accounts) };
  const seed = pickNewer(a.seed, b.seed);
  if (seed) out.seed = seed;
  if (a.book || b.book) out.book = mergeBy(a.book, b.book);
  const ui = pickNewer(a.ui, b.ui);
  if (ui) out.ui = ui;
  return out;
}

/** The same content (order-independent) — no write is needed. */
export const sameContent = (a: ProfileContent, b: ProfileContent) => JSON.stringify(mergeProfiles(a, a)) === JSON.stringify(mergeProfiles(b, b));

export interface LocalAccount { id: string; k: string; name: string; tron?: string; evm?: string; hidden: boolean; at?: string; root: boolean }
export interface LocalBook { id: string; k: string; at?: string }

export interface ApplyPlan {
  create: ProfileAccount[];
  rename: { id: string; name: string; at: string }[];
  hide: { id: string; at: string }[];
  unhide: { id: string; at: string }[];
  /** entries whose addresses do not match the keys of this phrase (never applied) */
  mismatch: string[];
  seedName?: string;
  bookAdd: ProfileBookEntry[];
  bookRemove: string[];
  ui?: ProfileUI;
}

/**
 * What the merged profile changes here. `derive(k)` gives this phrase's addresses of an account key — an entry is
 * applied only when they are the profile's (the profile is authenticated; this also guards against a bug elsewhere).
 */
export function planApply(merged: ProfileContent, local: { accounts: LocalAccount[]; seed?: { name: string; at?: string }; book?: LocalBook[]; bookDeleted?: Map<string, string>; ui?: ProfileUI },
  derive: (k: string) => { tron: string; evm: string } | null): ApplyPlan {
  const p: ApplyPlan = { create: [], rename: [], hide: [], unhide: [], mismatch: [], bookAdd: [], bookRemove: [] };
  const byK = new Map(local.accounts.map((a) => [a.k, a]));
  for (const e of merged.accounts) {
    const d = derive(e.k);
    if (!d || d.tron !== e.tron || d.evm.toLowerCase() !== e.evm.toLowerCase()) { p.mismatch.push(e.k); continue; }
    const l = byK.get(e.k);
    const lat = l?.at ?? EPOCH;
    if (!l) { if (!e.hidden) p.create.push(e); continue; }
    if (e.at <= lat) continue;
    if (e.name !== l.name) p.rename.push({ id: l.id, name: e.name, at: e.at });
    if (e.hidden && !l.hidden && !l.root) p.hide.push({ id: l.id, at: e.at });
    if (!e.hidden && l.hidden) p.unhide.push({ id: l.id, at: e.at });
  }
  if (merged.seed && local.seed && merged.seed.name !== local.seed.name && merged.seed.at > (local.seed.at ?? EPOCH)) p.seedName = merged.seed.name;
  if (merged.book && local.book) {
    const lb = new Map(local.book.map((b) => [b.k, b]));
    for (const e of merged.book) {
      const l = lb.get(e.k);
      if (e.deleted) { if (l && e.at > (l.at ?? EPOCH)) p.bookRemove.push(l.id); continue; }
      const gone = local.bookDeleted?.get(e.k);
      if (!l && !(gone && gone >= e.at)) p.bookAdd.push(e);
    }
  }
  if (merged.ui && merged.ui.at > (local.ui?.at ?? EPOCH) && (merged.ui.lang !== local.ui?.lang || merged.ui.theme !== local.ui?.theme)) p.ui = merged.ui;
  return p;
}

export const planIsEmpty = (p: ApplyPlan) => !p.create.length && !p.rename.length && !p.hide.length && !p.unhide.length && !p.seedName && !p.bookAdd.length && !p.bookRemove.length && !p.ui;
