// x402_pay: an agent asks the wallet to pay a seller's HTTP 402 (x402 v2, scheme `exact`, EIP-3009, USDC). Pure checks
// of the agent's fields and of the seller's requirements, and the choice of the accepts[] entry. The seller is anybody:
// what the wallet trusts is only its own token list (networks.json: USDC with `eip3009`, its EIP-712 domain) — the
// seller's `extra.name/version` must equal it, `asset` must be that token. Nothing here signs, and nothing here lets a
// payment go without the human's window: these functions only refuse before the window or describe what it shows.
import { getAddress, isAddress } from 'viem';
import networks from '../../config/networks.json';
import { formatUnits, parseUnits } from '../amount';
import { isPrivateHost } from '../urlPolicy';
import { SERVED_EVM } from '../evm/networks';
import { decodePaymentRequired, type PaymentRequired, type PaymentRequirements } from './pay';

/** A refusal before the window: the agent gets `code` (+ detail), the human sees nothing. */
export class X402Error extends Error {
  constructor(public code: string, message: string, public detail?: Record<string, unknown>) { super(`${code}: ${message}`); }
}

export const X402_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;
export const X402_TESTNETS = ['evm:84532'];
/** The agent's per-payment ceiling: default and bounds (USDC). */
export const CAP_DEFAULT = '1', CAP_MIN = '0.01', CAP_MAX = '100';
export const MAX_PR_BYTES = 16_384, MAX_URL = 2048;
export const TIMEOUT_MIN = 30, TIMEOUT_MAX = 600;
export const EXPIRES_DEFAULT = 600, EXPIRES_MIN = 60, EXPIRES_MAX = 3600;

/** One network the wallet pays x402 in: its USDC (with EIP-3009) and the EIP-712 domain from the list. */
export interface SellerNet { network: string; caip2: string; chain_id: number; name: string; asset: `0x${string}`; domain: { name: string; version: string }; testnet: boolean }

const ALL = (networks.networks as any[]);
/** Every network of the list with a USDC that has `eip3009` (served EVM networks + the testnets). */
export function allSellerNets(): SellerNet[] {
  const out: SellerNet[] = [];
  for (const n of ALL) {
    if (!/^evm:\d+$/.test(n.network)) continue;
    const served = (SERVED_EVM as readonly string[]).includes(n.network), test = X402_TESTNETS.includes(n.network);
    if (!served && !test) continue;
    const t = (n.tokens ?? []).find((x: any) => x.symbol === 'USDC' && x.eip3009);
    if (!t) continue;
    out.push({ network: n.network, caip2: `eip155:${n.chain_id}`, chain_id: n.chain_id, name: n.name, asset: getAddress(t.address), domain: { name: t.eip3009.name, version: t.eip3009.version }, testnet: test });
  }
  return out;
}
/** Where the wallet pays now: mainnets in networks_trusted; testnets only with the «x402 test networks» switch. */
export function sellerNets(o: { trusted: string[]; testnets: boolean }): SellerNet[] {
  return allSellerNets().filter((n) => (n.testnet ? o.testnets : o.trusted.includes(n.network)));
}

const origin = (u: URL) => `${u.protocol}//${u.host}`;

/** The agent's URL: https (http only to this machine / a private network), no credentials, ≤ 2048, no fragment. */
export function checkUrl(raw: unknown): URL {
  if (typeof raw !== 'string' || !raw.trim() || raw.length > MAX_URL) throw new X402Error('BAD_REQUEST', `url is required (≤ ${MAX_URL} characters)`, { field: 'url' });
  let u: URL;
  try { u = new URL(raw.trim()); } catch { throw new X402Error('BAD_REQUEST', 'url is not a URL', { field: 'url' }); }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new X402Error('BAD_REQUEST', 'url must be https', { field: 'url' });
  if (u.protocol === 'http:' && !isPrivateHost(u.hostname)) throw new X402Error('BAD_REQUEST', 'url must be https (plain http only to localhost or a private network)', { field: 'url' });
  if (u.username || u.password) throw new X402Error('BAD_REQUEST', 'url must not carry user:password', { field: 'url' });
  u.hash = '';
  return u;
}

