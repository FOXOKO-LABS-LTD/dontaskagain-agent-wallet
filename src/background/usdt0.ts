// The USDT bridge through USDT0 (LayerZero OFT) and the Legacy Mesh in the service worker (package C): an agent's
// `bridge` with provider usdt0 (request.sign) and the human's own (own.bridge). The source decides the steps:
//  • EVM (Ethereum Adapter / Mesh, Arbitrum, Optimism, Polygon OFT): [approve_reset?, approve?, send] — one button;
//  • TRON (Legacy Mesh TFG4…LPt): [approve?, send] with the resources of each step bought through x402 (TRX never burned).
// The recipient is always the same account in the destination; the credit there is done by LayerZero (no second
// signature). Every byte is built here, read back and checked before the key touches it.
import { getAddress, type Hex } from 'viem';
import { formatUnits, parseUnits } from '../lib/amount';
import { randomId } from '../lib/bytes';
import { approveData } from '../lib/evm/abi';
import { requireNet, shortName, type EvmNet } from '../lib/evm/networks';
import { signWithNonces } from './nonces';
import { decodeTx, estimateGas, feeOf, feeQuote, nativeOf, nonceOf, unsignedHex, type DecodedTx, type FeeQuote, type Unsigned } from '../lib/evm/tx';
import type { EvmReader } from '../lib/net';
import { decodeRaw } from '../lib/tron/tx';
import { normalizeTron } from '../lib/tron/address';
import { buildIdOf } from '../lib/buildId';
import { sendData, sendParamOf } from '../lib/usdt0/abi';
import { providerOf, routeOf, RouteError, scanLink, USDT0, USDT0_LIMITS, type Route } from '../lib/usdt0/config';
import { readQuote, usdtAllowance, usdtBalance, withFeeMargin, type Usdt0Quote } from '../lib/usdt0/quote';
import { approvalsFor, verifyEvmApprove, verifyEvmSend, type SendExpect } from '../lib/usdt0/verify';
import { meshResourcePlan, prepareMeshTron, signMeshTron, type MeshTronPrep, type SignedMeshStep } from '../lib/usdt0/tron';
import type { EvmTxLine, GasCheck, PreparedView, Usdt0View } from '../shared/api';
import { agentCheckOf, assertOwnAllowed, decide, liveSigned, markOwnLocal, markSigned, ownSubmit, plaintextClosedFor, putRequest, readers, routes, sameIntent, sendSigned } from './requests';
import { claimForSign } from './e2e';
import { currentSession } from './signer';
import { getPublic, getSession, patchSession, type Approval, type SignedRec } from './store';
import { accountKeys, requireUnlocked } from './wallet';
import { prices } from './prices';
import { both, t as tr } from '../i18n';

export const REBUILD_AFTER_MS = 30_000;
type Kind = 'agent' | 'own';

export interface Usdt0In { from_network: string; to_network: string; amount: string; resources?: { route?: 'auto' | 'direct' | 'proxy'; max_cost_usdc?: string; payment?: { method?: string } } }

interface BuiltTx { step: 'approve_reset' | 'approve' | 'send'; u: Unsigned }
interface Prepared {
  key: string; kind: Kind; account_id: string; intent: Usdt0In; request?: any; view: PreparedView; built_at: number;
  route: Route; owner: string; recipient: string; amount: bigint; quote: Usdt0Quote; nativeFee: bigint; minReceive: bigint;
  evm?: { txs: BuiltTx[] }; tron?: MeshTronPrep;
}
const prepared = new Map<string, Prepared>();

/** An agent's bridge of USDT: provider usdt0 (or USDT without provider). */
export const isUsdt0Request = (req: any) => req?.type === 'bridge' && providerOf(req.intent) === 'usdt0';
export const usdt0IntentOf = (req: any): Usdt0In => ({ from_network: String(req.intent?.from_network ?? req.network ?? ''), to_network: String(req.intent?.to_network ?? ''), amount: String(req.intent?.amount ?? ''),
  ...(req.intent?.resources ? { resources: req.intent.resources } : {}) });

const nat = (v: bigint, decimals: number) => formatUnits(v, decimals, 8);
const nativeOfNet = (network: string) => (network === 'tron' ? { symbol: 'TRX', decimals: 6 } : requireNet(network).native);

