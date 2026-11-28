// x402_pay in the service worker (0.3.24): an agent asks to pay a seller's HTTP 402. Before the window: the checks of
// lib/x402/seller.ts, one pending payment per agent, the balance (refusals go back to the agent, the human sees
// nothing). The window shows to whom (site, the payTo in full), for what (method + URL), how much and for how long;
// the EIP-3009 authorization is built and signed only when the human presses «Sign» — every payment is its own window.
// There is no path that pays a seller without it (the gateway's window-less path, approvePayment, takes only the
// gateway's built-in list under the approval of a signed TRON transfer). The outcome is followed on chain by the nonce.
import { getAddress } from 'viem';
import { sha256 } from '@noble/hashes/sha2.js';
import { formatUnits } from '../lib/amount';
import { bytesToBase64Url, utf8 } from '../lib/bytes';
import { erc20Call, balanceOfData } from '../lib/evm/tx';
import { buildIdOf } from '../lib/buildId';
import { ownEntries, recipientCheck } from '../lib/ownAccounts';
import { bookMatch } from '../lib/similar';
import { sha256Hex } from '../lib/wallet/doc';
import { signExactEip3009, type PaymentRequired } from '../lib/x402/pay';
import { CAP_DEFAULT, X402Error, allSellerNets, checkFields, decodeSeller, isIdn, paymentIdentifier, pickSellerTerms, sellerNets, sellerText, siteOf, usdc6, type SellerFields, type SellerTerms } from '../lib/x402/seller';
import { rememberSeller, sellerSeen } from '../lib/x402/memory';
import { x402Intent } from '../lib/e2e/protocol';
import { isFinal } from '../lib/op';
import type { PreparedView } from '../shared/api';
import { t as tr, tk } from '../i18n';
import { agentCheckOf, decide, liveSigned, markSigned, readers, sameIntent, sendSigned, REBUILD_AFTER_MS, notify, PRODUCT_NAME } from './requests';
import { claimForSign, e2eRequest, isE2EId, setE2EReq, allE2EReqs } from './e2e';
import { getPublic, getSession } from './store';
import { accountKeys, requireUnlocked, updateVault } from './wallet';
import type { SignedRec } from './store';

export const isX402 = (req: any) => req?.type === 'x402_pay';

/** Sign button delays: 1 s; 3 s above 10 USDC or for a recipient new to the site. */
export const DELAY_MS = { normal: 1_000, careful: 3_000 };
export const BIG_RAW = 10_000_000n, WARN_RAW = 1_000_000n;
export const BURST = { count: 5, minutes: 10 };
/** A signed payment not used by valid_before + 120 s is X402_UNUSED_EXPIRED (no money moved). */
export const UNUSED_GRACE_S = 120;
export const AUTHORIZATION_USED_TOPIC = '0x98de503528ee59b575ef0c0a2576a82497bfc029a5685b209e9ec333479b10a5';

/** The raw 402: E2E — kept by the wallet itself (x402_raw); own Signer — the intent it sent. */
const rawOf = (req: any) => req?.x402_raw ?? req?.intent?.payment_required;
/** What the agent itself narrowed (never the wallet's own choice). */
const askOf = (req: any): { network?: string; accept_index?: number } => req?.x402_ask ?? { network: req?.network || undefined, accept_index: req?.intent?.accept_index };

export function fieldsOf(req: any): SellerFields {
  const i = req?.intent ?? {};
  const ask = askOf(req);
  return checkFields({ url: i.url, method: i.method, max_amount: i.max_amount, payment_required: rawOf(req), network: ask.network, accept_index: ask.accept_index });
}

const withTimeout = <T>(p: Promise<T>, ms: number): Promise<T> => Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error('TIMEOUT')), ms))]);

/** USDC of the account per candidate network (null = could not be read). */
async function balancesOf(terms: SellerTerms[], from: string): Promise<Record<string, bigint | null>> {
  const r = (await readers()).evm;
  const out: Record<string, bigint | null> = {};
  await Promise.all([...new Set(terms.map((t) => t.network))].map(async (n) => {
    const t = terms.find((x) => x.network === n)!;
    try { out[n] = await withTimeout(erc20Call(r, t.net.chain_id, t.asset, balanceOfData(from)), 8_000); } catch { out[n] = null; }
  }));
  return out;
}

