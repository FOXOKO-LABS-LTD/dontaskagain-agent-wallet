// Package A — swaps on EVM networks by signed CoW Protocol orders, in the service worker. Only an agent can ask
// (there is no swap form for EVM in the wallet); the human signs everything in one window: the exact approve(s) and
// the EIP-712 order — or, selling the native coin, the EthFlow transaction. The order, its appData, its hash and the
// calldata are built here and parsed back before the key touches them (lib/cow/*). The reference rate is Chainlink
// read by the extension itself: worse than it by > 5 % — blocked, > 2 % — a warning, not confirmed — blocked.
// Own Signer: it checks everything again, sends the steps, posts the order and follows it. E2E: the executor here
// does it (send jobs for the transactions, the order to the order book, the status on the 30 s tick). An expired
// EthFlow order is returned by a transaction the human signs in its own window («Return funds»).
import { getAddress, type Hex } from 'viem';
import { formatUnits } from '../lib/amount';
import { randomId } from '../lib/bytes';
import { approveData } from '../lib/evm/abi';
import { requireNet, shortName, type EvmNet } from '../lib/evm/networks';
import { allowanceData, balanceOfData, decodeTx, erc20Call, feeOf, feeQuote, nativeOf, nonceOf, TYPICAL_GAS, unsignedHex, type Unsigned } from '../lib/evm/tx';
import { signWithNonces } from './nonces';
import { verifyApproveTx } from '../lib/evm/verify';
import { buildIdOf } from '../lib/buildId';
import { HttpError } from '../lib/net';
import { CowApi, directBase, relayBase, type CowBase, type CowQuote } from '../lib/cow/api';
import { cowDomain, orderJson, signOrderDigest } from '../lib/cow/order';
import { ourAppData } from '../lib/cow/appData';
import { assetOf } from '../lib/evm/networks';
import { decodeOrders, ethFlowContract, INVALIDATED_OWNER, createOrderData, invalidateOrderData, normEthFlowData, ordersData } from '../lib/cow/ethflow';
import { approvePlan, buildOrder, deviationBps, deviationTone, evmSwapIntent, expectedOut, explorerOf, feeLines, isEvmSwap, LIMITS, orderTokens, rateText, SwapEvmError, type Built, type EvmSwapIntent } from '../lib/cow/plan';
import { verifyBuilt, verifyEthFlowTx, verifyRefundTx, verifySignature } from '../lib/cow/verify';
import cfg from '../config/swap_evm.json';
import { isFinal } from '../lib/op';
import type { EvmTxLine, PreparedView, SwapEvmView, SwapRefundView } from '../shared/api';
import { both, t as tr } from '../i18n';
import { agentCheckOf, assertOwnAllowed, decide, liveSigned, markOwnLocal, markSigned, notify, ownSubmit, PRODUCT_NAME, putRequest, readers, REBUILD_AFTER_MS, requestOf, sameIntent, sendSigned } from './requests';
import { feeBlock, gasBlock, gasCheck, lineOf, mkTx, refuelHintFor } from './evm';
import { chainlinkNow } from './swap';
import { allE2EReqs, claimForSign, e2eActive, e2eDirectReads, e2eRequest, evmJob, ExecError, fail as failE2E, isE2EId, setE2EReq } from './e2e';
import { currentSession, signerUrl } from './signer';
import { getPublic, type SignedRec } from './store';
import { accountKeys, requireUnlocked } from './wallet';

export { isEvmSwap };
const nowSec = () => Math.floor(Date.now() / 1000);
const iso = (sec: number) => new Date(sec * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z');

// ---------- the order book: direct (E2E with direct reads) or through the Signer's relay ----------
let apiRoot = cfg.cow.api_base;
let fetchFn: typeof fetch = (...a) => fetch(...a);
/** tests: the mock order book on loopback (no network in tests) */
export function setCowApi(root: string, f?: typeof fetch): void { apiRoot = root; if (f) fetchFn = f; }
/** E2E (the public Signer refuses content relays: E2E_REQUIRED) or direct reads → straight to the order book; own
 * Signer → its relay /v1/ext/cow/<network>/… (the same answers). */
export async function cowApiFor(network: string): Promise<CowApi> {
  let base: CowBase;
  if ((await e2eDirectReads()) || (await e2eActive())) base = directBase(network, apiRoot);
  else {
    const s = currentSession();
    if (!s) throw new SwapEvmError('NO_SESSION', 'not signed in to the Signer');
    base = relayBase(signerUrl(), network, s);
  }
  return new CowApi(base, fetchFn);
}

// ---------- the window ----------
interface BuiltTx { step: 'approve_reset' | 'approve' | 'eth_flow'; u: Unsigned }
interface Prepared { key: string; account_id: string; from: `0x${string}`; request: any; network: string; n: EvmNet; intent: EvmSwapIntent; quote: CowQuote; built: Built; txs: BuiltTx[]; view: PreparedView; built_at: number; reference: any }
const prepared = new Map<string, Prepared>();

const withTimeout = <T>(p: Promise<T>, ms: number): Promise<T> => Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error('TIMEOUT')), ms))]);
const blockOf = (e: SwapEvmError | Error, reason = 'build_failed'): NonNullable<PreparedView['blocked']> => {
  const http = e instanceof HttpError ? e : null; // the order book's refusals (SWAP_NO_ROUTE, AMOUNT_TOO_SMALL, QUOTE_UNAVAILABLE)
  const code = e instanceof SwapEvmError ? e.code : http ? http.code : (e.message.match(/^([A-Z][A-Z0-9_]+):/)?.[1] ?? 'BUILD_FAILED');
  const msg = e.message.replace(/^[A-Z0-9_]+: /, '');
  const detail = e instanceof SwapEvmError ? e.detail : http && (http.body as any)?.provider_error ? { provider_error: (http.body as any).provider_error } : undefined;
  return { reason_code: code === 'INSUFFICIENT_BALANCE' ? 'insufficient_balance' : code === 'INSUFFICIENT_GAS' ? 'insufficient_gas' : reason, code, message: msg, text: msg, ...(detail ? { detail } : {}) };
};

