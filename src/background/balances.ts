// Balances of an account: TRX / USDT / energy / bandwidth on TRON; native + listed tokens in every served EVM network.
//
// 0.3.27 (reads budget): the numbers live per NETWORK, not per account.
// - EVM: one Multicall3 eth_call per network reads the native coin and every token of EVERY account of the wallet
//   (lib/evm/multicall.ts; a batch of single reads if Multicall3 fails). One refresh of 7 networks = 7 calls.
// - TRON: per account (getaccount + getaccountresource + USDT balanceOf).
// - A network is read again only when its numbers are older than ACTIVE_TTL_MS, or QUIET_TTL_MS for a quiet network
//   (see quietNet); a forced read (the refresh button, after a signature) at most once per FORCE_MIN_MS. A failed read is
//   tried again after max(the relay pause, RETRY_AFTER_FAIL_MS).
// - Last known value: a network whose read failed keeps its last good numbers, marked `stale[network]` with the time
//   they were read — never 0 for an unknown. Only a network never read shows an error line (in plain words).
// Pages ask (on open and every PAGE_POLL_MS while visible); the background tick never reads balances.
import { formatUnits } from '../lib/amount';
import { servedNets, type EvmNet } from '../lib/evm/networks';
import { readBalances } from '../lib/evm/multicall';
import { HttpError, relayGate } from '../lib/net';
import { accountState, trc20Balance, USDT_TRON } from '../lib/tron/chain';
import type { BalancesView } from '../shared/api';
import { currentSession } from './signer';
import { readers } from './requests';
import { getPublic, getSession } from './store';
import { t } from '../i18n';

export const BAL_TIMING = { active_ttl_ms: 60_000, quiet_ttl_ms: 5 * 60_000, force_min_ms: 10_000, retry_after_fail_ms: 30_000, activity_ms: 24 * 3_600_000 };

interface Slot<V> { at: number; v?: V; next: number; tried: number; err?: string }
/** EVM: network → owner (lower case) → symbol → amount; `at` — the time of the last good read. */
type EvmRows = Record<string, Record<string, string>>;
const evmState = new Map<string, Slot<EvmRows>>();
const tronState = new Map<string, Slot<NonNullable<BalancesView['tron']>>>();
const inflight = new Map<string, Promise<void>>();

/** Tests: forget everything. */
export function resetBalances(): void { evmState.clear(); tronState.clear(); inflight.clear(); }

/** After a signed transaction the numbers are stale: the next ask reads again (still at most once per FORCE_MIN_MS). */
export function dropBalances(id?: string): void {
  const now = Date.now();
  const due = (s: Slot<unknown>) => { s.next = Math.min(s.next, now); };
  if (id) { const s = tronState.get(id); if (s) due(s); } else tronState.forEach(due);
  evmState.forEach(due);
}

/**
 * 0.3.30: an address just added from the discovery list — its EVM rows as the scan read them (native + every listed
 * token, the same formatting) stand in until the next regular read, so adding one account does not re-read every
 * network for every owner at once. Only networks already read here, only complete rows; never over a real read.
 */
export function seedEvmRows(owner: string, rows: Record<string, { native: string; tokens: Record<string, string> } | null> | undefined): number {
  const o = owner.toLowerCase();
  let n = 0;
  for (const net of servedNets()) {
    const s = evmState.get(net.network);
    const r = rows?.[net.network];
    if (!s?.v || !r || s.v[o]) continue;
    const row = rowFromScan(net, r);
    if (!row) continue;
    s.v[o] = row;
    n++;
  }
  return n;
}
/** A balances row from a discovery row: the native coin and every listed token, or null when a token is missing. */
export function rowFromScan(net: Pick<EvmNet, 'native' | 'tokens'>, r: { native: string; tokens: Record<string, string> }): Record<string, string> | null {
  if (net.tokens.some((tk) => r.tokens[tk.symbol] === undefined)) return null;
  const row: Record<string, string> = { [net.native.symbol]: r.native };
  for (const tk of net.tokens) row[tk.symbol] = r.tokens[tk.symbol];
  return row;
}

