// Calldata of the USDT0 bridge (LayerZero OFT v2 IOFT, the same interface on the Legacy Mesh UsdtOFT): SendParam,
// quoteOFT / quoteSend (reads), send (the signed call), the recipient as bytes32 (EVM: the 20-byte address padded;
// TRON: the 20 bytes of the address without 0x41, padded) and the OFTSent / OFTReceived events.
import { decodeAbiParameters, decodeFunctionData, decodeFunctionResult, encodeFunctionData, getAddress, keccak256, pad, parseAbi, toHex, type Hex } from 'viem';
import { tronFromHex41, tronToHex41 } from '../tron/address';

export const OFT_ABI = parseAbi([
  'struct SendParam { uint32 dstEid; bytes32 to; uint256 amountLD; uint256 minAmountLD; bytes extraOptions; bytes composeMsg; bytes oftCmd; }',
  'struct OFTLimit { uint256 minAmountLD; uint256 maxAmountLD; }',
  'struct OFTFeeDetail { int256 feeAmountLD; string description; }',
  'struct OFTReceipt { uint256 amountSentLD; uint256 amountReceivedLD; }',
  'struct MessagingFee { uint256 nativeFee; uint256 lzTokenFee; }',
  'function quoteOFT(SendParam _sendParam) view returns (OFTLimit, OFTFeeDetail[], OFTReceipt)',
  'function quoteSend(SendParam _sendParam, bool _payInLzToken) view returns (MessagingFee)',
  'function send(SendParam _sendParam, MessagingFee _fee, address _refundAddress) payable',
  'function feeBps() view returns (uint16)',
]);

/** send((uint32,bytes32,uint256,uint256,bytes,bytes,bytes),(uint256,uint256),address) — the selector seen on chain. */
export const SEND_SELECTOR = '0xc7c7f5b3';
export const OFT_SENT_TOPIC = keccak256(toHex('OFTSent(bytes32,uint32,address,uint256,uint256)'));
export const OFT_RECEIVED_TOPIC = keccak256(toHex('OFTReceived(bytes32,uint32,address,uint256)'));

export interface SendParam { dstEid: number; to: Hex; amountLD: bigint; minAmountLD: bigint; extraOptions: Hex; composeMsg: Hex; oftCmd: Hex }

const isTron = (a: string) => /^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(a) || /^41[0-9a-fA-F]{40}$/.test(a);
/** 20 bytes of an address of either family, 0x-hex lowercase. */
export const addr20 = (a: string): Hex => (isTron(a) ? ('0x' + tronToHex41(a).slice(2)) : getAddress(a).toLowerCase()) as Hex;
/** The recipient word of SendParam.to. */
export const to32 = (a: string): Hex => pad(addr20(a), { size: 32 });
/** bytes32 → the address in the family of `network` (T… for tron, checksummed 0x… for EVM). */
export function from32(w: Hex, network: string): string {
  const h = w.toLowerCase().replace(/^0x/, '');
  if (h.length !== 64 || !/^0{24}/.test(h)) throw new Error('INTENT_MISMATCH: recipient is not a 20-byte address');
  return network === 'tron' ? tronFromHex41('41' + h.slice(24)) : getAddress('0x' + h.slice(24));
}

export const sendParamOf = (p: { dstEid: number; to: string; amount: bigint; minAmount: bigint }): SendParam =>
  ({ dstEid: p.dstEid, to: to32(p.to), amountLD: p.amount, minAmountLD: p.minAmount, extraOptions: '0x', composeMsg: '0x', oftCmd: '0x' });

export const quoteOFTData = (sp: SendParam): Hex => encodeFunctionData({ abi: OFT_ABI, functionName: 'quoteOFT', args: [sp] });
export const quoteSendData = (sp: SendParam): Hex => encodeFunctionData({ abi: OFT_ABI, functionName: 'quoteSend', args: [sp, false] });
export const feeBpsData = (): Hex => encodeFunctionData({ abi: OFT_ABI, functionName: 'feeBps', args: [] });

export interface QuoteOFT { limitMin: bigint; limitMax: bigint; fees: { amount: bigint; description: string }[]; sent: bigint; received: bigint }
export function decodeQuoteOFT(out: Hex): QuoteOFT {
  const [lim, fees, rc] = decodeFunctionResult({ abi: OFT_ABI, functionName: 'quoteOFT', data: out }) as any;
  return { limitMin: lim.minAmountLD, limitMax: lim.maxAmountLD, fees: (fees as any[]).map((f) => ({ amount: f.feeAmountLD, description: f.description })), sent: rc.amountSentLD, received: rc.amountReceivedLD };
}
export function decodeQuoteSend(out: Hex): { nativeFee: bigint; lzTokenFee: bigint } {
  const f = decodeFunctionResult({ abi: OFT_ABI, functionName: 'quoteSend', data: out }) as any;
  return { nativeFee: f.nativeFee, lzTokenFee: f.lzTokenFee };
}

