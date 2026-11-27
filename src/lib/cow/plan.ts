// What a CoW swap is made of, as pure functions (the service worker, the E2E checks and the tests share them):
// the agent's fields → the intent; the quote → the order the wallet signs (or the EthFlow Data); the approve steps;
// the reference rate (Chainlink USD feeds of both assets) → the deviation; the fee lines the human sees.
import { getAddress, type Hex } from 'viem';
import { formatUnits, parseUnits } from '../amount';
import { assetOf, evmNet, isEvm, shortName } from '../evm/networks';
import cfg from '../../config/swap_evm.json';
import { ourAppData } from './appData';
import { cowDomain, orderDigest, orderUid, type CowOrder } from './order';
import { ethFlowContract, ethFlowIds, type EthFlowData, wrappedNative } from './ethflow';
import type { CowQuote } from './api';

export const LIMITS = cfg.limits;
export const NATIVE = getAddress(cfg.native_sentinel);
export const COW_NETWORKS = Object.keys(cfg.cow.api);
export const isCowNetwork = (n: string) => COW_NETWORKS.includes(n);
/** An EVM swap (any other `swap` is TRON / sun.io). */
export const isEvmSwap = (req: any) => req?.type === 'swap' && isEvm(String(req?.network ?? ''));

export class SwapEvmError extends Error {
  constructor(public code: string, message: string, public field?: string, public detail?: Record<string, unknown>) { super(`${code}: ${message}`); }
}
const fail = (code: string, message: string, field?: string, detail?: Record<string, unknown>): never => { throw new SwapEvmError(code, message, field, detail); };

/** The stored intent of an EVM swap. */
export interface EvmSwapIntent {
  asset_in: string; asset_out: string; amount_in: string; amount_in_raw: string; slippage_bps: number; valid_for_sec: number; provider: 'cow'; recipient: `0x${string}`;
}

export const FORBIDDEN = ['to', 'recipient', 'receiver', 'beneficiary', 'amount_out_min', 'buy_amount', 'app_data', 'appData', 'app_data_hash', 'hooks', 'partner', 'partner_fee',
  'fee_bps', 'permit', 'valid_to', 'deadline', 'route', 'router', 'settlement', 'quote_id', 'order', 'signature', 'resources', 'asset', 'amount', 'memo'];

/** The swap list of a network: symbol → asset (case-insensitive lookup). */
export function swapAsset(network: string, sym: unknown, field: string) {
  const list = (cfg.assets as Record<string, string[]>)[network] ?? [];
  const s = list.find((x) => x.toUpperCase() === String(sym ?? '').toUpperCase());
  if (!s) fail('UNSUPPORTED_ASSET', `${field} ${JSON.stringify(String(sym ?? '').slice(0, 20))} is not swapped on ${shortName(network)}; listed: ${list.join(', ')}`, field, { listed: list });
  return assetOf(network, s!);
}

export function noRoute(network: string): SwapEvmError {
  const nr = (cfg.no_route as Record<string, { hint: string; alternatives: unknown[] }>)[network];
  return new SwapEvmError('SWAP_NO_ROUTE', nr ? nr.hint : `no signed-order swap on ${network}`, 'network',
    { hint: nr?.hint, alternatives: nr?.alternatives ?? [], swap_networks: COW_NETWORKS });
}

/**
 * The agent's fields → the intent (the same rules as the Signer and the agent package).
 * Throws SwapEvmError with the wallet's code.
 */