// ---------- EVM helpers (the same rules as evm.ts: estimate × 1.3, typical × 2 when not estimable yet) ----------
async function mkTx(r: EvmReader, n: EvmNet, f: FeeQuote, from: string, nonce: number, to: string, value: bigint, data: Hex, typical: bigint, estimate: boolean) {
  const g = estimate ? await estimateGas(r, n.chain_id, { from, to, value, data }, typical) : { gas: typical * 2n, source: 'typical' as const };
  return { u: { chainId: n.chain_id, nonce, to: getAddress(to), value, data, gas: g.gas, maxFeePerGas: f.maxFeePerGas, maxPriorityFeePerGas: f.priority > f.maxFeePerGas ? f.maxFeePerGas : f.priority } as Unsigned, source: g.source };
}
function gasCheck(n: EvmNet, need: bigint, have: bigint, fee: bigint): GasCheck {
  const cap = parseUnits(n.max_fee_native, n.native.decimals);
  return { network: n.network, native: n.native.symbol, need_native: nat(need, n.native.decimals), have_native: nat(have, n.native.decimals), ok: have >= need, fee_max_native: nat(fee, n.native.decimals), max_fee_native: n.max_fee_native, above_max: fee > cap };
}
function lineOf(step: BuiltTx['step'], u: Unsigned, from: string, n: EvmNet, d: DecodedTx, label: string, args: { k: string; v: string }[], method: string, source: 'estimate' | 'typical'): EvmTxLine {
  return { step: step as any, network: n.network, chain_id: n.chain_id, from, to: d.to, to_label: label, value: nat(d.value, n.native.decimals), native: n.native.symbol, method, args,
    nonce: d.nonce, gas: u.gas.toString(), gas_source: source, max_fee_per_gas_gwei: (Number(u.maxFeePerGas) / 1e9).toFixed(4).replace(/\.?0+$/, ''), fee_max_native: nat(feeOf(u), n.native.decimals) };
}

function addressesOf(acc: { addresses: { tron?: string; evm?: string } }, route: Route): { owner: string; recipient: string } {
  const pick = (network: string) => (network === 'tron' ? acc.addresses.tron : acc.addresses.evm);
  const owner = pick(route.from), recipient = pick(route.to);
  if (!owner) throw new RouteError('ACCOUNT_NO_ADDRESS', `the account has no ${route.from === 'tron' ? 'TRON' : 'EVM'} address`, { network: route.from });
  if (!recipient) throw new RouteError('ACCOUNT_NO_ADDRESS', `the account has no ${route.to === 'tron' ? 'TRON' : 'EVM'} address for ${shortName(route.to)}`, { network: route.to });
  return { owner: route.from === 'tron' ? normalizeTron(owner) : getAddress(owner), recipient: route.to === 'tron' ? normalizeTron(recipient) : getAddress(recipient) };
}

/** The LayerZero fee as a share of the amount (USDT ≈ 1 USD): above FEE_BIG_PCT the window shows a large warning at
 * its top («the delivery fee is X % of the amount») — a warning only, signing stays possible. */
export const FEE_BIG_PCT = 5;
export function feeShare(usd: string | null, amount: string): { fee_pct: string | null; fee_big: boolean } {
  const a = Number(amount), f = usd === null ? NaN : Number(usd);
  if (!(a > 0) || !Number.isFinite(f)) return { fee_pct: null, fee_big: false };
  const pct = (f / a) * 100;
  return { fee_pct: pct >= 10 ? pct.toFixed(0) : pct.toFixed(1), fee_big: pct > FEE_BIG_PCT };
}

async function feeUsd(symbol: string, amount: string): Promise<string | null> {
  try { const p = await prices(); const u = p.coins?.[symbol]?.usd ?? (symbol === 'TRX' ? p.TRX : null); return u ? (Number(amount) * u).toFixed(2) : null; } catch { return null; }
}

