// 0.3.27: balances of every account in one network by ONE eth_call — Multicall3 `aggregate3` with `getEthBalance` (the
// native coin) and the tokens' `balanceOf`, for all owners at once. Multicall3 is deployed at the same address on every
// served network (checked on chain 2026-11-28: Ethereum, Arbitrum, Optimism, Polygon, Base, BNB Chain, Avalanche).
// If the aggregate call fails (a refusal, a revert, an answer that does not decode) the same numbers are read one by one
// in a JSON-RPC batch (eth_getBalance + eth_call balanceOf). A sub-call that fails is `null` — unknown, never 0.
import { decodeFunctionData, decodeFunctionResult, encodeFunctionData, multicall3Abi, type Hex } from 'viem';
import { rpcBatch, type EvmReader, type RpcCallIn } from '../net';

export const MULTICALL3 = '0xcA11bde05977b3631167028862bE2a173976CA11' as const;
export const AGGREGATE3 = '0x82ad56cb';
export const GET_ETH_BALANCE = '0x4d2301cc';
export const BALANCE_OF = '0x70a08231';
/** Sub-calls of one aggregate (7 accounts × 4 = 28 is the usual size; a larger wallet is split). */
export const MULTICALL_MAX_CALLS = 120;

export interface Sub { target: string; callData: Hex }
const word = (a: string) => a.slice(2).toLowerCase().padStart(64, '0');
export const balanceOfData = (owner: string) => (BALANCE_OF + word(owner)) as Hex;
export const ethBalanceData = (owner: string) => (GET_ETH_BALANCE + word(owner)) as Hex;

/** The sub-calls for owners × (native + tokens), in that order: native of the first address, its tokens, then the next address … */
export function balanceCalls(owners: string[], tokens: { address: string }[]): Sub[] {
  return owners.flatMap((o) => [{ target: MULTICALL3, callData: ethBalanceData(o) }, ...tokens.map((t) => ({ target: t.address, callData: balanceOfData(o) }))]);
}

export function encodeAggregate3(calls: Sub[]): Hex {
  return encodeFunctionData({ abi: multicall3Abi, functionName: 'aggregate3', args: [calls.map((c) => ({ target: c.target as Hex, allowFailure: true, callData: c.callData }))] });
}

/** aggregate3 answer → one uint256 per sub-call (null: the sub-call failed or answered no word). */
export function decodeAggregate3(data: string, n: number): (bigint | null)[] {
  if (typeof data !== 'string' || !/^0x[0-9a-fA-F]*$/.test(data) || data.length < 2 + 128) throw new Error('MULTICALL_BAD_ANSWER');
  const res = decodeFunctionResult({ abi: multicall3Abi, functionName: 'aggregate3', data: data as Hex }) as readonly { success: boolean; returnData: Hex }[];
  if (res.length !== n) throw new Error('MULTICALL_BAD_ANSWER');
  return res.map((x) => (x.success && x.returnData.length >= 66 ? BigInt(x.returnData.slice(0, 66)) : null));
}

/** The sub-calls of an aggregate3 call data (the E2E check of what the relay may see); null if it is not one. */
export function parseAggregate3(data: string): Sub[] | null {
  try {
    if (!String(data).toLowerCase().startsWith(AGGREGATE3)) return null;
    const d = decodeFunctionData({ abi: multicall3Abi, data: data as Hex });
    if (d.functionName !== 'aggregate3') return null;
    return (d.args[0] as readonly { target: Hex; callData: Hex }[]).map((x) => ({ target: x.target.toLowerCase(), callData: x.callData.toLowerCase() as Hex }));
  } catch { return null; }
}

export interface OwnerBalances { native: bigint | null; tokens: (bigint | null)[] }

/** Networks where the aggregate call failed: one by one for a while (MULTICALL_RETRY_MS), then Multicall3 again. */
export const MULTICALL_RETRY_MS = 10 * 60_000;
const noMulticall = new Map<number, number>();
export const resetMulticallMemo = () => noMulticall.clear();

/**
 * Balances of `owners` in one network: Multicall3 (one eth_call per MULTICALL_MAX_CALLS sub-calls), the fallback — a
 * batch of single reads. A failure of the whole read path (429, the relay down) throws: the caller keeps what it had.
 */
export async function readBalances(r: EvmReader, chainId: number, owners: string[], tokens: { address: string }[], now = Date.now()): Promise<{ rows: OwnerBalances[]; via: 'multicall' | 'single' }> {
  const per = 1 + tokens.length;
  const calls = balanceCalls(owners, tokens);
  if ((noMulticall.get(chainId) ?? 0) <= now) {
    try {
      const vals: (bigint | null)[] = [];
      const step = Math.max(per, Math.floor(MULTICALL_MAX_CALLS / per) * per);
      for (let i = 0; i < calls.length; i += step) {
        const part = calls.slice(i, i + step);
        const out = await r.rpc<string>(chainId, 'eth_call', [{ to: MULTICALL3, data: encodeAggregate3(part) }, 'latest']);
        vals.push(...decodeAggregate3(out, part.length));
      }
      noMulticall.delete(chainId);
      return { rows: owners.map((_, i) => ({ native: vals[i * per], tokens: tokens.map((_, j) => vals[i * per + 1 + j]) })), via: 'multicall' };
    } catch (e) {
      if ((e as any)?.status === 429 || (e as any)?.code === 'RATE_LIMITED' || (e as any)?.code === 'NO_SESSION') throw e; // the read path itself: not Multicall's fault
      noMulticall.set(chainId, now + MULTICALL_RETRY_MS);
    }
  }
  const single: RpcCallIn[] = owners.flatMap((o) => [{ method: 'eth_getBalance', params: [o, 'latest'] }, ...tokens.map((t) => ({ method: 'eth_call', params: [{ to: t.address, data: balanceOfData(o) }, 'latest'] }))]);
  const res = await rpcBatch(r, chainId, single);
  const rl = res.find((x) => !x.ok && ((x.error as any)?.status === 429));
  if (rl && !rl.ok) throw rl.error;
  const num = (x: (typeof res)[number]): bigint | null => {
    if (!x.ok || typeof x.result !== 'string' || !/^0x[0-9a-fA-F]*$/.test(x.result)) return null;
    return x.result === '0x' ? 0n : BigInt(x.result.length > 66 ? x.result.slice(0, 66) : x.result);
  };
  return { rows: owners.map((_, i) => ({ native: num(res[i * per]), tokens: tokens.map((_, j) => num(res[i * per + 1 + j])) })), via: 'single' };
}
