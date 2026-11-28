// 0.3.27: the reads budget. Multicall3 encoding / decoding and its fallback; what the E2E relay may see of an aggregate;
// the one relay gate (a 429 pauses every read, an nginx HTML page is never shown, at most RELAY_MAX_PARALLEL requests
// open); JSON-RPC batches; the incremental chain-history ranges. Then the real service worker on the in-memory chrome.*
// + the mock Signer: one aggregate per network for every account, last known values on a 429 (never 0), the shared
// pause, quiet networks, prices that keep the last full set, and the automatic sign-in after the session is lost.
import { encodeFunctionResult, multicall3Abi, type Hex } from 'viem';
import { installFakeChrome } from './helpers/fake-chrome';
import { startMockSigner, type MockState } from './helpers/mock-signer';
import { hdAddresses, seedFromMnemonic } from '../src/lib/wallet/derive';
import { AGGREGATE3, MULTICALL3, balanceCalls, decodeAggregate3, encodeAggregate3, parseAggregate3, readBalances, resetMulticallMemo, MULTICALL_RETRY_MS } from '../src/lib/evm/multicall';
import { evmReadIsSafe, type Known } from '../src/lib/e2e/reads';
import { HttpError, RELAY_MAX_PARALLEL, SignerEvmReader, errorOf, postJSON, relayGate, viaRelay, type EvmReader } from '../src/lib/net';
import { plannedRanges } from '../src/lib/chain/history';
import { LOGS_CHUNK, windowRanges } from '../src/lib/chain/history';

const ABOUT = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const PW = 'correct horse battery';
const seed = seedFromMnemonic(ABOUT);
const A0 = hdAddresses(seed, 0), A1 = hdAddresses(seed, 1);
const USDC = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913';
const STRANGER = '0x1111111111111111111111111111111111111111';
const NGINX_429 = '<html>\r\n<head><title>429 Too Many Requests</title></head>\r\n<body>\r\n<center><h1>429 Too Many Requests</h1></center>\r\n<hr><center>nginx</center>\r\n</body>\r\n</html>\r\n<!-- a padding to disable MSIE and Chrome friendly error page -->';
const word = (v: bigint) => ('0x' + v.toString(16).padStart(64, '0')) as Hex;

