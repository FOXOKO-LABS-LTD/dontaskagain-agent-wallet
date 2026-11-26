// 0.3.16: account discovery of a phrase. The wallet walks the addresses of each derivation scheme, asks the chain
// whether each was used and stops a scheme after `gap` unused addresses in a row (BIP-44 gap limit). Pure: the
// derivation and the chain probe are passed in (the worker gives the real ones, tests give fakes).
import { SCHEME_PATHS, pathsOf, type Scheme } from './derive';

/** What the chain says about one address pair. `null` parts = the read failed (unknown, not «empty»). */
export interface Activity {
  tron?: { trx: string; usdt: string; activated: boolean } | null;
  /** network → native + listed tokens (decimal strings) and the EVM transaction count */
  evm?: Record<string, { native: string; tokens: Record<string, string>; nonce: number | null } | null>;
  errors?: string[];
}

export interface Candidate {
  scheme: Scheme; index: number; tron: string; evm: string; paths: { tron: string; evm: string };
  /** undefined = not read (no reads available) */
  activity?: Activity;
  used: boolean;
  /** already an account of this wallet (its name), when the caller passed it */
  exists?: string;
}

const nonZero = (x: string | undefined) => !!x && /[1-9]/.test(x);

/**
 * Used = any sign the address was ever touched: a non-zero native or listed token balance in any network, an EVM
 * transaction count above 0, or an activated TRON account.
 */
export function isUsed(a: Activity | undefined): boolean {
  if (!a) return false;
  const t = a.tron;
  if (t && (t.activated || nonZero(t.trx) || nonZero(t.usdt))) return true;
  for (const n of Object.values(a.evm ?? {})) {
    if (!n) continue;
    if (nonZero(n.native) || Object.values(n.tokens).some(nonZero) || (n.nonce ?? 0) > 0) return true;
  }
  return false;
}

/** A read of any part failed: the address cannot be called «unused» with certainty. */
export const isPartial = (a: Activity | undefined): boolean =>
  !!a && (a.tron === null || Object.values(a.evm ?? {}).some((n) => n === null) || !!a.errors?.length);

export interface SchemePlan {
  scheme: Scheme;
  /** consecutive unused addresses that end the scan of this scheme */
  gap: number;
  /** first index to look at (default: the scheme's first) */
  start?: number;
  /** at most this many addresses of the scheme (bounds the requests) */
  max: number;
}

/** Defaults: the standard scheme with the BIP-44 gap 20; Ledger Live's with 5 (it is rarer; each address costs reads). */
export const DEFAULT_PLAN: SchemePlan[] = [
  { scheme: 'std', gap: 20, max: 100 },
  { scheme: 'ledger_live', gap: 5, max: 30 },
];

export interface ScanOptions {
  derive: (scheme: Scheme, index: number) => { tron: string; evm: string };
  /** null = no reads possible (not signed in, no node): addresses are listed without activity */
  probe: ((batch: { tron: string; evm: string }[]) => Promise<Activity[]>) | null;
  plan?: SchemePlan[];
  /** addresses probed together (one page) */
  page?: number;
  /** without reads: how many addresses of the standard scheme to list */
  offline?: number;
  /** already in the wallet: `${scheme}/${index}` → account name (counted as used, not probed) */
  known?: Map<string, string>;
  signal?: AbortSignal;
  onProgress?: (p: { scheme: Scheme; checked: number; found: number; done: boolean }) => void;
}

export const keyOf = (scheme: Scheme, index: number) => `${scheme}/${index}`;

/**
 * Scan every scheme of the plan. A scheme stops after `gap` unused addresses in a row after its last used one (or
 * after `max` addresses). Every address looked at is returned, in order; the caller shows the used ones and the next
 * unused ones.
 */
export async function scan(o: ScanOptions): Promise<{ candidates: Candidate[]; stopped?: 'max' | 'aborted'; partial?: boolean }> {
  const plan = o.plan ?? DEFAULT_PLAN;
  const page = Math.max(1, o.page ?? 5);
  const out: Candidate[] = [];
  let stopped: 'max' | 'aborted' | undefined;
  let partial = false;
  const mk = (scheme: Scheme, i: number): Candidate => {
    const a = o.derive(scheme, i);
    const ex = o.known?.get(keyOf(scheme, i));
    return { scheme, index: i, tron: a.tron, evm: a.evm, paths: pathsOf(scheme, i), used: ex !== undefined, ...(ex !== undefined ? { exists: ex } : {}) };
  };
  if (!o.probe) {
    const n = Math.max(1, o.offline ?? 5);
    const first = o.plan?.[0]?.start ?? SCHEME_PATHS.std.first;
    for (let i = first; i < first + n; i++) out.push(mk('std', i));
    return { candidates: out };
  }
  for (const p of plan) {
    const first = Math.max(p.start ?? SCHEME_PATHS[p.scheme].first, SCHEME_PATHS[p.scheme].first);
    let i = first, lastUsed = first - 1, checked = 0, found = 0;
    while (i - lastUsed - 1 < p.gap) {
      if (o.signal?.aborted) { stopped = 'aborted'; break; }
      if (checked >= p.max) { stopped = 'max'; break; }
      const want = Math.min(page, p.gap - (i - lastUsed - 1), p.max - checked);
      const batch: Candidate[] = [];
      for (let j = 0; j < want; j++) batch.push(mk(p.scheme, i + j));
      const toRead = batch.filter((c) => c.exists === undefined);
      const acts = toRead.length ? await o.probe(toRead.map((c) => ({ tron: c.tron, evm: c.evm }))) : [];
      if (o.signal?.aborted) { stopped = 'aborted'; break; }
      toRead.forEach((c, k) => { c.activity = acts[k]; c.used = isUsed(acts[k]); });
      for (const c of batch) {
        out.push(c);
        if (c.used) { lastUsed = c.index; if (c.exists === undefined) found++; }
        // a failed read counts as empty for the gap (the scan stays bounded) but the result is marked incomplete
        else if (isPartial(c.activity)) partial = true;
      }
      i += want;
      checked += want;
      o.onProgress?.({ scheme: p.scheme, checked, found, done: false });
    }
    o.onProgress?.({ scheme: p.scheme, checked, found, done: true });
    if (stopped === 'aborted') break;
  }
  return { candidates: out, ...(stopped ? { stopped } : {}), ...(partial ? { partial } : {}) };
}

/**
 * What the list shows: every used address (found or already added), plus the next `nextFree` unused addresses of
 * the standard scheme after its last used one (to add a fresh account). Order: standard scheme first, then the others.
 */
export function shortlist(c: Candidate[], nextFree = 3): Candidate[] {
  const used = c.filter((x) => x.used);
  const std = c.filter((x) => x.scheme === 'std');
  const lastStd = Math.max(-1, ...std.filter((x) => x.used).map((x) => x.index));
  const free = std.filter((x) => !x.used && x.index > lastStd).slice(0, nextFree);
  const seen = new Set<string>();
  return [...used, ...free]
    .filter((x) => { const k = keyOf(x.scheme, x.index); if (seen.has(k)) return false; seen.add(k); return true; })
    .sort((a, b) => (a.scheme === b.scheme ? a.index - b.index : a.scheme === 'std' ? -1 : 1));
}
