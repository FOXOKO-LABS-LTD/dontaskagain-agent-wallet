// 0.3.16: account discovery — derivation by path (BIP-32/44 vectors for TRON and EVM, checked against tronweb and
// viem), the gap limit, the schemes (standard, Ledger Live), the chain probe (Multicall3 + nonces) and its budget.
// Only the public BIP-39 test phrase «abandon … about» (no wallet of anyone) and fake chains.
import { decodeFunctionData, encodeFunctionResult, multicall3Abi } from 'viem';
import { mnemonicToAccount } from 'viem/accounts';
import { TronWeb } from 'tronweb';
import { hdAddresses, pathsOf, seedFromMnemonic, type Scheme } from '../src/lib/wallet/derive';
import { isUsed, scan, shortlist, type Activity } from '../src/lib/wallet/discovery';
import { Budget, makeProbe, MULTICALL3 } from '../src/lib/wallet/probe';
import { servedNets } from '../src/lib/evm/networks';
import type { EvmReader, TronReader } from '../src/lib/net';
import { installFakeChrome } from './helpers/fake-chrome';

const ABOUT = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const seed = seedFromMnemonic(ABOUT);
const derive = (s: Scheme, i: number) => hdAddresses(seed, i, s);

describe('derivation by path', () => {
  // fixed vectors (BIP-44 test phrase); every one is also re-derived by tronweb / viem below
  const V: [Scheme, number, string, string][] = [
    ['std', 0, 'TUEZSdKsoDHQMeZwihtdoBiN46zxhGWYdH', '0x9858EfFD232B4033E47d90003D41EC34EcaEda94'],
    ['std', 1, 'TSeJkUh4Qv67VNFwY8LaAxERygNdy6NQZK', '0x6Fac4D18c912343BF86fa7049364Dd4E424Ab9C0'],
    ['std', 5, 'TBdYXtwq18cAhi1BA574TrP6tw2G86anu1', '0xA40cFBFc8534FFC84E20a7d8bBC3729B26a35F6f'],
    ['ledger_live', 1, 'TLrpNTBuCpGMrB9TyVwgEhNVRhtWEQPHh4', '0x78839F6054d7ed13918bAe0473BA31b1Ca9D7265'],
    ['ledger_live', 2, 'TZJ9qkoxUB1SGdbtChgAjUphBmkJwAeBaW', '0x07B5FdfEB4E11826D233403Fe8Db0611CCF4c231'],
  ];
  it.each(V)('%s %i → fixed TRON and EVM addresses', (s, i, tron, evm) => {
    expect(derive(s, i)).toEqual({ tron, evm });
  });
  it.each(V)('%s %i → the same as tronweb (TRON) and viem (EVM)', (s, i, tron, evm) => {
    const p = pathsOf(s, i);
    expect((TronWeb as any).fromMnemonic(ABOUT, p.tron).address).toBe(tron);
    expect(mnemonicToAccount(ABOUT, s === 'std' ? { addressIndex: i } : { accountIndex: i }).address).toBe(evm);
  });
  it('paths: standard m/44\'/195\'/0\'/0/i + m/44\'/60\'/0\'/0/i; Ledger Live m/44\'/195\'/i\'/0/0 + m/44\'/60\'/i\'/0/0', () => {
    expect(pathsOf('std', 3)).toEqual({ tron: "m/44'/195'/0'/0/3", evm: "m/44'/60'/0'/0/3" });
    expect(pathsOf('ledger_live', 3)).toEqual({ tron: "m/44'/195'/3'/0/0", evm: "m/44'/60'/3'/0/0" });
  });
  it('Ledger Live index 0 is the standard account 0 (same key) — the scheme starts at 1', () => {
    expect(() => pathsOf('ledger_live', 0)).toThrow('BAD_INDEX');
    expect(mnemonicToAccount(ABOUT, { accountIndex: 0 }).address).toBe(derive('std', 0).evm);
    expect(() => pathsOf('std', -1)).toThrow('BAD_INDEX');
    expect(() => pathsOf('std', 1.5)).toThrow('BAD_INDEX');
  });
});

