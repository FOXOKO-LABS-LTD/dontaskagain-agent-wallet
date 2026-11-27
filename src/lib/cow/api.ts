// The CoW order book API (no key): quote, post an order, read an order and its trades. One client for both paths —
// straight to https://api.cow.fi/<net> (E2E with direct reads) or through the Signer's relay
// /v1/ext/cow/<network>/api/… (same paths, same answers; the session Bearer). The answers are data only: every number
// the wallet signs is rebuilt and checked by lib/cow/plan.ts and verify.ts.
import { HttpError } from '../net';
import cfg from '../../config/swap_evm.json';

export interface CowBase { url: string; headers?: Record<string, string> }
export const directBase = (network: string, root = cfg.cow.api_base): CowBase => {
  const slug = (cfg.cow.api as Record<string, string>)[network];
  if (!slug) throw new HttpError(422, 'SWAP_NO_ROUTE', `no CoW order book on ${network}`);
  return { url: `${root}/${slug}` };
};
export const relayBase = (signer: string, network: string, session: string): CowBase => ({ url: `${signer}/v1/ext/cow/${network}`, headers: { Authorization: `Bearer ${session}` } });

export interface QuoteIn {
  sellToken: string; buyToken: string; from: string; receiver: string; sellAmountBeforeFee: string; validFor: number;
  appData: string; appDataHash: string; ethFlow: boolean;
}
/** What the wallet keeps of a quote (raw = the answer as it came, for the agent). */
export interface CowQuote {
  id: number | null; sell_amount_raw: string; buy_amount_raw: string; fee_amount_raw: string; protocol_fee_bps: string;
  verified: boolean; expiration: string; gas_amount?: string; gas_price?: string; sell_token_price?: string; fetched_at: string; raw: unknown;
}
export interface ProviderError { errorType: string; description: string; data?: unknown }

type FetchFn = typeof fetch;
const nowIso = () => new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
const isUint = (s: unknown) => typeof s === 'string' && /^\d{1,78}$/.test(s);

async function call(f: FetchFn, base: CowBase, path: string, init: { method: 'GET' | 'POST'; body?: unknown }, timeoutMs = 15_000): Promise<{ status: number; body: any }> {
  let r: Response;
  try {
    r = await f(`${base.url}${path}`, { method: init.method, headers: { Accept: 'application/json', ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(base.headers ?? {}) },
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}), signal: AbortSignal.timeout(timeoutMs) });
  } catch (e) { throw new HttpError(503, 'QUOTE_UNAVAILABLE', `CoW API: ${(e as Error)?.message ?? e}`); }
  const t = await r.text();
  if (t.length > 512 * 1024) throw new HttpError(502, 'QUOTE_UNAVAILABLE', 'CoW API: answer too large');
  let body: any = t;
  try { body = JSON.parse(t); } catch { /* text */ }
  return { status: r.status, body };
}

const providerError = (b: any): ProviderError => ({ errorType: String(b?.errorType ?? b?.error?.code ?? 'Unknown').slice(0, 80), description: String(b?.description ?? b?.error?.message ?? (typeof b === 'string' ? b : '')).slice(0, 300), ...(b?.data !== undefined ? { data: b.data } : {}) });

/** Quote errors → the wallet's codes (detail.provider_error — the order book's own words). */
export function quoteError(status: number, b: any): HttpError {
  const pe = providerError(b);
  const t = pe.errorType;
  let code = 'QUOTE_UNAVAILABLE', http = 503;
  if (t === 'SellAmountDoesNotCoverFee') { code = 'AMOUNT_TOO_SMALL'; http = 422; }
  else if (['NoLiquidity', 'InsufficientLiquidity', 'UnsupportedToken', 'TokenTemporarilySuspended', 'UnsupportedOrderType', 'SameBuyAndSellToken', 'InvalidNativeSellToken'].includes(t) || status === 404) { code = 'SWAP_NO_ROUTE'; http = 422; }
  return new HttpError(http, code, `CoW: ${t}${pe.description ? ` — ${pe.description}` : ''}`, { provider_error: pe });
}