describe('Multicall3: encoding and decoding', () => {
  it('sub-calls: owner by owner, native first (getEthBalance on Multicall3), then balanceOf of each token', () => {
    const c = balanceCalls([A0.evm, A1.evm], [{ address: USDC }]);
    expect(c.map((x) => [x.target, x.callData.slice(0, 10)])).toEqual([[MULTICALL3, '0x4d2301cc'], [USDC, '0x70a08231'], [MULTICALL3, '0x4d2301cc'], [USDC, '0x70a08231']]);
    expect(c[3].callData).toBe('0x70a08231' + A1.evm.slice(2).toLowerCase().padStart(64, '0'));
    const data = encodeAggregate3(c);
    expect(data.startsWith(AGGREGATE3)).toBe(true);
    // decoded back: the same targets and data (the E2E check reads exactly this)
    expect(parseAggregate3(data)).toEqual(c.map((x) => ({ target: x.target.toLowerCase(), callData: x.callData.toLowerCase() })));
    expect(parseAggregate3('0x70a08231' + '0'.repeat(64))).toBeNull();
  });
  it('the answer: one uint256 per sub-call, a failed one is null (unknown, never 0); a broken answer throws', () => {
    const ans = encodeFunctionResult({ abi: multicall3Abi, functionName: 'aggregate3', result: [{ success: true, returnData: word(5n) }, { success: false, returnData: '0x' }, { success: true, returnData: word(0n) }] });
    expect(decodeAggregate3(ans, 3)).toEqual([5n, null, 0n]);
    expect(() => decodeAggregate3(ans, 2)).toThrow('MULTICALL_BAD_ANSWER');
    expect(() => decodeAggregate3('0x', 1)).toThrow('MULTICALL_BAD_ANSWER');
  });
  it('readBalances: one eth_call for everyone; Multicall3 refused → single reads in one batch, remembered for a while; a 429 is not Multicall3\'s fault', async () => {
    resetMulticallMemo();
    const native: Record<string, bigint> = { [A0.evm.toLowerCase()]: 7n, [A1.evm.toLowerCase()]: 0n };
    const log: string[] = [];
    let refuse = false, limited = false;
    const r: EvmReader = {
      async rpc(_c: number, method: string, params: any[]): Promise<any> {
        log.push(method);
        if (limited) throw new HttpError(429, 'RATE_LIMITED', 'RATE_LIMITED: wait');
        if (method === 'eth_getBalance') return '0x' + native[String(params[0]).toLowerCase()].toString(16);
        if (method === 'eth_call' && params[0].to === MULTICALL3) {
          if (refuse) throw new HttpError(502, 'RPC_ERROR', 'execution reverted');
          const subs = parseAggregate3(params[0].data)!;
          return encodeFunctionResult({ abi: multicall3Abi, functionName: 'aggregate3', result: subs.map((s) => ({ success: true, returnData: word(s.callData.startsWith('0x4d2301cc') ? native['0x' + s.callData.slice(34)] : 42n) })) });
        }
        if (method === 'eth_call') return word(42n);
        throw new Error('unexpected ' + method);
      },
    };
    const a = await readBalances(r, 8453, [A0.evm.toLowerCase(), A1.evm.toLowerCase()], [{ address: USDC }]);
    expect(a.via).toBe('multicall');
    expect(log).toEqual(['eth_call']);
    expect(a.rows).toEqual([{ native: 7n, tokens: [42n] }, { native: 0n, tokens: [42n] }]);
    refuse = true; log.length = 0;
    const b = await readBalances(r, 8453, [A0.evm.toLowerCase(), A1.evm.toLowerCase()], [{ address: USDC }], 1000);
    expect(b.via).toBe('single');
    expect(b.rows).toEqual(a.rows);
    expect(log).toEqual(['eth_call', 'eth_getBalance', 'eth_call', 'eth_getBalance', 'eth_call']);
    log.length = 0;
    await readBalances(r, 8453, [A0.evm.toLowerCase()], [{ address: USDC }], 2000); // remembered: no aggregate try
    expect(log).toEqual(['eth_getBalance', 'eth_call']);
    log.length = 0; refuse = false;
    expect((await readBalances(r, 8453, [A0.evm.toLowerCase()], [{ address: USDC }], 1000 + MULTICALL_RETRY_MS + 1)).via).toBe('multicall');
    limited = true;
    await expect(readBalances(r, 1, [A0.evm.toLowerCase()], [{ address: USDC }])).rejects.toMatchObject({ status: 429 });
    limited = false; log.length = 0;
    expect((await readBalances(r, 1, [A0.evm.toLowerCase()], [{ address: USDC }])).via).toBe('multicall'); // not remembered as refused
  });
});

describe('E2E: what the relay may see of an aggregate', () => {
  const k: Known = { tron: new Set(), evm: new Set([A0.evm.toLowerCase(), A1.evm.toLowerCase()]), tronContracts: new Set(), evmContracts: new Set([USDC]) };
  const call = (data: string, to: string = MULTICALL3) => evmReadIsSafe('eth_call', [{ to, data }, 'latest'], k);
  it('own addresses at listed tokens and getEthBalance of own addresses only', () => {
    expect(call(encodeAggregate3(balanceCalls([A0.evm, A1.evm], [{ address: USDC }])))).toBe(true);
    expect(call(encodeAggregate3(balanceCalls([STRANGER], [{ address: USDC }])))).toBe(false);
    expect(call(encodeAggregate3(balanceCalls([A0.evm], [{ address: '0x2222222222222222222222222222222222222222' }])))).toBe(false);
    expect(call(encodeAggregate3([{ target: USDC, callData: ('0x4d2301cc' + A0.evm.slice(2).toLowerCase().padStart(64, '0')) as Hex }]))).toBe(false);
    expect(call(encodeAggregate3([{ target: USDC, callData: ('0xa9059cbb' + A0.evm.slice(2).toLowerCase().padStart(64, '0') + '0'.repeat(63) + '1') as Hex }]))).toBe(false); // a transfer with an amount
    expect(call(encodeAggregate3([]))).toBe(false);
  });
});

