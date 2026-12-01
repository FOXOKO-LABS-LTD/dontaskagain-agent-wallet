// Network reads. In production every read goes through the Signer relay (white-listed methods, session Bearer);
// nodes and RPC are never contacted directly. A direct TRON node read is a debug option only (off by default).

export interface TronReader {
  call<T = any>(method: string, body: Record<string, unknown>): Promise<T>;
}
export interface EvmReader {
  rpc<T = any>(chainId: number, method: string, params: unknown[]): Promise<T>;
  /** 0.3.27: a JSON-RPC batch (≤ RELAY_BATCH_MAX calls per request); a refusal of the whole request throws */
  batch?(chainId: number, calls: RpcCallIn[]): Promise<RpcOut[]>;
}
/** Quotes of our x402 gateway (free routes), relayed by the Signer. */
export interface X402Reader {
  estimate(body: Record<string, unknown>): Promise<any>;
  quote(params: Record<string, string>): Promise<any>;
}

export class HttpError extends Error {
  /** seconds the server asked to wait (Retry-After header or the JSON body's detail.retry_after) */
  public retryAfter?: number;
  constructor(public status: number, public code: string, message: string, public body?: unknown) { super(message); }
}

async function readBody(r: Response): Promise<any> {
  const t = await r.text();
  try { return JSON.parse(t); } catch { return t; }
}

/**
 * 0.3.30: the public Signer is closed for some countries by the CDN in front of it (Cloudflare «Sorry, you have been
 * blocked», error 1020): a 403 with an HTML page, never our JSON. Our own 403s (WALLET_BLOCKED, INVITE_*) are JSON and
 * never match.
 */
export function isRegionBlock(status: number, body: unknown, headers?: { get(name: string): string | null } | null): boolean {
  if (status !== 403 || (body !== null && typeof body === 'object')) return false;
  const text = typeof body === 'string' ? body : '';
  const ct = headers?.get?.('content-type') ?? '';
  const cf = !!headers?.get?.('cf-ray') || /cloudflare/i.test(headers?.get?.('server') ?? '');
  const page = /error(?:\s|&nbsp;|\s*code:?\s*)*1020\b|you have been blocked/i.test(text);
  return page || (cf && (/text\/html/i.test(ct) || /<html|<!doctype/i.test(text)));
}
export const REGION_BLOCKED = 'REGION_BLOCKED';

/** 0.3.27: what the human may read of a failed answer. A body that is not our JSON (an nginx HTML page, a proxy's
 * text) is never shown: it becomes a code and a short neutral message. */
export function errorOf(status: number, b: any, header?: string | null, headers?: { get(name: string): string | null } | null): HttpError {
  if (isRegionBlock(status, b, headers)) return new HttpError(403, REGION_BLOCKED, `${REGION_BLOCKED}: the public Signer is not available in this region`);
  const json = !!b && typeof b === 'object';
  const code = json && typeof b?.error?.code === 'string' ? b.error.code : status === 429 ? 'RATE_LIMITED' : status >= 500 || !json ? 'NETWORK_UNAVAILABLE' : `HTTP_${status}`;
  const raw = json && typeof b?.error?.message === 'string' ? b.error.message : '';
  const msg = status === 429 ? `RATE_LIMITED: ${raw || 'the server asks to wait'}` : raw ? cleanText(raw) : `${code}: HTTP ${status}`;
  const e = new HttpError(status, code, msg, json ? b : undefined);
  const ra = Number(header ?? NaN), rb = Number(json ? b?.error?.detail?.retry_after : NaN);
  if (Number.isFinite(rb) && rb > 0) e.retryAfter = rb; else if (Number.isFinite(ra) && ra > 0) e.retryAfter = ra;
  return e;
}
/** A message from a server: one line, no markup, at most 200 characters. */
function cleanText(m: string): string {
  return /<[a-z!/][^>]*>/i.test(m) ? 'NETWORK_UNAVAILABLE: unreadable answer' : m.replace(/\s+/g, ' ').trim().slice(0, 200);
}