/** Error text for the human: never a server's body (an nginx page), only what happened. */
export function readErrorText(e: unknown): string {
  const h = e as HttpError;
  if (h?.status === 429 || h?.code === 'RATE_LIMITED') return t('bal.wait');
  if (h?.code === 'NO_SESSION') return t('bal.noSigner');
  return t('bal.unavailable');
}

const zeroish = (v: string | undefined) => !(Number(v ?? '0') > 0);

/** Networks of the wallet's operations and of chain rows of the last ACTIVITY_MS (they are never «quiet»). */
async function activeNetworks(now: number): Promise<Set<string>> {
  const s = await getSession();
  const out = new Set<string>();
  for (const e of Object.values(s.requests ?? {}) as any[]) {
    if (now - Number(e?.received_at ?? 0) > BAL_TIMING.activity_ms) continue;
    const r = e?.request ?? {};
    for (const n of [r.network, r.intent?.network, r.intent?.from_network, r.intent?.to_network, r.bridge?.to_network, r.x402?.network]) if (typeof n === 'string') out.add(n);
  }
  for (const h of Object.values(s.chainHist ?? {}) as any[]) for (const row of h?.rows ?? []) if (now - Number(row?.at ?? 0) <= BAL_TIMING.activity_ms) out.add(row.network);
  return out;
}

/**
 * Quiet network: its last good read shows 0 of everything for every account, and the wallet did nothing there in the
 * last 24 h (no operation, no token movement seen). It is read every QUIET_TTL_MS instead of ACTIVE_TTL_MS.
 */
export function quietNet(rows: EvmRows | undefined, network: string, active: Set<string>): boolean {
  if (!rows || active.has(network)) return false;
  return Object.values(rows).every((row) => Object.values(row).every(zeroish));
}
const quietTron = (v: NonNullable<BalancesView['tron']> | undefined, active: Set<string>) => !!v && !active.has('tron') && !v.activated && zeroish(v.TRX) && zeroish(v.USDT);

function due<V>(s: Slot<V> | undefined, now: number, force: boolean): boolean {
  if (!s) return true;
  if (force) return now - s.tried >= BAL_TIMING.force_min_ms;
  return now >= s.next;
}
function failed<V>(s: Slot<V>, now: number, e: unknown): void {
  s.tried = now;
  s.err = readErrorText(e);
  s.next = now + Math.max(relayGate.pausedFor(), BAL_TIMING.retry_after_fail_ms);
}

async function readEvmNet(n: EvmNet, owners: string[], now: number, active: Set<string>): Promise<void> {
  const prev = evmState.get(n.network);
  const s: Slot<EvmRows> = prev ?? { at: 0, next: 0, tried: 0 };
  evmState.set(n.network, s);
  try {
    const r = await readers();
    const { rows } = await readBalances(r.evm, n.chain_id, owners, n.tokens);
    const v: EvmRows = {};
    let unknown = false;
    owners.forEach((o, i) => {
      const x = rows[i];
      if (x.native === null || x.tokens.some((y) => y === null)) unknown = true;
      // a sub-call that failed keeps the last good number of that cell (never 0 for an unknown)
      const old = s.v?.[o] ?? {};
      const row: Record<string, string> = {};
      row[n.native.symbol] = x.native === null ? old[n.native.symbol] : formatUnits(x.native, n.native.decimals, 6);
      n.tokens.forEach((tk, j) => { row[tk.symbol] = x.tokens[j] === null ? old[tk.symbol] : formatUnits(x.tokens[j]!, tk.decimals); });
      if (Object.values(row).some((y) => y === undefined)) { unknown = true; return; }
      v[o] = row;
    });
    if (unknown && !Object.keys(v).length) throw new HttpError(502, 'NETWORK_UNAVAILABLE', 'NETWORK_UNAVAILABLE: no balance answered');
    s.v = { ...(s.v ?? {}), ...v };
    s.at = unknown ? s.at || now : now;
    s.tried = now;
    s.err = unknown ? t('bal.unavailable') : undefined;
    s.next = now + (quietNet(s.v, n.network, active) ? BAL_TIMING.quiet_ttl_ms : BAL_TIMING.active_ttl_ms);
  } catch (e) { failed(s, now, e); }
}

