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
  /** addresses of one scheme probed together (accounts already in the wallet are not counted: they are not read) */
  page?: number;
  /** without reads: how many addresses of the standard scheme to list */
  offline?: number;
  /** already in the wallet: `${scheme}/${index}` → account name (counted as used, not probed) */
  known?: Map<string, string>;
  signal?: AbortSignal;
  onProgress?: (p: { scheme: Scheme; checked: number; found: number; done: boolean }) => void;
  /** 0.3.30: the list so far — at once (the next addresses, not read yet) and after every round of reads */
  onCandidates?: (c: Candidate[]) => void;
}

export const keyOf = (scheme: Scheme, index: number) => `${scheme}/${index}`;
const order = (a: Candidate, b: Candidate) => (a.scheme === b.scheme ? a.index - b.index : a.scheme === 'std' ? -1 : 1);

/**
 * Scan every scheme of the plan. A scheme stops after `gap` unused addresses in a row after its last used one (or
 * after `max` addresses). Every address looked at is returned, in order; the caller shows the used ones and the next
 * unused ones.
 * 0.3.30: the schemes are read side by side — one round of reads carries a page of every scheme still running (one
 * Multicall3 per network for all of them), and the wallet's own accounts do not take a place in a page.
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
    o.onCandidates?.(out);
    return { candidates: out };
  }
  // at once: the next addresses of the standard scheme that are not in the wallet (not read yet)
  if (o.onCandidates) {
    const std = plan.find((p) => p.scheme === 'std');
    const ahead: Candidate[] = [];
    for (let i = Math.max(std?.start ?? 0, SCHEME_PATHS.std.first); std && ahead.length < Math.max(1, o.offline ?? 3) && i < SCHEME_PATHS.std.first + std.max; i++) {
      const c = mk('std', i);
      if (c.exists === undefined) ahead.push(c);
    }
    o.onCandidates(ahead);
  }
  const runs = plan.map((p) => {
    const first = Math.max(p.start ?? SCHEME_PATHS[p.scheme].first, SCHEME_PATHS[p.scheme].first);
    return { p, i: first, lastUsed: first - 1, checked: 0, found: 0, done: false };
  });
  while (runs.some((r) => !r.done)) {
    if (o.signal?.aborted) { stopped = 'aborted'; break; }
    const batch: { c: Candidate; run: (typeof runs)[number] }[] = [];
    for (const r of runs) {
      let unread = 0;
      while (!r.done && unread < page) {
        if (r.i - r.lastUsed - 1 >= r.p.gap) { r.done = true; break; } // unread addresses count as unused here
        if (r.checked >= r.p.max) { stopped = 'max'; r.done = true; break; }
        const c = mk(r.p.scheme, r.i);
        r.i++; r.checked++;
        if (c.exists !== undefined) { out.push(c); r.lastUsed = c.index; continue; }
        batch.push({ c, run: r }); unread++;
      }
    }
    if (!batch.length) break;
    const acts = await o.probe(batch.map((x) => ({ tron: x.c.tron, evm: x.c.evm })));
    if (o.signal?.aborted) { stopped = 'aborted'; break; }
    batch.forEach((x, k) => {
      x.c.activity = acts[k]; x.c.used = isUsed(acts[k]);
      out.push(x.c);
      if (x.c.used) { x.run.lastUsed = Math.max(x.run.lastUsed, x.c.index); x.run.found++; }
      // a failed read counts as empty for the gap (the scan stays bounded) but the result is marked incomplete
      else if (isPartial(x.c.activity)) partial = true;
    });
    // a used address read in this round re-opens its scheme: the gap is measured from it again
    for (const r of runs) if (r.done && r.i - r.lastUsed - 1 < r.p.gap && r.checked < r.p.max && batch.some((x) => x.run === r)) r.done = false;
    for (const r of new Set(batch.map((x) => x.run))) o.onProgress?.({ scheme: r.p.scheme, checked: r.checked, found: r.found, done: false });
    out.sort(order);
    o.onCandidates?.(out);
  }
  for (const r of runs) o.onProgress?.({ scheme: r.p.scheme, checked: r.checked, found: r.found, done: true });
  out.sort(order);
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