export interface SellerFields {
  url: string; origin: string; method: string; max_amount: string; max_raw: bigint;
  network?: string; accept_index?: number; payment_required: unknown;
}

/** The agent's fields of an x402_pay (flat or in `intent`): BAD_REQUEST on any of them. */
export function checkFields(f: Record<string, any>): SellerFields {
  const u = checkUrl(f.url);
  const method = String(f.method ?? 'GET').toUpperCase();
  if (!(X402_METHODS as readonly string[]).includes(method)) throw new X402Error('BAD_REQUEST', `method must be one of ${X402_METHODS.join(', ')}`, { field: 'method' });
  const ma = typeof f.max_amount === 'number' ? String(f.max_amount) : f.max_amount;
  let max_raw: bigint;
  try { if (typeof ma !== 'string' || !/^\d{1,12}(\.\d{1,6})?$/.test(ma)) throw 0; max_raw = parseUnits(ma, 6); if (max_raw <= 0n) throw 0; }
  catch { throw new X402Error('BAD_REQUEST', 'max_amount is a positive USDC decimal string with at most 6 fraction digits, e.g. "0.05"', { field: 'max_amount' }); }
  const pr = f.payment_required;
  if (pr === undefined || pr === null || pr === '') throw new X402Error('BAD_REQUEST', 'payment_required is required: the PAYMENT-REQUIRED header value as it came', { field: 'payment_required' });
  const size = typeof pr === 'string' ? pr.length : JSON.stringify(pr).length;
  if (size > MAX_PR_BYTES) throw new X402Error('BAD_REQUEST', `payment_required is larger than ${MAX_PR_BYTES} bytes`, { field: 'payment_required' });
  if (f.network !== undefined && f.network !== null && f.network !== '' && f.accept_index !== undefined && f.accept_index !== null) throw new X402Error('BAD_REQUEST', 'network and accept_index exclude each other', { field: 'accept_index' });
  let accept_index: number | undefined;
  if (f.accept_index !== undefined && f.accept_index !== null) {
    if (!Number.isInteger(f.accept_index) || f.accept_index < 0 || f.accept_index > 63) throw new X402Error('BAD_REQUEST', 'accept_index is an integer 0…63', { field: 'accept_index' });
    accept_index = f.accept_index;
  }
  const network = f.network ? String(f.network) : undefined;
  if (network !== undefined && !/^evm:\d{1,12}$/.test(network)) throw new X402Error('X402_UNSUPPORTED', `network ${network.slice(0, 40)} has no x402 payment in the wallet (EVM USDC only)`, { reason: `network:${network.slice(0, 40)}`, field: 'network' });
  return { url: u.href, origin: origin(u), method, max_amount: ma, max_raw, network, accept_index, payment_required: pr };
}

/** Decode the 402: X402_BAD_PAYLOAD when it is not one, X402_UNSUPPORTED for another version (v1 is not supported). */
export function decodeSeller(raw: unknown): PaymentRequired {
  let pr: PaymentRequired;
  try { pr = decodePaymentRequired(raw); } catch { throw new X402Error('X402_BAD_PAYLOAD', 'payment_required is not a PaymentRequired (pass the PAYMENT-REQUIRED header value unchanged)', { reason: 'decode' }); }
  if (pr.x402Version !== 2) throw new X402Error('X402_UNSUPPORTED', `x402 version ${String(pr.x402Version).slice(0, 8)} is not supported (only x402 v2)`, { reason: 'version' });
  if (!pr.accepts.length || pr.accepts.length > 64) throw new X402Error('X402_BAD_PAYLOAD', 'accepts[] must have 1…64 entries', { reason: 'accepts' });
  return pr;
}