describe('the relay gate', () => {
  const realFetch = globalThis.fetch;
  afterEach(() => { globalThis.fetch = realFetch; relayGate.reset(); relayGate.now = () => Date.now(); });
  it('an nginx 429 page (HTML, no Retry-After): a plain RATE_LIMITED, the default pause for every read, no markup anywhere', async () => {
    let n = 0;
    globalThis.fetch = (async () => { n++; return new Response(NGINX_429, { status: 429, headers: { 'Content-Type': 'text/html' } }); }) as any;
    let t = 1_000_000;
    relayGate.now = () => t;
    const r = new SignerEvmReader(() => 'http://signer.test', () => 'agws_x');
    const e = await r.rpc(10, 'eth_blockNumber', []).catch((x) => x);
    expect(e).toBeInstanceOf(HttpError);
    expect(e.code).toBe('RATE_LIMITED');
    expect(e.message).not.toMatch(/<|html|nginx/i);
    expect(relayGate.pausedFor()).toBe(10_000);
    // every other read of the client is refused at once, without a request
    await expect(r.rpc(1, 'eth_blockNumber', [])).rejects.toMatchObject({ status: 429 });
    await expect(r.batch(137, [{ method: 'eth_blockNumber', params: [] }])).rejects.toMatchObject({ status: 429 });
    expect(n).toBe(1);
    t += 10_001;
    globalThis.fetch = (async (_u: any, o: any) => { n++; const b = JSON.parse(o.body); return new Response(JSON.stringify({ jsonrpc: '2.0', id: b.id, result: '0x10' }), { status: 200 }); }) as any;
    expect(await r.rpc(1, 'eth_blockNumber', [])).toBe('0x10');
  });
  it('the Signer\'s own 429 (JSON detail.retry_after, Retry-After header) sets the pause it asks; other HTML errors are NETWORK_UNAVAILABLE', async () => {
    let t = 5_000_000;
    relayGate.now = () => t;
    globalThis.fetch = (async () => new Response(JSON.stringify({ error: { code: 'RATE_LIMITED', message: 'too many relay reads', detail: { retry_after: 37, limit: 'relay' } } }), { status: 429, headers: { 'Retry-After': '37' } })) as any;
    await expect(viaRelay(() => postJSON('http://signer.test/x', {}))).rejects.toMatchObject({ code: 'RATE_LIMITED', retryAfter: 37 });
    expect(relayGate.pausedFor()).toBe(37_000);
    relayGate.reset();
    const e = errorOf(502, '<html><body>Bad gateway</body></html>');
    expect(e.code).toBe('NETWORK_UNAVAILABLE');
    expect(e.message).not.toMatch(/</);
    expect(errorOf(400, { error: { code: 'BAD', message: '<b>x</b>' } }).message).not.toMatch(/</);
    expect(errorOf(429, 'x', null).retryAfter).toBeUndefined();
    relayGate.pause(undefined);
    expect(relayGate.pausedFor()).toBe(10_000);
    relayGate.reset(); relayGate.pause(9999);
    expect(relayGate.pausedFor()).toBe(120_000); // at most RELAY_MAX_PAUSE_S
  });
  it(`at most ${RELAY_MAX_PARALLEL} requests to the Signer are open at once`, async () => {
    let open = 0, peak = 0;
    const done: (() => void)[] = [];
    let finished = 0;
    const jobs = Array.from({ length: 20 }, () => viaRelay(async () => { open++; peak = Math.max(peak, open); await new Promise<void>((r) => done.push(r)); open--; return 1; }).then((x) => { finished++; return x; }));
    for (let i = 0; i < 200 && finished < 20; i++) { await new Promise((r) => setTimeout(r, 1)); done.splice(0).forEach((f) => f()); }
    expect(await Promise.all(jobs)).toHaveLength(20);
    expect(peak).toBe(RELAY_MAX_PARALLEL);
    expect(relayGate.active).toBe(0);
  });
  it('a JSON-RPC batch: at most 20 calls per request, answers matched by id (reordered), an error stays with its call', async () => {
    const sizes: number[] = [];
    globalThis.fetch = (async (_u: any, o: any) => {
      const b = JSON.parse(o.body);
      sizes.push(b.length);
      return new Response(JSON.stringify(b.map((c: any) => (c.params[0] === 'bad' ? { jsonrpc: '2.0', id: c.id, error: { message: '<i>nope</i>' } } : { jsonrpc: '2.0', id: c.id, result: c.params[0] })).reverse()), { status: 200 });
    }) as any;
    const r = new SignerEvmReader(() => 'http://signer.test', () => 'agws_x');
    const calls = Array.from({ length: 45 }, (_, i) => ({ method: 'eth_getTransactionReceipt', params: [i === 7 ? 'bad' : `t${i}`] }));
    const out = await r.batch(1, calls);
    expect(sizes).toEqual([20, 20, 5]);
    expect(out[0]).toEqual({ ok: true, result: 't0' });
    expect(out[44]).toEqual({ ok: true, result: 't44' });
    expect(out[7].ok).toBe(false);
    expect((out[7] as any).error.message).not.toMatch(/</);
  });
});

