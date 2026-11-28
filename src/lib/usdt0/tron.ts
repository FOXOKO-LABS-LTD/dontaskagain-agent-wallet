// The TRON side of the Legacy Mesh: [approve?] + send (TriggerSmartContract, call_value = the LayerZero fee in SUN),
// each with its own resource plan — energy and bandwidth bought through x402 (Direct / Proxy), TRX is
// never burned. The energy of send is simulated (triggerconstantcontract with the real call_value) when the allowance
// is already there; right before an approve it cannot run yet → the measured fallback (usdt0.json tron_energy).
import { formatUnits, parseUnits } from '../amount';
import { bytesToHex, hexToBytes } from '../bytes';
import type { EvmReader, TronReader } from '../net';
import { choosePlan, computeNeed, feeLimitSun, needsPurchase, withMargin, type ResourceNeed, type ResourceRoute, type RouteChoice, type RoutePlan, type QuoteContext } from '../resources/plan';
import { normalizeTron } from '../tron/address';
import { accountState, chainParams, nowBlock, type TronAccountState } from '../tron/chain';
import { bandwidthOfRaw, rawTrigger, refFromBlockId, txIdOf, type RawCommon } from '../tron/tx';
import { usdcBalance } from '../evm/erc20';
import { signTronTxId } from '../sign';
import { approveData } from '../swap/build';
import { contractEnergyTerms, simulateCall, userEnergyShare } from '../swap/energy';
import { sendData, sendParamOf } from './abi';
import { USDT0, type Route } from './config';
import { verifyTronApprove, verifyTronSend, approvalsFor, type SendExpect } from './verify';
import { both } from '../../i18n';

export const MESH_TX_TTL_MS = 10 * 60_000;

export interface MeshStep {
  step: 'approve' | 'send';
  raw_data_hex: string; txID: string; fee_limit_sun: number; expiration: number; call_value: string; contract: string;
  energy: { total: number; user: number; need: number; source: 'simulation' | 'estimate' };
  need: ResourceNeed; plan: RoutePlan;
}

export interface MeshTronIn {
  route: Route; owner: string; recipient: string; amount: bigint; minReceive: bigint; nativeFee: bigint;
  allowance: bigint; resources?: { route?: RouteChoice; max_cost_usdc?: string; payment?: { method?: string } };
  tron: TronReader; evm: EvmReader | null; evmPayer?: `0x${string}`; routes: ResourceRoute[]; now?: number;
}

export interface MeshTronPrep {
  built_at: number; owner: string; common: RawCommon; steps: MeshStep[]; sender: { trx_sun: string; activated: boolean };
  usdc_base_micro: string | null; blocked: null | { reason_code: string; code: string; message: string; text?: string; detail?: Record<string, unknown> }; warnings: string[];
}