/** Other pending x402_pay of this agent (one at a time). */
async function pendingOf(agentId: string, except: string): Promise<string | null> {
  for (const r of await allE2EReqs()) if (r.request_id !== except && r.type === 'x402_pay' && r.status === 'pending' && r.e2e?.agent_id === agentId && (!r.expires_at || Date.parse(r.expires_at) > Date.now())) return r.request_id;
  const s = await getSession();
  for (const [id, e] of Object.entries(s.requests ?? {})) {
    if (id === except || e.request.type !== 'x402_pay' || e.request.status !== 'pending' || e.local || e.request.agent?.id !== agentId) continue;
    if (e.request.expires_at && Date.parse(e.request.expires_at) <= Date.now()) continue;
    return id;
  }
  return null;
}

/**
 * E2E, before the request is queued: one pending payment per agent, then the balance picks the accepts[] entry
 * (unknown balance → the first candidate, the window reads it again). A refusal is the agent's error; no window.
 */
export async function x402Admit(req: any, agentId: string): Promise<{ ok: true; request: any } | { ok: false; code: string; message: string; detail?: Record<string, unknown> }> {
  try {
    const other = await pendingOf(agentId, req.request_id);
    if (other) throw new X402Error('X402_PENDING_EXISTS', `another x402 payment of this agent waits for the human: ${other}`, { request_id: other });
    const { vault, pub } = await requireUnlocked();
    const from = req.account?.address ?? pub.accounts.find((a) => a.id === req.account?.id)?.addresses.evm;
    const f = fieldsOf(req);
    const pr = decodeSeller(f.payment_required);
    const nets = sellerNets({ trusted: vault.networks_trusted, testnets: !!pub.settings.x402_testnets });
    const cap = vault.agents[agentId]?.x402_max_per_request ?? CAP_DEFAULT;
    const first = pickSellerTerms(pr, f, { nets, accountEvm: from, cap });
    const balances = from ? await balancesOf(first.candidates, from) : {};
    const pick = pickSellerTerms(pr, f, { nets, accountEvm: from, cap, balances });
    return { ok: true, request: { ...req, network: pick.terms.network, intent: x402Intent(f, pick.terms, pick.resource.resource_url, sha256Hex) } };
  } catch (e) {
    if (e instanceof X402Error) return { ok: false, code: e.code, message: e.message.replace(/^[A-Z0-9_]+: /, ''), detail: e.detail };
    throw e;
  }
}

// ---------- the window ----------
interface Prepared { key: string; account_id: string; from: `0x${string}`; request: any; pr: PaymentRequired; f: SellerFields; terms: SellerTerms; view: PreparedView; built_at: number }
const prepared = new Map<string, Prepared>();

const usdApprox = (raw: bigint) => { const c = (raw + 5_000n) / 10_000n; return `${c / 100n}.${(c % 100n).toString().padStart(2, '0')}`; };

/** Payments of this agent signed today / in the last 10 minutes (the wallet's own records). */
async function agentCounts(agentId: string | undefined, except: string): Promise<{ today: { count: number; total: string }; burst: { n: number; minutes: number } | null }> {
  if (!agentId) return { today: { count: 0, total: '0' }, burst: null };
  const s = await getSession();
  const start = new Date(); start.setHours(0, 0, 0, 0);
  let n = 0, total = 0n, recent = 0;
  const seen = new Set<string>();
  const rows = [...Object.entries(s.requests ?? {}).map(([id, e]) => ({ id, r: e.request, at: e.received_at, signed: e.local?.state === 'signed' })), ...(await allE2EReqs()).map((r) => ({ id: r.request_id, r, at: Number(r.received_at ?? Date.parse(r.created_at ?? '')), signed: false }))];
  for (const x of rows) {
    if (seen.has(x.id) || x.id === except) continue;
    seen.add(x.id);
    if (x.r?.type !== 'x402_pay' || x.r?.agent?.id !== agentId) continue;
    const st = String(x.r.status);
    if (!x.signed && st !== 'signed' && st !== 'confirmed') continue;
    const at = Date.parse(x.r.signed_at ?? '') || x.at;
    if (at >= start.getTime()) { n++; try { total += BigInt(x.r.intent?.amount_raw ?? '0'); } catch { /* not a number */ } }
    if (Date.now() - at <= BURST.minutes * 60_000) recent++;
  }
  return { today: { count: n, total: formatUnits(total, 6) }, burst: recent + 1 >= BURST.count ? { n: recent + 1, minutes: BURST.minutes } : null };
}