async function readTron(id: string, address: string, now: number, active: Set<string>): Promise<void> {
  const s: Slot<NonNullable<BalancesView['tron']>> = tronState.get(id) ?? { at: 0, next: 0, tried: 0 };
  tronState.set(id, s);
  try {
    const r = await readers();
    // 0.3.27: a USDT read that fails is not «0 USDT»: the last known number stays, or the whole read counts as failed
    const [st, usdt] = await Promise.all([accountState(r.tron, address), trc20Balance(r.tron, USDT_TRON, address).catch((e) => e as Error)]);
    const usdtText = usdt instanceof Error ? s.v?.USDT : formatUnits(usdt, 6);
    if (usdtText === undefined) throw usdt;
    s.v = { TRX: formatUnits(st.balanceSun, 6), USDT: usdtText, activated: st.exists, energy: st.energy, bandwidth: { staked_available: st.bandwidth.staked_available, free_available: st.bandwidth.free_available } };
    s.at = usdt instanceof Error ? s.at || now : now;
    s.tried = now;
    s.err = usdt instanceof Error ? readErrorText(usdt) : undefined;
    s.next = now + (quietTron(s.v, active) ? BAL_TIMING.quiet_ttl_ms : BAL_TIMING.active_ttl_ms);
  } catch (e) { failed(s, now, e); }
}

function once(key: string, f: () => Promise<void>): Promise<void> {
  const cur = inflight.get(key);
  if (cur) return cur;
  const p = f().finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

/** What the pages paint at once (no network): the numbers already known. */
export async function balancesCached(ids: string[]): Promise<Record<string, BalancesView>> {
  const pub = await getPublic();
  const out: Record<string, BalancesView> = {};
  for (const id of ids) {
    const a = pub?.accounts.find((x) => x.id === id);
    if (!a) continue;
    const v = viewOf(a);
    if (v.tron || v.evm) out[id] = v;
  }
  return out;
}

export async function balancesOf(id: string, force = false): Promise<BalancesView> {
  const pub = await getPublic();
  const a = pub?.accounts.find((x) => x.id === id);
  if (!a) throw new Error('UNKNOWN_ACCOUNT');
  const now = Date.now();
  const jobs: Promise<void>[] = [];
  const active = await activeNetworks(now);
  if (a.addresses.tron && due(tronState.get(id), now, force)) jobs.push(once(`tron:${id}`, () => readTron(id, a.addresses.tron!, now, active)));
  if (a.addresses.evm && currentSession()) {
    // every live account of the wallet in one aggregate: the same call costs the same for 1 or 7 owners
    const owners = [...new Set((pub!.accounts.filter((x) => !x.removed_at && x.addresses.evm).map((x) => x.addresses.evm!.toLowerCase())))];
    for (const n of servedNets()) {
      const s = evmState.get(n.network);
      const missing = !!s?.v && owners.some((o) => !s.v![o]);
      if (missing || due(s, now, force)) jobs.push(once(`evm:${n.network}`, () => readEvmNet(n, owners, now, active)));
    }
  }
  await Promise.all(jobs);
  return viewOf(a);
}

function viewOf(a: { id: string; addresses: { tron?: string; evm?: string } }): BalancesView {
  const out: BalancesView = { at: new Date().toISOString(), errors: [] };
  const stale: Record<string, string> = {};
  const ts = tronState.get(a.id);
  if (a.addresses.tron && ts) {
    if (ts.v) { out.tron = ts.v; if (ts.err) stale.tron = new Date(ts.at).toISOString(); }
    else if (ts.err) out.errors.push(`TRON: ${ts.err}`);
  }
  if (a.addresses.evm) {
    if (!currentSession()) out.errors.push(t('bg.evmNeedsSignIn'));
    const evm: Record<string, Record<string, string>> = {};
    const me = a.addresses.evm.toLowerCase();
    for (const n of servedNets()) {
      const s = evmState.get(n.network);
      const row = s?.v?.[me];
      if (row) {
        evm[n.network] = row;
        if (s!.err) stale[n.network] = new Date(s!.at).toISOString();
        if (n.network === 'evm:8453') out.base = { USDC: row.USDC ?? '0', ETH: row.ETH ?? '0' };
      } else if (s?.err) out.errors.push(`${n.name}: ${s.err}`);
    }
    if (Object.keys(evm).length) out.evm = evm;
  }
  if (Object.keys(stale).length) out.stale = stale;
  return out;
}