/** A fake chain: the given slots are used (a TRX balance), everything else empty. */
function fakeProbe(used: Set<string>, log: string[] = [], fail?: Set<string>) {
  const by = new Map<string, string>();
  for (const s of ['std', 'ledger_live'] as Scheme[]) for (let i = s === 'std' ? 0 : 1; i < 120; i++) by.set(derive(s, i).tron, `${s}/${i}`);
  return async (batch: { tron: string; evm: string }[]): Promise<Activity[]> => batch.map((b) => {
    const k = by.get(b.tron)!;
    log.push(k);
    if (fail?.has(k)) return { tron: null, evm: {} };
    return { tron: { activated: used.has(k), trx: used.has(k) ? '1' : '0', usdt: '0' }, evm: {} };
  });
}

describe('gap limit and schemes', () => {
  it('a fresh phrase: 20 standard addresses and 5 of Ledger Live, nothing used', async () => {
    const log: string[] = [];
    const r = await scan({ derive, probe: fakeProbe(new Set(), log) });
    expect(log.filter((k) => k.startsWith('std/'))).toEqual(Array.from({ length: 20 }, (_, i) => `std/${i}`));
    expect(log.filter((k) => k.startsWith('ledger_live/'))).toEqual(['ledger_live/1', 'ledger_live/2', 'ledger_live/3', 'ledger_live/4', 'ledger_live/5']);
    expect(r.candidates.some((c) => c.used)).toBe(false);
    expect(r.stopped).toBeUndefined();
  });
  it('a used address restarts the run: used 0, 3 and 22 → scanned up to 42 (20 empty after 22)', async () => {
    const log: string[] = [];
    const r = await scan({ derive, probe: fakeProbe(new Set(['std/0', 'std/3', 'std/22']), log), plan: [{ scheme: 'std', gap: 20, max: 100 }] });
    expect(log.length).toBe(43);
    expect(log.at(-1)).toBe('std/42');
    expect(r.candidates.filter((c) => c.used).map((c) => c.index)).toEqual([0, 3, 22]);
  });
  it('an address 21 after the last used one is not found (that is what the gap limit means)', async () => {
    const r = await scan({ derive, probe: fakeProbe(new Set(['std/0', 'std/21'])), plan: [{ scheme: 'std', gap: 20, max: 100 }] });
    expect(r.candidates.filter((c) => c.used).map((c) => c.index)).toEqual([0]);
  });
  it('Ledger Live accounts are found and marked with their scheme and paths', async () => {
    const r = await scan({ derive, probe: fakeProbe(new Set(['std/0', 'ledger_live/2'])) });
    const l = r.candidates.find((c) => c.scheme === 'ledger_live' && c.used)!;
    expect(l.index).toBe(2);
    expect(l.paths).toEqual({ tron: "m/44'/195'/2'/0/0", evm: "m/44'/60'/2'/0/0" });
    expect(l.tron).toBe('TZJ9qkoxUB1SGdbtChgAjUphBmkJwAeBaW');
  });
  it('accounts already in the wallet are not read, count as used and carry their names', async () => {
    const log: string[] = [];
    const known = new Map([['std/0', 'main'], ['std/1', 'ops']]);
    const r = await scan({ derive, probe: fakeProbe(new Set(['std/4']), log), known, plan: [{ scheme: 'std', gap: 5, max: 60 }] });
    expect(log).not.toContain('std/0');
    expect(log).not.toContain('std/1');
    expect(r.candidates.find((c) => c.index === 1)?.exists).toBe('ops');
    expect(r.candidates.filter((c) => c.used && c.exists === undefined).map((c) => c.index)).toEqual([4]);
    expect(log.at(-1)).toBe('std/9');
  });
  it('max bounds the requests; a failed read marks the result incomplete', async () => {
    const r = await scan({ derive, probe: fakeProbe(new Set(Array.from({ length: 100 }, (_, i) => `std/${i}`))), plan: [{ scheme: 'std', gap: 20, max: 30 }] });
    expect(r.stopped).toBe('max');
    expect(r.candidates.length).toBe(30);
    const p = await scan({ derive, probe: fakeProbe(new Set(), [], new Set(['std/2'])), plan: [{ scheme: 'std', gap: 5, max: 30 }] });
    expect(p.partial).toBe(true);
  });
  it('without reads: the first addresses by number, nothing claimed about them', async () => {
    const r = await scan({ derive, probe: null, offline: 5 });
    expect(r.candidates.map((c) => c.index)).toEqual([0, 1, 2, 3, 4]);
    expect(r.candidates.every((c) => !c.used && c.activity === undefined)).toBe(true);
  });
  it('abort stops the scan', async () => {
    const ctl = new AbortController();
    const probe = async (b: { tron: string; evm: string }[]) => { ctl.abort(); return b.map(() => ({})); };
    const r = await scan({ derive, probe, signal: ctl.signal });
    expect(r.stopped).toBe('aborted');
  });
  it('shortlist: used ones + the next free standard addresses after the last used one', async () => {
    const r = await scan({ derive, probe: fakeProbe(new Set(['std/0', 'std/2', 'ledger_live/1'])) });
    expect(shortlist(r.candidates, 2).map((c) => `${c.scheme}/${c.index}`)).toEqual(['std/0', 'std/2', 'std/3', 'std/4', 'ledger_live/1']);
  });
  it('isUsed: any balance, a transaction count, an activated TRON account', () => {
    expect(isUsed({ tron: { activated: false, trx: '0', usdt: '0' }, evm: { 'evm:1': { native: '0', tokens: { USDC: '0' }, nonce: 0 } } })).toBe(false);
    expect(isUsed({ tron: { activated: true, trx: '0', usdt: '0' } })).toBe(true);
    expect(isUsed({ tron: { activated: false, trx: '0', usdt: '0.5' } })).toBe(true);
    expect(isUsed({ evm: { 'evm:42161': { native: '0', tokens: { USDT: '0' }, nonce: 3 } } })).toBe(true);
    expect(isUsed({ evm: { 'evm:8453': { native: '0', tokens: { USDC: '12' }, nonce: 0 } } })).toBe(true);
    expect(isUsed({ evm: { 'evm:8453': null } })).toBe(false);
  });
});