function blockOf(e: X402Error): NonNullable<PreparedView['blocked']> {
  const reason = e.code === 'X402_INSUFFICIENT_FUNDS' ? 'insufficient_balance' : e.code === 'X402_OVER_CAP' || e.code === 'X402_ABOVE_MAX' ? 'unsafe' : 'build_failed';
  const msg = e.message.replace(/^[A-Z0-9_]+: /, '');
  return { reason_code: reason, code: e.code, message: msg, text: tk(`x402.blk.${e.code}`, msg, { msg, ...(e.detail as any) }), detail: e.detail };
}

async function build(id: string, req: any, accountId: string): Promise<Prepared> {
  const { pub, vault } = await requireUnlocked();
  const acc = pub.accounts.find((a) => a.id === accountId && !a.removed_at);
  if (!acc?.addresses.evm) throw new Error('UNKNOWN_ACCOUNT');
  const from = getAddress(acc.addresses.evm);
  const ac = await agentCheckOf(id, req, vault, accountId);
  let blocked: PreparedView['blocked'] = ac.blocked;
  const warnings: string[] = [];
  const f = fieldsOf(req);
  const pr = decodeSeller(f.payment_required);
  const nets = sellerNets({ trusted: vault.networks_trusted, testnets: !!pub.settings.x402_testnets });
  const cap = (req.agent?.id && vault.agents[req.agent.id]?.x402_max_per_request) || CAP_DEFAULT;
  // a request that cannot be paid at all throws (prepareX402Request shows it blocked with its code)
  const first = pickSellerTerms(pr, f, { nets, accountEvm: from, cap });
  const balances = await balancesOf(first.candidates, from);
  let pick: ReturnType<typeof pickSellerTerms>;
  try { pick = pickSellerTerms(pr, f, { nets, accountEvm: from, cap, balances }); }
  catch (e) { if (!(e instanceof X402Error)) throw e; pick = first; blocked ??= blockOf(e); }
  if (pick.balance === null && !blocked) warnings.push(tr('x402.balanceUnknown'));
  const t = pick.terms;
  const host = new URL(f.url).hostname;
  const seen = sellerSeen(vault.x402_sellers, f.origin, t.payTo);
  const rc = recipientCheck({ network: t.network, address: t.payTo, own: ownEntries(pub.accounts, vault.secrets, t.network), book: vault.address_book, history: vault.recipients, cfg: vault.global.similar, firstTime: seen.first_time });
  const inBook = bookMatch(t.network, t.payTo, vault.address_book);
  let contract: boolean | null = null;
  try { const code = await withTimeout((await readers()).evm.rpc(t.net.chain_id, 'eth_getCode', [t.payTo, 'latest']) as Promise<string>, 6_000); contract = typeof code === 'string' ? code !== '0x' && code !== '0x0' && code !== '' : null; } catch { contract = null; }
  const counts = await agentCounts(req.agent?.id, id);
  const big = t.amountMicro > BIG_RAW;
  const other = pr.accepts.map((a, i) => ({ a, i })).filter((x) => x.i !== t.index).slice(0, 6).map(({ a, i }) => {
    const ok = pick.candidates.find((c) => c.index === i);
    const rej = pick.rejected.find((r) => r.index === i);
    const net = allSellerNets().find((n) => `eip155:${n.chain_id}` === String(a?.network));
    return { network: net?.network ?? String(a?.network ?? '?').slice(0, 40), name: net?.name, amount: ok ? usdc6(ok.amountMicro) : /^\d{1,30}$/.test(String(a?.amount)) && net ? usdc6(BigInt(String(a.amount))) : undefined, supported: !!ok, reason: rej?.reason };
  });
  const res = pick.resource;
  const x402: NonNullable<PreparedView['x402']> = {
    site: siteOf(host), host, origin: f.origin, scheme: new URL(f.url).protocol === 'https:' ? 'https' : 'http', idn: isIdn(host),
    url: f.url, method: f.method, resource_url: res.resource_url, same_path: res.same_path,
    description: sellerText(pr.resource?.description), service_name: sellerText(pr.resource?.serviceName, 32),
    pay_to: t.payTo, network: t.network, network_name: t.net.name, caip2: t.net.caip2, asset_address: t.asset,
    amount: usdc6(t.amountMicro), amount_raw: t.amountMicro.toString(), usd: usdApprox(t.amountMicro), tone: big ? 'bad' : t.amountMicro > WARN_RAW ? 'warn' : 'normal',
    valid_seconds: t.maxTimeoutSeconds, flow: t.flow, testnet: t.net.testnet,
    balance: pick.balance === null ? null : formatUnits(pick.balance, 6),
    seen, in_book: inBook ? { label: inBook.label } : undefined, own: rc.own ? { name: rc.own.name } : undefined,
    similar: rc.similar.map((s) => ({ label: s.label, address: s.address, source: s.source })), contract,
    today: counts.today, burst: counts.burst, offered_also: other, cap,
    delay_ms: big || seen.first_time ? DELAY_MS.careful : DELAY_MS.normal,
  };
  const view: PreparedView = {
    key: id, kind: 'agent', agent: ac.agent, account: { id: acc.id, name: acc.name, tron: acc.addresses.tron, evm: from },
    network: t.network, type: 'x402_pay', reason: req.reason, expires_at: req.expires_at, created_at: req.created_at,
    blocked, warnings, built_at: Date.now(), x402,
  };
  view.build_id = buildIdOf(view, [JSON.stringify(t.requirement), String(t.index)]);
  const p: Prepared = { key: id, account_id: accountId, from, request: req, pr, f, terms: t, view, built_at: view.built_at };
  prepared.set(id, p);
  return p;
}

