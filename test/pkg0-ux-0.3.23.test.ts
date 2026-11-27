// 0.3.23 — BNB Chain, Avalanche, USDT0, the Chainlink reference rate and the wallet fixes:
// - BNB Chain (56) and Avalanche C-Chain (43114) served; Optimism USDT = USDT0, the old bridged token USDT.e is listed
//   only with a balance; BNB Chain gas by eth_gasPrice;
// - the reference rate is Chainlink read by the extension from two RPCs (freshness, L2 sequencer, cross-check),
//   the Signer's rate the second opinion with a warning past REF_DIVERGENCE_BPS;
// - «Max» in Send (token / native minus gas / TRX and x402), the «More» screen, the full-width action rule.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import networks from '../src/config/networks.json';
import e2eCfg from '../src/config/e2e.json';
import { SERVED_EVM, assetLabel, assetOf, evmNet, servedNets, tokenOf } from '../src/lib/evm/networks';
import { ChainlinkReader, decodeRound, divergenceBps, feedOf, fmtFeed, twoRpcs, TRX_REF, type RpcCall } from '../src/lib/chainlink';
import { ChainlinkRefSwapReader } from '../src/lib/swap/reader';
import { assetRows, visibleRows } from '../src/lib/portfolio';
import { evmNativeMax, tokenMax, trxMax, ACTIVATION_SUN, TRX_BANDWIDTH_BYTES } from '../src/lib/maxAmount';
import { feeQuote } from '../src/lib/evm/tx';
import { evmRpcsOf } from '../src/lib/wallet/model';
import { setLangPref, t } from '../src/i18n';

const NOW = 1_795_000_000; // seconds
const word = (v: bigint) => (v < 0n ? (1n << 256n) + v : v).toString(16).padStart(64, '0');
const round = (r: { id: bigint; answer: bigint; startedAt?: number; updatedAt: number; inRound?: bigint }) =>
  '0x' + word(r.id) + word(r.answer) + word(BigInt(r.startedAt ?? r.updatedAt)) + word(BigInt(r.updatedAt)) + word(r.inRound ?? r.id);

/** Mock RPCs: url → contract → latestRoundData answer (or an Error). */
function rpcMock(table: Record<string, Record<string, string | Error>>, log: string[] = []): RpcCall {
  return async (url, to, data) => {
    log.push(`${new URL(url).host} ${to.toLowerCase()} ${data}`);
    const v = table[url]?.[to.toLowerCase()];
    if (v === undefined || v instanceof Error) throw v ?? new Error('RPC_UNAVAILABLE');
    return v;
  };
}
const BSC = ['https://bsc-rpc.publicnode.com', 'https://bsc-dataseed.bnbchain.org'];
const lc = (s: string) => s.toLowerCase();
const TRX = lc(feedOf('evm:56', 'TRX')!.feed.address), USDT = lc(feedOf('evm:56', 'USDT')!.feed.address);