export async function postJSON(url: string, body: unknown, headers: Record<string, string> = {}, timeoutMs = 20_000): Promise<any> {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) });
  const b = await readBody(r);
  if (!r.ok) throw errorOf(r.status, b, r.headers?.get?.('Retry-After'), r.headers);
  return b;
}

export async function getJSON(url: string, headers: Record<string, string> = {}, timeoutMs = 20_000): Promise<any> {
  const r = await fetch(url, { headers: { Accept: 'application/json', ...headers }, signal: AbortSignal.timeout(timeoutMs) });
  const b = await readBody(r);
  if (!r.ok) throw errorOf(r.status, b, r.headers?.get?.('Retry-After'), r.headers);
  return b;
}

// ---- 0.3.27: one gate for every read through the Signer ----
// A 429 of the Signer (its own limiter, JSON with retry_after) or of the proxy in front of it (nginx: HTML, often no
// Retry-After) pauses ALL relay reads of the client until the time asked (default RELAY_DEFAULT_PAUSE_S, at most
// RELAY_MAX_PAUSE_S): no call is repeated into a limiter that already said «wait». And at most RELAY_MAX_PARALLEL
// requests to the Signer are open at once (the proxy limits connections per client).
export const RELAY_DEFAULT_PAUSE_S = 10;
export const RELAY_MAX_PAUSE_S = 120;
export const RELAY_MAX_PARALLEL = 6;
export const relayGate = {
  until: 0,
  active: 0,
  queue: [] as (() => void)[],
  now: () => Date.now(),
  /** ms left of the pause (0 — open) */
  pausedFor(): number { return Math.max(0, this.until - this.now()); },
  pause(sec?: number): void {
    const s = Math.min(RELAY_MAX_PAUSE_S, Math.max(1, Number.isFinite(sec) && sec! > 0 ? sec! : RELAY_DEFAULT_PAUSE_S));
    this.until = Math.max(this.until, this.now() + s * 1000);
  },
  reset(): void { this.until = 0; this.active = 0; this.queue = []; },
  /** 0.3.30: set by the worker — a read hit the CDN's region block */
  onRegionBlock: (): void => {},
};
function pausedError(): HttpError {
  const sec = Math.ceil(relayGate.pausedFor() / 1000);
  const e = new HttpError(429, 'RATE_LIMITED', `RATE_LIMITED: the Signer asks to wait ${sec} s`, { error: { code: 'RATE_LIMITED', detail: { retry_after: sec, limit: 'client' } } });
  e.retryAfter = sec;
  return e;
}
async function slot(): Promise<void> {
  if (relayGate.active < RELAY_MAX_PARALLEL) { relayGate.active++; return; }
  await new Promise<void>((res) => relayGate.queue.push(res));
}
function release(): void {
  const next = relayGate.queue.shift();
  if (next) next(); else relayGate.active = Math.max(0, relayGate.active - 1);
}
/** One request to the Signer: refused at once while paused, queued over the parallel limit, a 429 pauses everyone. */
export async function viaRelay<T>(f: () => Promise<T>): Promise<T> {
  if (relayGate.pausedFor() > 0) throw pausedError();
  await slot();
  try {
    if (relayGate.pausedFor() > 0) throw pausedError(); // paused while this one waited in the queue
    return await f();
  } catch (e) {
    if (e instanceof HttpError && e.status === 429) relayGate.pause(e.retryAfter);
    if (e instanceof HttpError && e.code === REGION_BLOCKED) relayGate.onRegionBlock();
    throw e;
  } finally { release(); }
}

/** A call of a JSON-RPC batch and its answer (in the order of the calls). */
export interface RpcCallIn { method: string; params: unknown[] }
export type RpcOut = { ok: true; result: any } | { ok: false; error: Error };
export const RELAY_BATCH_MAX = 20;

/** Several calls of one network: the reader's batch when it has one, else one by one (in parallel). */
export async function rpcBatch(r: EvmReader, chainId: number, calls: RpcCallIn[]): Promise<RpcOut[]> {
  if (!calls.length) return [];
  if (r.batch) return r.batch(chainId, calls);
  return Promise.all(calls.map((c) => r.rpc(chainId, c.method, c.params).then((result): RpcOut => ({ ok: true, result }), (error): RpcOut => ({ ok: false, error }))));
}

