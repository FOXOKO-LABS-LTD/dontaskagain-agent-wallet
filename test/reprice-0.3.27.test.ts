// 0.3.27: a TRON resource price above the approved ceiling (live: a swap step approved up to 0.135038 USDC, the
// gateway asked 0.220033 at pay time — the step failed with resource_above_max). Now:
// - a step whose energy is not simulated gets a ceiling of price × 2.5 (ESTIMATED_CEILING_PCT), ≤ max_cost_usdc;
// - at pay time a refusal only for the ceiling is «nothing paid»: the fallback route tries; if none can, the operation
//   waits on «a new resource price needs your confirmation» (the operation page), «Confirm» raises that step's ceiling
//   to the asked price + 10 % (never above the agent's max_cost_usdc) and the step is paid; «Decline» fails it clearly.
// Mock Signer and gateway only: nothing real is signed for a network, nothing broadcast.
import { installFakeChrome } from './helpers/fake-chrome';
import { startMockSigner, type MockState } from './helpers/mock-signer';
import { hdAddresses, seedFromMnemonic } from '../src/lib/wallet/derive';
import { b64u, decrypt, generateKeys, nowAt, pairProof, parseBundle, seal, type KeyPair } from '../src/lib/e2e/crypto';
import { randomBytes } from '../src/lib/bytes';
import { choosePlan, ESTIMATED_CEILING_PCT, type ResourceNeed } from '../src/lib/resources/plan';

const ABOUT = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const seed = seedFromMnemonic(ABOUT);
const A0 = hdAddresses(seed, 0), A1 = hdAddresses(seed, 1);
const BOOK = hdAddresses(seed, 5).tron;
const PW = 'correct horse battery';

const st: MockState = {
  accounts: {
    [A0.tron]: { exists: true, balanceSun: 10_000_000, energy: 0, freeNet: 600, usdt: 0n },
    [A1.tron]: { exists: true, balanceSun: 0, energy: 0, freeNet: 600, usdt: 50_000_000n },
    [BOOK]: { exists: true, balanceSun: 1, energy: 0, freeNet: 600, usdt: 1n },
  },
  // the live numbers: quoted 0.1125 → approved ×1.2 = 0.135 (non-estimated step), asked 0.220033 at pay time
  usdcMicro: 12_500_000n, coverPrice: '0.1125', energyUsed: 64_285, e2eMode: 'on',
};

const fake = installFakeChrome();
let mock: Awaited<ReturnType<typeof startMockSigner>>;
const call = fake.call;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(f: () => T | undefined | null | false | Promise<T | undefined | null | false>, ms = 10_000): Promise<T> {
  const t0 = Date.now();
  for (;;) { const v = await f(); if (v) return v; if (Date.now() - t0 > ms) throw new Error('until: timeout'); await wait(25); }
}

class Agent {
  keys: KeyPair = generateKeys();
  seq = 0;
  constructor(public id: string, public wallet: string) {}
  get w() { return parseBundle(this.wallet); }
  env(payload: any) { return seal({ wallet_id: 'wal_test', from: this.id, to: 'wallet', payload, senderSigPriv: this.keys.sig_priv, recipientKex: this.w.kex }); }
  push(env: any) { mock.push({ type: 'e2e.envelope', id: `x${++this.seq}`, seq: 5000 + this.seq, envelope: env }); }
  pair(code: string, walletFp: string) {
    const sig = b64u(this.keys.sig), kex = b64u(this.keys.kex);
    return this.env({ t: 'pair', agent_id: this.id, keys: { sig, kex }, wallet_fp: walletFp, proof: pairProof(code, { wallet_id: 'wal_test', agent_id: this.id, sig, kex, wallet_fp: walletFp }), client: { name: 'test', version: '0' } });
  }
  request(extra: any = {}) {
    const now = Date.now();
    return { t: 'request', request_id: `awr_${b64u(randomBytes(12))}`, client_request_id: `crid-${b64u(randomBytes(6))}`, created_at: nowAt(new Date(now)), expires_at: nowAt(new Date(now + 3_600_000)),
      type: 'transfer', network: 'tron', asset: 'USDT', to: BOOK, amount: '1', reason: 'reprice test', account: 'ops', ...extra };
  }
  async inbox(): Promise<any[]> {
    const out = [];
    for (const e of mock.e2eSent.filter((x) => x.to === this.id)) out.push(await decrypt(e, this.keys.kex_priv));
    return out;
  }
}
const envOf = (cmd: string, k: string) => new RegExp(`${k}=([^ ']+)`).exec(cmd)?.[1] ?? '';