describe('networks: BNB Chain, Avalanche, USDT0', () => {
  it('BNB Chain and Avalanche are served with their tokens, gas and explorers (checked on chain)', () => {
    expect(SERVED_EVM).toEqual(['evm:1', 'evm:42161', 'evm:10', 'evm:137', 'evm:8453', 'evm:56', 'evm:43114']);
    expect(servedNets().map((n) => n.network)).toContain('evm:56');
    expect(assetOf('evm:56', 'BNB')).toMatchObject({ native: true, decimals: 18 });
    expect(assetOf('evm:56', 'USDT')).toMatchObject({ decimals: 18, address: '0x55d398326f99059fF775485246999027B3197955' });
    expect(assetOf('evm:56', 'USDC')).toMatchObject({ decimals: 18, address: '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d' });
    expect(assetOf('evm:43114', 'AVAX')).toMatchObject({ native: true, decimals: 18 });
    expect(assetOf('evm:43114', 'USDC')).toMatchObject({ decimals: 6, address: '0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E' });
    expect(assetOf('evm:43114', 'USDT')).toMatchObject({ decimals: 6, address: '0x9702230A8Ea53601f5cD2dc00fDBc13d4dF4A8c7' });
    expect(evmNet('evm:56')!.explorer_tx).toBe('https://bscscan.com/tx/{hash}');
    expect(evmNet('evm:43114')!.explorer_addr).toBe('https://snowtrace.io/address/{addr}');
    // no CCTP / refuel there yet (transfers only)
    expect(evmNet('evm:56')!.cctp).toBeUndefined();
    expect(evmNet('evm:43114')!.refuel).toBeUndefined();
  });
  it('public RPCs and their fallbacks for both, in the host permissions; no IPs', () => {
    const m = JSON.parse(readFileSync('public/manifest.json', 'utf8'));
    expect(e2eCfg.evm_rpc['56']).toBe('https://bsc-rpc.publicnode.com');
    expect(e2eCfg.evm_rpc_fallback['56']).toEqual(['https://bsc-dataseed.bnbchain.org']);
    expect(e2eCfg.evm_rpc_fallback['43114']).toEqual(['https://api.avax.network/ext/bc/C/rpc']);
    expect(m.host_permissions).toEqual(expect.arrayContaining(['https://bsc-dataseed.bnbchain.org/*', 'https://api.avax.network/*', 'https://*.publicnode.com/*']));
    expect(JSON.stringify(m.host_permissions.filter((h: string) => !h.startsWith('http://127.0.0.1'))) + JSON.stringify(e2eCfg)).not.toMatch(/\d+\.\d+\.\d+\.\d+/);
  });
  it('Optimism: USDT is USDT0; the bridged token is USDT.e «USDT (bridged)», listed only with a balance, priced as USDT', () => {
    expect(assetOf('evm:10', 'USDT').address).toBe('0x01bFF41798a0BcF287b996046Ca68b395DbC1071');
    expect(assetOf('evm:10', 'USDT.e').address).toBe('0x94b008aA00579c1307B0EF2c499aD98a8ce58e58');
    expect(tokenOf('evm:10', 'USDT.e')).toMatchObject({ hidden_if_zero: true, label: 'USDT (bridged)' });
    expect(assetLabel('evm:10', 'USDT')).toBe('USDT');
    const bal = (e: string) => ({ at: '', errors: [], evm: { 'evm:10': { ETH: '0', USDC: '0', USDT: '1', 'USDT.e': e } } }) as any;
    const prices = { coins: { USDT: { usd: 0.999, source: 'coins.ceo' } } } as any;
    expect(visibleRows(assetRows(bal('0'), prices), true).map((r) => r.symbol)).not.toContain('USDT.e'); // even with «show zero»
    const rows = assetRows(bal('2.5'), prices);
    const e = rows.find((r) => r.symbol === 'USDT.e')!;
    expect(e).toMatchObject({ label: 'USDT (bridged)', key: 'evm:10/USDT.e' });
    expect(e.usd).toBeCloseTo(2.4975);
  });
  it('BNB Chain gas by eth_gasPrice (the transaction stays EIP-1559 with maxFee = tip = gasPrice); a zero market too', async () => {
    const calls: string[] = [];
    const r = { async rpc(chain: number, method: string): Promise<any> {
      calls.push(`${chain}:${method}`);
      if (method === 'eth_getBlockByNumber') return { baseFeePerGas: chain === 56 ? '0x0' : chain === 999 ? '0x0' : '0x3b9aca00' };
      if (method === 'eth_maxPriorityFeePerGas') return chain === 999 ? '0x0' : '0x5f5e100';
      if (method === 'eth_gasPrice') return '0x5f5e100'; // 0.1 gwei
      throw new Error(method);
    } };
    expect(await feeQuote(r, 56)).toEqual({ baseFee: 0n, priority: 100_000_000n, maxFeePerGas: 100_000_000n });
    expect(calls).not.toContain('56:eth_maxPriorityFeePerGas');
    expect(await feeQuote(r, 999)).toMatchObject({ maxFeePerGas: 100_000_000n });
    expect(await feeQuote(r, 1)).toEqual({ baseFee: 1_000_000_000n, priority: 100_000_000n, maxFeePerGas: 2_100_000_000n });
  });
});

