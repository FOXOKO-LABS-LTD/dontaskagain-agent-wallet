// Reads of the USDT0 bridge — quoteOFT (limit = the Mesh liquidity, what arrives), quoteSend (the LayerZero fee),
// allowance and balance — through the wallet's EVM / TRON readers (the Signer relay, or the chain directly in E2E).
import type { Hex } from 'viem';
import type { EvmReader, TronReader } from '../net';
import { chainIdOf } from '../evm/networks';
import { allowanceData, balanceOfData, erc20Call } from '../evm/tx';
import { tronToHex41 } from '../tron/address';
import { decodeQuoteOFT, decodeQuoteSend, quoteOFTData, quoteSendData, sendParamOf, type QuoteOFT } from './abi';
import { RouteError, USDT0_LIMITS, type Route } from './config';

export interface Usdt0Readers { evm: EvmReader | null; tron: TronReader | null }

/** eth_call / triggerconstantcontract of `data` on `contract` in `network`; a revert → QUOTE_UNAVAILABLE. */
export async function callView(r: Usdt0Readers, network: string, contract: string, data: Hex, owner?: string): Promise<Hex> {
  if (network === 'tron') {
    if (!r.tron) throw new Error('QUOTE_UNAVAILABLE: no TRON reader');
    const out = await r.tron.call('triggerconstantcontract', { owner_address: owner ?? 'T9yD14Nj9j7xAB4dbGeiX9h8unkKHxuWwb', contract_address: contract, data: data.slice(2), visible: true });
    const v = out?.constant_result?.[0];
    if (out?.result?.result !== true || typeof v !== 'string' || out?.transaction?.ret?.[0]?.ret === 'REVERT' || out?.result?.message) throw new Error(`QUOTE_UNAVAILABLE: ${contract} reverted`);
    return ('0x' + v) as Hex;
  }
  if (!r.evm) throw new Error('QUOTE_UNAVAILABLE: no EVM reader');
  const out = await r.evm.rpc<string>(chainIdOf(network), 'eth_call', [{ to: contract, data }, 'latest']);
  if (typeof out !== 'string' || !out.startsWith('0x') || out === '0x') throw new Error(`QUOTE_UNAVAILABLE: ${contract} returned nothing`);
  return out as Hex;
}

export interface Usdt0Quote {
  limit_max: bigint; received: bigint; fee_token: bigint; native_fee: bigint; lz_token_fee: bigint; quoted_at: string;
}

/**
 * quoteOFT + quoteSend for `amount` from `owner` (source family) to `recipient` (destination family).
 * Guards against what the chain must never say: received above the amount, a fee in the token above the Mesh ceiling,
 * an LZ-token fee (we pay in the native coin only).
 */
export async function readQuote(r: Usdt0Readers, route: Route, amount: bigint, owner: string, recipient: string): Promise<Usdt0Quote> {
  const sp = sendParamOf({ dstEid: route.dst.eid, to: recipient, amount, minAmount: 0n });
  const [qo, qs] = await Promise.all([callView(r, route.from, route.srcContract, quoteOFTData(sp), owner), callView(r, route.from, route.srcContract, quoteSendData(sp), owner)]);
  let o: QuoteOFT, s: { nativeFee: bigint; lzTokenFee: bigint };
  try { o = decodeQuoteOFT(qo); s = decodeQuoteSend(qs); } catch { throw new Error('QUOTE_UNAVAILABLE: unreadable quote'); }
  if (o.received > amount || o.sent !== amount) throw new Error('QUOTE_UNAVAILABLE: quoteOFT sent/received do not match the amount');
  const fee = amount - o.received;
  const maxBps = route.mechanism === 'legacy_mesh' ? BigInt(USDT0_LIMITS.mesh_fee_bps_max) : 0n;
  if (fee * 10_000n > amount * maxBps) throw new RouteError('BRIDGE_FEE_ABOVE_MAX', `the token fee ${fee} is above ${maxBps} bps of the amount`, { fee_token_raw: fee.toString() });
  if (s.lzTokenFee !== 0n) throw new Error('QUOTE_UNAVAILABLE: LZ token fee is not zero');
  if (s.nativeFee <= 0n) throw new Error('QUOTE_UNAVAILABLE: LayerZero fee is zero');
  return { limit_max: o.limitMax, received: o.received, fee_token: fee, native_fee: s.nativeFee, lz_token_fee: s.lzTokenFee, quoted_at: new Date().toISOString() };
}

/** native fee sent with send: quoted × (1 + margin) — the endpoint refunds the rest to the account. */
export const withFeeMargin = (fee: bigint) => (fee * BigInt(10_000 + USDT0_LIMITS.native_fee_margin_bps) + 9_999n) / 10_000n;
/** min receive the wallet puts in: what quoteOFT says arrives (OFT = amount, Mesh = amount − fee). */
export const minReceiveOf = (q: Usdt0Quote) => q.received;

const w = (tron: string) => tronToHex41(tron).slice(2).padStart(64, '0');
export async function usdtBalance(r: Usdt0Readers, route: Route, owner: string): Promise<bigint> {
  if (route.from === 'tron') return BigInt(await callView(r, 'tron', route.src.token, ('0x70a08231' + w(owner)) as Hex, owner));
  return erc20Call(r.evm!, chainIdOf(route.from), route.src.token, balanceOfData(owner));
}
export async function usdtAllowance(r: Usdt0Readers, route: Route, owner: string): Promise<bigint> {
  if (route.from === 'tron') return BigInt(await callView(r, 'tron', route.src.token, ('0xdd62ed3e' + w(owner) + w(route.srcContract)) as Hex, owner));
  return erc20Call(r.evm!, chainIdOf(route.from), route.src.token, allowanceData(owner, route.srcContract));
}
