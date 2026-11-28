// 0.3.16: the chain probe of discovery candidates and its call budget (pure: readers are passed in).
// Each EVM network costs one Multicall3 eth_call per page of addresses (native + USDT/USDC balances) plus
// eth_getTransactionCount only for the addresses that hold nothing there; TRON costs getaccount + one USDT balanceOf.
import { decodeFunctionResult, encodeFunctionData, multicall3Abi } from 'viem';
import { formatUnits } from '../amount';
import { servedNets, type EvmNet } from '../evm/networks';
import { HttpError, type EvmReader, type TronReader } from '../net';
import { trc20Balance, USDT_TRON } from '../tron/chain';
import type { Activity } from './discovery';

import { MULTICALL3 } from '../evm/multicall';
export { MULTICALL3 };
const BALANCE_OF = '0x70a08231';
const TOKENS = new Set(['USDT', 'USDC']);

/** Calls per minute the discovery may spend (an own Signer allows 600/min per wallet for everything). */
export const DISCOVERY_RATE = 240;
/** Calls one scan may spend at most (a phrase with a long history stops with «limit reached»). */
export const DISCOVERY_MAX_CALLS = 2400;
/** 0.3.27: the public Signer counts relay UNITS — 300 a minute per wallet for everything, an eth_call /
 * triggerconstantcontract / eth_getLogs counts RELAY_HEAVY. Against it the discovery spends at most these units. */
export const RELAY_HEAVY = 5;
export const DISCOVERY_RATE_PUBLIC = 200;
export const DISCOVERY_MAX_PUBLIC = 6000;

/** A sliding-window budget: take(n) waits until n more calls fit into the last minute. */
export class Budget {
  private log: number[] = [];
  used = 0;
  constructor(private perMin: number, private max: number, private now = () => Date.now(), private sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))) {}
  async take(n = 1, signal?: AbortSignal): Promise<void> {
    if (this.used + n > this.max) throw new Error('DISCOVERY_LIMIT');
    for (;;) {
      if (signal?.aborted) throw new Error('ABORTED');
      const t = this.now();
      this.log = this.log.filter((x) => t - x < 60_000);
      if (this.log.length + n <= this.perMin) { for (let i = 0; i < n; i++) this.log.push(t); this.used += n; return; }
      await this.sleep(Math.max(250, 60_000 - (t - this.log[0])));
    }
  }
}

/** A 429 of the relay: wait what it asks (≤ 60 s) and try again, twice at most. */
async function retry<T>(f: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  for (let i = 0; ; i++) {
    try { return await f(); } catch (e) {
      const h = e as HttpError;
      if (i >= 2 || !(h instanceof HttpError) || h.status !== 429 || signal?.aborted) throw e;
      const ra = Number((h.body as any)?.error?.detail?.retry_after ?? 5);
      await new Promise((r) => setTimeout(r, Math.min(60, Math.max(1, ra)) * 1000));
    }
  }
}

interface Readers { tron: TronReader; evm: EvmReader }

/** TRON: activated (getaccount answers an account), TRX and USDT balances. */
async function probeTron(r: Readers, b: Budget, addr: string, signal?: AbortSignal, heavy = 1): Promise<Activity['tron']> {
  try {
    await b.take(1 + heavy, signal); // getaccount + USDT balanceOf
    const [acc, usdt] = await Promise.all([
      retry(() => r.tron.call('getaccount', { address: addr, visible: true }), signal),
      retry(() => trc20Balance(r.tron, USDT_TRON, addr), signal),
    ]);
    const activated = !!acc && typeof acc === 'object' && !!(acc as any).address;
    return { activated, trx: formatUnits(BigInt((acc as any)?.balance ?? 0), 6), usdt: formatUnits(usdt, 6) };
  } catch (e) { if ((e as Error).message === 'DISCOVERY_LIMIT' || (e as Error).message === 'ABORTED') throw e; return null; }
}

type EvmRow = NonNullable<NonNullable<Activity['evm']>[string]>;

