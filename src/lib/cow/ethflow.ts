// CoW EthFlow: the native coin (ETH, POL, BNB, AVAX) is sold by a TRANSACTION createOrder(Data) with value =
// sellAmount; the order belongs to the EthFlow contract (EIP-1271) and its GPv2 form has sellToken = the wrapped native
// coin and validTo = 0xffffffff (the user's validTo lives in the contract). After the user's validTo anyone may call
// invalidateOrder(Data), which refunds the unfilled part to the creator — in this wallet only the human signs it, in
// its own window («Return funds» on the operation page). Selectors checked against the deployed bytecode (2026-11-27).
import { decodeFunctionData, decodeFunctionResult, encodeFunctionData, getAddress, parseAbi, type Hex } from 'viem';
import cfg from '../../config/swap_evm.json';
import { ETH_FLOW_VALID_TO, cowDomain, orderDigest, orderUid, type CowOrder } from './order';

export const ETH_FLOW_ABI = parseAbi([
  'function createOrder((address buyToken,address receiver,uint256 sellAmount,uint256 buyAmount,bytes32 appData,uint256 feeAmount,uint32 validTo,bool partiallyFillable,int64 quoteId) order) payable returns (bytes32 orderHash)',
  'function invalidateOrder((address buyToken,address receiver,uint256 sellAmount,uint256 buyAmount,bytes32 appData,uint256 feeAmount,uint32 validTo,bool partiallyFillable,int64 quoteId) order)',
  'function orders(bytes32 orderHash) view returns (address owner, uint32 validTo)',
]);
export const SEL = { createOrder: '0x322bba21', invalidateOrder: '0x7bc41b96', orders: '0x9c3f1e90' } as const;
/** EthFlowOrder.INVALIDATED_OWNER — the order was refunded / invalidated. */
export const INVALIDATED_OWNER = '0xffffffffffffffffffffffffffffffffffffffff';

/** EthFlowOrder.Data (decimal strings; quoteId — int64 as a decimal string). */
export interface EthFlowData {
  buyToken: `0x${string}`; receiver: `0x${string}`; sellAmount: string; buyAmount: string; appData: Hex;
  feeAmount: string; validTo: number; partiallyFillable: false; quoteId: string;
}

/** Data as the request object carries it (a Signer may write numbers) → the canonical form (decimal strings, validTo number). */
export function normEthFlowData(x: any): EthFlowData {
  const u = (v: unknown, f: string) => { const t = String(v ?? ''); if (!/^\d{1,78}$/.test(t)) throw new Error(`INTENT_MISMATCH: EthFlow ${f}`); return t; };
  const q = String(x?.quoteId ?? '');
  if (!/^-?\d{1,19}$/.test(q)) throw new Error('INTENT_MISMATCH: EthFlow quoteId');
  if (!/^0x[0-9a-fA-F]{64}$/.test(String(x?.appData ?? ''))) throw new Error('INTENT_MISMATCH: EthFlow appData');
  return { buyToken: getAddress(String(x?.buyToken)), receiver: getAddress(String(x?.receiver)), sellAmount: u(x?.sellAmount, 'sellAmount'), buyAmount: u(x?.buyAmount, 'buyAmount'),
    appData: String(x.appData).toLowerCase() as Hex, feeAmount: u(x?.feeAmount, 'feeAmount'), validTo: Number(x?.validTo), partiallyFillable: false, quoteId: q };
}

export const ethFlowContract = (): `0x${string}` => getAddress(cfg.cow.eth_flow);
export function wrappedNative(network: string): `0x${string}` {
  const w = (cfg.cow.wrapped_native as Record<string, string>)[network];
  if (!w) throw new Error(`UNSUPPORTED_NETWORK: no EthFlow on ${network}`);
  return getAddress(w);
}

const tuple = (d: EthFlowData) => ({ buyToken: getAddress(d.buyToken), receiver: getAddress(d.receiver), sellAmount: BigInt(d.sellAmount), buyAmount: BigInt(d.buyAmount),
  appData: d.appData, feeAmount: BigInt(d.feeAmount), validTo: d.validTo, partiallyFillable: d.partiallyFillable, quoteId: BigInt(d.quoteId) });

export const createOrderData = (d: EthFlowData): Hex => encodeFunctionData({ abi: ETH_FLOW_ABI, functionName: 'createOrder', args: [tuple(d)] });
export const invalidateOrderData = (d: EthFlowData): Hex => encodeFunctionData({ abi: ETH_FLOW_ABI, functionName: 'invalidateOrder', args: [tuple(d)] });
export const ordersData = (hash: Hex): Hex => encodeFunctionData({ abi: ETH_FLOW_ABI, functionName: 'orders', args: [hash] });
export function decodeOrders(out: Hex): { owner: `0x${string}`; validTo: number } {
  const [owner, validTo] = decodeFunctionResult({ abi: ETH_FLOW_ABI, functionName: 'orders', data: out }) as readonly [string, number];
  return { owner: getAddress(owner), validTo: Number(validTo) };
}

/** Calldata of createOrder / invalidateOrder back to Data — only the canonical encoding (re-encoded equal). */
export function decodeEthFlowCall(data: Hex): { fn: 'createOrder' | 'invalidateOrder'; d: EthFlowData } | null {
  try {
    const x = decodeFunctionData({ abi: ETH_FLOW_ABI, data });
    if (x.functionName !== 'createOrder' && x.functionName !== 'invalidateOrder') return null;
    const o = (x.args as readonly any[])[0];
    const d: EthFlowData = { buyToken: getAddress(o.buyToken), receiver: getAddress(o.receiver), sellAmount: o.sellAmount.toString(), buyAmount: o.buyAmount.toString(), appData: o.appData,
      feeAmount: o.feeAmount.toString(), validTo: Number(o.validTo), partiallyFillable: o.partiallyFillable, quoteId: o.quoteId.toString() };
    const again = x.functionName === 'createOrder' ? createOrderData(d) : invalidateOrderData(d);
    return again.toLowerCase() === data.toLowerCase() ? { fn: x.functionName, d } : null;
  } catch { return null; }
}

/** The GPv2 order EthFlow places for this Data (EthFlowOrder.toCoWSwapOrder). */
export function ethFlowGpv2(network: string, d: EthFlowData): CowOrder {
  return { sellToken: wrappedNative(network), buyToken: getAddress(d.buyToken), receiver: getAddress(d.receiver), sellAmount: d.sellAmount, buyAmount: d.buyAmount,
    validTo: ETH_FLOW_VALID_TO, appData: d.appData, feeAmount: d.feeAmount, kind: 'sell', partiallyFillable: false, sellTokenBalance: 'erc20', buyTokenBalance: 'erc20' };
}

/** digest (= EthFlow's orderHash) and uid (digest ‖ EthFlow ‖ ffffffff). */
export function ethFlowIds(network: string, chainId: number, d: EthFlowData): { order: CowOrder; digest: Hex; uid: Hex } {
  const order = ethFlowGpv2(network, d);
  const digest = orderDigest(order, cowDomain(chainId));
  return { order, digest, uid: orderUid(digest, ethFlowContract(), ETH_FLOW_VALID_TO) };
}
