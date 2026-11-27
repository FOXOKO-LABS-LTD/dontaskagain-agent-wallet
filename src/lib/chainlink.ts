// 0.3.23: the reference rate read by the extension itself — Chainlink Data Feeds, `latestRoundData()` by `eth_call`
// straight to two independent public RPCs (never through the Signer). The Signer's coins.ceo rate stays the second
// opinion. Rules:
// - the feed proxy and its heartbeat come from the built-in list (networks.json `price_feeds`), 8 decimals;
// - fresh: now − updatedAt ≤ heartbeat + FRESH_SLACK_SEC; answer > 0; answeredInRound ≥ roundId;
// - L2 (Arbitrum, Optimism, Base): the Sequencer Uptime feed says up (answer 0) for more than GRACE_SEC;
// - two RPCs: the same round (or the next one, ±1) — confirmed; a different answer for one round, or rounds further
//   apart → «not confirmed» (the rate is not used); only one RPC answered → used, marked `rpcs: 1`.
import networks from '../config/networks.json';
import type { PriceFeed } from './evm/networks';

export const FEED_DECIMALS = 8;
export const FRESH_SLACK_SEC = 600;
export const SEQUENCER_GRACE_SEC = 3600;
/** The Signer's coins.ceo rate farther than this from Chainlink → a warning in the window. */
export const REF_DIVERGENCE_BPS = 200;
const CACHE_MS = 30_000;
const LATEST_ROUND_DATA = '0xfeaf968c';

export interface Round { roundId: bigint; answer: bigint; startedAt: number; updatedAt: number; answeredInRound: bigint }
export interface FeedPrice {
  ok: true; symbol: string; network: string; feed: string;
  /** decimal string, USD per coin */
  usd: string; answer: bigint; updated_at: number; rpcs: 1 | 2;
}
export interface FeedFail { ok: false; symbol: string; network: string; code: 'NO_FEED' | 'RPC_UNAVAILABLE' | 'STALE' | 'BAD_ANSWER' | 'RPC_MISMATCH' | 'SEQUENCER_DOWN'; message: string }
export type FeedResult = FeedPrice | FeedFail;

export type RpcCall = (url: string, to: string, data: string) => Promise<string>;
/** RPC list of a chain id, in order (the human's own, the built-in one, the official fallbacks). */
export type RpcsOf = (chainId: number) => string[];

interface Net { network: string; chain_id: number; price_feeds?: Record<string, PriceFeed>; sequencer_uptime_feed?: string }
const NETS = (networks.networks as unknown as Net[]).filter((n) => n.chain_id);

export function feedOf(network: string, symbol: string): { net: Net; feed: PriceFeed } | undefined {
  const net = NETS.find((n) => n.network === network);
  const feed = net?.price_feeds?.[symbol];
  return net && feed ? { net, feed } : undefined;
}

/** The 5 words of latestRoundData(). */
export function decodeRound(hex: string): Round {
  const h = String(hex ?? '').replace(/^0x/, '');
  if (!/^[0-9a-fA-F]{320}$/.test(h)) throw new Error('BAD_ANSWER: latestRoundData');
  const w = (i: number) => BigInt('0x' + h.slice(i * 64, i * 64 + 64));
  let answer = w(1);
  if (answer >= 1n << 255n) answer -= 1n << 256n; // int256
  return { roundId: w(0), answer, startedAt: Number(w(2)), updatedAt: Number(w(3)), answeredInRound: w(4) };
}

/** 8-decimal integer → decimal string without trailing zeros. */
export function fmtFeed(v: bigint, decimals = FEED_DECIMALS): string {
  const neg = v < 0n, a = neg ? -v : v, d = 10n ** BigInt(decimals);
  const f = (a % d).toString().padStart(decimals, '0').replace(/0+$/, '');
  return (neg ? '-' : '') + (a / d).toString() + (f ? '.' + f : '');
}

/** Two distinct RPC hosts at most (independence is per host). */
export function twoRpcs(list: string[]): string[] {
  const out: string[] = [], hosts = new Set<string>();
  for (const u of list) {
    let h = '';
    try { h = new URL(u).host; } catch { continue; }
    if (hosts.has(h)) continue;
    hosts.add(h); out.push(u);
    if (out.length === 2) break;
  }
  return out;
}

export const defaultRpcCall: RpcCall = async (url, to, data) => {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to, data }, 'latest'] }), signal: AbortSignal.timeout(8_000) });
  if (!r.ok) throw new Error(`RPC_UNAVAILABLE: HTTP ${r.status}`);
  const b = await r.json();
  if (b?.error || typeof b?.result !== 'string') throw new Error(`RPC_ERROR: ${b?.error?.message ?? 'no result'}`);
  return b.result;
};