describe('chain probe (Multicall3 + nonces) and budget', () => {
  const a = derive('std', 0), b = derive('std', 1), c = derive('std', 2);
  /** balances by EVM address (wei / token units), nonce by address */
  function fakeEvm(bal: Record<string, { native?: bigint; tok?: bigint; nonce?: number }>, calls: string[]): EvmReader {
    return {
      async rpc(chainId: number, method: string, params: any[]): Promise<any> {
        calls.push(`${chainId}:${method}`);
        if (method === 'eth_getTransactionCount') return '0x' + (bal[params[0].toLowerCase()]?.nonce ?? 0).toString(16);
        if (method !== 'eth_call' || params[0].to !== MULTICALL3) throw new Error('unexpected ' + method);
        const { args } = decodeFunctionData({ abi: multicall3Abi, data: params[0].data });
        const out = (args![0] as readonly { target: string; callData: `0x${string}` }[]).map((x) => {
          if (x.target === MULTICALL3) {
            const who = ('0x' + x.callData.slice(-40)).toLowerCase();
            return { success: true, returnData: ('0x' + (bal[who]?.native ?? 0n).toString(16).padStart(64, '0')) as `0x${string}` };
          }
          const who = ('0x' + x.callData.slice(-40)).toLowerCase();
          return { success: true, returnData: ('0x' + (bal[who]?.tok ?? 0n).toString(16).padStart(64, '0')) as `0x${string}` };
        });
        return encodeFunctionResult({ abi: multicall3Abi, functionName: 'aggregate3', result: out });
      },
    };
  }
  const tron: TronReader = {
    async call(method: string, body: any): Promise<any> {
      if (method === 'getaccount') return body.address === a.tron ? { address: a.tron, balance: 1_500_000 } : {};
      if (method === 'triggerconstantcontract') return { constant_result: [(body.parameter.endsWith(TronWeb.address.toHex(c.tron).slice(2).toLowerCase()) ? 2_000_000n : 0n).toString(16).padStart(64, '0')] };
      throw new Error('unexpected ' + method);
    },
  };
  it('one Multicall3 per network for a page; nonces only for addresses that hold nothing there', async () => {
    const calls: string[] = [];
    const evm = fakeEvm({ [b.evm.toLowerCase()]: { tok: 5_000_000n }, [c.evm.toLowerCase()]: { nonce: 7 } }, calls);
    const ctl = new AbortController();
    const budget = new Budget(1000, 1000);
    const acts = await makeProbe({ tron, evm }, budget, ctl, true)([a, b, c]);
    const nets = servedNets().length;
    expect(calls.filter((x) => x.endsWith(':eth_call')).length).toBe(nets);
    expect(calls.filter((x) => x.endsWith(':eth_getTransactionCount')).length).toBe(2 * nets); // a and c, not b (holds a token)
    expect(acts[0].tron).toEqual({ activated: true, trx: '1.5', usdt: '0' });
    expect(acts[2].tron?.usdt).toBe('2');
    expect(isUsed(acts[1])).toBe(true);
    expect(Object.values(acts[1].evm!).every((r) => r && Object.values(r.tokens).some((v) => v === '5' || v === '0.000000000005'))).toBe(true); // 0.3.23: BNB Chain tokens have 18 decimals
    expect(Object.values(acts[2].evm!).every((r) => r?.nonce === 7)).toBe(true);
    expect(budget.used).toBe(3 * 2 + nets + 2 * nets);
  });
  it('a network that fails is «unknown» (null), not empty', async () => {
    const evm: EvmReader = { async rpc() { throw new Error('rpc down'); } };
    const acts = await makeProbe({ tron, evm }, new Budget(1000, 1000), new AbortController(), true)([a]);
    expect(Object.values(acts[0].evm!).every((r) => r === null)).toBe(true);
  });
  it('over the call budget: the probe aborts the scan and reports the limit', async () => {
    let limit = false;
    const ctl = new AbortController();
    const acts = await makeProbe({ tron, evm: fakeEvm({}, []) }, new Budget(1000, 3), ctl, true, () => { limit = true; })([a, b, c]);
    expect(limit).toBe(true);
    expect(ctl.signal.aborted).toBe(true);
    expect(acts[0].errors).toEqual(['DISCOVERY_LIMIT']);
  });
  it('the per-minute budget waits instead of going over the relay limit', async () => {
    let now = 0;
    const slept: number[] = [];
    const b2 = new Budget(10, 100, () => now, async (ms) => { slept.push(ms); now += ms; });
    await b2.take(8);
    await b2.take(4); // 12 > 10 in the same minute: waits until the window frees
    expect(slept.length).toBe(1);
    expect(slept[0]).toBeGreaterThanOrEqual(59_000);
    expect(b2.used).toBe(12);
  });
});