function blockOf(e: unknown): NonNullable<PreparedView['blocked']> {
  const m = (e as Error).message ?? String(e);
  const code = e instanceof RouteError ? e.code : m.split(':')[0].trim() || 'BUILD_FAILED';
  const reason = code === 'INSUFFICIENT_BALANCE' ? 'insufficient_balance' : code === 'BRIDGE_NO_ROUTE' || code === 'ACCOUNT_NO_ADDRESS' || code === 'SAME_NETWORK' ? 'build_failed' : code === 'BRIDGE_FEE_ABOVE_MAX' ? 'unsafe' : 'build_failed';
  return { reason_code: reason, code, message: m.replace(/^[A-Z_]+: /, ''), text: m.replace(/^[A-Z_]+: /, ''), ...(e instanceof RouteError ? { detail: e.detail } : {}) };
}

// ---------- build ----------
async function build(kind: Kind, key: string, accountId: string, it: Usdt0In, request?: any): Promise<Prepared> {
  const { pub, vault } = await requireUnlocked();
  const acc = pub.accounts.find((a) => a.id === accountId && !a.removed_at);
  if (!acc) throw new Error('UNKNOWN_ACCOUNT');
  const route = routeOf(it.from_network, it.to_network); // BRIDGE_NO_ROUTE before any read
  const { owner, recipient } = addressesOf(acc, route);
  const amount = parseUnits(it.amount, USDT0.decimals);
  if (amount <= 0n) throw new Error('BAD_AMOUNT');
  const r = await readers();
  const rd = { evm: r.evm, tron: r.tron };
  const ac = kind === 'agent' ? await agentCheckOf(key, request, vault, accountId) : { agent: undefined, blocked: null };
  const warnings: string[] = [];
  const [quote, allowance, balance] = await Promise.all([readQuote(rd, route, amount, owner, recipient), usdtAllowance(rd, route, owner), usdtBalance(rd, route, owner).catch(() => null)]);
  const nativeFee = withFeeMargin(quote.native_fee);
  const minReceive = quote.received;
  const nat0 = nativeOfNet(route.from);
  const cap = parseUnits(route.src.lz_fee_cap_native, nat0.decimals);
  const ap = approvalsFor(route, allowance, amount);
  const x: SendExpect = { route, amount, minReceive, nativeFee, owner, recipient };
  const nativeFeeText = formatUnits(nativeFee, nat0.decimals, 8);
  const usd = await feeUsd(nat0.symbol, nativeFeeText);
  const amountText = formatUnits(amount, 6);

  let blocked: PreparedView['blocked'] = ac.blocked;
  if (!blocked && quote.limit_max < amount) blocked = { reason_code: 'build_failed', code: 'BRIDGE_LIQUIDITY', ...both('blk.u0Liquidity', { have: formatUnits(quote.limit_max, 6), amount: amountText }),
    detail: { available: formatUnits(quote.limit_max, 6), hint: 'lower the amount to at most detail.available, or wait for the pool to be refilled and ask again' } };
  if (!blocked && balance !== null && balance < amount) blocked = { reason_code: 'insufficient_balance', code: 'INSUFFICIENT_BALANCE', ...both('blk.u0Balance', { have: formatUnits(balance, 6), amount: amountText, net: shortName(route.from) }),
    detail: { have: formatUnits(balance, 6), need: amountText, network: route.from } };
  if (!blocked && nativeFee > cap) blocked = { reason_code: 'unsafe', code: 'BRIDGE_FEE_ABOVE_MAX', ...both('blk.u0FeeAbove', { fee: nativeFeeText, sym: nat0.symbol, cap: route.src.lz_fee_cap_native }),
    detail: { native_fee: nativeFeeText, cap: route.src.lz_fee_cap_native, native: nat0.symbol } };

  const view0 = {
    provider: 'usdt0' as const, mechanism: route.mechanism, from_network: route.from, to_network: route.to, from_name: shortName(route.from), to_name: shortName(route.to), asset: 'USDT' as const,
    amount: amountText, min_receive: formatUnits(minReceive, 6), fee_token: formatUnits(quote.fee_token, 6), fee_bps: route.mechanism === 'legacy_mesh' ? Number((quote.fee_token * 10_000n) / amount) : 0,
    native_fee: nativeFeeText, native_fee_quoted: formatUnits(quote.native_fee, nat0.decimals, 8), native_symbol: nat0.symbol, native_fee_usd: usd,
    fee_warn: usd !== null && Number(usd) > Number(amountText) * 0.01, ...feeShare(usd, amountText), lz_fee_cap: route.src.lz_fee_cap_native,
    limit_max: route.mechanism === 'legacy_mesh' ? formatUnits(quote.limit_max, 6) : null, eta_sec: route.etaSec, our_fee: '0',
    sender: owner, recipient, src_contract: route.srcContract, dst_contract: route.dstContract, dst_eid: route.dst.eid,
    approve: { needed: ap.approve, reset: ap.reset, spender: route.srcContract, amount: amountText, current_allowance: formatUnits(allowance, 6) },
    usdt_balance: balance === null ? null : formatUnits(balance, 6), quoted_at: quote.quoted_at,
  };
  const base: PreparedView = { key, kind, agent: ac.agent, account: { id: acc.id, name: acc.name, tron: acc.addresses.tron, evm: acc.addresses.evm }, network: route.from, type: 'bridge',
    reason: request?.reason, expires_at: request?.expires_at, created_at: request?.created_at, blocked, warnings, built_at: Date.now() };
  const p: Prepared = { key, kind, account_id: accountId, intent: it, request, view: base, built_at: base.built_at, route, owner, recipient, amount, quote, nativeFee, minReceive };

  if (route.from === 'tron') {
    const tp = await prepareMeshTron({ route, owner, recipient, amount, minReceive, nativeFee, allowance, resources: it.resources, tron: r.tron, evm: currentSession() ? r.evm : null,
      evmPayer: acc.addresses.evm as `0x${string}` | undefined, routes: routes(r.x402) });
    p.tron = tp;
    if (!blocked && tp.blocked) blocked = tp.blocked as PreparedView['blocked'];
    if (tp.warnings.includes('send_energy_estimate')) warnings.push(tr('bg.u0EnergyEstimate', { n: USDT0.tron_energy.send_fallback }));
    const usdc = tp.usdc_base_micro === null ? null : formatUnits(BigInt(tp.usdc_base_micro), 6);
    const buying = tp.steps.filter((s) => s.plan.route !== 'none');
    base.usdt0 = { ...view0, tron: {
      trx_balance: formatUnits(BigInt(tp.sender.trx_sun), 6), burn_trx: '0',
      resources_total_usdc: formatUnits(buying.reduce((a, s) => a + parseUnits(s.plan.quote_usdc ?? '0', 6), 0n), 6),
      resources_cap_usdc: formatUnits(buying.reduce((a, s) => a + parseUnits(s.plan.approved_max_usdc ?? '0', 6), 0n), 6),
      steps: tp.steps.map((s) => ({ step: s.step, txID: s.txID, contract: s.contract, call_value_trx: formatUnits(BigInt(s.call_value), 6), fee_limit_trx: formatUnits(BigInt(s.fee_limit_sun), 6),
        expiration: new Date(s.expiration).toISOString(), energy: s.energy, resources: {
          need: s.need.need, have: s.need.have, deficit: s.need.deficit, activate: s.need.activate, route: s.plan.route, fallback_route: s.plan.fallback_route,
          quotes: Object.fromEntries(Object.entries(s.plan.quotes).map(([k, v]) => [k, { ok: !!v?.ok, cost_usdc: v?.cost_usdc, approved_max_usdc: v?.approved_max_usdc, code: v?.code, note: v?.note, parts: v?.parts, energy: v?.energy }])),
          approved_max_usdc: s.plan.approved_max_usdc, fallback_approved_max_usdc: s.plan.fallback_approved_max_usdc, payer: acc.addresses.evm, usdc_balance: usdc, energy_source: s.energy.source, buy: s.plan.buy } })) } } as Usdt0View;
    base.blocked = blocked;
    base.build_id = buildIdOf(base, tp.steps.map((s) => s.raw_data_hex));
  } else {
    const n = requireNet(route.from);
    const er = r.evm;
    const [f, nonce, native] = await Promise.all([feeQuote(er, n.chain_id), nonceOf(er, n.chain_id, owner), nativeOf(er, n.chain_id, owner)]);
    const txs: BuiltTx[] = [], lines: EvmTxLine[] = [];
    const tokenLabel = `USDT ${n.name}`, contractLabel = route.mechanism === 'legacy_mesh' ? `USDT0 Legacy Mesh ${n.name}` : route.mechanism === 'adapter' ? 'USDT0 OFT Adapter' : `USDT0 OFT ${n.name}`;
    let n0 = nonce;
    const typ = USDT0.evm_gas;
    for (const [step, amt] of [['approve_reset', 0n], ['approve', amount]] as const) {
      if (step === 'approve_reset' ? !ap.reset : !ap.approve) continue;
      const t = await mkTx(er, n, f, owner, n0++, route.src.token, 0n, approveData(route.srcContract, amt), BigInt(typ.approve), step === 'approve_reset' || !ap.reset);
      const d = await decodeTx(unsignedHex(t.u));
      verifyEvmApprove(d, { chainId: n.chain_id, token: route.src.token, spender: route.srcContract, amount: amt });
      txs.push({ step, u: t.u });
      lines.push(lineOf(step, t.u, owner, n, d, tokenLabel, [{ k: 'spender', v: route.srcContract }, { k: 'amount', v: amt.toString() }], 'approve', t.source));
    }
    const sp = sendParamOf({ dstEid: route.dst.eid, to: recipient, amount, minAmount: minReceive });
    const data = sendData(sp, nativeFee, owner);
    const st = await mkTx(er, n, f, owner, n0, route.srcContract, nativeFee, data, BigInt(typ.send), !ap.approve);
    const sd = await decodeTx(unsignedHex(st.u));
    verifyEvmSend(sd, { ...x, chainId: n.chain_id });
    txs.push({ step: 'send', u: st.u });
    lines.push(lineOf('send', st.u, owner, n, sd, contractLabel, [{ k: 'dstEid', v: String(route.dst.eid) }, { k: 'to', v: sp.to }, { k: 'amountLD', v: amount.toString() }, { k: 'minAmountLD', v: minReceive.toString() },
      { k: 'extraOptions', v: '0x' }, { k: 'composeMsg', v: '0x' }, { k: 'oftCmd', v: '0x' }, { k: 'nativeFee', v: nativeFee.toString() }, { k: 'lzTokenFee', v: '0' }, { k: 'refundAddress', v: owner }], 'send', st.source));
    if (txs.some((tx, i) => i > 0 && lines[i].gas_source === 'typical')) warnings.push(tr('bg.gasTypical'));
    const gasFee = txs.reduce((a, t) => a + feeOf(t.u), 0n);
    const gas = gasCheck(n, gasFee + nativeFee, native, gasFee);
    if (!blocked && !gas.ok) blocked = { reason_code: 'insufficient_gas', code: 'INSUFFICIENT_GAS', ...both('blk.u0NoGas', { sym: n.native.symbol, net: n.name, need: gas.need_native, have: gas.have_native, lz: nativeFeeText }),
      detail: { network: n.network, need_native: gas.need_native, have_native: gas.have_native, native: n.native.symbol, lz_fee_native: nativeFeeText } };
    if (!blocked && gas.above_max) blocked = { reason_code: 'unsafe', code: 'FEE_ABOVE_MAX', ...both('blk.feeAboveMax', { net: n.name, fee: gas.fee_max_native, sym: n.native.symbol, max: gas.max_fee_native }) };
    p.evm = { txs };
    base.usdt0 = { ...view0, evm: { steps: lines, gas } } as Usdt0View;
    base.blocked = blocked;
    base.refuel_hint = blocked?.code === 'INSUFFICIENT_GAS' && n.refuel ? { to_network: n.network } : null;
    base.build_id = buildIdOf(base, txs.map((t) => unsignedHex(t.u)));
  }
  prepared.set(key, p);
  return p;
}