export class ChainlinkReader {
  private cache = new Map<string, { at: number; v: FeedResult }>();
  constructor(private rpcsOf: RpcsOf, private call: RpcCall = defaultRpcCall, private now: () => number = () => Date.now()) {}

  /** latestRoundData of one contract from up to two RPCs (null — that RPC did not answer). */
  private async rounds(chainId: number, to: string): Promise<(Round | null)[]> {
    const urls = twoRpcs(this.rpcsOf(chainId));
    return Promise.all(urls.map((u) => this.call(u, to, LATEST_ROUND_DATA).then(decodeRound).catch(() => null)));
  }

  async price(network: string, symbol: string): Promise<FeedResult> {
    const key = `${network}/${symbol}`;
    const c = this.cache.get(key);
    if (c && this.now() - c.at < CACHE_MS) return c.v;
    const v = await this.read(network, symbol);
    this.cache.set(key, { at: this.now(), v });
    return v;
  }

  private async read(network: string, symbol: string): Promise<FeedResult> {
    const f = feedOf(network, symbol);
    const fail = (code: FeedFail['code'], message: string): FeedFail => ({ ok: false, symbol, network, code, message });
    if (!f) return fail('NO_FEED', `no Chainlink feed for ${symbol} on ${network}`);
    const nowS = Math.floor(this.now() / 1000);
    if (f.net.sequencer_uptime_feed) {
      const seq = (await this.rounds(f.net.chain_id, f.net.sequencer_uptime_feed)).filter((x): x is Round => !!x);
      if (!seq.length) return fail('RPC_UNAVAILABLE', 'sequencer uptime feed: no RPC answered');
      if (seq.some((s) => s.answer !== 0n || nowS - s.startedAt <= SEQUENCER_GRACE_SEC)) return fail('SEQUENCER_DOWN', 'the L2 sequencer is down or has just come back');
    }
    const got = await this.rounds(f.net.chain_id, f.feed.address);
    const ok = got.filter((x): x is Round => !!x);
    if (!ok.length) return fail('RPC_UNAVAILABLE', 'no RPC answered');
    if (ok.length === 2) {
      const [a, b] = ok;
      const gap = a.roundId > b.roundId ? a.roundId - b.roundId : b.roundId - a.roundId;
      if (gap > 1n || (gap === 0n && a.answer !== b.answer)) return fail('RPC_MISMATCH', 'the two RPCs disagree on the feed');
    }
    const r = ok.reduce((x, y) => (y.roundId > x.roundId ? y : x));
    if (r.answer <= 0n || r.answeredInRound < r.roundId) return fail('BAD_ANSWER', 'non-positive or carried-over answer');
    if (nowS - r.updatedAt > f.feed.heartbeat_sec + FRESH_SLACK_SEC) return fail('STALE', `updated ${nowS - r.updatedAt} s ago (heartbeat ${f.feed.heartbeat_sec} s)`);
    return { ok: true, symbol, network, feed: f.feed.address, usd: fmtFeed(r.answer), answer: r.answer, updated_at: r.updatedAt, rpcs: ok.length as 1 | 2 };
  }

  /**
   * Rate base/quote (quote per base) from two USD feeds of one network, e.g. TRX/USDT on BNB Chain
   * = (TRX/USD) / (USDT/USD), 9 decimals as a string. Stablecoins by their own feeds, never 1.
   */
  async pair(network: string, base: string, quote: string): Promise<{ ok: true; price: string; as_of: string; rpcs: 1 | 2 } | FeedFail> {
    const [b, q] = await Promise.all([this.price(network, base), this.price(network, quote)]);
    if (!b.ok) return b;
    if (!q.ok) return q;
    const P = 10n ** 9n;
    const price = (b.answer * P) / q.answer;
    return { ok: true, price: fmtFeed(price, 9), as_of: new Date(Math.min(b.updated_at, q.updated_at) * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z'), rpcs: Math.min(b.rpcs, q.rpcs) as 1 | 2 };
  }
}

/** |a − b| / b in basis points (b — Chainlink). */
export function divergenceBps(a: string, b: string): number {
  const x = Number(a), y = Number(b);
  if (!(x > 0) || !(y > 0)) return Number.POSITIVE_INFINITY;
  return Math.round((Math.abs(x - y) / y) * 10_000);
}

/** Where the TRX/USDT reference lives: TRX/USD and USDT/USD on BNB Chain (the TRX feed with the shortest heartbeat). */
export const TRX_REF = { network: 'evm:56', base: 'TRX', quote: 'USDT' } as const;
