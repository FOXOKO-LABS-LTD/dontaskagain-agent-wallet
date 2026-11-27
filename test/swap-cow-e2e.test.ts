// Package A end-to-end in E2E mode (the mock Signer as the mailbox and the send-job executor, a mock CoW order book and
// a mock RPC on loopback, Chainlink from a table; nothing leaves the process): agent → wallet window → «Sign» → a send job
// with the exact approve → confirmed → the signed order to the order book (uid, signature checked like the real one) →
// the tick follows it → `fulfilled` → the agent gets `confirmed` with the full `swap` block; `expired` → failed
// ORDER_EXPIRED; selling AVAX by EthFlow → expired → `refund_needed` → «Return funds» (its own window, invalidateOrder
// of exactly this order) → refunded. Optimism and Velora are refused before the queue; at most N open orders.
import { installFakeChrome } from './helpers/fake-chrome';
import { startMockSigner, type MockState } from './helpers/mock-signer';
import { cowHandler, cowMock, feedTable, pairKey, signerOf } from './helpers/cow-mock';
import { hdAddresses, seedFromMnemonic } from '../src/lib/wallet/derive';
import { b64u, decrypt, generateKeys, nowAt, pairProof, parseBundle, seal, verifyEnvelope, type KeyPair } from '../src/lib/e2e/crypto';
import { randomBytes } from '../src/lib/bytes';
import { decodeTx } from '../src/lib/evm/tx';
import { decodeEthFlowCall } from '../src/lib/cow/ethflow';
import cfg from '../src/config/swap_evm.json';

const ABOUT = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const A0 = hdAddresses(seedFromMnemonic(ABOUT), 0);
const PW = 'correct horse battery';
const E = 10n ** 18n;
const USDT_ARB = '0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9', USDC_ARB = '0xaf88d065e77c8cC2239327C5EDb3A432268e5831';
const USDC_AVAX = '0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E', WAVAX = cfg.cow.wrapped_native['evm:43114'];
const cow = cowMock();
const st: MockState = {
  accounts: { [A0.tron]: { exists: true, balanceSun: 10_000_000, energy: 0, freeNet: 600, usdt: 0n } }, usdcMicro: 0n, coverPrice: '0.48', energyUsed: 40_000, e2eMode: 'on',
  evm: { native: { 42161: E / 100n, 43114: 5n * E }, usdc: { 42161: 0n, 43114: 0n }, usdt: { 42161: 600_000_000n }, allowance: { 42161: 0n } }, ethFlowOrders: {},
};
st.cow = cowHandler(cow);
cow.quotes[pairKey(USDT_ARB, USDC_ARB)] = { sell: '249992732', fee: '7268', buy: '249873355' };
cow.quotes[pairKey(WAVAX, USDC_AVAX)] = { sell: '1990000000000000000', fee: '10000000000000000', buy: '12935000' };
const prices = { 'evm:42161': { USDT: 100_000_000n, USDC: 100_000_000n, ETH: 300_000_000_000n }, 'evm:43114': { AVAX: 650_000_000n, USDC: 100_000_000n, USDT: 100_000_000n } };
const fake = installFakeChrome();
const call = fake.call;
let mock: Awaited<ReturnType<typeof startMockSigner>>;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(f: () => T | undefined | null | false | Promise<T | undefined | null | false>, ms = 10_000): Promise<T> {
  const t0 = Date.now();
  for (;;) { const v = await f(); if (v) return v; if (Date.now() - t0 > ms) throw new Error('until: timeout'); await wait(25); }
}
const envOf = (cmd: string, k: string) => new RegExp(`${k}=([^ ']+)`).exec(cmd)?.[1] ?? '';

class Agent {
  keys: KeyPair = generateKeys(); seq = 0;
  constructor(public id: string, public wallet: string) {}
  get w() { return parseBundle(this.wallet); }
  env(payload: any) { return seal({ wallet_id: 'wal_test', from: this.id, to: 'wallet', payload, senderSigPriv: this.keys.sig_priv, recipientKex: this.w.kex }); }
  async send(payload: any) {
    const seq = 5000 + ++this.seq;
    const acked = mock.next((m) => m.type === 'e2e.ack' && Array.isArray(m.seqs) && m.seqs.includes(seq));
    mock.push({ type: 'e2e.envelope', id: `s${this.seq}`, seq, envelope: await this.env(payload) });
    await acked;
  }
  async inbox(): Promise<any[]> {
    const out = [];
    for (const e of mock.e2eSent.filter((x) => x.to === this.id)) { expect(verifyEnvelope(e, this.w.sig)).toBe(true); out.push(await decrypt(e, this.keys.kex_priv)); }
    return out;
  }
  swap(o: any = {}) {
    const now = Date.now();
    return { t: 'request', request_id: `awr_${b64u(randomBytes(12))}`, client_request_id: `crid-${b64u(randomBytes(6))}`, created_at: nowAt(new Date(now)), expires_at: nowAt(new Date(now + 1_800_000)),
      type: 'swap', network: 'evm:42161', asset_in: 'USDT', asset_out: 'USDC', amount_in: '250', slippage_bps: 50, valid_for_sec: 600, reason: 'USDC для оплаты счёта', ...o };
  }
}

