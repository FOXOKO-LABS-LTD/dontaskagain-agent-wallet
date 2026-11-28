// x402_pay through the service worker (0.3.24) against the mock Signer, nothing leaves the process: an E2E agent asks
// to pay a seller's 402 → refusals before the window come back as the agent's error (X402_OVER_CAP with the sum and the
// ceiling, X402_PENDING_EXISTS, X402_UNSAFE) → the window shows to whom / for what / how much / how long with its plates →
// «Sign» only after the window's delay → the agent gets the PAYMENT-SIGNATURE value (a valid EIP-3009 authorization of
// exactly the seller's terms) → the nonce used on chain → confirmed; not used → X402_UNUSED_EXPIRED. The seller memory
// warns about another address. The own-Signer mode: request.new → the same window → request.sign {signed:{…}}.
import { installFakeChrome } from './helpers/fake-chrome';
import { startMockSigner, type MockState } from './helpers/mock-signer';
import { hdAddresses, seedFromMnemonic } from '../src/lib/wallet/derive';
import { b64u, decrypt, generateKeys, nowAt, pairProof, parseBundle, seal, verifyEnvelope, type KeyPair } from '../src/lib/e2e/crypto';
import { bytesToBase64, randomBytes, utf8 } from '../src/lib/bytes';
import { getAddress, recoverTypedDataAddress } from 'viem';
import { AUTH_TYPES } from '../src/lib/x402/pay';

const ABOUT = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const A0 = hdAddresses(seedFromMnemonic(ABOUT), 0);
const PW = 'correct horse battery';
const BASE_USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const PAY_TO = '0x209693Bc6afc0C5328bA36FaF03C514EF312287C', PAY_TO2 = getAddress('0x3214a0bf8a5be0d3f2a9f1d2c3b4a5968776b67c');
const E = 10n ** 18n;
const st: MockState = {
  accounts: { [A0.tron]: { exists: true, balanceSun: 10_000_000, energy: 0, freeNet: 600, usdt: 0n } },
  usdcMicro: 0n, coverPrice: '0.48', energyUsed: 40_000, e2eMode: 'on',
  evm: { native: { 8453: E / 100n }, usdc: { 8453: 3_000_000n, 137: 0n } }, x402Used: [],
};
const fake = installFakeChrome();
const call = fake.call;
let mock: Awaited<ReturnType<typeof startMockSigner>>;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(f: () => T | undefined | null | false | Promise<T | undefined | null | false>, ms = 8000): Promise<T> {
  const t0 = Date.now();
  for (;;) { const v = await f(); if (v) return v; if (Date.now() - t0 > ms) throw new Error('until: timeout'); await wait(20); }
}
const accept = (o: any = {}) => ({ scheme: 'exact', network: 'eip155:8453', amount: '10000', asset: BASE_USDC, payTo: PAY_TO, maxTimeoutSeconds: 120, extra: { name: 'USD Coin', version: '2' }, ...o });
const pr402 = (accepts: any[], o: any = {}) => ({ x402Version: 2, resource: { url: 'https://api.example.com/v1/report', description: 'Market report', serviceName: 'Example Data' }, accepts, extensions: { 'payment-identifier': { info: { required: false }, schema: {} } }, ...o });
const b64 = (v: unknown) => bytesToBase64(utf8(JSON.stringify(v)));

class Agent {
  keys: KeyPair = generateKeys(); seq = 0;
  constructor(public id: string, public wallet: string) {}
  get w() { return parseBundle(this.wallet); }
  env(payload: any) { return seal({ wallet_id: 'wal_test', from: this.id, to: 'wallet', payload, senderSigPriv: this.keys.sig_priv, recipientKex: this.w.kex }); }
  async send(payload: any) {
    const seq = 2000 + ++this.seq;
    const acked = mock.next((m) => m.type === 'e2e.ack' && Array.isArray(m.seqs) && m.seqs.includes(seq));
    mock.push({ type: 'e2e.envelope', id: `y${this.seq}`, seq, envelope: await this.env(payload) });
    await acked;
  }
  async inbox(): Promise<any[]> {
    const out = [];
    for (const e of mock.e2eSent.filter((x) => x.to === this.id)) { expect(verifyEnvelope(e, this.w.sig)).toBe(true); out.push(await decrypt(e, this.keys.kex_priv)); }
    return out;
  }
  pay(o: any = {}) {
    const now = Date.now();
    return { t: 'request', request_id: `awr_${b64u(randomBytes(12))}`, client_request_id: `crid-${b64u(randomBytes(6))}`, created_at: nowAt(new Date(now)), expires_at: nowAt(new Date(now + 600_000)),
      type: 'x402_pay', url: 'https://api.example.com/v1/report?id=42', method: 'GET', payment_required: b64(pr402([accept()])), max_amount: '0.05', reason: 'Отчёт по компании 42', ...o };
  }
}
const envOf = (cmd: string, k: string) => new RegExp(`${k}=([^ ']+)`).exec(cmd)?.[1] ?? '';