/** The intent as the wallet holds it, checked again (the Signer's or the E2E copy). */
export function intentOfReq(req: any, accountEvm: string | undefined): EvmSwapIntent {
  const i = req?.intent ?? {};
  const it = evmSwapIntent({ asset_in: i.asset_in, asset_out: i.asset_out, amount_in: i.amount_in, slippage_bps: i.slippage_bps, valid_for_sec: i.valid_for_sec, provider: i.provider },
    String(req?.network ?? ''), accountEvm);
  if (i.amount_in_raw !== undefined && String(i.amount_in_raw) !== it.amount_in_raw) throw new SwapEvmError('INTENT_MISMATCH', 'amount_in_raw is not amount_in');
  if (i.recipient !== undefined && String(i.recipient).toLowerCase() !== it.recipient.toLowerCase()) throw new SwapEvmError('INTENT_MISMATCH', 'the recipient of a swap is always the account itself');
  return it;
}

/** Chainlink of both assets → the expected out at the market and the deviation of the quote from it. */
async function referenceOf(network: string, it: EvmSwapIntent, out: bigint): Promise<SwapEvmView['reference']> {
  const cl = await chainlinkNow();
  const [a, b] = await Promise.all([cl.price(network, it.asset_in), cl.price(network, it.asset_out)]);
  if (!a.ok || !b.ok) { const f = !a.ok ? a : (b as any); return { confirmed: false, source: 'chainlink', deviation_bps: null, tone: 'block', code: f.code }; }
  const ai = orderTokens(network, it).ai, ao = orderTokens(network, it).ao;
  const exp = expectedOut(BigInt(it.amount_in_raw), ai.decimals, ao.decimals, a.answer, b.answer);
  const dev = deviationBps(exp, out);
  return { confirmed: true, source: 'chainlink', in_usd: a.usd, out_usd: b.usd, expected_out: formatUnits(exp, ao.decimals, 8), deviation_bps: dev, tone: deviationTone(dev), rpcs: Math.min(a.rpcs, b.rpcs) };
}