describe('chain history: incremental ranges', () => {
  it('the first read: one chunk; then the new blocks + one older chunk until the window is covered; never more than LOGS_CHUNK apart', () => {
    const head = 1_000_000;
    const a = plannedRanges(head, 'evm:8453');
    expect(a.ranges).toEqual([windowRanges(head, 'evm:8453')[0]]);
    const b = plannedRanges(head + 150, 'evm:8453', a.span);
    expect(b.ranges[0]).toEqual([head + 1, head + 150]);
    expect(b.ranges[1][1]).toBe(a.span.bottom - 1);
    for (const [f, t] of [...a.ranges, ...b.ranges]) expect(t - f).toBeLessThanOrEqual(LOGS_CHUNK);
    let span = b.span, h = head + 150, reads = 0;
    for (; reads < 10; reads++) { h += 150; const p = plannedRanges(h, 'evm:8453', span); span = p.span; if (p.ranges.length === 1) break; }
    expect(reads).toBeLessThan(4); // the window (3 chunks) is covered after a few reads
    expect(plannedRanges(h + 10, 'evm:8453', span).ranges).toEqual([[h + 1, h + 10]]); // covered: only the new blocks
    expect(plannedRanges(h + 10 * LOGS_CHUNK, 'evm:8453', span).ranges).toHaveLength(1); // a long gap: start again
  });
});

// ---------------- the service worker ----------------
const st: MockState = {
  accounts: { [A0.tron]: { exists: true, balanceSun: 50_000_000, energy: 0, freeNet: 600, usdt: 5_000_000n }, [A1.tron]: { exists: true, balanceSun: 1_000_000, energy: 0, freeNet: 600, usdt: 0n } },
  usdcMicro: 0n, coverPrice: '0.48', energyUsed: 64_285, e2eMode: 'required',
  evm: { native: { 8453: 3_000_000_000_000_000n, 10: 0n }, usdc: { 8453: 12_500_000n, 1: 0n } },
  prices: { TRX: { usd: 0.3 }, USDT: { usd: 1 }, USDC: { usd: 1 }, ETH: { usd: 3000 } } as any,
};
const fake = installFakeChrome();
const call = fake.call;
let mock: Awaited<ReturnType<typeof startMockSigner>>;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(f: () => T | undefined | null | false | Promise<T | undefined | null | false>, ms = 8000): Promise<T> {
  const t0 = Date.now();
  for (;;) { const v = await f(); if (v) return v; if (Date.now() - t0 > ms) throw new Error('until: timeout'); await wait(20); }
}
const evmRelay = () => (st.relay ?? []).filter((x) => x.path.startsWith('/v1/ext/net/evm/'));
const tronRelay = () => (st.relay ?? []).filter((x) => x.path.startsWith('/v1/ext/net/tron/'));
let acc0 = '', acc1 = '';
let B: typeof import('../src/background/balances');

beforeAll(async () => { mock = await startMockSigner(st); await import('../src/background/index'); B = await import('../src/background/balances'); });
afterAll(async () => { await call({ cmd: 'disconnect' }).catch(() => {}); await mock.close(); relayGate.reset(); });