export async function prepareMeshTron(p: MeshTronIn): Promise<MeshTronPrep> {
  const now = p.now ?? Date.now();
  const owner = normalizeTron(p.owner);
  const [blk, sender, params] = await Promise.all([nowBlock(p.tron), accountState(p.tron, owner), chainParams(p.tron)]);
  const common: RawCommon = { ...refFromBlockId(blk.blockID), expiration: now + MESH_TX_TTL_MS, timestamp: now };
  const energyFee = params.getEnergyFee ?? 100;
  const steps: MeshStep[] = [];
  const warnings: string[] = [];
  let blocked: MeshTronPrep['blocked'] = null;
  let usedE = 0, usedBw = 0;
  const choice = (p.resources?.route ?? 'auto') as RouteChoice;

  const planStep = async (step: MeshStep['step'], contract: string, data: string, callValue: bigint, energy: { total: number; source: 'simulation' | 'estimate' }) => {
    const terms = await contractEnergyTerms(p.tron, contract);
    const user = userEnergyShare(energy.total, terms);
    const need = user > 0 ? withMargin(user) : 0;
    const feeLimit = feeLimitSun(need, energyFee);
    const raw = rawTrigger({ ...common, feeLimit, owner, contract, dataHex: data, callValue });
    const n = computeNeed({
      energyNeed: need, bandwidthNeed: bandwidthOfRaw(raw), energyHave: Math.max(0, sender.energy.available - usedE),
      bandwidthStaked: Math.max(0, sender.bandwidth.staked_available - usedBw), bandwidthFree: Math.max(0, sender.bandwidth.free_available - usedBw),
      senderActivated: sender.exists || steps.length > 0, recipientNeedsActivation: false,
    });
    usedE += need; usedBw += bandwidthOfRaw(raw);
    const ctx: QuoteContext = { need: n, owner, kind: 'trc20', estimateBody: { transaction: { raw_data_hex: bytesToHex(raw) } }, estimated: energy.source === 'estimate', isCall: true };
    const rs = p.routes.filter((r) => choice === 'auto' || r.name === choice);
    const quotes = needsPurchase(n) ? await Promise.all(rs.map((r) => r.quote(ctx))) : [];
    const plan = choosePlan(n, quotes, { choice, maxCostUsdc: p.resources?.max_cost_usdc ?? null, usdcBalanceMicro: null, estimated: energy.source === 'estimate' }); // 0.3.27: ×2 ceiling when not simulated
    steps.push({ step, raw_data_hex: bytesToHex(raw), txID: txIdOf(raw), fee_limit_sun: feeLimit, expiration: common.expiration, call_value: callValue.toString(), contract,
      energy: { total: energy.total, user, need, source: energy.source }, need: n, plan });
  };

  const ap = approvalsFor(p.route, p.allowance, p.amount);
  if (ap.approve) {
    const data = approveData(p.route.srcContract, p.amount);
    const sim = await simulateCall(p.tron, owner, p.route.src.token, data, 0n);
    if (!sim.ok) blocked = { reason_code: 'build_failed', code: 'BRIDGE_WOULD_REVERT', message: `approve: ${sim.message}` };
    await planStep('approve', p.route.src.token, data, 0n, { total: sim.ok && sim.energy_total ? sim.energy_total : USDT0.tron_energy.approve_fallback, source: sim.ok ? 'simulation' : 'estimate' });
  }
  const sp = sendParamOf({ dstEid: p.route.dst.eid, to: p.recipient, amount: p.amount, minAmount: p.minReceive });
  const data = sendData(sp, p.nativeFee, owner).slice(2);
  let energy: { total: number; source: 'simulation' | 'estimate' } = { total: USDT0.tron_energy.send_fallback, source: 'estimate' };
  if (!ap.approve) {
    const sim = await simulateCall(p.tron, owner, p.route.srcContract, data, p.nativeFee);
    if (!sim.ok && !blocked) blocked = { reason_code: 'build_failed', code: 'BRIDGE_WOULD_REVERT', message: `send: ${sim.message}` };
    if (sim.ok && sim.energy_total > 0) energy = { total: sim.energy_total, source: 'simulation' };
  }
  await planStep('send', p.route.srcContract, data, p.nativeFee, energy);

  // money: TRX for call_value (never for energy), USDC on Base for the x402 payments
  let usdcMicro: bigint | null = null;
  if (p.evm && p.evmPayer) usdcMicro = await usdcBalance(p.evm, 8453, p.evmPayer).catch(() => null);
  const buying = steps.filter((s) => s.plan.route !== 'none');
  const quoteSum = buying.reduce((a, s) => a + parseUnits(s.plan.quote_usdc ?? '0', 6), 0n);
  const maxCost = p.resources?.max_cost_usdc ? parseUnits(p.resources.max_cost_usdc, 6) : null;
  const method = p.resources?.payment?.method ?? 'x402_base';
  if (!blocked) {
    if (sender.balanceSun < p.nativeFee) blocked = { reason_code: 'insufficient_balance', code: 'INSUFFICIENT_TRX', ...both('blk.u0NoTrx', { need: formatUnits(p.nativeFee, 6), have: formatUnits(sender.balanceSun, 6) }),
      detail: { need_trx: formatUnits(p.nativeFee, 6), have_trx: formatUnits(sender.balanceSun, 6) } };
    else if (buying.length && method !== 'x402_base') blocked = { reason_code: 'resource_unavailable', code: 'PAYMENT_METHOD_UNAVAILABLE', ...both('blk.payMethod', { method }) };
    else if (steps.find((s) => s.plan.blocked)) { const b = steps.find((s) => s.plan.blocked)!; blocked = { ...b.plan.blocked!, message: `${b.step}: ${b.plan.blocked!.message}`, text: `${b.step}: ${b.plan.blocked!.text ?? b.plan.blocked!.message}` }; }
    else if (maxCost !== null && quoteSum > maxCost) blocked = { reason_code: 'resource_above_max', code: 'RESOURCE_ABOVE_MAX', ...both('blk.swapResourcesAbove', { sum: formatUnits(quoteSum, 6), max: p.resources!.max_cost_usdc }) };
    else if (buying.length && !p.evmPayer) blocked = { reason_code: 'resource_unavailable', code: 'RESOURCE_PAYMENT_FAILED', ...both('blk.noBasePayer') };
    else if (buying.length && usdcMicro !== null && usdcMicro < quoteSum) blocked = { reason_code: 'insufficient_balance', code: 'RESOURCE_PAYMENT_FAILED', ...both('blk.noUsdcSwap') };
  }
  if (maxCost !== null && !blocked) {
    for (const s of buying) {
      const room = maxCost - (quoteSum - parseUnits(s.plan.quote_usdc ?? '0', 6));
      for (const k of ['approved_max_usdc', 'fallback_approved_max_usdc'] as const) { const v = s.plan[k]; if (v && parseUnits(v, 6) > room) s.plan[k] = formatUnits(room, 6); }
    }
  }
  if (energy.source === 'estimate') warnings.push('send_energy_estimate');
  return { built_at: now, owner, common, steps, sender: { trx_sun: sender.balanceSun.toString(), activated: sender.exists }, usdc_base_micro: usdcMicro === null ? null : usdcMicro.toString(), blocked, warnings };
}

