// 0.3.30: how long «Add account» reads the chain through the public Signer, in simulated time. A fake relay stands in
// for the Signer: the public limits (300 units a minute per wallet, a heavy read = 5 units, 429 with retry_after when a
// request does not fit), 300 ms per request, the client's own gate (6 requests at once, a shared pause after a 429).
// The scan is the worker's own (runDiscovery). The phrase is generated for the test; nothing leaves the process.
import { decodeFunctionData, encodeFunctionResult, multicall3Abi } from 'viem';
import { generateMnemonic } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english.js';
import { hdAddresses, seedFromMnemonic, type Scheme } from '../src/lib/wallet/derive';
import { SignerEvmReader, SignerTronReader, relayGate } from '../src/lib/net';
import { runDiscovery } from '../src/lib/wallet/probe';

const seed = seedFromMnemonic(generateMnemonic(wordlist, 128));
const memo = new Map<string, { tron: string; evm: string }>();
const derive = (scheme: Scheme, i: number) => { const k = `${scheme}/${i}`; let a = memo.get(k); if (!a) { a = hdAddresses(seed, i, scheme); memo.set(k, a); } return a; };

const HEAVY = new Set(['triggerconstantcontract', 'estimateenergy', 'eth_call', 'eth_estimateGas', 'eth_getLogs']);
interface Relay { requests: number; units: number; r429: number; log: { at: number; units: number }[]; busyUntil: number[] }

/** The relay of the public Signer, simulated: per-wallet units in a sliding minute, 300 ms per answer. */
function fakeRelay(prior = 0, usedTron = new Set<string>()): Relay {
  const rl: Relay = { requests: 0, units: 0, r429: 0, log: prior ? [{ at: Date.now(), units: prior }] : [], busyUntil: [] };
  const word0 = '0'.repeat(64);
  globalThis.fetch = (async (url: string, init: { body: string }) => {
    const path = new URL(url).pathname;
    const body = JSON.parse(init.body);
    const calls: { method: string; params?: any[]; id?: number }[] = path.includes('/net/tron/') ? [{ method: path.split('/').pop()! }] : Array.isArray(body) ? body : [body];
    const units = calls.reduce((n, c) => n + (HEAVY.has(c.method) ? 5 : 1), 0);
    const now = Date.now();
    rl.log = rl.log.filter((x) => now - x.at < 60_000);
    const used = rl.log.reduce((n, x) => n + x.units, 0);
    rl.requests++;
    await new Promise((r) => setTimeout(r, 300));
    if (used + units > 300) {
      rl.r429++;
      const free = rl.log.length ? Math.ceil((60_000 - (now - rl.log[0].at)) / 1000) : 1;
      return new Response(JSON.stringify({ error: { code: 'RATE_LIMITED', message: 'too many relay reads', detail: { retry_after: Math.max(1, free), limit: 'wallet' } } }), { status: 429, headers: { 'Content-Type': 'application/json' } });
    }
    rl.log.push({ at: now, units }); rl.units += units;
    const answer = (c: (typeof calls)[number]) => {
      if (c.method === 'getaccount') return usedTron.has(body.address) ? { address: body.address, balance: 1_000_000 } : {};
      if (c.method === 'triggerconstantcontract') return { constant_result: [word0], result: { result: true } };
      if (c.method === 'eth_getTransactionCount') return '0x0';
      if (c.method === 'eth_call') {
        const { args } = decodeFunctionData({ abi: multicall3Abi, data: c.params![0].data });
        const n = (args![0] as unknown[]).length;
        return encodeFunctionResult({ abi: multicall3Abi, functionName: 'aggregate3', result: Array.from({ length: n }, () => ({ success: true, returnData: `0x${word0}` as `0x${string}` })) });
      }
      return '0x0';
    };
    const out = path.includes('/net/tron/') ? answer(calls[0]) : Array.isArray(body) ? calls.map((c) => ({ jsonrpc: '2.0', id: c.id, result: answer(c) })) : { jsonrpc: '2.0', id: calls[0].id, result: answer(calls[0]) };
    return new Response(JSON.stringify(out), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as any;
  return rl;
}

async function drive<T>(p: Promise<T>): Promise<T> {
  let done = false, out: T | undefined, err: unknown;
  p.then((v) => { done = true; out = v; }, (e) => { done = true; err = e; });
  for (let i = 0; !done && i < 100_000; i++) await vi.advanceTimersToNextTimerAsync();
  if (err) throw err;
  return out!;
}

/** A scan of a phrase whose accounts std 0…n-1 are in the wallet; `usedElsewhere` — std indices used outside it. */
async function run(mode: 'add' | 'import', n: number, prior: number, usedElsewhere: number[] = []) {
  relayGate.reset();
  const rl = fakeRelay(prior, new Set(usedElsewhere.map((i) => derive('std', i).tron)));
  const base = () => 'http://signer.test', ses = () => 'agws_test';
  const known = new Map(Array.from({ length: n }, (_, i) => [`std/${i}`, `acc ${i}`] as [string, string]));
  const t0 = Date.now();
  let first: number | null = null;
  const res = await drive(runDiscovery({
    readers: { tron: new SignerTronReader(base, ses), evm: new SignerEvmReader(base, ses) }, mode, pubSigner: true, evm: true, derive, known, ctl: new AbortController(),
    onCandidates: (c) => { if (c.length && first === null) first = Date.now() - t0; },
  }));
  return { ms: Date.now() - t0, firstMs: first as number | null, requests: rl.requests, units: rl.units, r429: rl.r429, found: res.candidates.filter((c) => c.used && !c.exists).map((c) => c.index), partial: !!res.partial };
}

describe('«Add account» through the public Signer (simulated relay)', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] }); });
  afterEach(() => { vi.useRealTimers(); relayGate.reset(); });

  it('measures: requests, units, 429 and time; «Add account» fits the relay at once and lists the next address before any read', async () => {
    const rows: string[] = [];
    const cases: [string, 'add' | 'import', number, number, number[]][] = [
      ['add, 1 account', 'add', 1, 0, []], ['add, 3 accounts, Accounts screen read just before (56 u)', 'add', 3, 56, []],
      ['add, 7 accounts, 84 u before', 'add', 7, 84, []], ['add, 3 accounts, index 5 used in another wallet', 'add', 3, 56, [5]],
      ['import of a fresh phrase', 'import', 0, 0, []],
    ];
    for (const [name, mode, n, prior, used] of cases) {
      const r = await run(mode, n, prior, used);
      rows.push(`${name}: ${r.requests} requests, ${r.units} units, 429×${r.r429}, scan ${(r.ms / 1000).toFixed(1)} s, first address listed after ${r.firstMs === null ? '—' : (r.firstMs / 1000).toFixed(1) + ' s'}, found ${JSON.stringify(r.found)}`);
      expect(r.partial, rows.at(-1)).toBe(false);
      expect(r.found).toEqual(used);
      if (mode === 'add') {
        expect(r.r429).toBe(0);
        expect(r.firstMs).toBe(0);
        if (!used.length) { expect(r.ms).toBeLessThan(5_000); expect(r.units).toBeLessThanOrEqual(140); expect(r.requests).toBeLessThanOrEqual(30); }
      }
    }
    if (process.env.PRINT_TIMING) (await import('node:fs')).writeFileSync(process.env.PRINT_TIMING, rows.join('\n') + '\n');
  }, 120_000);
});
