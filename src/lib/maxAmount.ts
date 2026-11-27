// 0.3.23 «Max» in Send: the largest amount that can go, and what was kept back and why. Pure — the
// worker (background/maxAmount.ts) reads the chain and calls these.
// - a token: the whole balance (gas is paid in the native coin, separately);
// - an EVM native coin: balance − gasLimit × maxFeePerGas × (1 + GAS_MARGIN_BPS) − on OP-stack networks the L1 data
//   fee × 2 (it is charged on top of the gas): the very formula the sign window checks (fee + amount ≤ balance);
// - TRX: this wallet never burns TRX — the bandwidth and the activation of a new recipient are bought for USDC
//   through x402, so TRX is not spent and the whole balance goes. Only when there is nothing to buy them with (no
//   USDC on Base) the burn and activation price is kept back (TRON's own fees), and the note says so.
import { formatUnits } from './amount';

export const GAS_MARGIN_BPS = 1000n;          // +10 % for a gas price that moves between «Max» and «Check»
export const L1_FEE_FACTOR = 2n;              // OP-stack L1 data fee: ×2 (it follows the L1 base fee)
export const TRX_BANDWIDTH_BYTES = 280;       // a TRX transfer, signed (≈ 268 bytes) + a little
export const BANDWIDTH_SUN_PER_BYTE = 1000n;  // TRON getTransactionFee
export const ACTIVATION_SUN = 1_100_000n;     // 1 TRX new-account fee + 0.1 TRX bandwidth of the creation

export type MaxReason = 'token' | 'evm_gas' | 'tron_free' | 'tron_x402' | 'tron_burn';
export interface MaxResult {
  /** the amount to put in the field (decimal string), '0' when nothing can go */
  amount: string;
  balance: string;
  /** kept back (native units, decimal string) */
  reserve: string;
  symbol: string;
  reason: MaxReason;
  /** the balance does not cover the fee — nothing can go */
  too_low: boolean;
  detail?: { gas?: string; max_fee_gwei?: string; l1_fee?: string; burn_bandwidth?: string; activation?: string };
}

export function tokenMax(balance: bigint, decimals: number, symbol: string): MaxResult {
  const b = formatUnits(balance, decimals);
  return { amount: b, balance: b, reserve: '0', symbol, reason: 'token', too_low: balance <= 0n };
}

/** reserve = ceil(gas × maxFeePerGas × (1 + margin)) + l1Fee × 2. */
export function evmNativeMax(p: { balance: bigint; gas: bigint; maxFeePerGas: bigint; l1Fee?: bigint; decimals: number; symbol: string }): MaxResult {
  if (p.gas <= 0n || p.maxFeePerGas <= 0n) throw new Error('BAD_FEE');
  const fee = p.gas * p.maxFeePerGas;
  const reserve = (fee * (10_000n + GAS_MARGIN_BPS) + 9_999n) / 10_000n + (p.l1Fee ?? 0n) * L1_FEE_FACTOR;
  const amt = p.balance > reserve ? p.balance - reserve : 0n;
  const f = (v: bigint) => formatUnits(v, p.decimals);
  return {
    amount: f(amt), balance: f(p.balance), reserve: f(reserve), symbol: p.symbol, reason: 'evm_gas', too_low: amt === 0n,
    detail: { gas: p.gas.toString(), max_fee_gwei: formatUnits(p.maxFeePerGas, 9, 4), ...(p.l1Fee ? { l1_fee: f(p.l1Fee * L1_FEE_FACTOR) } : {}) },
  };
}

/**
 * TRX. `bandwidthHave` — what the account can use for one transaction (max of staked and free); `recipientNew` — the
 * recipient is not activated yet; `x402` — there is USDC on Base to buy resources with (the wallet's route).
 */
export function trxMax(p: { balanceSun: bigint; bandwidthHave: number; recipientNew: boolean; senderActivated: boolean; x402: boolean }): MaxResult {
  const b = formatUnits(p.balanceSun, 6);
  const bwShort = p.bandwidthHave < TRX_BANDWIDTH_BYTES;
  const needsBuy = bwShort || p.recipientNew || !p.senderActivated;
  if (!needsBuy) return { amount: b, balance: b, reserve: '0', symbol: 'TRX', reason: 'tron_free', too_low: p.balanceSun <= 0n };
  if (p.x402) return { amount: b, balance: b, reserve: '0', symbol: 'TRX', reason: 'tron_x402', too_low: p.balanceSun <= 0n };
  const burn = bwShort ? BigInt(TRX_BANDWIDTH_BYTES) * BANDWIDTH_SUN_PER_BYTE : 0n;
  const act = p.recipientNew ? ACTIVATION_SUN : 0n;
  const reserve = burn + act;
  const amt = p.balanceSun > reserve ? p.balanceSun - reserve : 0n;
  return { amount: formatUnits(amt, 6), balance: b, reserve: formatUnits(reserve, 6), symbol: 'TRX', reason: 'tron_burn', too_low: amt === 0n,
    detail: { ...(burn ? { burn_bandwidth: formatUnits(burn, 6) } : {}), ...(act ? { activation: formatUnits(act, 6) } : {}) } };
}