export function evmSwapIntent(f: Record<string, any>, network: string, accountEvm: string | undefined): EvmSwapIntent {
  for (const k of FORBIDDEN) if (f[k] !== undefined) fail('BAD_REQUEST', `field ${k} is not allowed in a swap: the recipient is always your account, the minimum, the order and its appData are built by the wallet when the human signs`, k);
  if (!isCowNetwork(network)) {
    if (cfg.no_route[network as keyof typeof cfg.no_route]) throw noRoute(network);
    fail('UNSUPPORTED_NETWORK', `swap on ${network} is not served; signed-order swaps: ${COW_NETWORKS.join(', ')}; tron — sun.io`, 'network', { swap_networks: COW_NETWORKS });
  }
  if (!evmNet(network)) fail('UNSUPPORTED_NETWORK', `unknown network ${network}`, 'network');
  const p = String(f.provider ?? 'auto');
  if (p !== 'auto' && p !== 'cow') fail('PROVIDER_UNSUPPORTED', `provider ${JSON.stringify(p.slice(0, 20))} is not connected; signed orders go through CoW Protocol`, 'provider', { supported: ['cow'] });
  if (!accountEvm) fail('UNSUPPORTED_NETWORK', 'the account has no EVM address', 'account');
  const ai = swapAsset(network, f.asset_in, 'asset_in'), ao = swapAsset(network, f.asset_out, 'asset_out');
  if (ai.symbol === ao.symbol) fail('SAME_ASSET', 'asset_in and asset_out are the same', 'asset_out');
  let raw: bigint;
  try { raw = parseUnits(String(f.amount_in ?? ''), ai.decimals); } catch { return fail('BAD_AMOUNT', `amount_in must be a decimal string with at most ${ai.decimals} fraction digits`, 'amount_in', { decimals: ai.decimals }); }
  if (raw <= 0n) fail('BAD_AMOUNT', 'amount_in must be greater than zero', 'amount_in');
  const bps = f.slippage_bps === undefined || f.slippage_bps === null ? LIMITS.default_slippage_bps : Number(f.slippage_bps);
  if (!Number.isInteger(bps) || bps < 1 || bps > LIMITS.max_slippage_bps) fail('BAD_SLIPPAGE', `slippage_bps must be an integer 1…${LIMITS.max_slippage_bps}`, 'slippage_bps');
  const vf = f.valid_for_sec === undefined || f.valid_for_sec === null ? LIMITS.default_valid_sec : Number(f.valid_for_sec);
  if (!Number.isInteger(vf) || vf < LIMITS.min_valid_sec || vf > LIMITS.max_valid_sec) fail('BAD_VALIDITY', `valid_for_sec must be an integer ${LIMITS.min_valid_sec}…${LIMITS.max_valid_sec}`, 'valid_for_sec');
  return { asset_in: ai.symbol, asset_out: ao.symbol, amount_in: String(f.amount_in), amount_in_raw: raw.toString(), slippage_bps: bps, valid_for_sec: vf, provider: 'cow', recipient: getAddress(accountEvm!) };
}

/** Tokens of the order: native «in» → the wrapped coin (EthFlow), native «out» → the 0xEeee… sentinel. */
export function orderTokens(network: string, it: EvmSwapIntent) {
  const ai = assetOf(network, it.asset_in), ao = assetOf(network, it.asset_out);
  return { ai, ao, ethFlow: ai.native, sellToken: ai.native ? wrappedNative(network) : getAddress(ai.address!), buyToken: ao.native ? NATIVE : getAddress(ao.address!) };
}

export const minOut = (out: bigint, slippageBps: number): bigint => (out * BigInt(10_000 - slippageBps)) / 10_000n;

/** The quote must be for exactly our amount, a sell, a positive out. */
export function checkQuote(q: CowQuote, it: EvmSwapIntent): bigint {
  if ((BigInt(q.sell_amount_raw) + BigInt(q.fee_amount_raw)).toString() !== it.amount_in_raw) fail('QUOTE_UNAVAILABLE', 'the quote is not for the requested amount');
  const out = BigInt(q.buy_amount_raw);
  if (out <= 0n) fail('SWAP_NO_ROUTE', 'the quote gives nothing');
  return out;
}

export interface Built {
  kind: 'erc20' | 'eth_flow'; order: CowOrder; digest: Hex; uid: Hex; owner: `0x${string}`; app_data: string; app_data_hash: Hex;
  amount_out_raw: string; amount_out_min_raw: string; valid_to: number; eth_flow?: { contract: `0x${string}`; data: EthFlowData };
}