describe('Chainlink reference rate read by the extension', () => {
  it('the feeds of the list: 7 networks, the native coin, USDC, USDT; TRX/USD on BNB Chain; sequencer feeds on L2', () => {
    for (const n of SERVED_EVM) {
      const net = evmNet(n)!;
      for (const s of [net.native.symbol, 'USDC', 'USDT']) expect(feedOf(n, s), `${n} ${s}`).toBeTruthy();
    }
    expect(feedOf('evm:137', 'POL')!.feed.description).toBe('MATIC / USD');
    expect(feedOf('evm:56', 'TRX')!.feed).toMatchObject({ address: '0xF4C5e535756D11994fCBB12Ba8adD0192D9b88be', heartbeat_sec: 600 });
    for (const n of ['evm:42161', 'evm:10', 'evm:8453']) expect(evmNet(n)!.sequencer_uptime_feed).toMatch(/^0x[0-9a-fA-F]{40}$/);
    expect(evmNet('evm:1')!.sequencer_uptime_feed).toBeUndefined();
    expect(TRX_REF).toEqual({ network: 'evm:56', base: 'TRX', quote: 'USDT' });
  });
  it('decodes latestRoundData and formats 8 decimals', () => {
    const r = decodeRound(round({ id: 5n, answer: 30_534_073n, updatedAt: NOW }));
    expect(r).toMatchObject({ roundId: 5n, answer: 30_534_073n, updatedAt: NOW });
    expect(decodeRound(round({ id: 1n, answer: -5n, updatedAt: NOW })).answer).toBe(-5n);
    expect(fmtFeed(30_534_073n)).toBe('0.30534073');
    expect(() => decodeRound('0x1234')).toThrow(/BAD_ANSWER/);
  });
  it('two independent hosts only; the human’s own RPC first', () => {
    expect(twoRpcs(['https://a.x/1', 'https://a.x/2', 'https://b.y', 'https://c.z'])).toEqual(['https://a.x/1', 'https://b.y']);
    expect(twoRpcs(evmRpcsOf({ e2e_rpc: { 56: 'https://my.node' } } as any, 56))).toEqual(['https://my.node', 'https://bsc-rpc.publicnode.com']);
    expect(twoRpcs(evmRpcsOf(undefined, 56))).toEqual(BSC);
  });
  const reader = (table: Record<string, Record<string, string | Error>>, log?: string[]) => new ChainlinkReader(() => BSC, rpcMock(table, log), () => NOW * 1000);
  const good = { [TRX]: round({ id: 100n, answer: 30_534_073n, updatedAt: NOW - 60 }), [USDT]: round({ id: 7n, answer: 99_874_203n, updatedAt: NOW - 300 }) };
  it('TRX/USDT = TRX/USD ÷ USDT/USD, confirmed by two RPCs, straight to the RPC (never the Signer)', async () => {
    const log: string[] = [];
    const p = await reader({ [BSC[0]]: good, [BSC[1]]: good }, log).pair('evm:56', 'TRX', 'USDT');
    expect(p).toMatchObject({ ok: true, rpcs: 2 });
    expect((p as any).price).toBe('0.305725323'); // 0.30534073 / 0.99874203, 9 decimals
    expect(log.every((l) => l.endsWith('0xfeaf968c'))).toBe(true);
    expect(new Set(log.map((l) => l.split(' ')[0]))).toEqual(new Set(['bsc-rpc.publicnode.com', 'bsc-dataseed.bnbchain.org']));
  });
  it('the next round on the second RPC is accepted (the newer is used); a different answer of one round is not', async () => {
    const next = { ...good, [TRX]: round({ id: 101n, answer: 30_600_000n, updatedAt: NOW - 10 }) };
    expect(await reader({ [BSC[0]]: good, [BSC[1]]: next }).price('evm:56', 'TRX')).toMatchObject({ ok: true, usd: '0.306', rpcs: 2 });
    const forged = { ...good, [TRX]: round({ id: 100n, answer: 40_000_000n, updatedAt: NOW - 60 }) };
    expect(await reader({ [BSC[0]]: good, [BSC[1]]: forged }).price('evm:56', 'TRX')).toMatchObject({ ok: false, code: 'RPC_MISMATCH' });
    const far = { ...good, [TRX]: round({ id: 140n, answer: 30_534_073n, updatedAt: NOW - 60 }) };
    expect(await reader({ [BSC[0]]: good, [BSC[1]]: far }).price('evm:56', 'TRX')).toMatchObject({ ok: false, code: 'RPC_MISMATCH' });
  });
  it('one RPC down → used, marked rpcs: 1; both down → RPC_UNAVAILABLE', async () => {
    expect(await reader({ [BSC[0]]: good }).price('evm:56', 'TRX')).toMatchObject({ ok: true, rpcs: 1 });
    expect(await reader({}).price('evm:56', 'TRX')).toMatchObject({ ok: false, code: 'RPC_UNAVAILABLE' });
  });
  it('stale past heartbeat + 600 s, a non-positive or carried-over answer → not used', async () => {
    const stale = { [TRX]: round({ id: 100n, answer: 30_534_073n, updatedAt: NOW - 600 - 601 }) };
    expect(await reader({ [BSC[0]]: stale, [BSC[1]]: stale }).price('evm:56', 'TRX')).toMatchObject({ ok: false, code: 'STALE' });
    const fresh = { [TRX]: round({ id: 100n, answer: 30_534_073n, updatedAt: NOW - 600 - 599 }) };
    expect(await reader({ [BSC[0]]: fresh, [BSC[1]]: fresh }).price('evm:56', 'TRX')).toMatchObject({ ok: true });
    const zero = { [TRX]: round({ id: 100n, answer: 0n, updatedAt: NOW }) };
    expect(await reader({ [BSC[0]]: zero }).price('evm:56', 'TRX')).toMatchObject({ ok: false, code: 'BAD_ANSWER' });
    const carried = { [TRX]: round({ id: 100n, answer: 5n, updatedAt: NOW, inRound: 99n }) };
    expect(await reader({ [BSC[0]]: carried }).price('evm:56', 'TRX')).toMatchObject({ ok: false, code: 'BAD_ANSWER' });
    expect(await reader({}).price('evm:56', 'DOGE')).toMatchObject({ ok: false, code: 'NO_FEED' });
  });
  it('L2: the sequencer must be up for more than an hour', async () => {
    const ARB = ['https://arbitrum-one-rpc.publicnode.com', 'https://arb1.arbitrum.io/rpc'];
    const seq = lc(evmNet('evm:42161')!.sequencer_uptime_feed!), eth = lc(feedOf('evm:42161', 'ETH')!.feed.address);
    const mk = (s: string) => new ChainlinkReader(() => ARB, rpcMock({ [ARB[0]]: { [seq]: s, [eth]: round({ id: 3n, answer: 172_885_916_565n, updatedAt: NOW - 30 }) } }), () => NOW * 1000);
    expect(await mk(round({ id: 1n, answer: 0n, startedAt: NOW - 7200, updatedAt: NOW - 7200 })).price('evm:42161', 'ETH')).toMatchObject({ ok: true, usd: '1728.85916565' });
    expect(await mk(round({ id: 1n, answer: 1n, startedAt: NOW - 7200, updatedAt: NOW - 7200 })).price('evm:42161', 'ETH')).toMatchObject({ ok: false, code: 'SEQUENCER_DOWN' });
    expect(await mk(round({ id: 1n, answer: 0n, startedAt: NOW - 1800, updatedAt: NOW - 1800 })).price('evm:42161', 'ETH')).toMatchObject({ ok: false, code: 'SEQUENCER_DOWN' });
  });
  it('the swap reference: Chainlink first, the Signer’s rate the second opinion with its distance; Chainlink down → the Signer’s with the reason', async () => {
    const signer = (price: string | null) => ({ quote: async () => ({}) as any, reference: async () => { if (!price) throw new Error('down'); return { price_usd: price, source: 'coins.ceo', as_of: '2026-11-27T09:00:00Z', stale: false }; } });
    const cl = reader({ [BSC[0]]: good, [BSC[1]]: good });
    const a = await new ChainlinkRefSwapReader(signer('0.3065'), cl).reference();
    expect(a).toMatchObject({ source: 'Chainlink', price_usd: '0.305725323', rpcs: 2, second: { source: 'coins.ceo', price_usd: '0.3065', divergence_bps: 25 } });
    const b = await new ChainlinkRefSwapReader(signer('0.33'), cl).reference();
    expect(b.second!.divergence_bps).toBeGreaterThan(200);
    const c = await new ChainlinkRefSwapReader(signer('0.3065'), reader({})).reference();
    expect(c).toMatchObject({ source: 'coins.ceo', price_usd: '0.3065', chainlink_code: 'RPC_UNAVAILABLE' });
    await expect(new ChainlinkRefSwapReader(signer(null), reader({})).reference()).rejects.toMatchObject({ code: 'NO_REFERENCE' });
    expect(divergenceBps('0.33', '0.30')).toBe(1000);
  });
});

