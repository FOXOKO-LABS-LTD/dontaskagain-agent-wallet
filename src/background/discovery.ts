// 0.3.16: account discovery in the worker — the chain probe of candidate addresses and the scan job the pages poll.
// Reads go the way every read goes (the Signer relay, or the human's own node / RPCs with direct reads), with a
// budget of its own below the relay's per-wallet limit (600 calls per minute per wallet): each EVM network costs one
// Multicall3 eth_call per page of addresses (native + USDT/USDC balances) plus eth_getTransactionCount only for the
// addresses that hold nothing there; TRON costs getaccount + one USDT balanceOf per address.
import type { Scheme } from '../lib/wallet/derive';
import { isPartial, shortlist, type Candidate } from '../lib/wallet/discovery';
import { runDiscovery } from '../lib/wallet/probe';
import { hdAddressesOf } from '../lib/wallet/keys';
import { directReadsOn } from '../lib/wallet/model';
import { currentSession } from './signer';
import { readers } from './requests';
import { accountsBySlot, requireUnlocked } from './wallet';
import { getPublic } from './store';
import { profileNamesOf } from './profile';
import type { DiscoveryView } from '../shared/api';
export type { DiscoveryView };

// ---- the scan job (pages poll it: a long scan keeps the worker awake through the polling) ----

const jobs = new Map<string, { view: DiscoveryView; ctl: AbortController; at: number }>();

/** How reads go now: the Signer (signed in), the human's own node (direct reads), or none. */
export async function readsMode(): Promise<'signer' | 'direct' | 'none'> {
  const pub = await getPublic();
  if (directReadsOn(pub?.settings)) return 'direct';
  return currentSession() ? 'signer' : 'none';
}

export async function startDiscovery(seedId: string, mode: 'import' | 'add'): Promise<DiscoveryView> {
  const { vault, pub } = await requireUnlocked();
  const s = vault.secrets.seeds?.find((x) => x.id === seedId);
  if (!s) throw new Error('UNKNOWN_SEED');
  for (const [id, j] of jobs) if (j.view.seed_id === seedId && j.view.state === 'running') { j.ctl.abort(); jobs.delete(id); }
  for (const [id, j] of jobs) if (Date.now() - j.at > 30 * 60_000) jobs.delete(id);
  const known = new Map<string, string>([...accountsBySlot(pub, vault, s.id)].map(([k, a]) => [k, a.name]));
  const reads = await readsMode();
  const id = `disc_${Math.random().toString(36).slice(2, 10)}`;
  const ctl = new AbortController();
  const view: DiscoveryView = { id, seed_id: seedId, mode, state: 'running', reads, progress: { checked: 0, found: 0, scheme: 'std' }, candidates: [], total: 0, calls: 0 };
  jobs.set(id, { view, ctl, at: Date.now() });
  // 0.3.27: against the public Signer the budget counts its relay units (heavy reads weigh RELAY_HEAVY)
  const pubSigner = pub.settings.signer_mode === 'public' && reads !== 'direct';
  // 0.3.20: a name the phrase's synced profile already has for an address not in the wallet (e.g. hidden elsewhere)
  const names = profileNamesOf(seedId);
  const listOf = (all: Candidate[]): DiscoveryView['candidates'] => {
    // (and such an address is listed even when it is empty and before the last used one: the profile knows it)
    const short = reads === 'none' ? all : shortlist(all, mode === 'add' ? 3 : 2);
    const listed = new Set(short.map((c) => `${c.scheme}/${c.index}`));
    const named = all.filter((c) => c.exists === undefined && names.has(`${c.scheme}/${c.index}`) && !listed.has(`${c.scheme}/${c.index}`));
    return [...short, ...named].sort((a, b) => (a.scheme === b.scheme ? a.index - b.index : a.scheme === 'std' ? -1 : 1)).map((c) => {
      const pn = c.exists === undefined ? names.get(`${c.scheme}/${c.index}`) : undefined;
      return { ...c, ...(isPartial(c.activity) ? { partial: true } : {}), ...(pn ? { profile_name: pn } : {}) };
    });
  };
  void (async () => {
    try {
      const r = reads === 'none' ? null : await readers();
      const res = await runDiscovery({
        readers: r, mode, pubSigner, evm: reads === 'direct' || !!currentSession(), derive: (scheme, i) => hdAddressesOf(s, i, scheme), known, ctl,
        onProgress: (p, calls) => { view.progress = { checked: p.checked, found: p.found, scheme: p.scheme }; view.calls = calls; },
        // 0.3.30: the list grows while the scan runs — the next free address at once, balances as they come
        onCandidates: (c) => { if (view.state === 'running') view.candidates = listOf(c); },
      });
      view.calls = res.calls;
      view.total = res.candidates.length;
      view.candidates = listOf(res.candidates);
      if (res.stopped) view.stopped = res.stopped;
      if (res.partial) view.partial = true;
      view.state = 'done';
    } catch (e) {
      const m = (e as Error).message;
      view.state = 'error'; view.error = m;
    }
  })();
  return { ...view };
}

export function discoveryStatus(id: string): DiscoveryView {
  const j = jobs.get(id);
  if (!j) throw new Error('UNKNOWN_DISCOVERY');
  j.at = Date.now();
  return structuredClone(j.view);
}

export function stopDiscovery(id: string): void { jobs.get(id)?.ctl.abort(); }

/** 0.3.30: what the last scan of this phrase read for a slot (the balances of an address added from its list). */
export function discoveredActivity(seedId: string, scheme: string, index: number): Candidate['activity'] | undefined {
  let best: { at: number; a: Candidate['activity'] } | undefined;
  for (const j of jobs.values()) {
    if (j.view.seed_id !== seedId) continue;
    const c = j.view.candidates.find((x) => x.scheme === scheme && x.index === index && x.activity);
    if (c && (!best || j.at > best.at)) best = { at: j.at, a: c.activity };
  }
  return best?.a;
}