async function build(id: string, req: any, accountId: string): Promise<Prepared> {
  const { pub, vault } = await requireUnlocked();
  const acc = pub.accounts.find((a) => a.id === accountId && !a.removed_at);
  if (!acc?.addresses.evm) throw new SwapEvmError('UNSUPPORTED_NETWORK', 'the account has no EVM address');
  const from = getAddress(acc.addresses.evm);
  const ac = await agentCheckOf(id, req, vault, accountId);
  const network = String(req.network);
  const it = intentOfReq(req, from);
  const n = requireNet(network);
  const tk = orderTokens(network, it);
  const r = (await readers()).evm;
  const api = await cowApiFor(network);
  const ad = ourAppData(it.slippage_bps);
  const [quote, f, nonce, native, bal, allowance, code] = await Promise.all([
    api.quote({ sellToken: tk.sellToken, buyToken: tk.buyToken, from, receiver: from, sellAmountBeforeFee: it.amount_in_raw, validFor: it.valid_for_sec, appData: ad.json, appDataHash: ad.hash, ethFlow: tk.ethFlow }),
    feeQuote(r, n.chain_id), nonceOf(r, n.chain_id, from), nativeOf(r, n.chain_id, from),
    tk.ai.native ? Promise.resolve(null) : erc20Call(r, n.chain_id, tk.ai.address!, balanceOfData(from)).catch(() => null),
    tk.ai.native ? Promise.resolve(null) : erc20Call(r, n.chain_id, tk.ai.address!, allowanceData(from, cfg.cow.vault_relayer)),
    (r.rpc(n.chain_id, 'eth_getCode', [from, 'latest']) as Promise<string>).catch(() => null),
  ]);
  const now = nowSec();
  const built = buildOrder(network, n.chain_id, it, quote, now);
  const out = BigInt(built.amount_out_raw);
  verifyBuilt(network, n.chain_id, it, built, out, now, from);
  // the steps
  const txs: BuiltTx[] = [];
  const lines: EvmTxLine[] = [];
  const labels: Record<string, string> = { [cfg.cow.vault_relayer.toLowerCase()]: 'CoW VaultRelayer', [ethFlowContract().toLowerCase()]: 'CoW EthFlow' };
  if (tk.ai.address) labels[tk.ai.address.toLowerCase()] = `${it.asset_in} ${n.name}`;
  let n0 = nonce;
  const ap = tk.ai.native ? { reset: false, approve: false } : approvePlan(network, it, allowance!);
  const amt = BigInt(it.amount_in_raw);
  for (const [step, value] of [['approve_reset', 0n], ['approve', amt]] as const) {
    if (step === 'approve_reset' ? !ap.reset : !ap.approve) continue;
    const t = await mkTx(r, n, f, from, n0++, tk.ai.address!, 0n, approveData(cfg.cow.vault_relayer, value), TYPICAL_GAS.approve, txs.length === 0);
    const d = await decodeTx(unsignedHex(t.u));
    verifyApproveTx(d, { chainId: n.chain_id, token: tk.ai.address!, spender: cfg.cow.vault_relayer, amount: value });
    txs.push({ step, u: t.u });
    const l = lineOf(step, t.u, from, n, d, labels); l.gas_source = t.source; lines.push(l);
  }
  if (built.kind === 'eth_flow') {
    const t = await mkTx(r, n, f, from, n0++, ethFlowContract(), amt, createOrderData(built.eth_flow!.data), 200_000n);
    const d = await decodeTx(unsignedHex(t.u));
    verifyEthFlowTx(d, n.chain_id, built);
    txs.push({ step: 'eth_flow', u: t.u });
    const l = lineOf('eth_flow', t.u, from, n, d, labels);
    l.method = 'createOrder'; l.args = Object.entries(built.eth_flow!.data).map(([k, v]) => ({ k, v: String(v) })); l.gas_source = t.source; lines.push(l);
  }
  const fee = txs.reduce((a, x) => a + feeOf(x.u), 0n);
  const gas = gasCheck(n, fee + (built.kind === 'eth_flow' ? amt : 0n), native, fee);
  // the checks of the window
  let blocked: PreparedView['blocked'] = ac.blocked;
  const warnings: string[] = [];
  const have = tk.ai.native ? native - fee : bal;
  if (!blocked && have !== null && have < amt) blocked = { reason_code: 'insufficient_balance', code: 'INSUFFICIENT_BALANCE', ...both('blk.onBalance', { amount: formatUnits(have < 0n ? 0n : have, tk.ai.decimals), sym: it.asset_in }) };
  if (have === null) warnings.push(tr('swe.balanceUnknown'));
  if (!blocked && !gas.ok) blocked = gasBlock(gas);
  if (!blocked && gas.above_max) blocked = feeBlock(gas, n.name);
  const ref: SwapEvmView['reference'] = await referenceOf(network, it, out).catch((e) => ({ confirmed: false, source: 'chainlink' as const, deviation_bps: null, tone: 'block' as const, code: String((e as Error)?.message ?? e).slice(0, 60) }));
  if (!blocked && !ref.confirmed) blocked = { reason_code: 'unsafe', code: 'SWAP_NO_REFERENCE', ...both('swe.blk.noReference', { code: ref.code ?? '' }) };
  if (!blocked && ref.tone === 'block') blocked = { reason_code: 'unsafe', code: 'SWAP_PRICE_DEVIATION', ...both('blk.swapPriceDeviation', { pct: ((ref.deviation_bps ?? 0) / 100).toFixed(2), max: (LIMITS.block_deviation_bps / 100).toFixed(0) }) };
  if (ref.tone === 'warn') warnings.push(tr('bg.quoteWorse', { pct: ((ref.deviation_bps ?? 0) / 100).toFixed(2) }));
  if (ref.confirmed && ref.rpcs === 1) warnings.push(tr('bg.chainlinkOneRpc'));
  if (!quote.verified) warnings.push(tr('swe.unverifiedQuote'));
  const hasCode = typeof code === 'string' && code !== '0x' && code !== '0x0' && code !== '';
  if (hasCode && (tk.ao.native || built.kind === 'eth_flow')) warnings.push(tr('swe.codeAtAccount'));
  const ao = tk.ao;
  const sv: SwapEvmView = {
    provider: 'cow', network, network_name: n.name, kind: built.kind, asset_in: it.asset_in, asset_out: it.asset_out, amount_in: formatUnits(amt, tk.ai.decimals),
    amount_out: formatUnits(out, ao.decimals), amount_out_min: formatUnits(BigInt(built.amount_out_min_raw), ao.decimals), slippage_bps: it.slippage_bps,
    rate: rateText(it, out, tk.ai.decimals, ao.decimals), valid_to: iso(built.valid_to), valid_for_sec: it.valid_for_sec, recipient: from,
    reference: { confirmed: ref.confirmed, source: 'chainlink', in_usd: ref.in_usd, out_usd: ref.out_usd, expected_out: ref.expected_out, deviation_bps: ref.deviation_bps, tone: ref.tone, rpcs: ref.rpcs, code: ref.code },
    fee: (() => { const fl = feeLines(network, it, quote); return { integrator_bps: fl.integrator_bps, integrator_amount: fl.integrator_amount, protocol_bps: fl.protocol.bps, solver_gas: fl.solver_gas }; })(),
    own_gas_native: formatUnits(fee, n.native.decimals, 8),
    approve: { needed: ap.approve, reset: ap.reset, spender: getAddress(cfg.cow.vault_relayer), amount: formatUnits(amt, tk.ai.decimals), current_allowance: allowance === null ? null : formatUnits(allowance, tk.ai.decimals) },
    steps: lines, gas, order: orderJson(built.order), digest: built.digest, uid: built.uid, app_data: built.app_data, quote_id: quote.id, verified: quote.verified, code_at_account: hasCode,
  };
  const view: PreparedView = {
    key: id, kind: 'agent', agent: ac.agent, account: { id: acc.id, name: acc.name, tron: acc.addresses.tron, evm: from }, network, type: 'swap', reason: req.reason, expires_at: req.expires_at,
    created_at: req.created_at, blocked, warnings, built_at: Date.now(), swap_evm: sv, refuel_hint: blocked?.code === 'INSUFFICIENT_GAS' ? refuelHintFor(network) : null,
  };
  view.build_id = buildIdOf(view, [built.digest, ...txs.map((x) => unsignedHex(x.u))]);
  const p: Prepared = { key: id, account_id: accountId, from, request: req, network, n, intent: it, quote, built, txs, view, built_at: view.built_at, reference: ref };
  prepared.set(id, p);
  return p;
}