export class CowApi {
  constructor(private base: CowBase, private f: FetchFn = (...a) => fetch(...a)) {}

  async quote(q: QuoteIn): Promise<CowQuote> {
    const body = {
      sellToken: q.sellToken, buyToken: q.buyToken, from: q.from, receiver: q.receiver, kind: 'sell', sellAmountBeforeFee: q.sellAmountBeforeFee, validFor: q.validFor,
      appData: q.appData, appDataHash: q.appDataHash, priceQuality: 'verified', signingScheme: q.ethFlow ? 'eip1271' : 'eip712', ...(q.ethFlow ? { onchainOrder: true } : {}),
    };
    const r = await call(this.f, this.base, '/api/v1/quote', { method: 'POST', body }, 20_000);
    if (r.status !== 200) throw quoteError(r.status, r.body);
    const b = r.body, o = b?.quote;
    if (!o || !isUint(o.sellAmount) || !isUint(o.buyAmount) || !isUint(o.feeAmount) || o.kind !== 'sell') throw new HttpError(502, 'QUOTE_UNAVAILABLE', 'CoW: malformed quote');
    return {
      id: Number.isSafeInteger(b.id) ? b.id : null, sell_amount_raw: o.sellAmount, buy_amount_raw: o.buyAmount, fee_amount_raw: o.feeAmount,
      protocol_fee_bps: typeof b.protocolFeeBps === 'string' && /^\d{1,4}(\.\d+)?$/.test(b.protocolFeeBps) ? b.protocolFeeBps : '0', verified: b.verified === true,
      expiration: String(b.expiration ?? ''), gas_amount: o.gasAmount, gas_price: o.gasPrice, sell_token_price: o.sellTokenPrice, fetched_at: nowIso(), raw: b,
    };
  }

  /** POST /api/v1/orders → uid; a refusal → ORDER_REJECTED with the order book's words. */
  async postOrder(body: Record<string, unknown>): Promise<string> {
    const r = await call(this.f, this.base, '/api/v1/orders', { method: 'POST', body }, 20_000);
    if (r.status === 201 || r.status === 200) {
      if (typeof r.body !== 'string' || !/^0x[0-9a-fA-F]{112}$/.test(r.body)) throw new HttpError(502, 'ORDER_REJECTED', 'CoW: malformed order uid');
      return r.body.toLowerCase();
    }
    const pe = providerError(r.body);
    if (pe.errorType === 'DuplicatedOrder') return ''; // already there (a retry): the caller keeps its own uid
    throw new HttpError(r.status >= 500 ? 503 : 422, r.status >= 500 ? 'QUOTE_UNAVAILABLE' : 'ORDER_REJECTED', `CoW: ${pe.errorType}${pe.description ? ` — ${pe.description}` : ''}`, { provider_error: pe });
  }

  /** GET /api/v1/orders/{uid}; null — not (yet) known to the order book. */
  async order(uid: string): Promise<any | null> {
    if (!/^0x[0-9a-fA-F]{112}$/.test(uid)) throw new Error('BAD_UID');
    const r = await call(this.f, this.base, `/api/v1/orders/${uid}`, { method: 'GET' });
    if (r.status === 404) return null;
    if (r.status !== 200 || typeof r.body !== 'object') throw new HttpError(503, 'QUOTE_UNAVAILABLE', `CoW: HTTP ${r.status}`);
    return r.body;
  }

  /** GET /api/v2/trades?orderUid= — the settlement transactions of an order. */
  async trades(uid: string): Promise<{ txHash: string; blockNumber?: number; buyAmount?: string; sellAmount?: string }[]> {
    const r = await call(this.f, this.base, `/api/v2/trades?orderUid=${uid}`, { method: 'GET' });
    if (r.status !== 200 || !Array.isArray(r.body)) return [];
    return r.body.filter((x: any) => typeof x?.txHash === 'string' && /^0x[0-9a-fA-F]{64}$/.test(x.txHash)).slice(0, 10);
  }
}
