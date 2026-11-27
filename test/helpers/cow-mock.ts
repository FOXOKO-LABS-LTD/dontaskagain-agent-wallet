// Package A tests: a CoW order book on loopback (quotes by pair, orders checked like the real one — the uid from the
// EIP-712 digest by viem, the eip712 signature recovered to `from`, appData = keccak of the full JSON) and Chainlink
// feeds answered from a table (USD, 8 decimals). Nothing leaves the process.
import { hashTypedData, keccak256, recoverTypedDataAddress, stringToHex } from 'viem';
import networks from '../../src/config/networks.json';

export const ORDER_TYPES = { Order: [
  { name: 'sellToken', type: 'address' }, { name: 'buyToken', type: 'address' }, { name: 'receiver', type: 'address' },
  { name: 'sellAmount', type: 'uint256' }, { name: 'buyAmount', type: 'uint256' }, { name: 'validTo', type: 'uint32' },
  { name: 'appData', type: 'bytes32' }, { name: 'feeAmount', type: 'uint256' }, { name: 'kind', type: 'string' },
  { name: 'partiallyFillable', type: 'bool' }, { name: 'sellTokenBalance', type: 'string' }, { name: 'buyTokenBalance', type: 'string' }] } as const;
const CHAINS: Record<string, number> = { mainnet: 1, arbitrum_one: 42161, base: 8453, polygon: 137, bnb: 56, avalanche: 43114 };

export interface CowMock {
  quotes: Record<string, { sell: string; fee: string; buy: string }>; quoteFail?: { status: number; body: any };
  posted: any[]; orders: Record<string, any>; calls: { method: string; path: string; body: any; via: string }[]; postFail?: { status: number; body: any };
  handler: (method: string, path: string, body: any, via: 'relay' | 'direct') => { status: number; body: any };
}

export const pairKey = (sell: string, buy: string) => `${sell.toLowerCase()}>${buy.toLowerCase()}`;
const chainOf = (_path: string, via: string, net?: string) => via === 'relay' ? Number(String(net).split(':')[1]) : CHAINS[String(net)];

export function cowMock(): CowMock {
  const m: CowMock = { quotes: {}, posted: [], orders: {}, calls: [], handler: null as any };
  let lastNet = '';
  m.handler = (method, path, body, via) => {
    if (method === 'POST' && path === '/api/v1/quote') {
      m.calls.push({ method, path, body, via });
      if (m.quoteFail) return m.quoteFail;
      const q = m.quotes[pairKey(body.sellToken, body.buyToken)];
      if (!q) return { status: 404, body: { errorType: 'NoLiquidity', description: 'no route found' } };
      if (keccak256(stringToHex(body.appData)) !== body.appDataHash) return { status: 400, body: { errorType: 'AppDataHashMismatch', description: 'x' } };
      return { status: 200, body: { quote: { sellToken: body.sellToken, buyToken: body.buyToken, receiver: body.receiver, sellAmount: q.sell, buyAmount: q.buy, feeAmount: q.fee, validTo: Math.floor(Date.now() / 1000) + body.validFor,
        appData: body.appData, appDataHash: body.appDataHash, kind: 'sell', partiallyFillable: false, sellTokenBalance: 'erc20', buyTokenBalance: 'erc20', signingScheme: body.signingScheme, gasAmount: '150000', gasPrice: '10000000', sellTokenPrice: '1' },
        from: body.from, expiration: new Date(Date.now() + 120_000).toISOString(), id: 4242, verified: true, protocolFeeBps: '0' } };
    }
    return { status: 404, body: { errorType: 'NotFound', description: path } };
  };
  return m;
}