/** origin(url the agent called) = origin(resource.url of the 402). */
export function checkResource(pr: PaymentRequired, f: SellerFields): { resource_url: string; same_path: boolean } {
  let r: URL;
  try { r = new URL(String(pr.resource?.url ?? '')); } catch { throw new X402Error('X402_RESOURCE_MISMATCH', 'the 402 names no resource.url', { reason: 'resource_url' }); }
  if (origin(r) !== f.origin) throw new X402Error('X402_RESOURCE_MISMATCH', `the 402 is for ${origin(r).slice(0, 120)}, the request went to ${f.origin.slice(0, 120)}`, { reason: 'origin', resource_origin: origin(r).slice(0, 200), url_origin: f.origin.slice(0, 200) });
  const a = new URL(f.url);
  return { resource_url: r.href, same_path: r.pathname === a.pathname };
}

export interface SellerTerms {
  index: number; net: SellerNet; network: string; asset: `0x${string}`; payTo: `0x${string}`; amountMicro: bigint; maxTimeoutSeconds: number;
  domain: { name: string; version: string }; requirement: PaymentRequirements; flow: 'authorization' | 'upfront';
}
export interface Rejected { index: number; network: string; reason: string; code: 'X402_UNSUPPORTED' | 'X402_UNSAFE' | 'X402_BAD_PAYLOAD' }

const ZERO = '0x0000000000000000000000000000000000000000';
const U256 = (1n << 256n) - 1n;

/** Every accepts[] entry the wallet may pay (checks 6–8), and why the others are not. */
export function sellerCandidates(pr: PaymentRequired, f: SellerFields, nets: SellerNet[], accountEvm: string | undefined, all: SellerNet[] = allSellerNets()): { ok: SellerTerms[]; rejected: Rejected[] } {
  const ok: SellerTerms[] = [], rejected: Rejected[] = [];
  pr.accepts.forEach((a, index) => {
    const network = String(a?.network ?? '').slice(0, 60);
    const no = (code: Rejected['code'], reason: string) => rejected.push({ index, network, reason, code });
    if (!a || typeof a !== 'object') return no('X402_BAD_PAYLOAD', 'entry');
    if (a.scheme !== 'exact') return no('X402_UNSUPPORTED', `scheme:${String(a.scheme).slice(0, 30)}`);
    const ex: any = a.extra && typeof a.extra === 'object' ? a.extra : {};
    if (ex.assetTransferMethod !== undefined && ex.assetTransferMethod !== 'eip3009') return no('X402_UNSUPPORTED', `method:${String(ex.assetTransferMethod).slice(0, 30)}`);
    const flow = ex.paymentFlow === undefined ? 'authorization' : ex.paymentFlow;
    if (flow !== 'authorization' && flow !== 'upfront') return no('X402_UNSUPPORTED', `flow:${String(flow).slice(0, 30)}`);
    const m = /^eip155:(\d{1,12})$/.exec(network);
    if (!m) return no('X402_UNSUPPORTED', `network:${network}`);
    const known = all.find((n) => n.chain_id === Number(m[1]));
    const net = nets.find((n) => n.chain_id === Number(m[1]));
    if (!net) return no('X402_UNSUPPORTED', known?.testnet ? 'network:testnet_off' : known ? 'network:not_trusted' : `network:${network}`);
    if (f.network && f.network !== net.network) return no('X402_UNSUPPORTED', 'network:not_asked');
    if (f.accept_index !== undefined && f.accept_index !== index) return no('X402_UNSUPPORTED', 'accept_index:not_asked');
    if (typeof a.asset !== 'string' || a.asset.toLowerCase() !== net.asset.toLowerCase()) return no('X402_UNSUPPORTED', 'asset');
    if (ex.name !== net.domain.name || ex.version !== net.domain.version) return no('X402_UNSAFE', 'eip712_domain');
    if (!/^\d{1,78}$/.test(String(a.amount)) || BigInt(String(a.amount)) <= 0n || BigInt(String(a.amount)) > U256) return no('X402_BAD_PAYLOAD', 'amount');
    const p = String(a.payTo ?? '');
    if (!isAddress(p, { strict: false })) return no('X402_BAD_PAYLOAD', 'payTo');
    if (/[a-f]/.test(p.slice(2)) && /[A-F]/.test(p.slice(2)) && !isAddress(p, { strict: true })) return no('X402_BAD_PAYLOAD', 'payTo:checksum');
    const payTo = getAddress(p);
    if (payTo === ZERO || payTo.toLowerCase() === net.asset.toLowerCase()) return no('X402_BAD_PAYLOAD', 'payTo');
    if (accountEvm && payTo.toLowerCase() === accountEvm.toLowerCase()) return no('X402_BAD_PAYLOAD', 'payTo:self');
    const t = Number(a.maxTimeoutSeconds);
    if (!Number.isInteger(t) || t < TIMEOUT_MIN || t > TIMEOUT_MAX) return no('X402_BAD_PAYLOAD', 'maxTimeoutSeconds');
    ok.push({ index, net, network: net.network, asset: net.asset, payTo, amountMicro: BigInt(String(a.amount)), maxTimeoutSeconds: t, domain: net.domain, requirement: a, flow });
  });
  return { ok, rejected };
}