export async function prepareSwapEvmRequest(id: string, req: any, accountId: string): Promise<PreparedView> {
  try { return (await build(id, req, accountId)).view; }
  catch (e) {
    const msg = (e as Error).message;
    if (msg === 'LOCKED') throw e;
    const { pub } = await requireUnlocked();
    const acc = pub.accounts.find((a) => a.id === accountId);
    const b = blockOf(e as Error, 'build_failed');
    return { key: id, kind: 'agent', agent: { id: req.agent?.id, name: req.agent?.name, known: false }, account: { id: accountId, name: acc?.name ?? '?', evm: acc?.addresses.evm, tron: acc?.addresses.tron },
      network: req.network, type: 'swap', reason: req.reason, expires_at: req.expires_at, created_at: req.created_at, blocked: b, warnings: [], built_at: Date.now() };
  }
}

/** The `swap` block of the request object : what the agent and the operation page see. */
export function swapMeta(p: Prepared, signature?: Hex): Record<string, unknown> {
  const b = p.built, q = p.quote, it = p.intent, v = p.view.swap_evm!;
  const fl = feeLines(p.network, it, q);
  const tk = orderTokens(p.network, it);
  return {
    provider: 'cow', network: p.network, kind: b.kind, asset_in: it.asset_in, asset_out: it.asset_out, amount_in: it.amount_in, amount_in_raw: it.amount_in_raw,
    amount_out: v.amount_out, amount_out_raw: b.amount_out_raw, amount_out_min: v.amount_out_min, amount_out_min_raw: b.amount_out_min_raw, slippage_bps: it.slippage_bps, rate: v.rate,
    quote: { id: q.id, sell_amount_raw: q.sell_amount_raw, buy_amount_raw: q.buy_amount_raw, fee_amount_raw: q.fee_amount_raw, network_fee: formatUnits(BigInt(q.fee_amount_raw), tk.ai.decimals, 8), network_fee_asset: it.asset_in,
      protocol_fee_bps: q.protocol_fee_bps, verified: q.verified, expiration: q.expiration, fetched_at: q.fetched_at, gas_amount: q.gas_amount, gas_price: q.gas_price },
    reference: { source: 'chainlink', reader: 'extension', confirmed: v.reference.confirmed, in: { symbol: it.asset_in, usd: v.reference.in_usd }, out: { symbol: it.asset_out, usd: v.reference.out_usd },
      rpcs: v.reference.rpcs, expected_out: v.reference.expected_out, deviation_bps: v.reference.deviation_bps },
    fee: { integrator_bps: fl.integrator_bps, integrator_amount: fl.integrator_amount, protocol: fl.protocol, solver_gas: fl.solver_gas },
    order: orderJson(b.order), domain: cowDomain(p.n.chain_id), signing_scheme: b.kind === 'eth_flow' ? 'eip1271' : 'eip712', digest: b.digest, ...(signature ? { signature } : {}),
    app_data: b.app_data, app_data_hash: b.app_data_hash, uid: b.uid, owner: b.owner, valid_to: iso(b.valid_to), valid_to_unix: b.valid_to, quote_id: q.id,
    approve: { spender: v.approve.spender, amount: v.approve.amount, needed: v.approve.needed, reset: v.approve.reset, current_allowance: v.approve.current_allowance },
    ...(b.eth_flow ? { eth_flow: { contract: b.eth_flow.contract, data: b.eth_flow.data } } : {}),
    explorer: explorerOf(p.network, b.uid),
  };
}

