// 0.3.23 «Max» of Send: reads the balance and the fee the way the build will (lib/maxAmount.ts has the arithmetic).
import { getAddress, isAddress, keccak256, toHex, type Hex } from 'viem';
import { assetOf, requireNet } from '../lib/evm/networks';
import { balanceOfData, erc20Call, estimateGas, feeQuote, nativeOf, TYPICAL_GAS } from '../lib/evm/tx';
import { usdcBalance } from '../lib/evm/erc20';
import { evmNativeMax, tokenMax, trxMax, type MaxResult } from '../lib/maxAmount';
import { accountState, trc20Balance, USDT_TRON } from '../lib/tron/chain';
import { isTronAddress } from '../lib/tron/address';
import type { EvmReader } from '../lib/net';
import { currentSession } from './signer';
import { readers } from './requests';
import { requireUnlocked } from './wallet';

/** OP-stack networks charge an L1 data fee on top of gas (GasPriceOracle predeploy). */
const OP_STACK = new Set([10, 8453]);
const GAS_PRICE_ORACLE = '0x420000000000000000000000000000000000000F';
const GET_L1_FEE = keccak256(toHex('getL1Fee(bytes)')).slice(0, 10);
/** a signed EIP-1559 native transfer is ≈ 110 bytes; priced as 160 bytes of non-zero data (an upper bound) */
const DUMMY_TX = ('0x' + 'ff'.repeat(160)) as Hex;

export async function l1FeeOf(r: EvmReader, chainId: number): Promise<bigint> {
  if (!OP_STACK.has(chainId)) return 0n;
  const data = (GET_L1_FEE + '0'.repeat(62) + '20' + (160).toString(16).padStart(64, '0') + DUMMY_TX.slice(2)) as Hex;
  try { return await erc20Call(r, chainId, GAS_PRICE_ORACLE, data); } catch { return 0n; }
}

export async function sendMax(accountId: string, network: string, asset: string, to?: string): Promise<MaxResult> {
  const { pub } = await requireUnlocked();
  const acc = pub.accounts.find((a) => a.id === accountId && !a.removed_at);
  if (!acc) throw new Error('UNKNOWN_ACCOUNT');
  const r = await readers();
  if (network === 'tron') {
    const owner = acc.addresses.tron;
    if (!owner) throw new Error('UNKNOWN_ACCOUNT');
    if (asset === 'USDT') return tokenMax(await trc20Balance(r.tron, USDT_TRON, owner), 6, 'USDT');
    if (asset !== 'TRX') throw new Error(`UNSUPPORTED_ASSET: ${asset}`);
    const dest = to && isTronAddress(to.trim()) ? to.trim() : null;
    const [st, rcv, usdc] = await Promise.all([accountState(r.tron, owner), dest ? accountState(r.tron, dest).catch(() => null) : Promise.resolve(null),
      acc.addresses.evm && currentSession() ? usdcBalance(r.evm, 8453, acc.addresses.evm).catch(() => null) : Promise.resolve(null)]);
    return trxMax({ balanceSun: st.balanceSun, bandwidthHave: Math.max(st.bandwidth.staked_available, st.bandwidth.free_available), recipientNew: !!rcv && !rcv.exists,
      senderActivated: st.exists, x402: usdc !== null && usdc > 0n });
  }
  const n = requireNet(network);
  const a = assetOf(network, asset);
  if (!acc.addresses.evm) throw new Error('UNKNOWN_ACCOUNT');
  const from = getAddress(acc.addresses.evm);
  if (!a.native) return tokenMax(await erc20Call(r.evm, n.chain_id, a.address!, balanceOfData(from)), a.decimals, a.symbol);
  const dest = to && isAddress(to.trim(), { strict: false }) ? getAddress(to.trim()) : null;
  const [f, bal, l1] = await Promise.all([feeQuote(r.evm, n.chain_id), nativeOf(r.evm, n.chain_id, from), l1FeeOf(r.evm, n.chain_id)]);
  // the same gas limit the build takes: eth_estimateGas × 1.3, or the typical × 2 when it cannot be estimated
  const g = dest ? await estimateGas(r.evm, n.chain_id, { from, to: dest, value: 0n, data: '0x' }, TYPICAL_GAS.native) : { gas: (TYPICAL_GAS.native * 13n + 9n) / 10n };
  return evmNativeMax({ balance: bal, gas: g.gas, maxFeePerGas: f.maxFeePerGas, l1Fee: l1, decimals: n.native.decimals, symbol: n.native.symbol });
}