beforeAll(async () => {
  mock = await startMockSigner(st);
  await import('../src/background/index');
});
afterAll(async () => { await call({ cmd: 'disconnect' }).catch(() => {}); await mock.close(); });

describe('0.3.27: the ceiling of a step that could not be simulated', () => {
  const need: ResourceNeed = { need: { energy: 4600, bandwidth: 700 }, have: { energy: 0, bandwidth: 0 }, deficit: { energy: 4600, bandwidth: 700 }, activate: { sender: false, recipient: false } };
  const q = [{ route: 'proxy' as const, ok: true, cost_usdc: '0.1125', buy: { energy: 4600, bandwidth: 700, activate: [] } }];
  it('price × 2.5 covers the live 0.220033 (× 1.2 = 0.135 did not); still ≤ max_cost_usdc', () => {
    expect(ESTIMATED_CEILING_PCT).toBe(250);
    expect(choosePlan(need, q, { choice: 'auto', usdcBalanceMicro: null }).approved_max_usdc).toBe('0.135');
    const p = choosePlan(need, q, { choice: 'auto', usdcBalanceMicro: null, estimated: true });
    expect(p.approved_max_usdc).toBe('0.28125');
    expect(Number(p.approved_max_usdc)).toBeGreaterThan(0.220033);
    expect(choosePlan(need, q, { choice: 'auto', usdcBalanceMicro: null, estimated: true, maxCostUsdc: '0.2' }).approved_max_usdc).toBe('0.2');
  });
});

