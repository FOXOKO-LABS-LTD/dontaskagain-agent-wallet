// 0.3.28: live USDT0 bridge TRON → Arbitrum, step send: the Proxy payment of 1.913711
// USDC was signed, the gateway refused it «price expired or changed for this request: pay the new amount» (tron/send is
// re-estimated on the paid call; nothing charged, x402 state=refused). The fallback Direct asked 2.315309 within its
// ceiling 3.351066, yet the step failed RESOURCE_ABOVE_MAX «4.22902 USDC in all routes > approved 3.351066»: the wallet
// added the refused payment to the Direct price. Now a refused payment leaves the running total, and «price changed»
// is signed once more with the new terms within the same ceiling (above it → the fallback / the reprice window).
// Mock Signer and gateway only: nothing real is signed for a network, nothing broadcast.
import { installFakeChrome } from './helpers/fake-chrome';
import { startMockSigner, type MockState } from './helpers/mock-signer';
import { hdAddresses, seedFromMnemonic } from '../src/lib/wallet/derive';
import { b64u, decrypt, generateKeys, nowAt, pairProof, parseBundle, seal, type KeyPair } from '../src/lib/e2e/crypto';
import { randomBytes } from '../src/lib/bytes';
import { GwError, payFollow, priceChanged, type Offer } from '../src/lib/e2e/gateway';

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
  // the live numbers: Proxy quoted 1.913711 → approved ×1.2 = 2.296454; Direct (fallback) 2.792555 → 3.351066
  usdcMicro: 12_500_000n, coverPrice: '1.913711', energyUsed: 64_285, e2eMode: 'on',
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
      type: 'transfer', network: 'tron', asset: 'USDT', to: BOOK, amount: '1', reason: 'price changed test', account: 'ops', ...extra };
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


const PRICE_CHANGED = 'price expired or changed for this request: pay the new amount';