describe('balances in the worker (0.3.27)', () => {
  it('setup: public-style Signer (E2E required), every read through it, two accounts', async () => {
    await call({ cmd: 'createWallet', mnemonic: ABOUT, password: PW });
    await call({ cmd: 'settings', patch: { signer_url: mock.url, x402_gateway_url: `${mock.url}/gw/x402/v1`, e2e_reads: 'signer' } });
    await call({ cmd: 'e2eEnable', on: true });
    await call({ cmd: 'connect' });
    await until(async () => (await call({ cmd: 'status' })).e2e?.active);
    await call({ cmd: 'addAccount', name: 'Second' });
    const s = await call({ cmd: 'status' });
    [acc0, acc1] = s.accounts.map((a: any) => a.id);
    expect(acc1).toBeTruthy();
  });

  it('one Multicall3 eth_call per network for BOTH accounts; the second account is served from it (no new EVM read)', async () => {
    st.relay = []; st.multicalls = [];
    const b0 = await call({ cmd: 'balances', id: acc0 });
    expect(b0.errors).toEqual([]);
    expect(b0.evm['evm:8453']).toMatchObject({ ETH: '0.003', USDC: '12.5' });
    expect(b0.tron).toMatchObject({ TRX: '50', USDT: '5' });
    const ev = evmRelay();
    expect(ev).toHaveLength(7); // 7 networks × 1 call
    expect(ev.every((x) => x.body.method === 'eth_call' && x.body.params[0].to === MULTICALL3)).toBe(true);
    expect(st.multicalls!.find((n) => n === 2 * 2)).toBeDefined(); // Base: 2 owners × (ETH + USDC)
    st.relay = [];
    const b1 = await call({ cmd: 'balances', id: acc1 });
    expect(evmRelay()).toHaveLength(0);
    expect(tronRelay().length).toBeGreaterThan(0); // TRON is per account
    expect(b1.evm['evm:8453']).toBeDefined(); // (the mock keeps one balance per network for every address)
    st.relay = [];
    await call({ cmd: 'balances', id: acc0 }); // within the TTL: nothing at all
    expect(st.relay).toHaveLength(0);
  });

  it('a 429 page of nginx: the last known numbers stay with «updated … ago», never 0, never HTML; the whole client pauses', async () => {
    B.BAL_TIMING.force_min_ms = 0; B.BAL_TIMING.retry_after_fail_ms = 0;
    st.evm!.usdc[8453] = 99_000_000n; // the chain changed meanwhile: a fresh read would show 99
    st.anyHook = (p) => (p.startsWith('/v1/ext/net/') ? { status: 429, type: 'text/html', body: NGINX_429 } : undefined);
    st.relay = [];
    const b = await call({ cmd: 'balances', id: acc0, force: true });
    expect(JSON.stringify(b)).not.toMatch(/<|html|nginx|429 Too Many/i);
    expect(b.evm['evm:8453']).toMatchObject({ ETH: '0.003', USDC: '12.5' }); // last known, not 0
    expect(b.tron).toMatchObject({ TRX: '50', USDT: '5' });
    expect(Object.keys(b.stale ?? {}).length).toBeGreaterThanOrEqual(7);
    expect(b.errors).toEqual([]);
    expect(relayGate.pausedFor()).toBeGreaterThan(5_000);
    // during the pause nothing is sent at all (one shared pause, no repeat of each call)
    const sent = (st.relay ?? []).length;
    expect(sent).toBeLessThanOrEqual(8);
    await call({ cmd: 'balances', id: acc1, force: true });
    expect((st.relay ?? []).length).toBe(sent);
    // the pause over, the network answers: fresh numbers, no stale mark
    st.anyHook = undefined; relayGate.reset();
    const c = await call({ cmd: 'balances', id: acc0, force: true });
    expect(c.evm['evm:8453'].USDC).toBe('99');
    expect(c.stale).toBeUndefined();
  });

  it('a network never read that fails shows a plain line, not a zero row', async () => {
    B.resetBalances();
    st.anyHook = (p) => (p === '/v1/ext/net/evm/10' ? { status: 429, type: 'text/html', body: NGINX_429 } : undefined);
    const b = await call({ cmd: 'balances', id: acc0, force: true });
    expect(b.evm['evm:10']).toBeUndefined();
    expect(b.errors.join(' ')).toMatch(/^Optimism: /);
    expect(b.errors.join(' ')).not.toMatch(/</);
    st.anyHook = undefined; relayGate.reset();
  });

  it('a TRON USDT read that fails is not «0 USDT»: the last known stays', async () => {
    B.resetBalances();
    await call({ cmd: 'balances', id: acc0, force: true });
    st.anyHook = (p) => (p === '/v1/ext/net/tron/triggerconstantcontract' ? { status: 502, type: 'text/html', body: '<html>bad gateway</html>' } : undefined);
    const b = await call({ cmd: 'balances', id: acc0, force: true });
    expect(b.tron.USDT).toBe('5');
    expect(b.stale?.tron).toBeTruthy();
    st.anyHook = undefined;
  });

  it('quiet networks (everyone at 0, no activity) are read every 5 min, the others every minute', async () => {
    B.resetBalances();
    st.evm!.native[10] = 0n;
    await call({ cmd: 'balances', id: acc0, force: true });
    const { quietNet } = B;
    expect(quietNet({ a: { ETH: '0', USDC: '0' }, b: { ETH: '0' } }, 'evm:10', new Set())).toBe(true);
    expect(quietNet({ a: { ETH: '0', USDC: '0.1' } }, 'evm:10', new Set())).toBe(false);
    expect(quietNet({ a: { ETH: '0' } }, 'evm:10', new Set(['evm:10']))).toBe(false); // an operation there in the last 24 h
    // advance the clock by 2 minutes: Base (has money) is read again, Optimism (all zero) is not
    const real = Date.now;
    try {
      Date.now = () => real() + 120_000;
      st.relay = [];
      await call({ cmd: 'balances', id: acc0 });
      const nets = evmRelay().map((x) => x.path.split('/').pop());
      expect(nets).toContain('8453');
      expect(nets).not.toContain('10');
      Date.now = () => real() + 301_000;
      st.relay = [];
      await call({ cmd: 'balances', id: acc0 });
      expect(evmRelay().map((x) => x.path.split('/').pop())).toContain('10');
    } finally { Date.now = real; }
  });

  it('prices: the Signer\'s prices fail in a storm → the last full prices stay (not TRX alone), asked again after 25 s', async () => {
    const P = await import('../src/background/prices');
    st.x402Quote = '0.40'; // the gateway answers (its quote has no Signer prices)
    const full = await P.prices(true);
    expect(Object.keys(full.coins ?? {})).toEqual(expect.arrayContaining(['TRX', 'USDT', 'USDC', 'ETH']));
    st.anyHook = (p) => (p === '/v1/ext/prices' ? { status: 429, type: 'text/html', body: NGINX_429 } : undefined);
    relayGate.reset();
    const part = await P.prices(true);
    expect(Object.keys(part.coins ?? {})).toEqual(expect.arrayContaining(['USDT', 'USDC', 'ETH']));
    expect((part as any).partial).toBe(true);
    st.anyHook = undefined; relayGate.reset();
    const again = await P.prices(); // within PARTIAL_TTL_MS: the cache
    expect((again as any).partial).toBe(true);
    const real = Date.now;
    try {
      Date.now = () => real() + P.PARTIAL_TTL_MS + 1000;
      const fresh = await P.prices();
      expect((fresh as any).partial).toBeUndefined();
    } finally { Date.now = real; }
  });
});