describe('0.3.30: schemes side by side, the list before any read', () => {
  it('«Add account»: one round reads the next 5 standard and 3 Ledger Live addresses together; the wallet\'s own accounts take no place', async () => {
    const rounds: number[] = [];
    const lists: number[] = [];
    const known = new Map([['std/0', 'a'], ['std/1', 'b'], ['std/2', 'c']]);
    const probe = fakeProbe(new Set());
    const r = await scan({ derive, probe: async (b) => { rounds.push(b.length); return probe(b); }, known, page: 5, offline: 3,
      plan: [{ scheme: 'std', gap: 5, max: 60 }, { scheme: 'ledger_live', gap: 3, max: 15 }], onCandidates: (c) => lists.push(c.length) });
    expect(rounds).toEqual([8]);
    expect(lists[0]).toBe(3); // std 3, 4, 5 — listed before the probe ran
    expect(r.candidates.filter((c) => c.scheme === 'std').map((c) => c.index)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  });
  it('a used address found in a round re-opens its scheme', async () => {
    const r = await scan({ derive, probe: fakeProbe(new Set(['std/4'])), page: 5, plan: [{ scheme: 'std', gap: 5, max: 60 }] });
    expect(r.candidates.at(-1)!.index).toBe(9);
  });
});

describe('0.3.30: an added address takes the balances the scan read', () => {
  it('a complete row (native + every listed token) is used; a row without a token is not', async () => {
    installFakeChrome();
    const { rowFromScan } = await import('../src/background/balances');
    const net = servedNets().find((n) => n.network === 'evm:42161')!;
    const tokens = Object.fromEntries(net.tokens.map((t) => [t.symbol, '1.5']));
    expect(rowFromScan(net, { native: '0.01', tokens })).toEqual({ [net.native.symbol]: '0.01', ...tokens });
    expect(rowFromScan(net, { native: '0.01', tokens: { [net.tokens[0].symbol]: '1' } })).toBeNull();
  });
});