export interface SignedMeshStep { step: MeshStep['step']; tx: { txID: string; raw_data_hex: string; signature: string[] }; plan: RoutePlan; need: ResourceNeed }

/** Re-check the very bytes of every step against the intent, then sign the txIDs. */
export async function signMeshTron(prep: MeshTronPrep, x: SendExpect, tronKey: `0x${string}`, now = Date.now()): Promise<SignedMeshStep[]> {
  if (prep.blocked) throw new Error(`${prep.blocked.code}: ${prep.blocked.message}`);
  const out: SignedMeshStep[] = [];
  for (const s of prep.steps) {
    if (s.step === 'approve') verifyTronApprove(s.raw_data_hex, { owner: x.owner, token: x.route.src.token, spender: x.route.srcContract, amount: x.amount }, now);
    else verifyTronSend(s.raw_data_hex, x, now);
    const txID = txIdOf(hexToBytes(s.raw_data_hex));
    if (txID !== s.txID) throw new Error('INTENT_MISMATCH: txID');
    out.push({ step: s.step, tx: { txID, raw_data_hex: s.raw_data_hex, signature: [await signTronTxId(txID, tronKey)] }, plan: s.plan, need: s.need });
  }
  if (out[out.length - 1]?.step !== 'send') throw new Error('INTENT_MISMATCH: the last step is not send');
  return out;
}

/** resource_plan of a step for request.sign (the shape of swap steps). */
export function meshResourcePlan(s: SignedMeshStep, payer?: string): Record<string, unknown> {
  const plan = s.plan;
  if (plan.route === 'none') return { route: 'none', need: s.need.need };
  return {
    route: plan.route, fallback_route: plan.fallback_route, payment_method: plan.payment_method, buy: plan.buy, need: s.need.need, have: s.need.have,
    buys: Object.fromEntries(Object.entries(plan.quotes).filter(([, q]) => q?.buy).map(([k, q]) => [k, q!.buy])),
    quote_usdc: plan.quote_usdc, approved_max_usdc: plan.approved_max_usdc,
    fallback_quote_usdc: plan.fallback_route ? plan.quotes[plan.fallback_route]?.cost_usdc : undefined,
    fallback_approved_max_usdc: plan.fallback_approved_max_usdc,
    quotes: Object.fromEntries(Object.entries(plan.quotes).filter(([, q]) => q?.ok).map(([k, q]) => [k, q!.cost_usdc])),
    payer, counted_in_limit: false,
  };
}
export type { TronAccountState };