/** A build that failed before it could show anything (no route, no address, unreadable quote): a blocked window. */
async function buildOrBlock(kind: Kind, key: string, accountId: string, it: Usdt0In, request?: any): Promise<PreparedView> {
  try { return (await build(kind, key, accountId, it, request)).view; } catch (e) {
    const m = (e as Error).message;
    if (m === 'LOCKED' || m === 'UNKNOWN_ACCOUNT') throw e;
    const { pub, vault } = await requireUnlocked();
    const acc = pub.accounts.find((a) => a.id === accountId);
    const ac = kind === 'agent' ? await agentCheckOf(key, request, vault, accountId).catch(() => ({ agent: undefined, blocked: null })) : { agent: undefined, blocked: null };
    return { key, kind, agent: ac.agent, account: { id: accountId, name: acc?.name ?? '?', tron: acc?.addresses.tron, evm: acc?.addresses.evm }, network: it.from_network, type: 'bridge',
      reason: request?.reason, expires_at: request?.expires_at, created_at: request?.created_at, blocked: ac.blocked ?? blockOf(e), warnings: [], built_at: Date.now(),
      usdt0_route: { from_network: it.from_network, to_network: it.to_network, amount: it.amount } };
  }
}

export async function prepareUsdt0Request(id: string, req: any, accountId: string): Promise<PreparedView> { return buildOrBlock('agent', id, accountId, usdt0IntentOf(req), req); }
export async function usdt0Prepare(accountId: string, it: Usdt0In): Promise<PreparedView> {
  await assertOwnAllowed();
  return buildOrBlock('own', randomId('u0'), accountId, { from_network: it.from_network, to_network: it.to_network, amount: it.amount, ...(it.from_network === 'tron' ? { resources: { route: 'auto', payment: { method: 'x402_base' } } } : {}) });
}