beforeAll(async () => {
  mock = await startMockSigner(st);
  await import('../src/background/index');
  const { ChainlinkReader } = await import('../src/lib/chainlink');
  (await import('../src/background/swap')).setChainlink(new ChainlinkReader(() => ['https://feed-a.example', 'https://feed-b.example'], feedTable(prices)));
  (await import('../src/background/swapEvm')).setCowApi(`${mock.url}/cowdirect`);
});
afterAll(async () => { await call({ cmd: 'disconnect' }).catch(() => {}); await mock.close(); });

describe('CoW swap — E2E, agent → wallet → order book → status', () => {
  let agent!: Agent;
  const statusOf = (rid: string, want: string) => until(async () => (await agent.inbox()).reverse().find((x) => x.t === 'status' && x.request?.request_id === rid && x.request.status === want));
  const errOf = (rid: string) => until(async () => (await agent.inbox()).find((x) => x.t === 'error' && x.ref === rid));
  const track = async () => (await import('../src/background/swapEvm')).trackSwapEvm();

  it('a paired agent', async () => {
    await call({ cmd: 'createWallet', mnemonic: ABOUT, password: PW });
    const main = (await call({ cmd: 'status' })).accounts[0].id;
    await call({ cmd: 'settings', patch: { signer_url: mock.url, e2e_tron_node: mock.url, e2e_reads: 'direct', e2e_rpc: { 42161: `${mock.url}/rpc/42161`, 43114: `${mock.url}/rpc/43114`, 10: `${mock.url}/rpc/10` } } });
    await call({ cmd: 'e2eEnable', on: true });
    const sync = mock.next((m) => m.type === 'wallet.sync' && m.doc?.mode === 'e2e');
    await call({ cmd: 'connect' });
    const d = await sync;
    const r = await call({ cmd: 'agentCreate', name: 'claude-swap', accounts: [main], launch: 'npx' });
    agent = new Agent(r.id, envOf(r.claude, 'DAA_WALLET'));
    const sig = b64u(agent.keys.sig), kex = b64u(agent.keys.kex);
    await agent.send({ t: 'pair', agent_id: agent.id, keys: { sig, kex }, wallet_fp: d.doc.e2e.fp, proof: pairProof(envOf(r.claude, 'DAA_PAIR'), { wallet_id: 'wal_test', agent_id: agent.id, sig, kex, wallet_fp: d.doc.e2e.fp }), client: { name: 't', version: '0' } });
    await until(async () => (await agent.inbox()).find((x) => x.t === 'paired'));
  });

  it('refused before the queue: Optimism (SWAP_NO_ROUTE + hint), Velora, a recipient field', async () => {
    const op = agent.swap({ network: 'evm:10' });
    await agent.send(op);
    const e1 = await errOf(op.request_id);
    expect(e1).toMatchObject({ code: 'SWAP_NO_ROUTE' });
    expect(String(e1.detail.hint)).toMatch(/Optimism/);
    const ve = agent.swap({ provider: 'velora' });
    await agent.send(ve);
    expect(await errOf(ve.request_id)).toMatchObject({ code: 'PROVIDER_UNSUPPORTED', detail: { supported: ['cow'] } });
    const rc = agent.swap({ receiver: '0x0000000000000000000000000000000000000bad' });
    await agent.send(rc);
    expect(await errOf(rc.request_id)).toMatchObject({ code: 'BAD_REQUEST' });
    expect(await call({ cmd: 'requests' })).toEqual([]);
  });

  let rid = '';
  it('sign → a job with the exact approve → confirmed → the order to the order book (uid, signature) → open', async () => {
    const q = agent.swap();
    rid = q.request_id;
    await agent.send(q);
    await until(async () => (await call({ cmd: 'requests' })).find((x: any) => x.request_id === rid));
    const v = await call({ cmd: 'prepare', request_id: rid });
    expect(v.blocked).toBeNull();
    expect(v.e2e).toMatchObject({ mode: 'agent' });
    expect(v.swap_evm.steps.map((x: any) => x.step)).toEqual(['approve']);
    await wait(1600);
    const jobP = mock.next((m) => m.type === 'e2e.job');
    expect((await call({ cmd: 'sign', request_id: rid, addressChecked: false, build_id: v.build_id })).status).toBe('signed');
    const job = (await jobP).job;
    expect(job.steps).toHaveLength(1);
    const d = await decodeTx(job.steps[0].signed.raw);
    expect(d).toMatchObject({ to: USDT_ARB, call: { fn: 'approve', spender: cfg.cow.vault_relayer, amount: 250_000_000n }, from: A0.evm });
    expect(cow.posted).toHaveLength(0); // never before the approve is in a block
    mock.push({ type: 'e2e.job.update', id: 'j1', job_id: job.job_id, step: 0, state: 'confirmed', txid: d.hash });
    await until(() => cow.posted.length === 1);
    const p = cow.posted[0];
    expect(p.uid).toBe(v.swap_evm.uid);
    expect(await signerOf(p)).toBe(A0.evm);
    expect(p).toMatchObject({ from: A0.evm, receiver: A0.evm, signingScheme: 'eip712', feeAmount: '0', sellAmount: '250000000', buyAmount: '248623988', quoteId: 4242,
      appData: '{"appCode":"dontaskagain","metadata":{"quote":{"slippageBips":50}},"version":"1.6.0"}' });
    const b = await statusOf(rid, 'broadcast');
    await until(async () => (await agent.inbox()).find((x) => x.t === 'status' && x.request?.request_id === rid && x.request.swap?.state === 'open'));
    expect(b.request.swap).toMatchObject({ provider: 'cow', network: 'evm:42161', uid: v.swap_evm.uid, kind: 'erc20' });
  });

  it('the tick: fulfilled → confirmed with the executed amounts and the settlement tx; the full swap block for the agent', async () => {
    const uid = cow.posted[0].uid;
    cow.orders[uid] = { ...cow.orders[uid], status: 'fulfilled', executedSellAmount: '250000000', executedBuyAmount: '249700000' };
    expect(await track()).toBeGreaterThan(0);
    const c = await statusOf(rid, 'confirmed');
    expect(c.request.swap).toMatchObject({ state: 'filled', provider_status: 'fulfilled', executed_buy_raw: '249700000', executed_buy: '249.7', settlement_tx: '0x' + 'ab'.repeat(32),
      order: { receiver: A0.evm }, app_data_hash: cow.posted[0].appDataHash, fee: { integrator_bps: 0, integrator_amount: '0' }, quote: { id: 4242 }, reference: { source: 'chainlink', confirmed: true } });
    expect(c.request.swap.steps).toEqual([expect.objectContaining({ step: 'approve', status: 'confirmed' })]);
    const op = await call({ cmd: 'op', request_id: rid });
    expect(op.steps.map((x: any) => [x.key, x.state])).toEqual([['approve', 'done'], ['submit', 'done'], ['fill', 'done']]);
  });

  it('expired unfilled → failed ORDER_EXPIRED (no refund for an ERC-20 order: nothing left the account)', async () => {
    st.evm!.allowance![42161] = 250_000_000n; // the old approve is still exactly the amount → no approve step
    const q = agent.swap({ client_request_id: 'crid-expire-1' });
    await agent.send(q);
    await until(async () => (await call({ cmd: 'requests' })).find((x: any) => x.request_id === q.request_id));
    const v = await call({ cmd: 'prepare', request_id: q.request_id });
    expect(v.swap_evm.steps).toEqual([]);
    expect(v.swap_evm.approve).toMatchObject({ needed: false });
    await wait(1600);
    await call({ cmd: 'sign', request_id: q.request_id, addressChecked: false, build_id: v.build_id });
    await until(() => cow.posted.length === 2);
    const uid = cow.posted[1].uid;
    cow.orders[uid] = { ...cow.orders[uid], status: 'expired' };
    await track();
    const f = await statusOf(q.request_id, 'failed');
    expect(f.request.error).toMatchObject({ code: 'ORDER_EXPIRED' });
    expect(f.request.swap).toMatchObject({ state: 'expired', provider_status: 'expired' });
  });

  it('at most N open orders of an account and network (TOO_MANY_OPEN_ORDERS before the queue)', async () => {
    const { LIMITS } = await import('../src/lib/cow/plan');
    const keep = LIMITS.max_open_orders;
    (LIMITS as any).max_open_orders = 0;
    const q = agent.swap({ client_request_id: 'crid-limit-1' });
    await agent.send(q);
    expect(await errOf(q.request_id)).toMatchObject({ code: 'TOO_MANY_OPEN_ORDERS' });
    (LIMITS as any).max_open_orders = keep;
  });

  it('AVAX by EthFlow: one transaction createOrder (value = amount) → open → expired → refund_needed → «Return funds» → refunded', async () => {
    const q = agent.swap({ network: 'evm:43114', asset_in: 'AVAX', asset_out: 'USDC', amount_in: '2', client_request_id: 'crid-avax-1' });
    await agent.send(q);
    await until(async () => (await call({ cmd: 'requests' })).find((x: any) => x.request_id === q.request_id));
    const v = await call({ cmd: 'prepare', request_id: q.request_id });
    expect(v.blocked).toBeNull();
    expect(v.swap_evm).toMatchObject({ kind: 'eth_flow', approve: { needed: false } });
    expect(v.swap_evm.steps.map((x: any) => x.step)).toEqual(['eth_flow']);
    expect(v.swap_evm.uid.endsWith('ba3cb449bd2b4adddbc894d8697f5170800eadecffffffff')).toBe(true);
    await wait(1600);
    const jobP = mock.next((m) => m.type === 'e2e.job');
    await call({ cmd: 'sign', request_id: q.request_id, addressChecked: false, build_id: v.build_id });
    const job = (await jobP).job;
    const d = await decodeTx(job.steps[0].signed.raw);
    expect(d.to).toBe(cfg.cow.eth_flow);
    expect(d.value).toBe(2n * E);
    const c = decodeEthFlowCall(d.data)!;
    expect(c.fn).toBe('createOrder');
    expect(c.d).toMatchObject({ receiver: A0.evm, buyToken: USDC_AVAX, sellAmount: (2n * E).toString(), buyAmount: '12870325', feeAmount: '0', quoteId: '4242' });
    mock.push({ type: 'e2e.job.update', id: 'j2', job_id: job.job_id, step: 0, state: 'confirmed', txid: d.hash });
    await until(async () => (await agent.inbox()).find((x) => x.t === 'status' && x.request?.request_id === q.request_id && x.request.swap?.state === 'open'));
    expect(cow.posted).toHaveLength(2); // EthFlow: no order is posted, the contract places it
    // the order book knows it; it expires unfilled
    const uid = v.swap_evm.uid;
    cow.orders[uid] = { uid, status: 'expired', executedSellAmount: '0', executedBuyAmount: '0', ethflowData: { userValidTo: c.d.validTo, refundTxHash: null } };
    await track();
    const f = await statusOf(q.request_id, 'failed');
    expect(f.request.error).toMatchObject({ code: 'ORDER_EXPIRED', detail: { refund_needed: true } });
    expect(f.request.swap.state).toBe('refund_needed');
    let op = await call({ cmd: 'op', request_id: q.request_id });
    expect(op.refund).toEqual({ available: true, state: 'refund_needed' });
    // «Return funds»: EthFlow still holds it for the account, its time is over
    st.ethFlowOrders![v.swap_evm.digest.toLowerCase()] = { owner: A0.evm, validTo: Math.floor(Date.now() / 1000) - 60 };
    const rv = await call({ cmd: 'swapRefundPrepare', request_id: q.request_id });
    expect(rv.blocked).toBeNull();
    expect(rv.type).toBe('swap_refund');
    expect(rv.swap_refund).toMatchObject({ parent_request_id: q.request_id, asset: 'AVAX', amount: '2', uid });
    await wait(1100);
    const rjobP = mock.next((m) => m.type === 'e2e.job');
    const rs = await call({ cmd: 'swapRefundSign', key: rv.key, build_id: rv.build_id });
    expect(rs.status).toBe('submitted');
    const rjob = (await rjobP).job;
    const rd = await decodeTx(rjob.steps[0].signed.raw);
    expect(rd).toMatchObject({ to: cfg.cow.eth_flow, value: 0n, from: A0.evm });
    const rc = decodeEthFlowCall(rd.data)!;
    expect(rc.fn).toBe('invalidateOrder');
    expect(rc.d).toEqual(c.d); // exactly the order of this swap
    await until(async () => (await call({ cmd: 'op', request_id: q.request_id })).refund?.state === 'refunding');
    mock.push({ type: 'e2e.job.update', id: 'j3', job_id: rjob.job_id, step: 0, state: 'confirmed', txid: rd.hash });
    await until(async () => { await track(); return (await call({ cmd: 'op', request_id: q.request_id })).refund?.state === 'refunded'; });
    op = await call({ cmd: 'op', request_id: q.request_id });
    expect(op.steps.find((x: any) => x.key === 'refund')).toMatchObject({ state: 'done' });
    const last = await until(async () => (await agent.inbox()).reverse().find((x) => x.t === 'status' && x.request?.request_id === q.request_id && x.request.swap?.state === 'refunded'));
    expect(last.request.swap.refund).toMatchObject({ state: 'refunded', by: 'human' });
    // a second refund of the same order is refused (EthFlow says invalidated)
    st.ethFlowOrders![v.swap_evm.digest.toLowerCase()] = { owner: '0xffffffffffffffffffffffffffffffffffffffff', validTo: 1 };
    await expect(call({ cmd: 'swapRefundPrepare', request_id: q.request_id })).rejects.toThrow(/REFUND_UNAVAILABLE|REFUND_DONE/);
  });
});