describe('0.3.28: «price expired or changed» is a refusal before money carrying the new terms', () => {
  const pr = (amount: string, error?: string) => ({ x402Version: 2, ...(error ? { error } : {}), resource: { url: 'https://gw.example/x402/v1/tron/send' },
    accepts: [{ scheme: 'exact', network: 'eip155:8453', amount, asset: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', payTo: '0x16dDE7b0A9b092c4Dd985af5D9Ca04e389b3c87E', maxTimeoutSeconds: 60, extra: { name: 'USD Coin', version: '2' } }] });
  it('payFollow: 402 to a fresh signature, no payment by its nonce → before money, the new terms kept', async () => {
    const o: Offer = { product: 'tron/send', resource_url: 'https://gw.example/x402/v1/tron/send', body: { signed_tx: '00' }, payment_required_raw: Buffer.from(JSON.stringify(pr('1913711'))).toString('base64') };
    const refusal = new GwError(402, PRICE_CHANGED, '', true, false, pr('1913744', PRICE_CHANGED));
    refusal.offer_raw = Buffer.from(JSON.stringify(pr('1913744', PRICE_CHANGED))).toString('base64');
    const auth = Buffer.from(JSON.stringify({ payload: { authorization: { from: '0xabc', nonce: '0x01', validBefore: String(Math.floor(Date.now() / 1000) + 300) } } })).toString('base64');
    const gw = { pay: async () => { throw refusal; }, follow: async () => { throw new Error('no'); }, paymentByNonce: async () => { throw new GwError(404, 'NOT_FOUND', '', false); } };
    const err = await payFollow(gw as any, o, auth, { deadline: Date.now() + 60_000, sleep: async () => {} }).catch((e) => e);
    expect(err).toBeInstanceOf(GwError);
    expect(err.before_payment).toBe(true);
    expect(priceChanged(err)).toBe(true);
    expect(err.offer_raw).toBe(refusal.offer_raw);
    expect(priceChanged(new GwError(402, 'PAYMENT_REFUSED', 'authorization expires too soon (validBefore)', true))).toBe(false);
    expect(priceChanged(new GwError(503, 'GATEWAY_UNAVAILABLE', PRICE_CHANGED, false))).toBe(false); // outcome unknown: never re-signed
  });
});

describe('0.3.28: a refused payment is not counted; «price changed» is signed once more within the ceiling', () => {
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
  afterEach(() => { delete st.x402Quote; st.accounts[A1.tron].energy = 0; });

  async function signed(approved: string, extra: any = {}) {
    const q = agent.request({ resources: { max_cost_usdc: '4' }, ...extra });
    agent.push(await agent.env(q));
    await until(async () => (await call({ cmd: 'requests' })).find((r: any) => r.request_id === q.request_id));
    const v = await call({ cmd: 'prepare', request_id: q.request_id });
    expect(v.blocked ?? null).toBeNull();
    expect(v.resources.route).toBe('proxy');
    expect(v.resources.approved_max_usdc).toBe(approved);
    await call({ cmd: 'sign', request_id: q.request_id, addressChecked: true });
    return { q, v };
  }
  const sendCalls = () => st.gw!.calls.filter((c) => c.path === '/tron/send');
  const finished = (rid: string, status: string) => until(async () => (await agent.inbox()).find((x) => x.t === 'status' && x.request.request_id === rid && x.request.status === status));

  it('live: Proxy 1.913711 refused (price changed, twice) → Direct 2.315309 ≤ 3.351066 is paid, no window, no 4.22902 sum', async () => {
    st.gw = { calls: [], sendAmount: '1913711', sendRefuse: ['1913744', '1913777'], energyAmount: '2315309' };
    st.x402Quote = '2.792555';
    const orig = fake.chrome.windows.create;
    const opened: any[] = [];
    fake.chrome.windows.create = async (o: any) => { opened.push(o); return { id: 81 }; };
    const jobP = mock.next((m) => m.type === 'e2e.job');
    const { q, v } = await signed('2.296454');
    expect(v.resources.fallback_route).toBe('direct');
    const job = (await jobP).job;
    fake.chrome.windows.create = orig;
    expect(job.steps[0].signed.tx.txID).toBe(v.tx.txID); // Direct: the wallet's own send with the bought energy
    expect(sendCalls().filter((c) => c.sig)).toHaveLength(2); // the offer, then its new terms once — no more
    expect(sendCalls().filter((c) => !c.sig)).toHaveLength(1); // one offer: the new terms came with the refusal
    expect(st.gw!.calls.filter((c) => c.path === '/tron/energy' && c.sig)).toHaveLength(1);
    const op = await call({ cmd: 'op', request_id: q.request_id });
    expect(op.reprice).toBeUndefined();
    mock.push({ type: 'e2e.job.update', id: 'r81', job_id: job.job_id, step: 0, state: 'confirmed', txid: v.tx.txID });
    const fin = await finished(q.request_id, 'confirmed');
    expect(fin.request.resources.x402.map((p: any) => [p.route, p.amount_usdc, p.state])).toEqual([
      ['proxy', '1.913711', 'refused'], ['proxy', '1.913744', 'refused'], ['direct', '2.315309', 'delivered']]);
  });

  it('price changed within the ceiling: 1.913711 refused → 1.913744 signed once more → Proxy sends', async () => {
    st.gw = { calls: [], sendAmount: '1913711', sendRefuse: ['1913744'] };
    const jobP = mock.next((m) => m.type === 'e2e.job');
    const { q, v } = await signed('2.296454');
    const job = (await jobP).job;
    expect(job.steps).toEqual([{ network: 'tron', txid: v.tx.txID, external: true }]);
    const paidCalls = sendCalls().filter((c) => c.sig);
    expect(paidCalls).toHaveLength(2);
    expect(paidCalls[0].sig).not.toBe(paidCalls[1].sig); // a new signature for the new amount
    expect(sendCalls().filter((c) => !c.sig)).toHaveLength(1);
    expect((await call({ cmd: 'op', request_id: q.request_id })).reprice).toBeUndefined();
    mock.push({ type: 'e2e.job.update', id: 'r82', job_id: job.job_id, step: 0, state: 'confirmed', txid: v.tx.txID });
    const fin = await finished(q.request_id, 'confirmed');
    expect(fin.request.resources.x402.map((p: any) => [p.amount_usdc, p.state])).toEqual([['1.913711', 'refused'], ['1.913744', 'delivered']]);
  });

  it('price changed above the ceiling: the window shows paid 0 (the refused one is not counted) → confirmed → paid once', async () => {
    st.gw = { calls: [], sendAmount: '1913711', sendRefuse: ['2500000'] };
    const orig = fake.chrome.windows.create;
    fake.chrome.windows.create = async () => ({ id: 83 });
    const jobP = mock.next((m) => m.type === 'e2e.job');
    const { q, v } = await signed('2.296454');
    const op = await until(async () => { const o = await call({ cmd: 'op', request_id: q.request_id }); return o.reprice && o; });
    fake.chrome.windows.create = orig;
    // 2.75 = 2.5 × 1.1: nothing counted as paid (with the refused 1.913711 counted it would be 4.855 > the agent's 4)
    expect(op.reprice).toMatchObject({ price_usdc: '2.5', approved_usdc: '2.296454', new_cap_usdc: '2.75', max_usdc: '4' });
    expect(sendCalls().filter((c) => c.sig)).toHaveLength(1); // only the refused one
    await call({ cmd: 'repriceDecide', request_id: q.request_id, accept: true });
    const job = (await jobP).job;
    expect(job.steps).toEqual([{ network: 'tron', txid: v.tx.txID, external: true }]);
    expect(sendCalls().filter((c) => c.sig)).toHaveLength(2);
    mock.push({ type: 'e2e.job.update', id: 'r83', job_id: job.job_id, step: 0, state: 'confirmed', txid: v.tx.txID });
    const fin = await finished(q.request_id, 'confirmed');
    expect(fin.request.resources.x402.map((p: any) => [p.amount_usdc, p.state])).toEqual([['1.913711', 'refused'], ['2.500000', 'delivered']]);
  });
});