/** The form's live line: route, what arrives, the fees (no build, no gas). */
export async function usdt0Quote(accountId: string, it: Usdt0In): Promise<{ ok: boolean; code?: string; message?: string; detail?: unknown; mechanism?: string; min_receive?: string; fee_token?: string; native_fee?: string; native_symbol?: string; native_fee_usd?: string | null; eta_sec?: number; limit_max?: string | null }> {
  try {
    const { pub } = await requireUnlocked();
    const acc = pub.accounts.find((a) => a.id === accountId && !a.removed_at);
    if (!acc) throw new Error('UNKNOWN_ACCOUNT');
    const route = routeOf(it.from_network, it.to_network);
    const { owner, recipient } = addressesOf(acc, route);
    const amount = parseUnits(it.amount, 6);
    if (amount <= 0n) throw new Error('BAD_AMOUNT');
    const r = await readers();
    const q = await readQuote({ evm: r.evm, tron: r.tron }, route, amount, owner, recipient);
    const nat0 = nativeOfNet(route.from);
    const fee = formatUnits(withFeeMargin(q.native_fee), nat0.decimals, 8);
    const ok = q.limit_max >= amount;
    return { ok, ...(ok ? {} : { code: 'BRIDGE_LIQUIDITY', message: tr('blk.u0Liquidity', { have: formatUnits(q.limit_max, 6), amount: it.amount }) }), mechanism: route.mechanism, min_receive: formatUnits(q.received, 6), fee_token: formatUnits(q.fee_token, 6),
      native_fee: fee, native_symbol: nat0.symbol, native_fee_usd: await feeUsd(nat0.symbol, fee), eta_sec: route.etaSec, limit_max: route.mechanism === 'legacy_mesh' ? formatUnits(q.limit_max, 6) : null };
  } catch (e) {
    const m = (e as Error).message;
    return { ok: false, code: e instanceof RouteError ? e.code : m.split(':')[0], message: m.replace(/^[A-Z_]+: /, ''), ...(e instanceof RouteError ? { detail: e.detail } : {}) };
  }
}