/** The handler with the order endpoints; `chainOfNet` maps the relay network / direct slug to a chain id. */
export function cowHandler(m: CowMock) {
  const base = m.handler;
  return (method: string, path: string, body: any, via: 'relay' | 'direct', net: string) => {
    if (method === 'POST' && path === '/api/v1/orders') {
      m.calls.push({ method, path, body, via });
      if (m.postFail) return m.postFail;
      const chainId = chainOf(path, via, net);
      const o = { sellToken: body.sellToken, buyToken: body.buyToken, receiver: body.receiver, sellAmount: BigInt(body.sellAmount), buyAmount: BigInt(body.buyAmount), validTo: body.validTo, appData: body.appDataHash,
        feeAmount: BigInt(body.feeAmount), kind: body.kind, partiallyFillable: body.partiallyFillable, sellTokenBalance: body.sellTokenBalance, buyTokenBalance: body.buyTokenBalance };
      if (keccak256(stringToHex(body.appData)) !== body.appDataHash) return { status: 400, body: { errorType: 'AppDataHashMismatch', description: 'appData' } };
      const domain = { name: 'Gnosis Protocol', version: 'v2', chainId, verifyingContract: '0x9008D19f58AAbD9eD0D60971565AA8510560ab41' as const };
      const digest = hashTypedData({ domain, types: ORDER_TYPES, primaryType: 'Order', message: o as any });
      const uid = (digest + body.from.slice(2) + Number(body.validTo).toString(16).padStart(8, '0')).toLowerCase();
      m.posted.push({ ...body, uid, chainId, digest, domain, message: o });
      if (m.orders[uid]) return { status: 400, body: { errorType: 'DuplicatedOrder', description: 'order already exists' } };
      m.orders[uid] = { uid, status: 'open', owner: body.from, executedSellAmount: '0', executedBuyAmount: '0', ...body };
      return { status: 201, body: uid };
    }
    const om = path.match(/^\/api\/v1\/orders\/(0x[0-9a-f]{112})$/);
    if (method === 'GET' && om) { m.calls.push({ method, path, body, via }); const o = m.orders[om[1]]; return o ? { status: 200, body: o } : { status: 404, body: { errorType: 'NotFound', description: 'order' } }; }
    const tm = path.match(/^\/api\/v2\/trades\?orderUid=(0x[0-9a-f]{112})$/);
    if (method === 'GET' && tm) { m.calls.push({ method, path, body, via }); return { status: 200, body: m.orders[tm[1]]?.status === 'fulfilled' ? [{ txHash: '0x' + 'ab'.repeat(32), blockNumber: 17, orderUid: tm[1] }] : [] }; }
    return base(method, path, body, via);
  };
}

/** Chainlink: answers by feed address (USD, 8 decimals), the L2 sequencer up for hours. */
export function feedTable(prices: Record<string, Record<string, bigint>>) {
  const byAddr: Record<string, bigint> = {};
  const seq = new Set<string>();
  for (const n of networks.networks as any[]) {
    if (n.sequencer_uptime_feed) seq.add(n.sequencer_uptime_feed.toLowerCase());
    for (const [sym, f] of Object.entries(n.price_feeds ?? {})) { const p = prices[n.network]?.[sym]; if (p !== undefined) byAddr[(f as any).address.toLowerCase()] = p; }
  }
  const w = (v: bigint) => (v < 0n ? (1n << 256n) + v : v).toString(16).padStart(64, '0');
  return async (_url: string, to: string) => {
    const now = BigInt(Math.floor(Date.now() / 1000));
    const a = to.toLowerCase();
    if (seq.has(a)) return '0x' + w(5n) + w(0n) + w(now - 7200n) + w(now - 7200n) + w(5n);
    const p = byAddr[a];
    if (p === undefined) throw new Error('RPC_ERROR: no feed');
    return '0x' + w(9n) + w(p) + w(now - 30n) + w(now - 30n) + w(9n);
  };
}

/** The signature of a posted order recovers to `from` (as the order book checks it). */
export const signerOf = (p: any) => recoverTypedDataAddress({ domain: p.domain, types: ORDER_TYPES, primaryType: 'Order', message: p.message, signature: p.signature });