describe('0.3.27: above the approved ceiling at pay time (E2E executor, mock gateway)', () => {
  let agent!: Agent;
  beforeAll(async () => {
    await call({ cmd: 'createWallet', mnemonic: ABOUT, password: PW });
    await call({ cmd: 'addAccount', name: 'ops' });
    await call({ cmd: 'bookAdd', label: 'Склад', network: 'tron', address: BOOK });
    await call({ cmd: 'settings', patch: { signer_url: mock.url, x402_gateway_url: `${mock.url}/gw/x402/v1`, e2e_tron_node: mock.url, e2e_reads: 'direct', e2e_rpc: { 8453: `${mock.url}/rpc/8453` } } });
    const v = await call({ cmd: 'e2eEnable', on: true });
    const sync = mock.next((m) => m.type === 'wallet.sync' && m.doc?.mode === 'e2e');
    await call({ cmd: 'connect' });
    await sync;
    const s0 = await call({ cmd: 'status' });
    const ops = s0.accounts.find((a: any) => a.name === 'ops').id;
    const r = await call({ cmd: 'agentCreate', name: 'bot', accounts: [ops], launch: 'npx' });
    agent = new Agent(r.id, envOf(r.claude, 'DAA_WALLET'));
    agent.push(await agent.pair(envOf(r.claude, 'DAA_PAIR'), v.wallet_fp));
    await until(async () => (await agent.inbox()).find((x) => x.t === 'paired'));
  });

  async function signed(extra: any = {}) {
    const q = agent.request(extra);
    agent.push(await agent.env(q));
    await until(async () => (await call({ cmd: 'requests' })).find((r: any) => r.request_id === q.request_id));
    const v = await call({ cmd: 'prepare', request_id: q.request_id });
    expect(v.blocked ?? null).toBeNull();
    expect(v.resources.route).toBe('proxy');
    expect(v.resources.approved_max_usdc).toBe('0.135');
    await call({ cmd: 'sign', request_id: q.request_id, addressChecked: true });
    return { q, v };
  }
  const sendCalls = () => st.gw!.calls.filter((c) => c.path === '/tron/send');

  it('0.135 approved, 0.220033 asked: nothing paid, the human confirms «up to 0.242037» → paid once → sent', async () => {
    st.gw = { calls: [], sendAmount: '220033' };
    const opened: any[] = [];
    const orig = fake.chrome.windows.create;
    fake.chrome.windows.create = async (o: any) => { opened.push(o); return { id: 77 }; };
    const jobP = mock.next((m) => m.type === 'e2e.job');
    const { q, v } = await signed();
    const op = await until(async () => { const o = await call({ cmd: 'op', request_id: q.request_id }); return o.reprice && o; });
    expect(op.reprice).toMatchObject({ price_usdc: '0.220033', approved_usdc: '0.135', new_cap_usdc: '0.242037', max_usdc: null });
    expect(op.final).toBe(false);
    // the window opens a moment after the ask is written (the notification first)
    await until(() => opened.some((o) => String(o.url).includes(`#/op/${encodeURIComponent(q.request_id)}`)));
    fake.chrome.windows.create = orig;
    expect(fake.notifications.some((n: any) => n[0] === `op:${q.request_id}`)).toBe(true);
    expect(sendCalls().filter((c) => c.sig)).toHaveLength(0); // nothing signed for the gateway yet
    await call({ cmd: 'repriceDecide', request_id: q.request_id, accept: true });
    const job = await jobP;
    expect(job.job.steps).toEqual([{ network: 'tron', txid: v.tx.txID, external: true }]);
    expect(sendCalls().filter((c) => c.sig)).toHaveLength(1); // one payment, after the confirmation
    mock.push({ type: 'e2e.job.update', id: 'r1', job_id: job.job.job_id, step: 0, state: 'confirmed', txid: v.tx.txID });
    const fin = await until(async () => (await agent.inbox()).find((x) => x.t === 'status' && x.request.request_id === q.request_id && x.request.status === 'confirmed'));
    expect(fin.request.resources.x402[0]).toMatchObject({ route: 'proxy', product: 'tron/send', amount_usdc: '0.220033' });
  });

  it('«Decline»: failed RESOURCE_ABOVE_MAX in plain words, nothing paid', async () => {
    st.gw = { calls: [], sendAmount: '220033' };
    const orig = fake.chrome.windows.create;
    fake.chrome.windows.create = async () => ({ id: 78 });
    const { q } = await signed();
    await until(async () => (await call({ cmd: 'op', request_id: q.request_id })).reprice);
    fake.chrome.windows.create = orig;
    await call({ cmd: 'repriceDecide', request_id: q.request_id, accept: false });
    const fin = await until(async () => (await agent.inbox()).find((x) => x.t === 'status' && x.request.request_id === q.request_id && x.request.status === 'failed'));
    expect(fin.request.error.code).toBe('RESOURCE_ABOVE_MAX');
    expect(fin.request.error.message).toContain('nothing was paid');
    expect(sendCalls().filter((c) => c.sig)).toHaveLength(0);
    await expect(call({ cmd: 'repriceDecide', request_id: q.request_id, accept: true })).rejects.toThrow(/NOT_PENDING/);
  });

  it('above the agent max_cost_usdc: refused at once (no window), nothing paid', async () => {
    st.gw = { calls: [], sendAmount: '220033' };
    const { q } = await signed({ resources: { max_cost_usdc: '0.2' } });
    const fin = await until(async () => (await agent.inbox()).find((x) => x.t === 'status' && x.request.request_id === q.request_id && x.request.status === 'failed'));
    expect(fin.request.error.code).toBe('RESOURCE_ABOVE_MAX');
    expect(fin.request.error.message).toMatch(/agent's limit 0\.2 USDC/);
    expect(sendCalls().filter((c) => c.sig)).toHaveLength(0);
  });

  it('Proxy above its ceiling, Direct (fallback) within its own: Direct buys, no question', async () => {
    st.gw = { calls: [], sendAmount: '220033', energyAmount: '150000' };
    st.x402Quote = '0.15'; // Direct: energy quote 0.15 → its own ceiling 0.18; Proxy stays cheaper (0.1125) and main
    st.accounts[A1.tron].energy = 0;
    const jobP = mock.next((m) => m.type === 'e2e.job');
    const { q, v } = await signed();
    expect(v.resources.fallback_route).toBe('direct');
    const job = (await jobP).job;
    expect(job.steps[0].signed.tx.txID).toBe(v.tx.txID);
    expect(st.gw!.calls.filter((c) => c.path === '/tron/energy' && c.sig)).toHaveLength(1);
    expect(sendCalls().filter((c) => c.sig)).toHaveLength(0);
    expect((await call({ cmd: 'op', request_id: q.request_id })).reprice).toBeUndefined();
    delete st.x402Quote;
  });
});