// ---------- sign ----------
interface Signed { steps: { step: string; signed: any; resource_plan?: any }[]; txids: string[]; until?: number; tronSteps?: SignedMeshStep[] }

async function signPrepared(p: Prepared, buildId: string | undefined): Promise<{ status: 'changed'; view: PreparedView } | { status: 'signed'; cur: Prepared; s: Signed }> {
  if (!buildId || buildId !== p.view.build_id || Date.now() - p.built_at > REBUILD_AFTER_MS) return { status: 'changed', view: await buildOrBlock(p.kind, p.key, p.account_id, p.intent, p.request) };
  const v = p.view;
  if (v.blocked) throw new Error(`${v.blocked.code}: ${v.blocked.text ?? v.blocked.message}`);
  const { account, keys } = await accountKeys(p.account_id);
  const x: SendExpect = { route: p.route, amount: p.amount, minReceive: p.minReceive, nativeFee: p.nativeFee, owner: p.owner, recipient: p.recipient };
  // the recipient is the account itself, in the destination's family — checked once more against the key's account
  const mine = p.route.to === 'tron' ? normalizeTron(account.addresses.tron ?? '') : getAddress(account.addresses.evm ?? '0x0000000000000000000000000000000000000000');
  if (mine !== p.recipient) throw new Error('INTENT_MISMATCH: recipient is not this account');
  if (p.tron) {
    if (normalizeTron(account.addresses.tron!) !== p.owner) throw new Error('INTENT_MISMATCH: owner');
    const st = await signMeshTron(p.tron, x, keys.tronKey);
    return { status: 'signed', cur: p, s: { tronSteps: st, txids: st.map((z) => z.tx.txID), until: Math.max(...st.map((z) => decodeRaw(z.tx.raw_data_hex).expiration)),
      steps: st.map((z) => ({ step: z.step, signed: { network: 'tron', tx: z.tx }, resource_plan: meshResourcePlan(z, account.addresses.evm) })) } };
  }
  if (getAddress(account.addresses.evm!) !== p.owner) throw new Error('INTENT_MISMATCH: owner');
  const n = requireNet(p.route.from);
  const out: Signed = { steps: [], txids: [] };
  const txs = p.evm!.txs;
  // 0.3.27: consecutive nonces from the allocator of (account, network); each transaction verified as it is signed
  const sigs = await signWithNonces((await readers()).evm, p.owner, txs, keys.evmKey, async (i, u) => {
    const t = txs[i];
    const d = await decodeTx(unsignedHex(u));
    if (t.step === 'send') verifyEvmSend(d, { ...x, chainId: n.chain_id });
    else verifyEvmApprove(d, { chainId: n.chain_id, token: p.route.src.token, spender: p.route.srcContract, amount: t.step === 'approve_reset' ? 0n : p.amount });
  });
  txs.forEach((t, i) => { out.steps.push({ step: t.step, signed: { network: n.network, raw: sigs[i].raw } }); out.txids.push(sigs[i].hash); });
  return { status: 'signed', cur: p, s: out };
}