/** One network, a page of addresses: balances in one Multicall3 call, then nonces of the empty ones. */
async function probeEvmNet(r: Readers, b: Budget, n: EvmNet, addrs: string[], signal?: AbortSignal, heavy = 1): Promise<(EvmRow | null)[]> {
  const toks = n.tokens.filter((t) => TOKENS.has(t.symbol));
  const calls = addrs.flatMap((a) => [
    { target: MULTICALL3, allowFailure: true, callData: encodeFunctionData({ abi: multicall3Abi, functionName: 'getEthBalance', args: [a as `0x${string}`] }) },
    ...toks.map((t) => ({ target: t.address, allowFailure: true, callData: (BALANCE_OF + a.slice(2).toLowerCase().padStart(64, '0')) as `0x${string}` })),
  ]);
  const per = 1 + toks.length;
  let rows: (EvmRow | null)[];
  try {
    await b.take(heavy, signal); // one aggregate eth_call
    const data = encodeFunctionData({ abi: multicall3Abi, functionName: 'aggregate3', args: [calls] });
    const out = await retry(() => r.evm.rpc<string>(n.chain_id, 'eth_call', [{ to: MULTICALL3, data }, 'latest']), signal);
    const res = decodeFunctionResult({ abi: multicall3Abi, functionName: 'aggregate3', data: out as `0x${string}` }) as readonly { success: boolean; returnData: `0x${string}` }[];
    if (res.length !== calls.length) throw new Error('multicall: wrong answer');
    const num = (x: { success: boolean; returnData: string }) => (x.success && x.returnData.length >= 66 ? BigInt(x.returnData.slice(0, 66)) : null);
    rows = addrs.map((_, i) => {
      const nat = num(res[i * per]);
      if (nat === null) return null;
      const tokens: Record<string, string> = {};
      for (let j = 0; j < toks.length; j++) { const v = num(res[i * per + 1 + j]); if (v === null) return null; tokens[toks[j].symbol] = formatUnits(v, toks[j].decimals); }
      return { native: formatUnits(nat, n.native.decimals, 6), tokens, nonce: null };
    });
  } catch (e) {
    if ((e as Error).message === 'DISCOVERY_LIMIT' || (e as Error).message === 'ABORTED') throw e;
    rows = addrs.map(() => null); // the network did not answer: unknown, the list says so
    return rows;
  }
  // the transaction count says «used» even when everything was moved out; holders are used anyway
  await Promise.all(addrs.map(async (a, i) => {
    const row = rows[i];
    if (!row || /[1-9]/.test(row.native) || Object.values(row.tokens).some((v) => /[1-9]/.test(v))) return;
    try {
      await b.take(1, signal);
      const c = await retry(() => r.evm.rpc<string>(n.chain_id, 'eth_getTransactionCount', [a, 'latest']), signal);
      row.nonce = Number(BigInt(c));
    } catch (e) { if ((e as Error).message === 'DISCOVERY_LIMIT' || (e as Error).message === 'ABORTED') throw e; rows[i] = null; }
  }));
  return rows;
}

/**
 * The probe of a page. Over the call budget it aborts `ctl` (the scan stops and keeps what it has) and reports the
 * page as not read.
 */
/** `heavy` — what one eth_call / triggerconstantcontract costs in the budget (RELAY_HEAVY on the public Signer). */
export function makeProbe(r: Readers, b: Budget, ctl: AbortController, evm = true, onLimit: () => void = () => {}, heavy = 1) {
  return async (batch: { tron: string; evm: string }[]): Promise<Activity[]> => {
    const acts: Activity[] = batch.map(() => ({ evm: {} }));
    const jobs: Promise<void>[] = [];
    batch.forEach((x, i) => jobs.push(probeTron(r, b, x.tron, ctl.signal, heavy).then((t) => { acts[i].tron = t; })));
    if (evm) for (const n of servedNets()) jobs.push(probeEvmNet(r, b, n, batch.map((x) => x.evm), ctl.signal, heavy).then((rows) => { rows.forEach((row, i) => { acts[i].evm![n.network] = row; }); }));
    try { await Promise.all(jobs); } catch (e) {
      const m = (e as Error).message;
      if (m !== 'DISCOVERY_LIMIT' && m !== 'ABORTED') throw e;
      if (m === 'DISCOVERY_LIMIT') onLimit();
      ctl.abort();
      return batch.map(() => ({ errors: [m] }));
    }
    return acts;
  };
}