/** «Sign» of an EVM swap: only the build the window shows (≤ 30 s), never with a block; every step and the order. */
export async function signSwapEvmRequest(id: string, req: any, buildId: string | undefined, rec?: SignedRec): Promise<{ status: string; view?: PreparedView; resent?: boolean }> {
  let r2 = rec;
  if (!r2) {
    const p = prepared.get(id);
    if (!p || !sameIntent(p.request, req)) return { status: 'changed', view: (await build(id, req, req.account.id)).view };
    if (!buildId || buildId !== p.view.build_id || Date.now() - p.built_at > REBUILD_AFTER_MS) return { status: 'changed', view: (await build(id, req, p.account_id)).view };
    const v = p.view;
    if (v.blocked) throw new Error(`${v.blocked.code}: ${v.blocked.text ?? v.blocked.message}`);
    const { account, keys } = await accountKeys(p.account_id);
    if (getAddress(account.addresses.evm!) !== p.from) throw new Error('INTENT_MISMATCH: owner');
    // the last check on exactly what is signed: the order, then every transaction from its own bytes
    verifyBuilt(p.network, p.n.chain_id, p.intent, p.built, BigInt(p.built.amount_out_raw), Math.floor(p.built_at / 1000), p.from);
    // 0.3.27: consecutive nonces from the allocator of (account, network); each transaction verified as it is signed
    const sigs = await signWithNonces((await readers()).evm, p.from, p.txs, keys.evmKey, async (i, u) => {
      const x = p.txs[i];
      const d = await decodeTx(unsignedHex(u));
      if (x.step === 'eth_flow') verifyEthFlowTx(d, p.n.chain_id, p.built);
      else verifyApproveTx(d, { chainId: p.n.chain_id, token: orderTokens(p.network, p.intent).ai.address!, spender: cfg.cow.vault_relayer, amount: x.step === 'approve_reset' ? 0n : BigInt(p.intent.amount_in_raw) });
    });
    const raws: { step: string; raw: Hex; hash: Hex }[] = p.txs.map((x, i) => ({ step: x.step, ...sigs[i] }));
    let signature: Hex | undefined;
    if (p.built.kind === 'erc20') {
      signature = await signOrderDigest(p.built.digest, keys.evmKey);
      await verifySignature(p.built.digest, signature, p.from);
    }
    const pub = await getPublic();
    const meta = swapMeta(p, signature);
    const body = { request_id: id, decision: { by: 'human', rule: null, wallet_doc_version: pub?.doc_version ?? 0 }, swap_evm: meta,
      steps: raws.map((x) => ({ step: x.step, signed: { network: p.network, raw: x.raw } })) };
    r2 = { key: id, kind: 'request', type: 'swap', network: p.network, at: Date.now(), until: p.built.valid_to * 1000, txids: raws.length ? raws.map((x) => x.hash) : [p.built.uid],
      agent_id: req.agent?.id, to: `swap:${p.intent.asset_out}`, account_id: p.account_id, view: p.view, body };
    prepared.delete(id);
  }
  const rr = r2;
  await claimForSign(id); // the Telegram bot: rejected there first → never sent
  await sendSigned(rr, () => decide('request.sign', rr.body));
  await markSigned(id, req);
  return { status: 'signed', ...(rec ? { resent: true } : {}) };
}

// ---------- E2E: admit, execute, follow ----------
/** E2E, before the queue: at most `max_open_orders` swaps of this account and network on the way. */
export async function swapEvmAdmit(req: any): Promise<{ ok: true } | { ok: false; code: string; message: string; detail?: Record<string, unknown> }> {
  const open = (await allE2EReqs()).filter((r) => isEvmSwap(r) && r.request_id !== req.request_id && r.network === req.network && r.account?.id === req.account?.id && !isFinal(r.status) && r.status !== 'pending');
  if (open.length >= LIMITS.max_open_orders) return { ok: false, code: 'TOO_MANY_OPEN_ORDERS', message: `${open.length} swap orders of this account on ${shortName(req.network)} are still open (at most ${LIMITS.max_open_orders})`, detail: { open: open.map((r) => r.request_id), max: LIMITS.max_open_orders } };
  return { ok: true };
}

const stepsView = (body: any) => (Array.isArray(body.steps) ? body.steps : []).map((x: any) => ({ step: x.step, status: 'signed' }));