/** `bridge` of request.sign / own.bridge: what the human saw. */
function bridgeMeta(p: Prepared) {
  const nat0 = nativeOfNet(p.route.from);
  return { provider: 'usdt0', mechanism: p.route.mechanism, from_network: p.route.from, to_network: p.route.to, recipient: p.recipient, dst_eid: p.route.dst.eid,
    amount_raw: p.amount.toString(), min_receive_raw: p.minReceive.toString(), fee_token_raw: p.quote.fee_token.toString(), native_fee_quoted_raw: p.quote.native_fee.toString(),
    native_fee_raw: p.nativeFee.toString(), native_decimals: nat0.decimals, limit_max_raw: p.quote.limit_max.toString(), quoted_at: p.quote.quoted_at };
}

/** Approvals of the x402 payments of the TRON steps: keyed `<parent>:<step>` (request.pay of a step carries parent_request_id + step). */
async function approveSteps(parentId: string, p: Prepared, steps: SignedMeshStep[]): Promise<void> {
  const s = await getSession();
  const all = { ...(s.approvals ?? {}) };
  for (const st of steps) {
    const plan = st.plan;
    if (plan.route === 'none') continue;
    const caps: Approval['caps_micro'] = { [plan.route]: parseUnits(plan.approved_max_usdc!, 6).toString() };
    if (plan.fallback_route) caps[plan.fallback_route] = parseUnits(plan.fallback_approved_max_usdc!, 6).toString();
    all[`${parentId}:${st.step}`] = { request_id: `${parentId}:${st.step}`, account_id: p.account_id, txID: st.tx.txID, route: plan.route, fallback_route: plan.fallback_route ?? null, caps_micro: caps, paid_micro: {}, created_at: Date.now(),
      req_id: parentId, expires_at: decodeRaw(st.tx.raw_data_hex).expiration, addresses: [p.owner] };
  }
  await patchSession({ approvals: all });
}