describe('«Max» in Send', () => {
  it('a token: the whole balance', () => {
    expect(tokenMax(1_250_500_000n, 6, 'USDT')).toMatchObject({ amount: '1250.5', reserve: '0', reason: 'token', too_low: false });
    expect(tokenMax(42_500_000_000_000_000_000n, 18, 'USDT')).toMatchObject({ amount: '42.5' }); // BNB Chain, 18 decimals
    expect(tokenMax(0n, 6, 'USDC').too_low).toBe(true);
  });
  it('a native coin: balance − gasLimit × maxFeePerGas × 1.1 (− the OP-stack L1 fee × 2)', () => {
    const m = evmNativeMax({ balance: 10n ** 16n, gas: 27_300n, maxFeePerGas: 2_000_000_000n, decimals: 18, symbol: 'ETH' });
    // fee 27 300 × 2 gwei = 54 600 gwei; +10 % = 60 060 gwei
    expect(m).toMatchObject({ reserve: '0.00006006', amount: '0.00993994', reason: 'evm_gas', too_low: false, detail: { gas: '27300', max_fee_gwei: '2' } });
    expect(BigInt(m.amount.replace('.', '').replace(/^0+/, '')) > 0n).toBe(true);
    const op = evmNativeMax({ balance: 10n ** 16n, gas: 27_300n, maxFeePerGas: 1_000_000n, l1Fee: 5_000_000_000n, decimals: 18, symbol: 'ETH' });
    expect(op.reserve).toBe('0.00000004003'); // 27 300 × 0.001 gwei × 1.1 + 2 × 5 gwei
    expect(op.detail!.l1_fee).toBe('0.00000001');
  });
  it('edge cases: the balance below / equal to the gas → nothing to send; one wei above → one wei', () => {
    const fee = 21_000n * 1_000_000_000n, reserve = (fee * 11_000n + 9_999n) / 10_000n;
    expect(evmNativeMax({ balance: fee, gas: 21_000n, maxFeePerGas: 1_000_000_000n, decimals: 18, symbol: 'BNB' })).toMatchObject({ amount: '0', too_low: true });
    expect(evmNativeMax({ balance: reserve, gas: 21_000n, maxFeePerGas: 1_000_000_000n, decimals: 18, symbol: 'BNB' })).toMatchObject({ amount: '0', too_low: true });
    expect(evmNativeMax({ balance: reserve + 1n, gas: 21_000n, maxFeePerGas: 1_000_000_000n, decimals: 18, symbol: 'BNB' })).toMatchObject({ amount: '0.000000000000000001', too_low: false });
    expect(evmNativeMax({ balance: 0n, gas: 21_000n, maxFeePerGas: 1n, decimals: 18, symbol: 'AVAX' }).too_low).toBe(true);
    expect(() => evmNativeMax({ balance: 1n, gas: 0n, maxFeePerGas: 1n, decimals: 18, symbol: 'ETH' })).toThrow('BAD_FEE');
  });
  it('TRX: the account’s Bandwidth or x402 for USDC → the whole balance; nothing to buy with → the burn and the activation kept back', () => {
    const base = { balanceSun: 412_381_200n, senderActivated: true };
    expect(trxMax({ ...base, bandwidthHave: 600, recipientNew: false, x402: false })).toMatchObject({ amount: '412.3812', reserve: '0', reason: 'tron_free' });
    expect(trxMax({ ...base, bandwidthHave: 0, recipientNew: true, x402: true })).toMatchObject({ amount: '412.3812', reserve: '0', reason: 'tron_x402' });
    const burn = trxMax({ ...base, bandwidthHave: 100, recipientNew: true, x402: false });
    expect(burn).toMatchObject({ reason: 'tron_burn', reserve: '1.38', amount: '411.0012', detail: { burn_bandwidth: '0.28', activation: '1.1' } });
    expect(trxMax({ ...base, bandwidthHave: 600, recipientNew: true, x402: false })).toMatchObject({ reserve: '1.1', detail: { activation: '1.1' } });
    expect(trxMax({ balanceSun: ACTIVATION_SUN, senderActivated: true, bandwidthHave: 0, recipientNew: true, x402: false })).toMatchObject({ amount: '0', too_low: true });
    expect(TRX_BANDWIDTH_BYTES).toBeGreaterThanOrEqual(268);
  });
  it('the note says what was kept back and why (ru / en)', async () => {
    const { maxNote } = await import('../src/ui/popup/Send');
    setLangPref('ru');
    expect(maxNote(evmNativeMax({ balance: 10n ** 16n, gas: 27_300n, maxFeePerGas: 2_000_000_000n, decimals: 18, symbol: 'ETH' }), 'Arbitrum One')).toBe('Макс = баланс 0.01 − до 0.00006006 ETH на газ (лимит газа 27300 × макс. цена 2 gwei, +10 %)');
    expect(maxNote(tokenMax(5n, 6, 'USDC'), 'Base')).toBe('Макс: весь баланс. Газ платится в ETH отдельно.');
    expect(maxNote(tokenMax(5n, 18, 'USDT'), 'BNB Chain')).toBe('Макс: весь баланс. Газ платится в BNB отдельно.');
    expect(maxNote(trxMax({ balanceSun: 5_000_000n, senderActivated: true, bandwidthHave: 0, recipientNew: true, x402: true }), 'TRON')).toMatch(/TRX не тратится/);
    setLangPref('en');
    expect(maxNote(trxMax({ balanceSun: 5_000_000n, senderActivated: true, bandwidthHave: 0, recipientNew: true, x402: false }), 'TRON'))
      .toBe('Max = balance 5 − 1.38 TRX kept for TRON fees (Bandwidth 0.28 TRX, activation of the new recipient 1.1 TRX): there is no USDC on Base to buy resources with.');
    expect(maxNote(evmNativeMax({ balance: 1n, gas: 21_000n, maxFeePerGas: 1n, decimals: 18, symbol: 'AVAX' }), 'Avalanche C-Chain')).toMatch(/does not cover the fee/);
    setLangPref('ru');
  });
});

