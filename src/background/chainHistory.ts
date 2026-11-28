// The account's token history from the chain (EVM: ERC-20 Transfer logs of its own address over about a day). Read
// through the same readers as everything else (E2E: the Signer relay admits only this filter form; direct mode: the
// RPC of the settings), cached in chrome.storage.session (memory only) per account, refreshed when History is opened.
import { servedNets } from '../lib/evm/networks';
import { MAX_CHAIN_ROWS, dateRows, logsFilters, parseLogs, plannedRanges, type ChainRow } from '../lib/chain/history';
export { plannedRanges };
import { rpcBatch, type RpcCallIn, type RpcOut } from '../lib/net';
import { readers } from './requests';
import { getPublic, getSession, patchSession, type ChainHistState } from './store';

// 0.3.27 (reads budget): every CHAIN_TTL_MS at most (was 2 min), and incremental — only the blocks since the last read
// (plus one older chunk until the window is covered); each network's filters and the head's time go in one JSON-RPC
// batch, the times of the blocks with rows in a second one.
export const CHAIN_TTL_MS = 300_000;
/** Block times read per network (the rest are estimated from the nearest read block). */
const MAX_BLOCK_READS = 8;
const running = new Map<string, Promise<boolean>>();

export async function chainCached(accountId: string): Promise<ChainHistState | undefined> {
  return (await getSession()).chainHist?.[accountId];
}

/** Find a chain row by its id (operation page). */
export async function chainRow(id: string): Promise<ChainRow | undefined> {
  for (const st of Object.values((await getSession()).chainHist ?? {})) { const r = st.rows.find((x) => x.id === id); if (r) return r; }
  return undefined;
}

const toCalls = (filters: unknown[][]): RpcCallIn[] => filters.map((params) => ({ method: 'eth_getLogs', params }));
const must = (x: RpcOut) => { if (!x.ok) throw x.error; return x.result; };

/** Re-read when older than the TTL (or forced). True when the rows changed. One read per account at a time. */
export function refreshChain(accountId: string, force = false): Promise<boolean> {
  const cur = running.get(accountId);
  if (cur) return cur;
  const p = (async () => {
    const prev = await chainCached(accountId);
    if (!force && prev && Date.now() - prev.at < CHAIN_TTL_MS) return false;
    const pub = await getPublic();
    const acc = pub?.accounts.find((a) => a.id === accountId && !a.removed_at);
    const address = acc?.addresses.evm;
    if (!address) return false;
    const r = await readers();
    const rows: ChainRow[] = [];
    const errors: ChainHistState['errors'] = [];
    const scan: NonNullable<ChainHistState['scan']> = { ...(prev?.scan ?? {}) };
    await Promise.all(servedNets().map(async (net) => {
      try {
        const chain = net.chain_id;
        const head = Number.parseInt(String(await r.evm.rpc(chain, 'eth_blockNumber', [])), 16);
        if (!Number.isFinite(head)) throw new Error('BAD_HEAD');
        const tokens = net.tokens.map((x) => ({ symbol: x.symbol, address: x.address, decimals: x.decimals }));
        const plan = plannedRanges(head, net.network, prev?.rows && scan[net.network] ? scan[net.network] : undefined);
        // one batch: the Transfer filters + the head's time (E2E: the block itself is read directly)
        const res = await rpcBatch(r.evm, chain, [...toCalls(plan.ranges.flatMap((range) => logsFilters(address, tokens, range))), { method: 'eth_getBlockByNumber', params: [`0x${head.toString(16)}`, false] }]);
        const hb = res.pop()!;
        const found: ChainRow[] = [];
        for (const x of res) found.push(...parseLogs(must(x), { accountId, network: net.network, address, tokens }));
        const uniq = [...new Map(found.map((x) => [x.id, x])).values()];
        const known = new Map<number, number>();
        const headTs = hb.ok ? Number.parseInt(String(hb.result?.timestamp ?? ''), 16) * 1000 : NaN;
        const headAt = Number.isFinite(headTs) && headTs > 0 ? headTs : Date.now();
        if (hb.ok) known.set(head, headAt);
        const blocks = [...new Set(uniq.map((x) => x.block))].filter((b) => b !== head).sort((a, b) => b - a).slice(0, MAX_BLOCK_READS);
        const bres = await rpcBatch(r.evm, chain, blocks.map((b) => ({ method: 'eth_getBlockByNumber', params: [`0x${b.toString(16)}`, false] })));
        bres.forEach((x, i) => {
          if (!x.ok) return; // estimated
          const ts = Number.parseInt(String(x.result?.timestamp ?? ''), 16) * 1000;
          if (Number.isFinite(ts) && ts > 0) known.set(blocks[i], ts);
        });
        rows.push(...dateRows(uniq, known, net.network, { block: head, at: headAt }));
        // the rows read before in the part of the window not read now stay
        rows.push(...(prev?.rows ?? []).filter((x) => x.network === net.network && !uniq.some((u) => u.id === x.id)));
        scan[net.network] = plan.span;
      } catch (e) {
        errors.push({ network: net.network, code: (e as any)?.code ?? String((e as Error)?.message ?? e).split(':')[0].slice(0, 40) });
      }
    }));
    // a network that failed now keeps its rows of the last good read
    const failed = new Set(errors.map((x) => x.network));
    const kept = (prev?.rows ?? []).filter((x) => failed.has(x.network));
    const all = [...rows, ...kept].sort((a, b) => b.at - a.at).slice(0, MAX_CHAIN_ROWS);
    const next: ChainHistState = { at: Date.now(), rows: all, errors, scan };
    const s = await getSession();
    await patchSession({ chainHist: { ...(s.chainHist ?? {}), [accountId]: next } });
    return JSON.stringify(prev?.rows ?? []) !== JSON.stringify(all) || JSON.stringify(prev?.errors ?? []) !== JSON.stringify(errors);
  })().finally(() => running.delete(accountId));
  running.set(accountId, p);
  return p;
}