/** send(SendParam, MessagingFee{nativeFee, 0}, refundAddress) — refund is the account (TRON: its 20 bytes). */
export function sendData(sp: SendParam, nativeFee: bigint, refund: string): Hex {
  return encodeFunctionData({ abi: OFT_ABI, functionName: 'send', args: [sp, { nativeFee, lzTokenFee: 0n }, getAddress(addr20(refund))] });
}

export interface DecodedSend { param: SendParam; nativeFee: bigint; lzTokenFee: bigint; refund: Hex }
/** Decode send calldata; the bytes must be exactly the canonical encoding (no trailing data, no dirty padding). */
export function decodeSend(data: Hex): DecodedSend {
  if (!data.toLowerCase().startsWith(SEND_SELECTOR)) throw new Error('INTENT_MISMATCH: method is not send(SendParam,MessagingFee,address)');
  let d: any;
  try { d = decodeFunctionData({ abi: OFT_ABI, data }); } catch { throw new Error('INTENT_MISMATCH: send calldata'); }
  if (d.functionName !== 'send') throw new Error('INTENT_MISMATCH: method');
  const [sp, fee, refund] = d.args as [any, any, string];
  const param: SendParam = { dstEid: Number(sp.dstEid), to: sp.to, amountLD: sp.amountLD, minAmountLD: sp.minAmountLD, extraOptions: sp.extraOptions, composeMsg: sp.composeMsg, oftCmd: sp.oftCmd };
  const again = encodeFunctionData({ abi: OFT_ABI, functionName: 'send', args: [param, { nativeFee: fee.nativeFee, lzTokenFee: fee.lzTokenFee }, getAddress(refund)] });
  if (again.toLowerCase() !== data.toLowerCase()) throw new Error('INTENT_MISMATCH: send calldata is not canonical');
  return { param, nativeFee: fee.nativeFee, lzTokenFee: fee.lzTokenFee, refund: refund.toLowerCase() as Hex };
}

// ---- events (EVM receipts: address/topics/data 0x-hex; TRON transaction info: hex without 0x, address without 41) ----
export interface RawLog { address: string; topics: string[]; data: string }
const h0x = (s: string) => ('0x' + String(s).toLowerCase().replace(/^0x/, '')) as Hex;
const sameAddr = (logAddr: string, contract: string) => h0x(logAddr).slice(-40) === addr20(contract).slice(2);

export interface OftSent { guid: Hex; dstEid: number; from: Hex; amountSent: bigint; amountReceived: bigint }
/** OFTSent of `contract` in a source receipt (exactly one expected). */
export function oftSentOf(logs: RawLog[], contract: string): OftSent | null {
  const hit = logs.filter((l) => sameAddr(l.address, contract) && h0x(l.topics?.[0] ?? '') === OFT_SENT_TOPIC);
  if (hit.length !== 1) return null;
  const l = hit[0];
  const [dstEid, sent, recv] = decodeAbiParameters([{ type: 'uint32' }, { type: 'uint256' }, { type: 'uint256' }], h0x(l.data));
  return { guid: h0x(l.topics[1]), dstEid: Number(dstEid), from: ('0x' + h0x(l.topics[2]).slice(-40)) as Hex, amountSent: sent, amountReceived: recv };
}

export interface OftReceived { guid: Hex; srcEid: number; to: Hex; amount: bigint }
export function oftReceivedOf(logs: RawLog[], contract: string, guid: string): OftReceived | null {
  const hit = logs.find((l) => sameAddr(l.address, contract) && h0x(l.topics?.[0] ?? '') === OFT_RECEIVED_TOPIC && h0x(l.topics?.[1] ?? '') === h0x(guid));
  if (!hit) return null;
  const [srcEid, amount] = decodeAbiParameters([{ type: 'uint32' }, { type: 'uint256' }], h0x(hit.data));
  return { guid: h0x(hit.topics[1]), srcEid: Number(srcEid), to: ('0x' + h0x(hit.topics[2]).slice(-40)) as Hex, amount };
}