/** An agent's usdt0 bridge: request.sign {bridge, steps}. */
export async function signUsdt0Request(id: string, e: { request: any }, buildId?: string, rec?: SignedRec): Promise<{ status: string; view?: PreparedView; resent?: boolean }> {
  const req = e.request;
  if (await plaintextClosedFor(id)) throw new Error('E2E_DOWNGRADE: plaintext is closed');
  let r2 = rec;
  if (!r2) {
    const p = prepared.get(id);
    if (!p || !sameIntent(p.request, req)) return { status: 'changed', view: await buildOrBlock('agent', id, req.account.id, usdt0IntentOf(req), req) };
    const r = await signPrepared(p, buildId);
    if (r.status === 'changed') return r;
    const pub = await getPublic();
    if (r.s.tronSteps) await approveSteps(id, r.cur, r.s.tronSteps); // before sending: request.pay may follow the ack immediately
    r2 = { key: id, kind: 'request', type: 'bridge', network: r.cur.route.from, at: Date.now(), ...(r.s.until ? { until: r.s.until } : {}), txids: r.s.txids, agent_id: req.agent?.id, account_id: r.cur.account_id,
      to: `bridge:${r.cur.route.to}`, view: r.cur.view, body: { request_id: id, decision: { by: 'human', rule: null, wallet_doc_version: pub?.doc_version ?? 0 }, bridge: bridgeMeta(r.cur), steps: r.s.steps } };
  }
  const rr = r2;
  await claimForSign(id);
  await sendSigned(rr, () => decide('request.sign', rr.body));
  await markSigned(id, req);
  return { status: 'signed', ...(rec ? { resent: true } : {}) };
}

/** The human's own usdt0 bridge → own.bridge. */
export async function usdt0Sign(key: string, buildId?: string): Promise<{ status: string; view?: PreparedView; request_id?: string }> {
  const p = prepared.get(key);
  if (!p) throw new Error('NOT_FOUND: prepare again');
  let rec = await liveSigned(key);
  let tronSteps: SignedMeshStep[] | undefined;
  if (!rec) {
    const r = await signPrepared(p, buildId);
    if (r.status === 'changed') return r;
    tronSteps = r.s.tronSteps;
    const intent = { provider: 'usdt0', asset: 'USDT', from_network: p.route.from, to_network: p.route.to, amount: formatUnits(p.amount, 6) };
    rec = { key, kind: 'own', type: 'bridge', own_type: 'own.bridge', network: p.route.from, at: Date.now(), ...(r.s.until ? { until: r.s.until } : {}), txids: r.s.txids, account_id: p.account_id,
      to: `bridge:${p.route.to}`, body: { account: p.account_id, network: p.route.from, intent, bridge: bridgeMeta(p), steps: r.s.steps }, view: { steps: tronSteps ?? [] } as any };
  }
  const rr = rec;
  const ack: any = await sendSigned(rr, () => ownSubmit(rr.own_type!, rr.body));
  const rid: string | undefined = ack?.request_id ?? ack?.request?.request_id;
  if (rid) {
    const ts = tronSteps ?? ((rr.view as any)?.steps as SignedMeshStep[] | undefined);
    if (ts?.length) await approveSteps(rid, p, ts);
    const { pub } = await requireUnlocked();
    const acc = pub.accounts.find((a) => a.id === p.account_id);
    await putRequest({ request_id: rid, own: true, type: 'bridge', network: rr.network, status: ack.request?.status && ack.request.status !== 'pending' ? ack.request.status : 'signed',
      account: { id: p.account_id, name: acc?.name ?? '' }, intent: rr.body.intent, created_at: new Date().toISOString(),
      bridge: { provider: 'usdt0', mechanism: p.route.mechanism, from_network: p.route.from, to_network: p.route.to, amount: formatUnits(p.amount, 6), min_receive: formatUnits(p.minReceive, 6), recipient: p.recipient, state: 'sending', eta_sec: p.route.etaSec } });
    await markOwnLocal(rid);
  }
  prepared.delete(key);
  return { status: 'submitted', request_id: rid };
}

export { scanLink, USDT0_LIMITS };