/** The agent's ceiling as raw USDC (a bad or missing value → the default). */
export function capRaw(cap: string | undefined): bigint {
  try { const v = parseUnits(String(cap ?? CAP_DEFAULT), 6); if (v >= parseUnits(CAP_MIN, 6) && v <= parseUnits(CAP_MAX, 6)) return v; } catch { /* default */ }
  return parseUnits(CAP_DEFAULT, 6);
}
/** A ceiling the human types: 0.01…100 USDC, at most 6 decimals; normalized («1.50» → «1.5»). */
export function checkCap(v: unknown): string {
  const s = String(v ?? '').trim();
  let raw: bigint;
  try { if (!/^\d{1,3}(\.\d{1,6})?$/.test(s)) throw 0; raw = parseUnits(s, 6); } catch { throw new Error('BAD_CAP'); }
  if (raw < parseUnits(CAP_MIN, 6) || raw > parseUnits(CAP_MAX, 6)) throw new Error('BAD_CAP');
  return formatUnits(raw, 6);
}

const fix6 = (raw: bigint) => { const s = raw.toString().padStart(7, '0'); return `${s.slice(0, -6)}.${s.slice(-6)}`; };
export const usdc6 = fix6;

export const overCapText = (amount: string, cap: string) =>
  `This payment is ${amount} USDC; my per-payment ceiling for x402 payments in the wallet is ${cap} USDC. If you want me to pay it, raise the x402 payment ceiling for me in the extension (Agents → this agent → x402 payment ceiling), then tell me.`;

/**
 * Checks 2–10 and the choice (11 — one pending payment per agent — and 12 — the balance — are the caller's, they need the
 * store and the network): the first candidate within max_amount and the ceiling. `balances` (raw USDC per network,
 * null = unknown) picks the first candidate the account can pay; none known enough → X402_INSUFFICIENT_FUNDS.
 */
