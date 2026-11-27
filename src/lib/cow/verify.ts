// The checks before a CoW swap is signed : every field of the order, the appData, the steps'
// calldata parsed back from the very bytes, the signature. Any difference throws INTENT_MISMATCH: <field> — nothing
// is signed or sent. The same rules as the Signer's (own mode).
import { getAddress, type Hex } from 'viem';
import cfg from '../../config/swap_evm.json';
import type { DecodedTx } from '../evm/tx';
import { checkAppData } from './appData';
import { decodeEthFlowCall, ethFlowContract, ethFlowIds, type EthFlowData } from './ethflow';
import { cowDomain, domainSeparator, orderDigest, orderUid, ORDER_TYPE_HASH, recoverOrderSigner, ETH_FLOW_VALID_TO, type CowOrder } from './order';
import { LIMITS, minOut, orderTokens, type Built, type EvmSwapIntent } from './plan';

const bad = (f: string): never => { throw new Error(`INTENT_MISMATCH: ${f}`); };
const eq = (a: string, b: string) => String(a).toLowerCase() === String(b).toLowerCase();
/** EthFlowOrder.Data field by field (addresses and hex case-insensitive). */
export function sameEthFlowData(a: EthFlowData, b: EthFlowData): boolean {
  return eq(a.buyToken, b.buyToken) && eq(a.receiver, b.receiver) && a.sellAmount === b.sellAmount && a.buyAmount === b.buyAmount && eq(a.appData, b.appData)
    && a.feeAmount === b.feeAmount && a.validTo === b.validTo && a.partiallyFillable === b.partiallyFillable && a.quoteId === b.quoteId;
}

/** The built-in domain and typehash (a changed config file must not slip through). */
export function checkDomain(chainId: number): void {
  if (ORDER_TYPE_HASH !== cfg.cow.order_typehash) bad('order typehash');
  const d = cowDomain(chainId);
  if (d.name !== 'Gnosis Protocol' || d.version !== 'v2' || !eq(d.verifyingContract, '0x9008D19f58AAbD9eD0D60971565AA8510560ab41')) bad('domain');
  void domainSeparator(d);
}

/** The order / EthFlow Data the wallet built is exactly the intent + the fresh quote out. */
export function verifyBuilt(network: string, chainId: number, it: EvmSwapIntent, b: Built, quoteOut: bigint, nowSec: number, account: string): void {
  checkDomain(chainId);
  if (!eq(it.recipient, account)) bad('recipient is not the account');
  const t = orderTokens(network, it);
  const o: CowOrder = b.order;
  if (!eq(o.receiver, account)) bad('receiver');
  if (!eq(o.buyToken, t.buyToken)) bad('buyToken');
  if (!eq(o.sellToken, t.sellToken)) bad('sellToken');
  if (o.sellAmount !== it.amount_in_raw) bad('sellAmount');
  if (o.feeAmount !== '0') bad('feeAmount');
  if (o.kind !== 'sell' || o.partiallyFillable !== false || o.sellTokenBalance !== 'erc20' || o.buyTokenBalance !== 'erc20') bad('kind / partiallyFillable / balances');
  checkAppData(b.app_data, o.appData, it.slippage_bps);
  if (b.app_data_hash.toLowerCase() !== o.appData.toLowerCase()) bad('appData hash');
  if (o.buyAmount !== minOut(quoteOut, it.slippage_bps).toString() || BigInt(o.buyAmount) <= 0n) bad('buyAmount (minimum)');
  if (b.valid_to < nowSec + LIMITS.min_valid_sec - 60 || b.valid_to > nowSec + LIMITS.max_valid_sec + 60) bad('validTo');
  if (b.kind === 'eth_flow') {
    if (!t.ethFlow || !b.eth_flow) bad('eth_flow kind');
    const d = b.eth_flow!.data;
    if (!eq(b.eth_flow!.contract, ethFlowContract())) bad('EthFlow contract');
    if (!eq(d.receiver, account) || !eq(d.buyToken, o.buyToken) || d.sellAmount !== o.sellAmount || d.buyAmount !== o.buyAmount || d.appData.toLowerCase() !== o.appData.toLowerCase()
      || d.feeAmount !== '0' || d.partiallyFillable !== false || d.validTo !== b.valid_to) bad('EthFlow data');
    if (o.validTo !== ETH_FLOW_VALID_TO) bad('EthFlow GPv2 validTo');
    const ids = ethFlowIds(network, chainId, d);
    if (ids.digest !== b.digest || ids.uid !== b.uid || !eq(b.owner, ethFlowContract())) bad('EthFlow uid');
    return;
  }
  if (t.ethFlow) bad('native «in» must go through EthFlow');
  if (o.validTo !== b.valid_to) bad('validTo');
  const digest = orderDigest(o, cowDomain(chainId));
  if (digest !== b.digest) bad('digest');
  if (!eq(b.owner, account) || b.uid !== orderUid(digest, account, o.validTo)) bad('uid');
}

/** The EthFlow transaction: to = EthFlow, value = sellAmount, data = createOrder(exactly the Data). */
export function verifyEthFlowTx(d: DecodedTx, chainId: number, b: Built): void {
  if (d.chainId !== chainId) bad('chainId');
  if (!eq(d.to, ethFlowContract())) bad('to (EthFlow)');
  const c = decodeEthFlowCall(d.data);
  if (!c || c.fn !== 'createOrder') bad('method');
  if (d.value !== BigInt(b.eth_flow!.data.sellAmount)) bad('value');
  if (!sameEthFlowData(c!.d, b.eth_flow!.data)) bad('createOrder data');
}

/** The refund: to = EthFlow, value 0, data = invalidateOrder(exactly the Data of this swap). */
export function verifyRefundTx(d: DecodedTx, chainId: number, data: Built['eth_flow']): void {
  if (d.chainId !== chainId) bad('chainId');
  if (!data || !eq(d.to, ethFlowContract())) bad('to (EthFlow)');
  if (d.value !== 0n) bad('value');
  const c = decodeEthFlowCall(d.data);
  if (!c || c.fn !== 'invalidateOrder') bad('method');
  if (!sameEthFlowData(c!.d, data!.data)) bad('invalidateOrder data');
}

/** The signature recovers to the account. */
export async function verifySignature(digest: Hex, sig: Hex, account: string): Promise<void> {
  const who = await recoverOrderSigner(digest, sig);
  if (who !== getAddress(account)) bad('signature is not the account\'s');
}
