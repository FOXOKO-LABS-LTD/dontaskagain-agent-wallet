// Live, read-only (AW_LIVE_USDT0=1): the built-in USDT0 list against the chains through public RPC — token() of
// every OFT / Mesh contract of the list, peers between the routes, quoteOFT / quoteSend of 100 USDT for every EVM route
// through our own reader (what arrives, the LayerZero fee under the ceiling), the Mesh liquidity toward TRON.
// One call each; nothing is signed or sent. TRON is read by the Signer's live test against the node it is given.
import { routeOf, USDT0_NETWORKS } from '../src/lib/usdt0/config';
import { readQuote } from '../src/lib/usdt0/quote';
import { chainIdOf } from '../src/lib/evm/networks';
import { parseUnits } from '../src/lib/amount';
import cfg from '../src/config/usdt0.json';

const live = process.env.AW_LIVE_USDT0 === '1';
const RPC: Record<number, string> = { 1: 'https://ethereum-rpc.publicnode.com', 42161: 'https://arbitrum-one-rpc.publicnode.com', 10: 'https://optimism-rpc.publicnode.com', 137: 'https://polygon-bor-rpc.publicnode.com' };
const evm = { rpc: async (c: number, method: string, params: unknown[]) => {
  const r = await fetch(RPC[c], { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  const j = await r.json(); if (j.error) throw new Error(JSON.stringify(j.error)); return j.result;
} } as any;
const ME = '0x000000000000000000000000000000000000dEaD';
const ME_TRON = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t'; // any 20 bytes for quoting a credit to TRON

describe.skipIf(!live)('USDT0 built-in list on chain (read-only)', () => {
  const evmNets = USDT0_NETWORKS.filter((n) => n !== 'tron');
  for (const n of evmNets) {
    it(`${n}: token() of the OFT / Mesh is the listed token`, async () => {
      const c = (cfg.chains as any)[n];
      for (const k of ['oft', 'mesh']) {
        if (!c[k]) continue;
        const t = await evm.rpc(chainIdOf(n), 'eth_call', [{ to: c[k].address, data: '0xfc0c546a' }, 'latest']);
        expect(('0x' + t.slice(-40)).toLowerCase()).toBe(c.token.toLowerCase());
      }
    });
  }
  for (const from of evmNets) for (const to of [...evmNets, 'tron']) {
    if (from === to) continue;
    let r: ReturnType<typeof routeOf> | null = null;
    try { r = routeOf(from, to); } catch { continue; }
    it(`${from} → ${to} (${r.mechanism}): quote 100 USDT under the ceiling`, async () => {
      const q = await readQuote({ evm, tron: null }, r!, 100_000_000n, ME, to === 'tron' ? ME_TRON : ME);
      expect(q.received).toBe(r!.mechanism === 'legacy_mesh' ? 99_970_000n : 100_000_000n);
      const nd = 18;
      expect(q.native_fee).toBeLessThan(parseUnits(r!.src.lz_fee_cap_native, nd));
      if (r!.mechanism === 'legacy_mesh') expect(q.limit_max).toBeGreaterThan(100_000_000n);
      console.info(`${from} → ${to}: receive ${q.received}, fee ${q.native_fee} wei, limit ${q.limit_max}`);
    }, 30_000);
  }
});