/** The executor of a signed E2E swap: the transactions by a send job (in order), then the order to the order book. */
export async function execSwapEvm(rid: string, body: any): Promise<void> {
  const meta = body.swap_evm ?? {};
  const net = String(meta.network);
  const steps = stepsView(body);
  const put = async (patch: any = {}, extra: any = {}) => {
    const cur = (await e2eRequest(rid))?.swap ?? {};
    await setE2EReq({ request_id: rid, swap: { ...meta, ...cur, ...patch, steps: [...steps] }, ...extra });
  };
  const cur = (await e2eRequest(rid))?.swap;
  if (cur?.state && !['approving', 'submitting'].includes(cur.state)) return; // already past (a resume)
  await put({ state: steps.length ? (meta.kind === 'eth_flow' ? 'submitting' : 'approving') : 'submitting' });
  if (steps.length) {
    const job = await evmJob(rid, 'swap_evm', 'swap', body.steps.map((x: any) => ({ network: net, signed: { raw: x.signed.raw } })), new Date((Number(meta.valid_to_unix) + 3_600) * 1000));
    for (let i = 0; i < steps.length; i++) {
      const up = await job.step(i, async (u) => {
        if (u.state === 'broadcast') { steps[i] = { ...steps[i], status: 'broadcast', tx: { tx_id: u.txid } }; await put({}, i === 0 ? { status: 'broadcast' } : {}); }
      }).catch(async (e) => { steps[i] = { ...steps[i], status: 'failed', error: { code: (e as ExecError).code ?? 'FAILED', message: (e as Error).message } }; for (let j = i + 1; j < steps.length; j++) steps[j] = { ...steps[j], status: 'failed', error: { code: 'PREVIOUS_STEP_FAILED' } }; await put({ state: 'failed' }); throw e; });
      steps[i] = { ...steps[i], status: 'confirmed', tx: { tx_id: up.txid, ...(up.fee ? { fee: up.fee } : {}) } };
      await put({}, { status: 'broadcast' });
    }
  }
  if (meta.kind === 'eth_flow') { await put({ state: 'open', submitted_at: new Date().toISOString() }, { status: 'broadcast' }); return; }
  // the signed order goes to the order book only now (with the approve in a block — else InsufficientAllowance)
  await put({ state: 'submitting' });
  const api = await cowApiFor(net);
  const o = meta.order ?? {};
  try {
    const uid = await api.postOrder({ ...o, signingScheme: 'eip712', signature: meta.signature, from: meta.owner, quoteId: meta.quote_id ?? undefined, appData: meta.app_data, appDataHash: meta.app_data_hash });
    if (uid && uid !== String(meta.uid).toLowerCase()) throw new ExecError('INTENT_MISMATCH', `the order book answered another uid ${uid.slice(0, 18)}…`);
  } catch (e) {
    const x = e as any;
    await put({ state: 'failed', ...(x?.body?.provider_error ? { provider_error: x.body.provider_error } : {}) });
    throw new ExecError(x?.code === 'ORDER_REJECTED' || x?.code === 'INTENT_MISMATCH' ? x.code : 'QUOTE_UNAVAILABLE', String(x?.message ?? e).replace(/^[A-Z_]+: /, ''), x?.body?.provider_error ? { provider_error: x.body.provider_error } : undefined);
  }
  await put({ state: 'open', submitted_at: new Date().toISOString() }, { status: 'broadcast' });
}

/** The state of an order by the order book's answer (and the EthFlow refund). */
export function followOutcome(s: any, o: any | null, nowS: number): { patch: any; status?: 'confirmed' | 'failed'; error?: { code: string; message: string; detail?: any } } | null {
  const vt = Number(s.valid_to_unix ?? 0);
  if (!o) {
    if (vt && nowS > vt + LIMITS.follow_after_valid_sec) return { patch: { state: s.kind === 'eth_flow' ? 'refund_needed' : 'expired', provider_status: 'unknown' }, status: 'failed',
      error: { code: 'ORDER_EXPIRED', message: 'the order book does not know the order and its time is over: nothing was swapped', detail: { uid: s.uid, refund_needed: s.kind === 'eth_flow' } } };
    return null;
  }
  const st = String(o.status ?? '');
  const base: Record<string, unknown> = { provider_status: st, executed_sell_raw: String(o.executedSellAmount ?? '0'), executed_buy_raw: String(o.executedBuyAmount ?? '0') };
  try { // the decimal amounts too (the agent package shows them)
    base.executed_sell = formatUnits(BigInt(base.executed_sell_raw as string), assetOf(s.network, s.asset_in).decimals);
    base.executed_buy = formatUnits(BigInt(base.executed_buy_raw as string), assetOf(s.network, s.asset_out).decimals);
    if (s.amount_out_raw) base.surplus_raw = (BigInt(base.executed_buy_raw as string) - BigInt(s.amount_out_min_raw ?? '0')).toString();
  } catch { /* not numbers */ }
  if (st === 'fulfilled') {
    if (BigInt(String(base.executed_buy_raw || '0')) < BigInt(String(s.amount_out_min_raw ?? '0'))) return { patch: { ...base, state: 'failed' }, status: 'failed', error: { code: 'INTENT_MISMATCH', message: 'filled below the signed minimum (the order book says)', detail: { uid: s.uid } } };
    return { patch: { ...base, state: 'filled' }, status: 'confirmed' };
  }
  if (st === 'cancelled') return { patch: { ...base, state: 'cancelled' }, status: 'failed', error: { code: 'ORDER_CANCELLED', message: 'the order was cancelled: nothing was swapped', detail: { uid: s.uid } } };
  if (st === 'expired' || (st === 'open' && vt && nowS > vt + LIMITS.follow_after_valid_sec)) {
    const refunded = !!o.ethflowData?.refundTxHash;
    const patch = { ...base, state: s.kind === 'eth_flow' ? (refunded ? 'refunded' : 'refund_needed') : 'expired',
      ...(s.kind === 'eth_flow' ? { refund: { ...(s.refund ?? {}), needed: !refunded, ...(refunded ? { tx: o.ethflowData.refundTxHash, state: 'refunded', by: s.refund?.by ?? 'cow' } : {}) } } : {}) };
    return { patch, status: 'failed', error: { code: 'ORDER_EXPIRED', message: s.kind === 'eth_flow' ? (refunded ? 'the order expired; the coins were returned' : 'the order expired unfilled: the coins wait in EthFlow — the human returns them («Return funds»)') : 'the order expired unfilled: nothing was swapped', detail: { uid: s.uid, refund_needed: s.kind === 'eth_flow' && !refunded } } };
  }
  return { patch: base };
}