beforeAll(async () => { mock = await startMockSigner(st); await import('../src/background/index'); });
afterAll(async () => { await call({ cmd: 'disconnect' }).catch(() => {}); await mock.close(); });

describe('x402_pay end-to-end through the worker', () => {
  let agent!: Agent, main = '';
  const errOf = async (rid: string) => until(async () => (await agent.inbox()).find((x) => x.t === 'error' && x.ref === rid));

  it('a paired agent sees the ceiling and the networks the wallet pays in', async () => {
    await call({ cmd: 'createWallet', mnemonic: ABOUT, password: PW });
    main = (await call({ cmd: 'status' })).accounts[0].id;
    await call({ cmd: 'settings', patch: { signer_url: mock.url, e2e_tron_node: mock.url, e2e_reads: 'direct', e2e_rpc: { 8453: `${mock.url}/rpc/8453`, 137: `${mock.url}/rpc/137`, 84532: `${mock.url}/rpc/84532` } } });
    await call({ cmd: 'e2eEnable', on: true });
    const sync = mock.next((m) => m.type === 'wallet.sync' && m.doc?.mode === 'e2e');
    await call({ cmd: 'connect' });
    const d = await sync;
    const r = await call({ cmd: 'agentCreate', name: 'claude-pay', accounts: [main], launch: 'npx' });
    agent = new Agent(r.id, envOf(r.claude, 'DAA_WALLET'));
    const sig = b64u(agent.keys.sig), kex = b64u(agent.keys.kex);
    await agent.send({ t: 'pair', agent_id: agent.id, keys: { sig, kex }, wallet_fp: d.doc.e2e.fp, proof: pairProof(envOf(r.claude, 'DAA_PAIR'), { wallet_id: 'wal_test', agent_id: agent.id, sig, kex, wallet_fp: d.doc.e2e.fp }), client: { name: 't', version: '0' } });
    await until(async () => (await agent.inbox()).find((x) => x.t === 'paired'));
    expect((await call({ cmd: 'status' })).agents.find((a: any) => a.id === agent.id).allowed_types).toContain('x402_pay');
    const view = await decrypt(mock.docs.at(-1).views[agent.id], agent.keys.kex_priv);
    expect(view.agent.x402_max_per_request).toBe('1');
    expect(view.x402_networks).toEqual(expect.arrayContaining(['evm:8453', 'evm:137']));
    expect(view.x402_networks).not.toContain('evm:84532');
  });

  it('refused before the window: over the ceiling (sum, ceiling, what to tell the human), a wrong domain', async () => {
    const over = agent.pay({ payment_required: b64(pr402([accept({ amount: '2500000' })])), max_amount: '5' });
    await agent.send(over);
    expect((await errOf(over.request_id))).toMatchObject({ code: 'X402_OVER_CAP', detail: { amount: '2.500000', cap: '1', asset: 'USDC' } });
    expect((await errOf(over.request_id)).detail.tell_human).toContain('raise the x402 payment ceiling');
    const bad = agent.pay({ payment_required: b64(pr402([accept({ extra: { name: 'USDC', version: '2' } })])) });
    await agent.send(bad);
    expect((await errOf(bad.request_id)).code).toBe('X402_UNSAFE');
    expect(await call({ cmd: 'requests' })).toEqual([]);
  });

  let rid = '';
  it('the window: to whom, for what, how much, how long; plates; one pending payment per agent', async () => {
    const p = agent.pay();
    rid = p.request_id;
    await agent.send(p);
    const row = await until(async () => (await call({ cmd: 'requests' })).find((x: any) => x.request_id === rid));
    expect(row).toMatchObject({ type: 'x402_pay', network: 'evm:8453', intent: { amount: '0.010000', asset: 'USDC', to: PAY_TO } });
    const second = agent.pay();
    await agent.send(second);
    expect(await errOf(second.request_id)).toMatchObject({ code: 'X402_PENDING_EXISTS', detail: { request_id: rid } });
    const v = await call({ cmd: 'prepare', request_id: rid });
    expect(v.blocked).toBeNull();
    expect(v.type).toBe('x402_pay');
    expect(v.x402).toMatchObject({ site: 'example.com', host: 'api.example.com', method: 'GET', url: 'https://api.example.com/v1/report?id=42', pay_to: PAY_TO, network: 'evm:8453', amount: '0.010000',
      usd: '0.01', balance: '3', flow: 'authorization', testnet: false, valid_seconds: 120, service_name: 'Example Data', description: 'Market report', seen: { first_time: true }, delay_ms: 3000, cap: '1' });
    expect(v.e2e).toMatchObject({ mode: 'agent' });
    // too fast: the window's delay holds also in the worker
    await expect(call({ cmd: 'sign', request_id: rid, addressChecked: false })).rejects.toThrow(/TOO_FAST/);
  });

  let x402: any;
  it('«Sign» after the delay → the agent gets a PAYMENT-SIGNATURE of exactly the seller\'s terms', async () => {
    await call({ cmd: 'prepare', request_id: rid });
    await wait(3100);
    expect((await call({ cmd: 'sign', request_id: rid, addressChecked: false })).status).toBe('signed');
    const s = await until(async () => (await agent.inbox()).find((x) => x.t === 'status' && x.request?.request_id === rid && x.request.status === 'signed'));
    x402 = s.request.x402;
    expect(x402).toMatchObject({ x402_version: 2, header_name: 'PAYMENT-SIGNATURE', network: 'evm:8453', caip2: 'eip155:8453', asset: 'USDC', amount: '0.010000', amount_raw: '10000', pay_to: PAY_TO, payer: A0.evm,
      url: 'https://api.example.com/v1/report?id=42', method: 'GET', accept_index: 0, payment_flow: 'authorization', settle_tx: null });
    expect(x402.payment_identifier).toMatch(/^pay_[A-Za-z0-9_-]{32}$/);
    const pp = JSON.parse(Buffer.from(x402.payment_signature, 'base64').toString());
    expect(pp.accepted).toEqual(accept());
    expect(pp.resource.url).toBe('https://api.example.com/v1/report');
    expect(pp.extensions['payment-identifier'].info.id).toBe(x402.payment_identifier);
    const a = pp.payload.authorization;
    expect(a).toMatchObject({ from: A0.evm, to: PAY_TO, value: '10000', nonce: x402.nonce });
    expect(Number(a.validBefore) - Number(a.validAfter)).toBe(720);
    const signer = await recoverTypedDataAddress({ domain: { name: 'USD Coin', version: '2', chainId: 8453, verifyingContract: BASE_USDC }, types: AUTH_TYPES, primaryType: 'TransferWithAuthorization',
      message: { ...a, value: BigInt(a.value), validAfter: BigInt(a.validAfter), validBefore: BigInt(a.validBefore) }, signature: pp.payload.signature });
    expect(signer).toBe(A0.evm);
    expect(s.request.x402_raw).toBeUndefined();
    expect(JSON.stringify(s.request)).not.toContain('x402_raw');
    // nothing of the payment reached the Signer in plaintext
    expect(JSON.stringify(mock.received)).not.toContain(x402.nonce.slice(2, 40));
  });

  it('the nonce used on chain → confirmed (settle tx from AuthorizationUsed)', async () => {
    const { trackX402, AUTHORIZATION_USED_TOPIC, resetX402Tracking } = await import('../src/background/x402pay');
    expect(await trackX402()).toBe(0); // not used yet
    resetX402Tracking(); // 0.3.27: a payment is read at most once a minute
    st.x402Used = [x402.nonce.toLowerCase()];
    st.head = 0x100;
    st.logs = { 8453: [{ address: BASE_USDC, blockNumber: '0x90', transactionHash: '0x' + 'ab'.repeat(32), topics: [AUTHORIZATION_USED_TOPIC, '0x' + A0.evm.slice(2).toLowerCase().padStart(64, '0'), x402.nonce.toLowerCase()] }] };
    expect(await trackX402()).toBe(1);
    const s = await until(async () => (await agent.inbox()).find((x) => x.t === 'status' && x.request?.request_id === rid && x.request.status === 'confirmed'));
    expect(s.request.x402).toMatchObject({ settle_tx: '0x' + 'ab'.repeat(32) });
    const op = await call({ cmd: 'op', request_id: rid });
    expect(op.status).toBe('confirmed');
    expect(op.steps.map((x: any) => [x.key, x.state])).toEqual([['sign', 'done'], ['use', 'done']]);
  });

  it('the seller memory: the same site with another payTo → a red plate; not used → X402_UNUSED_EXPIRED', async () => {
    const p = agent.pay({ payment_required: b64(pr402([accept({ payTo: PAY_TO2 })])) });
    await agent.send(p);
    await until(async () => (await call({ cmd: 'requests' })).find((x: any) => x.request_id === p.request_id)).catch(async (e) => { throw new Error(e.message + JSON.stringify((await agent.inbox()).filter((x) => x.ref === p.request_id || x.request?.request_id === p.request_id))); });
    const v = await call({ cmd: 'prepare', request_id: p.request_id });
    expect(v.x402.seen).toMatchObject({ first_time: true, known_site: true, other_before: [PAY_TO] });
    expect(v.x402.today.count).toBe(1);
    await wait(v.x402.delay_ms + 100);
    await call({ cmd: 'sign', request_id: p.request_id, addressChecked: false });
    const s = await until(async () => (await agent.inbox()).find((x) => x.t === 'status' && x.request?.request_id === p.request_id && x.request.status === 'signed'));
    const { trackX402 } = await import('../src/background/x402pay');
    expect(await trackX402(Date.parse(s.request.x402.valid_before) + 60_000)).toBe(0); // still within the grace
    expect(await trackX402(Date.parse(s.request.x402.valid_before) + 121_000)).toBe(1);
    const f = await until(async () => (await agent.inbox()).find((x) => x.t === 'status' && x.request?.request_id === p.request_id && x.request.status === 'failed'));
    expect(f.request.error.code).toBe('X402_UNUSED_EXPIRED');
    expect((await call({ cmd: 'op', request_id: p.request_id })).status_label).toMatch(/не использована|not used/);
    expect((await call({ cmd: 'x402Sellers' })).count).toBe(1);
    await call({ cmd: 'x402SellersReset', confirm: 'FORGET' });
    expect((await call({ cmd: 'x402Sellers' })).count).toBe(0);
  });

  it('the ceiling raised by the human lets a larger payment reach the window (still a window)', async () => {
    await call({ cmd: 'agentUpdate', id: agent.id, patch: { x402_max_per_request: '5' } });
    const view = await decrypt(mock.docs.at(-1).views[agent.id], agent.keys.kex_priv);
    expect(view.agent.x402_max_per_request).toBe('5');
    await expect(call({ cmd: 'agentUpdate', id: agent.id, patch: { x402_max_per_request: '500' } })).rejects.toThrow('BAD_CAP');
    const p = agent.pay({ payment_required: b64(pr402([accept({ amount: '2500000', payTo: PAY_TO })])), max_amount: '3' });
    await agent.send(p);
    await until(async () => (await call({ cmd: 'requests' })).find((x: any) => x.request_id === p.request_id));
    const v = await call({ cmd: 'prepare', request_id: p.request_id });
    expect(v.x402).toMatchObject({ amount: '2.500000', tone: 'warn', delay_ms: 3000 });
    await call({ cmd: 'reject', request_id: p.request_id });
    const r = await until(async () => (await agent.inbox()).find((x) => x.t === 'status' && x.request?.request_id === p.request_id && x.request.status === 'rejected'));
    expect(r.request.error.code).toBe('REJECTED_BY_HUMAN');
  });

  it('Base Sepolia only with the switch; the window marks it TEST NETWORK', async () => {
    const sep = (o = {}) => agent.pay({ payment_required: b64(pr402([accept({ network: 'eip155:84532', asset: '0x036CbD53842c5426634e7929541eC2318f3dCF7e', extra: { name: 'USDC', version: '2' } })])), ...o });
    const off = sep();
    await agent.send(off);
    expect(await errOf(off.request_id)).toMatchObject({ code: 'X402_UNSUPPORTED', detail: { reason: 'network:testnet_off' } });
    await call({ cmd: 'settings', patch: { x402_testnets: true } });
    const view = await decrypt(mock.docs.at(-1).views[agent.id], agent.keys.kex_priv);
    expect(view.x402_networks).toContain('evm:84532');
    st.evm!.usdc[84532] = 1_000_000n;
    const on = sep();
    await agent.send(on);
    await until(async () => (await call({ cmd: 'requests' })).find((x: any) => x.request_id === on.request_id));
    const v = await call({ cmd: 'prepare', request_id: on.request_id });
    expect(v.x402).toMatchObject({ testnet: true, network: 'evm:84532', network_name: 'Base Sepolia (test)' });
    await call({ cmd: 'reject', request_id: on.request_id });
    await call({ cmd: 'settings', patch: { x402_testnets: false } });
  });
});