/** The order the wallet signs (or the EthFlow Data it sends) for a fresh quote; validTo = now + valid_for_sec. */
export function buildOrder(network: string, chainId: number, it: EvmSwapIntent, q: CowQuote, nowSec: number): Built {
  const t = orderTokens(network, it);
  const out = checkQuote(q, it);
  const min = minOut(out, it.slippage_bps);
  if (min <= 0n) fail('AMOUNT_TOO_SMALL', 'the minimum to receive rounds to zero');
  const ad = ourAppData(it.slippage_bps);
  const validTo = nowSec + it.valid_for_sec;
  if (t.ethFlow) {
    const data: EthFlowData = { buyToken: t.buyToken, receiver: it.recipient, sellAmount: it.amount_in_raw, buyAmount: min.toString(), appData: ad.hash, feeAmount: '0', validTo,
      partiallyFillable: false, quoteId: String(q.id ?? 0) };
    const ids = ethFlowIds(network, chainId, data);
    return { kind: 'eth_flow', order: ids.order, digest: ids.digest, uid: ids.uid, owner: ethFlowContract(), app_data: ad.json, app_data_hash: ad.hash,
      amount_out_raw: out.toString(), amount_out_min_raw: min.toString(), valid_to: validTo, eth_flow: { contract: ethFlowContract(), data } };
  }
  const order: CowOrder = { sellToken: t.sellToken, buyToken: t.buyToken, receiver: it.recipient, sellAmount: it.amount_in_raw, buyAmount: min.toString(), validTo, appData: ad.hash,
    feeAmount: '0', kind: 'sell', partiallyFillable: false, sellTokenBalance: 'erc20', buyTokenBalance: 'erc20' };
  const digest = orderDigest(order, cowDomain(chainId));
  return { kind: 'erc20', order, digest, uid: orderUid(digest, it.recipient, validTo), owner: it.recipient, app_data: ad.json, app_data_hash: ad.hash,
    amount_out_raw: out.toString(), amount_out_min_raw: min.toString(), valid_to: validTo };
}

/** approve steps for an ERC-20 «in»: [approve_reset?, approve?] by the current allowance to the VaultRelayer. */
export function approvePlan(network: string, it: EvmSwapIntent, allowance: bigint): { reset: boolean; approve: boolean } {
  const amt = BigInt(it.amount_in_raw);
  if (allowance === amt) return { reset: false, approve: false };
  const resetToken = ((cfg.approve_reset as Record<string, string[]>)[network] ?? []).includes(it.asset_in);
  return { reset: resetToken && allowance !== 0n, approve: true };
}

/** Chainlink: out expected at the market = amount_in × P_in / P_out (USD feeds, 8 decimals). */
export function expectedOut(amountInRaw: bigint, decIn: number, decOut: number, pIn: bigint, pOut: bigint): bigint {
  if (pIn <= 0n || pOut <= 0n) throw new Error('BAD_ANSWER');
  return (amountInRaw * pIn * 10n ** BigInt(decOut)) / (pOut * 10n ** BigInt(decIn));
}
/** (expected − quote) / expected in bp; negative — better than the market. */
export function deviationBps(expected: bigint, out: bigint): number {
  if (expected <= 0n) return Number.POSITIVE_INFINITY;
  return Number(((expected - out) * 10_000n) / expected);
}
export type Tone = 'ok' | 'warn' | 'block';
export const deviationTone = (dev: number): Tone => (dev > LIMITS.block_deviation_bps ? 'block' : dev > LIMITS.warn_deviation_bps ? 'warn' : 'ok');

/** «1 USDT = 0.99949 USDC» for the full amount (network fee included). */
export function rateText(it: EvmSwapIntent, out: bigint, decIn: number, decOut: number): string {
  const r = (out * 10n ** BigInt(decIn) * 10n ** 6n) / (BigInt(it.amount_in_raw) * 10n ** BigInt(decOut));
  return `1 ${it.asset_in} = ${formatUnits(r, 6)} ${it.asset_out}`;
}

export function feeLines(network: string, it: EvmSwapIntent, q: CowQuote) {
  const ai = assetOf(network, it.asset_in);
  return { integrator_bps: cfg.fee.integrator_bps, integrator_amount: '0', protocol: { provider: 'cow' as const, bps: q.protocol_fee_bps },
    solver_gas: `${formatUnits(BigInt(q.fee_amount_raw), ai.decimals, 8)} ${it.asset_in}`, solver_gas_raw: q.fee_amount_raw };
}

export const explorerOf = (network: string, uid: string) => ((cfg.cow.explorer as Record<string, string>)[network] ?? '').replace('{uid}', uid);