let tracking = false;
/** Tick (30 s, unlock): E2E swaps open in the order book → filled / expired / cancelled; refunds → refunded. */
export async function trackSwapEvm(now = Date.now()): Promise<number> {
  if (tracking) return 0;
  tracking = true;
  let n = 0;
  try {
    for (const r of await allE2EReqs()) {
      if (!isEvmSwap(r) || !r.swap?.uid) continue;
      const s = r.swap;
      if (s.state === 'refunding' && s.refund?.request_id) {
        const rr = await e2eRequest(s.refund.request_id);
        if (rr?.status === 'confirmed') { await setE2EReq({ request_id: r.request_id, swap: { ...s, state: 'refunded', refund: { ...s.refund, state: 'refunded', tx: rr.tx?.tx_id ?? s.refund.tx } } }); n++; }
        else if (rr && isFinal(rr.status)) { await setE2EReq({ request_id: r.request_id, swap: { ...s, state: 'refund_needed', refund: { ...s.refund, state: 'failed', error: rr.error } } }); n++; }
        continue;
      }
      if (s.state !== 'open' || isFinal(r.status)) continue;
      let o: any | null;
      try { o = await withTimeout((await cowApiFor(r.network)).order(s.uid), 15_000); } catch { continue; }
      const out = followOutcome(s, o, Math.floor(now / 1000));
      if (!out) continue;
      const changed = JSON.stringify({ ...s, ...out.patch }) !== JSON.stringify(s) || out.status;
      if (!changed) continue;
      let patch = { ...s, ...out.patch };
      if (out.status === 'confirmed') {
        const tr0 = await (await cowApiFor(r.network)).trades(s.uid).catch(() => []);
        if (tr0[0]) patch = { ...patch, settlement_tx: tr0[0].txHash };
        await setE2EReq({ request_id: r.request_id, status: 'confirmed', confirmed_at: new Date(now).toISOString().replace(/\.\d{3}Z$/, 'Z'), swap: patch, ...(tr0[0] ? { tx: { network: r.network, tx_id: tr0[0].txHash } } : {}) });
      } else if (out.status === 'failed') {
        await setE2EReq({ request_id: r.request_id, swap: patch });
        await failE2E(r.request_id, out.error!.code, out.error!.message, out.error!.detail);
        if (patch.state === 'refund_needed') notify(`op:${r.request_id}`, PRODUCT_NAME, tr('swe.refundNeeded', { amount: s.amount_in, asset: s.asset_in }));
      } else await setE2EReq({ request_id: r.request_id, swap: patch });
      n++;
    }
  } finally { tracking = false; }
  return n;
}

// ---------- «Return funds»: the refund of an expired EthFlow order (own operation, its own window) ----------
interface RefundPrepared { key: string; parent: string; account_id: string; from: `0x${string}`; n: EvmNet; u: Unsigned; data: any; view: PreparedView; built_at: number }
const refunds = new Map<string, RefundPrepared>();

/** May this request be refunded now (the button on the operation page)? */
export const refundAvailable = (r: any) => isEvmSwap(r) && r?.swap?.kind === 'eth_flow' && r?.swap?.state === 'refund_needed' && !!r?.swap?.eth_flow?.data;