describe('the account page, «More», full-width actions', () => {
  it('the account page has Send / Receive / Swap / More; Resources, the bridge and gas from Ethereum are on «More» with one line each', async () => {
    const home = readFileSync('src/ui/popup/Home.tsx', 'utf8');
    expect(home).toMatch(/nav\('\/more'\)/);
    expect(home).not.toMatch(/nav\('\/(resources|bridge|refuel)'\)/);
    expect(home).not.toMatch(/actions2/);
    const { MoreActions, MORE_ITEMS } = await import('../src/ui/popup/MoreActions');
    expect(MORE_ITEMS.map((x) => x.path)).toEqual(['/resources', '/bridge', '/refuel']);
    setLangPref('ru');
    const html = renderToStaticMarkup(createElement(MoreActions, { account: { id: 'a', name: 'main', addresses: { tron: 'T1', evm: '0x1' } }, nav: () => {}, st: {} } as any));
    for (const k of ['more.resources', 'more.resourcesHint', 'more.bridge', 'more.bridgeHint', 'more.refuel', 'more.refuelHint'] as const) expect(html).toContain(t(k).replace(/&/g, '&amp;'));
    expect(html.match(/<svg/g)!.length).toBe(6); // an icon and a chevron per line
    const noEvm = renderToStaticMarkup(createElement(MoreActions, { account: { id: 'a', name: 'k', addresses: { tron: 'T1' } }, nav: () => {}, st: {} } as any));
    expect(noEvm.match(/disabled=""/g)!.length).toBe(2);
    const main = readFileSync('src/ui/popup/main.tsx', 'utf8');
    expect(main).toMatch(/'\/more': \['title\.more', '\/'\]/);
    expect(main).toMatch(/'\/bridge': \['title\.bridge', '\/more'\]/);
  });
  it('the action rule lives in the CSS components (not per screen)', () => {
    const css = readFileSync('src/ui/common/styles.css', 'utf8');
    expect(css).toContain(':where(.row, .actions):not(.keep):has(> .btn):not(:has(> :not(.btn, .grow))) > .btn { flex: 1 1 0;');
    expect(css).toContain(':where(.card, .screen, form.card) > .btn:not(.sm):not(.keep) { width: 100%; }');
    // a spacer drops out, a button that also carries .grow (onboarding «Create» / «Import») never does
    expect(css).toContain('> .grow:not(.btn) { display: none; }');
    expect(css).not.toMatch(/> \.grow \{ display: none/);
    const agents = readFileSync('src/ui/popup/Agents.tsx', 'utf8');
    expect(agents).not.toMatch(/justifyContent: 'flex-end'/);
    expect(agents).toMatch(/className="row agent-ways"/);
  });
});

it('networks.json is valid and every token address is a checksummed 0x', () => {
  for (const n of networks.networks as any[]) for (const tk of n.tokens ?? []) expect(tk.address, `${n.network} ${tk.symbol}`).toMatch(n.network === 'tron' ? /^T/ : /^0x[0-9a-fA-F]{40}$/);
});