export async function prepareX402Request(id: string, req: any, accountId: string): Promise<PreparedView> {
  try { return (await build(id, req, accountId)).view; }
  catch (e) {
    if (!(e instanceof X402Error)) throw e;
    const { pub } = await requireUnlocked();
    const acc = pub.accounts.find((a) => a.id === accountId);
    return { key: id, kind: 'agent', agent: { id: req.agent?.id, name: req.agent?.name, known: false }, account: { id: accountId, name: acc?.name ?? '?', evm: acc?.addresses.evm },
      network: req.network, type: 'x402_pay', reason: req.reason, expires_at: req.expires_at, created_at: req.created_at, blocked: blockOf(e), warnings: [], built_at: Date.now() };
  }
}

/** The result the agent gets (§ the request object `x402`). */
function resultOf(p: Prepared, s: Awaited<ReturnType<typeof signExactEip3009>>, pid: string | undefined): Record<string, unknown> {
  const t = p.terms;
  const size = s.payment_signature.length;
  return {
    x402_version: 2, header_name: 'PAYMENT-SIGNATURE', payment_signature: s.payment_signature, header_size: size,
    network: t.network, caip2: t.net.caip2, asset: 'USDC', asset_address: t.asset, amount: usdc6(t.amountMicro), amount_raw: t.amountMicro.toString(),
    pay_to: t.payTo, payer: s.payer, nonce: s.nonce, valid_after: new Date(s.valid_after * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z'),
    valid_before: new Date(s.valid_before * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z'), url: p.f.url, method: p.f.method, resource_url: p.view.x402!.resource_url,
    accept_index: t.index, payment_flow: t.flow, ...(pid ? { payment_identifier: pid } : {}), settle_tx: null, used_at: null,
    ...(size > 8192 ? { warnings: ['HEADER_LARGE'] } : {}),
  };
}

const b64uSha = (s: string) => bytesToBase64Url(sha256(utf8(s)));

/** «Sign» of an x402_pay: only the build the window shows, never faster than its delay; one payment per window. */
export async function signX402Request(id: string, req: any, buildId: string | undefined, rec?: SignedRec): Promise<{ status: string; view?: PreparedView; resent?: boolean }> {
  let r2 = rec;
  if (!r2) {
    const p = prepared.get(id);
    if (!p || !sameIntent(p.request, req)) return { status: 'changed', view: (await build(id, req, req.account.id)).view };
    if (!buildId || buildId !== p.view.build_id || Date.now() - p.built_at > REBUILD_AFTER_MS) return { status: 'changed', view: (await build(id, req, p.account_id)).view };
    const v = p.view;
    if (v.blocked) throw new Error(`${v.blocked.code}: ${v.blocked.text ?? v.blocked.message}`);
    if (Date.now() - p.built_at < (v.x402?.delay_ms ?? DELAY_MS.normal)) throw new Error(`TOO_FAST: ${tr('x402.tooFast')}`);
    const { account, keys } = await accountKeys(p.account_id);
    if (getAddress(account.addresses.evm!) !== p.from) throw new Error('INTENT_MISMATCH: owner');
    // payment-identifier (declared by the seller): our id for this request, so a repeat of the same payment is idempotent
    let ext = p.pr.extensions;
    let pid: string | undefined;
    const pidExt: any = ext && typeof ext === 'object' ? (ext as any)['payment-identifier'] : undefined;
    if (pidExt && typeof pidExt === 'object') {
      pid = paymentIdentifier(id, b64uSha);
      ext = { ...ext, 'payment-identifier': { ...pidExt, info: { ...(pidExt.info && typeof pidExt.info === 'object' ? pidExt.info : {}), id: pid } } };
    }
    const s = await signExactEip3009(p.pr, { network: p.terms.network, asset: p.terms.asset, payTo: p.terms.payTo, amountMicro: p.terms.amountMicro, maxTimeoutSeconds: p.terms.maxTimeoutSeconds, domain: p.terms.domain, requirement: p.terms.requirement },
      keys.evmKey, Math.floor(Date.now() / 1000), ext);
    if (s.payer !== p.from) throw new Error('INTENT_MISMATCH: payer');
    const pub = await getPublic();
    const e2e = await isE2EId(id);
    const x402 = resultOf(p, s, pid);
    const body = { request_id: id, decision: { by: 'human', rule: null, wallet_doc_version: pub?.doc_version ?? 0 },
      signed: { network: p.terms.network, accept_index: p.terms.index, payment_payload: s.payment_payload, payment_signature: s.payment_signature },
      ...(e2e ? { x402, intent: x402Intent(p.f, p.terms, p.view.x402!.resource_url, sha256Hex), network: p.terms.network } : {}) };
    r2 = { key: id, kind: 'request', type: 'x402_pay', network: p.terms.network, at: Date.now(), until: s.valid_before * 1000, txids: [s.nonce], agent_id: req.agent?.id, to: p.terms.payTo, account_id: p.account_id, view: p.view, body };
    prepared.delete(id);
    // the seller is remembered once signed (warnings next time; it never allows anything)
    await updateVault((vault) => { vault.x402_sellers = rememberSeller(vault.x402_sellers, p.f.origin, p.terms.payTo, `${p.terms.network}:USDC`, p.terms.amountMicro); });
  }
  const rr = r2;
  await claimForSign(id); // the Telegram bot: rejected there first → never sent
  await sendSigned(rr, () => decide('request.sign', rr.body));
  await markSigned(id, req);
  return { status: 'signed', ...(rec ? { resent: true } : {}) };
}

/** E2E executor part: the signature is the result — no transaction to send (the seller's facilitator sends it). */
export async function x402SignedE2E(rid: string, body: any, decision: any): Promise<void> {
  const cur = await e2eRequest(rid);
  await setE2EReq({ request_id: rid, status: 'signed', decision, signed_at: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'), x402: body.x402,
    ...(body.network ? { network: body.network } : {}), ...(body.intent ? { intent: { ...(cur?.intent ?? {}), ...body.intent } } : {}) });
}

// ---------- the outcome by the nonce (E2E: the wallet follows; own Signer: the Signer does) ----------
const AUTH_STATE = '0xe94a0102'; // authorizationState(address,bytes32)
const word = (hex: string) => hex.replace(/^0x/, '').toLowerCase().padStart(64, '0');

/** true / false; null — could not be read. */
export async function authorizationUsed(network: string, asset: string, payer: string, nonce: string): Promise<boolean | null> {
  const n = allSellerNets().find((x) => x.network === network);
  if (!n) return null;
  try {
    const r = (await readers()).evm;
    const out = await withTimeout(r.rpc(n.chain_id, 'eth_call', [{ to: asset, data: AUTH_STATE + word(payer) + word(nonce) }, 'latest']) as Promise<string>, 8_000);
    if (typeof out !== 'string' || !/^0x[0-9a-fA-F]*$/.test(out)) return null;
    return BigInt(out === '0x' ? 0 : out) !== 0n;
  } catch { return null; }
}

/** The settle transaction (AuthorizationUsed log), when the RPC can find it in the last blocks. */
export async function settleTxOf(network: string, asset: string, payer: string, nonce: string): Promise<{ tx: string; block?: number } | null> {
  const n = allSellerNets().find((x) => x.network === network);
  if (!n) return null;
  try {
    const r = (await readers()).evm;
    const head = Number(BigInt(await withTimeout(r.rpc(n.chain_id, 'eth_blockNumber', []) as Promise<string>, 6_000)));
    const logs = await withTimeout(r.rpc(n.chain_id, 'eth_getLogs', [{ fromBlock: '0x' + Math.max(0, head - 9_999).toString(16), toBlock: '0x' + head.toString(16), address: asset,
      topics: [AUTHORIZATION_USED_TOPIC, '0x' + word(payer), '0x' + word(nonce)] }]) as Promise<any[]>, 8_000);
    const l = Array.isArray(logs) ? logs.find((x) => typeof x?.transactionHash === 'string') : undefined;
    return l ? { tx: l.transactionHash, block: l.blockNumber ? Number(BigInt(l.blockNumber)) : undefined } : null;
  } catch { return null; }
}

/** Tick (and unlock): signed E2E payments → confirmed when the nonce is used; past valid_before + 120 s → X402_UNUSED_EXPIRED. */
let tracking = false;
export const X402_TRACK_MS = 60_000;
const trackedAt = new Map<string, number>();
export const resetX402Tracking = () => trackedAt.clear();
export async function trackX402(now = Date.now()): Promise<number> {
  if (tracking) return 0;
  tracking = true;
  let n = 0;
  try {
    for (const r of await allE2EReqs()) {
      if (r.type !== 'x402_pay' || r.status !== 'signed' || !r.x402?.nonce || isFinal(r.status)) continue;
      // 0.3.27: each payment is read at most once per X402_TRACK_MS (the tick is 30 s)
      if (now - (trackedAt.get(r.request_id) ?? 0) < X402_TRACK_MS) continue;
      trackedAt.set(r.request_id, now);
      const x = r.x402;
      const used = await authorizationUsed(x.network, x.asset_address, x.payer, x.nonce);
      if (used === true) {
        const st = await settleTxOf(x.network, x.asset_address, x.payer, x.nonce);
        const at = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
        await setE2EReq({ request_id: r.request_id, status: 'confirmed', confirmed_at: at, x402: { ...x, settle_tx: st?.tx ?? null, used_at: at }, ...(st ? { tx: { network: x.network, tx_id: st.tx, ...(st.block ? { block: st.block } : {}) } } : {}) });
        n++;
      } else if (used === false && now > Date.parse(x.valid_before) + UNUSED_GRACE_S * 1000) {
        await setE2EReq({ request_id: r.request_id, status: 'failed', error: { code: 'X402_UNUSED_EXPIRED', message: 'the payment was not used before it expired: no money was taken' } });
        notify(`op:${r.request_id}`, PRODUCT_NAME, tr('x402.unusedExpired', { site: siteOf(String(r.intent?.origin ?? '').replace(/^https?:\/\//, '').replace(/:\d+$/, '')) }));
        n++;
      }
    }
  } finally { tracking = false; }
  return n;
}