describe('automatic sign-in (0.3.27)', () => {
  it('the session is lost while the wallet is unlocked (an extension reload) → the wallet signs in by itself', async () => {
    const S = await import('../src/background/signer');
    const store = await import('../src/background/store');
    S.socket.close();
    await store.clearSessionKeys(['signer']);
    expect(await S.loadSession()).toBeUndefined();
    S.resetSignInAgain();
    expect((await call({ cmd: 'status' })).signer.signed_in).toBe(false);
    expect(await S.signInAgain()).toBe(true);
    const s = await until(async () => { const x = await call({ cmd: 'status' }); return x.signer.signed_in && x.signer.connected && x; });
    expect(s.signer.signin_error).toBeUndefined();
  });
  it('the sign-in fails → status says so (the main screen shows «No connection — Connect»); «Disconnect» turns it off', async () => {
    const S = await import('../src/background/signer');
    const store = await import('../src/background/store');
    S.socket.close();
    await store.clearSessionKeys(['signer']);
    await S.loadSession();
    S.resetSignInAgain();
    st.anyHook = (p) => (p === '/v1/ext/auth/challenge' ? { status: 503, type: 'text/html', body: '<html>down</html>' } : undefined);
    expect(await S.signInAgain()).toBe(false);
    const s = await call({ cmd: 'status' });
    expect(s.signer.signed_in).toBe(false);
    expect(s.signer.signin_error).toBeTruthy();
    expect(s.signer.signin_error).not.toMatch(/</);
    expect(await S.signInAgain()).toBe(false); // not again before SIGN_IN_AGAIN_MS
    st.anyHook = undefined;
    await call({ cmd: 'connect' });
    expect((await call({ cmd: 'status' })).signer.signed_in).toBe(true);
    await call({ cmd: 'disconnect' });
    S.resetSignInAgain();
    expect(await S.signInAgain(true)).toBe(false); // the human turned it off
    expect((await call({ cmd: 'status' })).signer.off).toBe(true);
    await call({ cmd: 'connect' });
    expect((await call({ cmd: 'status' })).signer.off).toBe(false);
  });
});