export function pickSellerTerms(pr: PaymentRequired, f: SellerFields, o: { nets: SellerNet[]; accountEvm?: string; cap?: string; balances?: Record<string, bigint | null>; all?: SellerNet[] }):
  { terms: SellerTerms; candidates: SellerTerms[]; rejected: Rejected[]; resource: { resource_url: string; same_path: boolean }; balance: bigint | null } {
  const resource = checkResource(pr, f);
  const { ok, rejected } = sellerCandidates(pr, f, o.nets, o.accountEvm, o.all);
  const offered = rejected.map((r) => ({ index: r.index, network: r.network, reason: r.reason }));
  if (!ok.length) {
    const code = rejected.some((r) => r.code === 'X402_BAD_PAYLOAD') ? 'X402_BAD_PAYLOAD' : rejected.some((r) => r.code === 'X402_UNSAFE') ? 'X402_UNSAFE' : 'X402_UNSUPPORTED';
    const first = rejected.find((r) => r.code === code);
    const msg = code === 'X402_UNSAFE' ? 'the seller\'s EIP-712 domain differs from the real USDC token — do not pay'
      : code === 'X402_BAD_PAYLOAD' ? `the seller's requirements are malformed (${first?.reason ?? '?'})`
        : `nothing the wallet can pay: x402 v2 exact USDC (EIP-3009) on ${o.nets.map((n) => n.network).join(', ') || 'no network'} only`;
    throw new X402Error(code, msg, { reason: first?.reason ?? 'no_candidates', offered });
  }
  const inMax = ok.filter((t) => t.amountMicro <= f.max_raw);
  if (!inMax.length) {
    const min = ok.reduce((m, t) => (t.amountMicro < m ? t.amountMicro : m), ok[0].amountMicro);
    throw new X402Error('X402_ABOVE_MAX', `the price ${fix6(min)} USDC is above your max_amount ${f.max_amount}`, { amount: fix6(min), max_amount: f.max_amount });
  }
  const cap = capRaw(o.cap);
  const inCap = inMax.filter((t) => t.amountMicro <= cap);
  if (!inCap.length) {
    const min = inMax.reduce((m, t) => (t.amountMicro < m ? t.amountMicro : m), inMax[0].amountMicro);
    const a = fix6(min), c = formatUnits(cap, 6);
    throw new X402Error('X402_OVER_CAP', `the payment ${a} USDC is above your per-payment ceiling ${c} USDC set by the human`, { amount: a, cap: c, asset: 'USDC', tell_human: overCapText(a, c) });
  }
  let pick: SellerTerms | undefined, bal: bigint | null = null;
  if (o.balances) {
    pick = inCap.find((t) => { const b = o.balances![t.network]; return typeof b === 'bigint' && b >= t.amountMicro; });
    if (pick) bal = o.balances[pick.network] as bigint;
    else {
      pick = inCap.find((t) => o.balances![t.network] === null || o.balances![t.network] === undefined);
      if (!pick) {
        const balances = Object.fromEntries(inCap.map((t) => [t.network, o.balances![t.network] === null || o.balances![t.network] === undefined ? null : formatUnits(o.balances![t.network] as bigint, 6)]));
        throw new X402Error('X402_INSUFFICIENT_FUNDS', `not enough USDC: need ${fix6(inCap[0].amountMicro)} on ${inCap.map((t) => t.network).join(' or ')}`, { need: fix6(inCap[0].amountMicro), balances });
      }
    }
  } else pick = inCap[0];
  return { terms: pick, candidates: inCap, rejected, resource, balance: bal };
}

/** The payment-identifier id for a request (16–128 chars, stable for the request). */
export function paymentIdentifier(requestId: string, sha256b64u: (s: string) => string): string {
  return `pay_${sha256b64u(requestId).slice(0, 32)}`;
}

/** The registrable domain to show large (a short list of two-level public suffixes — enough for display). */
const TWO_LEVEL = new Set(['co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'com.au', 'net.au', 'org.au', 'co.jp', 'co.kr', 'com.br', 'com.cn', 'com.mx', 'co.in', 'co.nz', 'com.tr', 'com.sg', 'com.hk', 'co.za', 'com.ar', 'co.il']);
export function siteOf(host: string): string {
  const h = host.replace(/\.$/, '').toLowerCase();
  if (/^\[|^\d+\.\d+\.\d+\.\d+$/.test(h)) return h;
  const p = h.split('.');
  if (p.length <= 2) return h;
  const last2 = p.slice(-2).join('.');
  return TWO_LEVEL.has(last2) ? p.slice(-3).join('.') : last2;
}
/** IDN in the host (shown as punycode with a plate). */
export const isIdn = (host: string) => host.split('.').some((l) => l.startsWith('xn--'));

/** Seller text: plain, ≤ 200 characters, no controls (shown grey as «the seller says»). */
export function sellerText(v: unknown, max = 200): string | undefined {
  if (typeof v !== 'string') return undefined;
  const s = v.replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!s) return undefined;
  return [...s].length > max ? [...s].slice(0, max - 1).join('') + '…' : s;
}

/** sha256 of the raw 402 for the request object the agent sees (the raw value stays in the wallet). */
export const prDigest = (raw: unknown, sha256Hex: (s: string) => string) => 'sha256:' + sha256Hex(typeof raw === 'string' ? raw : JSON.stringify(raw));
