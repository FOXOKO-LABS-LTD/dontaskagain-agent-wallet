// The wallet's own check of the very bytes of a USDT0 bridge before they are signed (the same rules the Signer
// applies at request.sign): the contract of the route, dstEid, the recipient = the account in the destination, the
// amount, min receive, empty options / compose / oftCmd, the LayerZero fee = value, refund = the account, the approve
// exactly on the amount (or 0). Any difference → INTENT_MISMATCH: <field>.
import type { Hex } from 'viem';
import type { DecodedTx } from '../evm/tx';
import { decodeRaw, type DecodedTx as TronDecoded } from '../tron/tx';
import { normalizeTron } from '../tron/address';
import { addr20, decodeSend, to32 } from './abi';
import type { Route } from './config';

const bad = (f: string): never => { throw new Error(`INTENT_MISMATCH: ${f}`); };
const eq = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
export const MAX_FEE_LIMIT_SUN = 100_000_000;
const APPROVE = '095ea7b3';

export interface SendExpect { route: Route; amount: bigint; minReceive: bigint; nativeFee: bigint; owner: string; recipient: string }

/** The send call itself (EVM data / TRON data) with the value that goes with it. */
export function verifySendCall(data: Hex, value: bigint, x: SendExpect): void {
  const s = decodeSend(data);
  const p = s.param;
  if (p.dstEid !== x.route.dst.eid) bad('dstEid');
  if (!eq(p.to, to32(x.recipient))) bad('to (the recipient is not the account in the destination)');
  if (p.amountLD !== x.amount) bad('amountLD');
  if (p.minAmountLD !== x.minReceive) bad('minAmountLD');
  if (p.minAmountLD > p.amountLD) bad('minAmountLD above amountLD');
  if (p.extraOptions !== '0x') bad('extraOptions');
  if (p.composeMsg !== '0x') bad('composeMsg');
  if (p.oftCmd !== '0x') bad('oftCmd');
  if (s.lzTokenFee !== 0n) bad('lzTokenFee');
  if (s.nativeFee !== x.nativeFee) bad('nativeFee');
  if (value !== s.nativeFee) bad('value ≠ nativeFee');
  if (!eq(s.refund, addr20(x.owner))) bad('refundAddress');
}

export function verifyEvmSend(d: DecodedTx, x: SendExpect & { chainId: number }): void {
  if (d.chainId !== x.chainId) bad('chainId');
  if (!eq(d.to, x.route.srcContract)) bad('to (not the contract of the route)');
  verifySendCall(d.data, d.value, x);
}

export function verifyEvmApprove(d: DecodedTx, x: { chainId: number; token: string; spender: string; amount: bigint }): void {
  if (d.chainId !== x.chainId) bad('chainId');
  if (!eq(d.to, x.token)) bad('approve token');
  if (d.value !== 0n) bad('approve value');
  if (d.call?.fn !== 'approve') bad('approve method');
  const c = d.call as Extract<DecodedTx['call'], { fn: 'approve' }>;
  if (!eq(c.spender, x.spender)) bad('approve spender');
  if (c.amount !== x.amount) bad('approve amount');
}

function tronCommon(d: TronDecoded, owner: string, now: number): void {
  if (d.type !== 'TriggerSmartContract') bad('not TriggerSmartContract');
  if (d.owner !== normalizeTron(owner)) bad('owner');
  if (d.feeLimit > MAX_FEE_LIMIT_SUN) bad('fee_limit');
  if (d.expiration < now + 30_000 || d.expiration > now + 3_600_000) bad('expiration');
}

/** approve(spender, amount) of USDT on TRON, exactly 68 bytes, no call_value. */
export function verifyTronApprove(rawHex: string, x: { owner: string; token: string; spender: string; amount: bigint }, now: number): TronDecoded {
  const d = decodeRaw(rawHex);
  tronCommon(d, x.owner, now);
  if (d.contract !== normalizeTron(x.token)) bad('approve token');
  if ((d.callValue ?? 0n) !== 0n) bad('approve call_value');
  const data = d.data ?? '';
  if (data.length !== 136 || !data.startsWith(APPROVE)) bad('approve calldata');
  if (!/^0{24}$/.test(data.slice(8, 32)) || !eq('0x' + data.slice(32, 72), addr20(x.spender))) bad('approve spender');
  if (BigInt('0x' + data.slice(72)) !== x.amount) bad('approve amount');
  return d;
}

export function verifyTronSend(rawHex: string, x: SendExpect, now: number): TronDecoded {
  const d = decodeRaw(rawHex);
  tronCommon(d, x.owner, now);
  if (d.contract !== normalizeTron(x.route.srcContract)) bad('contract (not the Legacy Mesh)');
  verifySendCall(('0x' + (d.data ?? '')) as Hex, d.callValue ?? 0n, x);
  return d;
}

/** Which approvals the bridge needs: approve iff the allowance is not exactly the amount; reset first on USDT Ethereum. */
export function approvalsFor(route: Route, allowance: bigint, amount: bigint): { reset: boolean; approve: boolean } {
  if (!route.approve || allowance === amount) return { reset: false, approve: false };
  return { reset: route.approveReset && allowance !== 0n, approve: true };
}