/** Relay: POST /v1/ext/net/tron/<method>, body = the node's own body. */
export class SignerTronReader implements TronReader {
  constructor(private base: () => string, private session: () => string | undefined) {}
  call(method: string, body: Record<string, unknown>) {
    const s = this.session();
    if (!s) throw new HttpError(401, 'NO_SESSION', 'not signed in to the Signer');
    return viaRelay(() => postJSON(`${this.base()}/v1/ext/net/tron/${method}`, body, { Authorization: `Bearer ${s}` }));
  }
}

/** Debug only: our full node directly (settings → "read TRON from the node"). */
export class DirectTronReader implements TronReader {
  constructor(private node: string) {}
  call(method: string, body: Record<string, unknown>) { return postJSON(`${this.node}/wallet/${method}`, body); }
}

export class SignerEvmReader implements EvmReader {
  private id = 1;
  constructor(private base: () => string, private session: () => string | undefined) {}
  private auth(): Record<string, string> {
    const s = this.session();
    if (!s) throw new HttpError(401, 'NO_SESSION', 'not signed in to the Signer');
    return { Authorization: `Bearer ${s}` };
  }
  async rpc(chainId: number, method: string, params: unknown[]) {
    const h = this.auth();
    const r = await viaRelay(() => postJSON(`${this.base()}/v1/ext/net/evm/${chainId}`, { jsonrpc: '2.0', id: this.id++, method, params }, h));
    if (r?.error) throw new HttpError(502, 'RPC_ERROR', cleanText(String(r.error.message ?? 'rpc error')), r);
    if (!r || typeof r !== 'object') throw new HttpError(502, 'NETWORK_UNAVAILABLE', 'NETWORK_UNAVAILABLE: unreadable answer');
    return r.result;
  }
  /** 0.3.27: a JSON-RPC batch; answers matched by id (an RPC may reorder them), a missing one is an error of its call. */
  async batch(chainId: number, calls: RpcCallIn[]): Promise<RpcOut[]> {
    const h = this.auth();
    const out: RpcOut[] = [];
    for (let i = 0; i < calls.length; i += RELAY_BATCH_MAX) {
      const part = calls.slice(i, i + RELAY_BATCH_MAX).map((c) => ({ jsonrpc: '2.0', id: this.id++, method: c.method, params: c.params }));
      const r = await viaRelay(() => postJSON(`${this.base()}/v1/ext/net/evm/${chainId}`, part, h));
      const list: any[] = Array.isArray(r) ? r : r && typeof r === 'object' && !r.error && part.length === 1 ? [{ ...r, id: part[0].id }] : [];
      if (!Array.isArray(r) && r?.error) throw new HttpError(502, 'RPC_ERROR', cleanText(String(r.error.message ?? 'rpc error')), r);
      const byId = new Map(list.map((x) => [Number(x?.id), x]));
      for (const c of part) {
        const a = byId.get(c.id);
        if (!a) out.push({ ok: false, error: new HttpError(502, 'NETWORK_UNAVAILABLE', 'NETWORK_UNAVAILABLE: no answer in the batch') });
        else if (a.error) out.push({ ok: false, error: new HttpError(502, 'RPC_ERROR', cleanText(String(a.error.message ?? 'rpc error')), a) });
        else out.push({ ok: true, result: a.result });
      }
    }
    return out;
  }
}

export class SignerX402Reader implements X402Reader {
  constructor(private base: () => string, private session: () => string | undefined) {}
  private h() { const s = this.session(); if (!s) throw new HttpError(401, 'NO_SESSION', 'not signed in'); return { Authorization: `Bearer ${s}` }; }
  estimate(body: Record<string, unknown>) { const h = this.h(); return viaRelay(() => postJSON(`${this.base()}/v1/ext/x402/estimate`, body, h)); }
  quote(params: Record<string, string>) { const h = this.h(); return viaRelay(() => getJSON(`${this.base()}/v1/ext/x402/quote?${new URLSearchParams(params)}`, h)); }
}