export async function refundPrepare(parentId: string): Promise<PreparedView> {
  await assertOwnAllowed();
  const req = await requestOf(parentId);
  if (!req || !refundAvailable(req)) throw new Error(`REFUND_UNAVAILABLE: ${tr('swe.refundUnavailable')}`);
  const s = req.swap;
  const n = requireNet(String(req.network));
  const { pub } = await requireUnlocked();
  const acc = pub.accounts.find((a) => a.id === req.account?.id && !a.removed_at);
  if (!acc?.addresses.evm) throw new Error('UNKNOWN_ACCOUNT');
  const from = getAddress(acc.addresses.evm);
  const data = normEthFlowData(s.eth_flow.data);
  if (getAddress(data.receiver) !== from) throw new Error('INTENT_MISMATCH: not this account\'s order');
  const r = (await readers()).evm;
  // on chain: still ours and expired (owner = the account, validTo passed); refunded already → INVALIDATED_OWNER
  const onchain = decodeOrders(await r.rpc(n.chain_id, 'eth_call', [{ to: ethFlowContract(), data: ordersData(s.digest) }, 'latest']) as Hex);
  if (onchain.owner.toLowerCase() === INVALIDATED_OWNER) throw new Error(`REFUND_DONE: ${tr('swe.refundDone')}`);
  if (onchain.owner !== from) throw new Error('INTENT_MISMATCH: EthFlow says another owner');
  if (onchain.validTo >= nowSec()) throw new Error(`REFUND_EARLY: ${tr('swe.refundEarly')}`);
  const [f, nonce, native] = await Promise.all([feeQuote(r, n.chain_id), nonceOf(r, n.chain_id, from), nativeOf(r, n.chain_id, from)]);
  const t = await mkTx(r, n, f, from, nonce, ethFlowContract(), 0n, invalidateOrderData(data), 120_000n);
  const d = await decodeTx(unsignedHex(t.u));
  verifyRefundTx(d, n.chain_id, { contract: ethFlowContract(), data });
  const fee = feeOf(t.u);
  const gas = gasCheck(n, fee, native, fee);
  const line = lineOf('refund', t.u, from, n, d, { [ethFlowContract().toLowerCase()]: 'CoW EthFlow' });
  line.method = 'invalidateOrder'; line.args = Object.entries(data).map(([k, v]) => ({ k, v: String(v) })); line.gas_source = t.source;
  let blocked: PreparedView['blocked'] = null;
  if (!gas.ok) blocked = gasBlock(gas);
  else if (gas.above_max) blocked = feeBlock(gas, n.name);
  const key = randomId('rfd');
  const sr: SwapRefundView = { parent_request_id: parentId, network: n.network, network_name: n.name, asset: s.asset_in, amount: String(s.amount_in), uid: s.uid, contract: ethFlowContract(), valid_to: String(s.valid_to), steps: [line], gas };
  const view: PreparedView = { key, kind: 'own', account: { id: acc.id, name: acc.name, evm: from, tron: acc.addresses.tron }, network: n.network, type: 'swap_refund', blocked, warnings: [], built_at: Date.now(), swap_refund: sr };
  view.build_id = buildIdOf(view, [unsignedHex(t.u)]);
  refunds.set(key, { key, parent: parentId, account_id: acc.id, from, n, u: t.u, data: { contract: ethFlowContract(), data }, view, built_at: view.built_at });
  return view;
}

export async function refundSign(key: string, buildId?: string): Promise<{ status: string; view?: PreparedView; request_id?: string }> {
  const p = refunds.get(key);
  if (!p) throw new Error('NOT_FOUND: prepare again');
  let rec = await liveSigned(key);
  if (!rec) {
    if (!buildId || buildId !== p.view.build_id || Date.now() - p.built_at > REBUILD_AFTER_MS) { refunds.delete(key); return { status: 'changed', view: await refundPrepare(p.parent) }; }
    if (p.view.blocked) throw new Error(`${p.view.blocked.code}: ${p.view.blocked.text ?? p.view.blocked.message}`);
    const { account, keys } = await accountKeys(p.account_id);
    if (getAddress(account.addresses.evm!) !== p.from) throw new Error('INTENT_MISMATCH: owner');
    const one = [{ u: p.u }];
    const s = (await signWithNonces((await readers()).evm, p.from, one, keys.evmKey, async (_i, u) => verifyRefundTx(await decodeTx(unsignedHex(u)), p.n.chain_id, p.data)))[0];
    p.u = one[0].u;
    const sr = p.view.swap_refund!;
    const body = { account: p.account_id, network: p.n.network, parent_request_id: p.parent, intent: { parent_request_id: p.parent, asset: sr.asset, amount: sr.amount, uid: sr.uid }, signed: { network: p.n.network, raw: s.raw } };
    rec = { key, kind: 'own', type: 'swap_refund', own_type: 'own.swap_refund', network: p.n.network, at: Date.now(), txids: [s.hash], account_id: p.account_id, body };
  }
  const rr = rec;
  const ack: any = await sendSigned(rr, () => ownSubmit(rr.own_type!, rr.body));
  const rid: string | undefined = ack?.request_id ?? ack?.request?.request_id;
  const parent = await requestOf(p.parent);
  const refund = { ...(parent?.swap?.refund ?? {}), state: 'refunding', by: 'human', tx: rr.txids[0], ...(rid ? { request_id: rid } : {}) };
  if (await isE2EId(p.parent)) await setE2EReq({ request_id: p.parent, swap: { ...(parent?.swap ?? {}), state: 'refunding', refund } });
  else if (parent) await putRequest({ ...parent, swap: { ...(parent.swap ?? {}), state: 'refunding', refund } });
  if (rid) {
    const { pub } = await requireUnlocked();
    const acc = pub.accounts.find((a) => a.id === p.account_id);
    if (!(await isE2EId(rid))) await putRequest({ request_id: rid, own: true, type: 'swap_refund', network: p.n.network, status: ack.request?.status && ack.request.status !== 'pending' ? ack.request.status : 'signed',
      account: { id: p.account_id, name: acc?.name ?? '' }, intent: rr.body.intent, parent_request_id: p.parent, created_at: new Date().toISOString() });
    await markOwnLocal(rid);
  }
  refunds.delete(key);
  return { status: 'submitted', request_id: rid };
}

/** A worker restart lost the build: the window asks again. */
export const refundBuilt = (key: string) => refunds.has(key);
