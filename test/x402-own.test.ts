// x402_pay with the human's own Signer (the old mode, 0.3.24): the Signer sends request.new with the raw 402 in the
// intent; the wallet decodes and checks it itself (never the Signer's choice), shows the same window and answers
// request.sign {signed:{network, accept_index, payment_payload, payment_signature}} — the Signer checks it again and
// follows the nonce. A Signer that put a payTo / amount of its own into the intent changes nothing: the 402 decides.
import { installFakeChrome } from './helpers/fake-chrome';
import { startMockSigner, type MockState } from './helpers/mock-signer';
import { hdAddresses, seedFromMnemonic } from '../src/lib/wallet/derive';
import { bytesToBase64, utf8 } from '../src/lib/bytes';

const ABOUT = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const A0 = hdAddresses(seedFromMnemonic(ABOUT), 0);
const BASE_USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', PAY_TO = '0x209693Bc6afc0C5328bA36FaF03C514EF312287C';
const st: MockState = {
  accounts: { [A0.tron]: { exists: true, balanceSun: 10_000_000, energy: 0, freeNet: 600, usdt: 0n } },
  usdcMicro: 0n, coverPrice: '0.48', energyUsed: 40_000, evm: { native: { 8453: 10n ** 16n }, usdc: { 8453: 1_000_000n } },
};
const fake = installFakeChrome();
const call = fake.call;
let mock: Awaited<ReturnType<typeof startMockSigner>>;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const pr = { x402Version: 2, resource: { url: 'https://api.example.com/v1/report' }, accepts: [{ scheme: 'exact', network: 'eip155:8453', amount: '25000', asset: BASE_USDC, payTo: PAY_TO, maxTimeoutSeconds: 60, extra: { name: 'USD Coin', version: '2' } }] };
const b64 = (v: unknown) => bytesToBase64(utf8(JSON.stringify(v)));

beforeAll(async () => { mock = await startMockSigner(st); await import('../src/background/index'); });
afterAll(async () => { await call({ cmd: 'disconnect' }).catch(() => {}); await mock.close(); });

describe('x402_pay with the own Signer', () => {
  it('request.new → the window from the raw 402 → request.sign with the signed payment only', async () => {
    await call({ cmd: 'createWallet', mnemonic: ABOUT, password: 'correct horse battery' });
    const main = (await call({ cmd: 'status' })).accounts[0].id;
    await call({ cmd: 'settings', patch: { signer_url: mock.url } });
    const sync = mock.next((m) => m.type === 'wallet.sync');
    await call({ cmd: 'connect' });
    await sync;
    const agentId = (await call({ cmd: 'agentCreate', name: 'claude-own', accounts: [main] })).id;
    await call({ cmd: 'agentUpdate', id: agentId, patch: { x402_max_per_request: '2' } });
    const doc = mock.docs.at(-1).doc;
    expect(doc.agents[agentId]).toMatchObject({ allowed_types: expect.arrayContaining(['x402_pay']), x402_max_per_request: '2' });
    // the Signer's own words in the intent (a forged payTo / amount) are not what is signed
    mock.push({ type: 'request.new', id: 'n-x1', request: { request_id: 'awr_x402own1', agent: { id: agentId, name: 'claude-own' }, account: { id: main, name: 'main' }, type: 'x402_pay', network: '',
      intent: { url: 'https://api.example.com/v1/report?id=7', method: 'POST', origin: 'https://api.example.com', max_amount: '0.05', payment_required: b64(pr), to: '0x000000000000000000000000000000000000dEaD', amount: '0.000001' },
      reason: 'отчёт 7', status: 'pending', created_at: new Date().toISOString(), expires_at: new Date(Date.now() + 600_000).toISOString() } });
    await wait(200);
    const v = await call({ cmd: 'prepare', request_id: 'awr_x402own1' });
    expect(v.blocked).toBeNull();
    expect(v.x402).toMatchObject({ pay_to: PAY_TO, amount: '0.025000', method: 'POST', network: 'evm:8453', cap: '2' });
    expect(v.e2e).toBeUndefined();
    await wait(v.x402.delay_ms + 50);
    const sign = mock.next((m) => m.type === 'request.sign' && m.request_id === 'awr_x402own1');
    expect((await call({ cmd: 'sign', request_id: 'awr_x402own1', addressChecked: false })).status).toBe('signed');
    const m = await sign;
    expect(m.decision).toMatchObject({ by: 'human', rule: null });
    expect(m.signed).toMatchObject({ network: 'evm:8453', accept_index: 0 });
    expect(m.x402).toBeUndefined(); // the Signer builds its own result after its checks
    const pp = JSON.parse(Buffer.from(m.signed.payment_signature, 'base64').toString());
    expect(pp).toEqual(m.signed.payment_payload);
    expect(pp.payload.authorization).toMatchObject({ from: A0.evm, to: PAY_TO, value: '25000' });
    // over the agent's ceiling: blocked in the window (the Signer refuses it before too)
    mock.push({ type: 'request.new', id: 'n-x2', request: { request_id: 'awr_x402own2', agent: { id: agentId, name: 'claude-own' }, account: { id: main, name: 'main' }, type: 'x402_pay', network: 'evm:8453',
      intent: { url: 'https://api.example.com/v1/report', method: 'GET', max_amount: '9', payment_required: { ...pr, accepts: [{ ...pr.accepts[0], amount: '3000000' }] } },
      reason: 'big', status: 'pending', created_at: new Date().toISOString(), expires_at: new Date(Date.now() + 600_000).toISOString() } });
    await wait(200);
    const v2 = await call({ cmd: 'prepare', request_id: 'awr_x402own2' });
    expect(v2.blocked).toMatchObject({ code: 'X402_OVER_CAP', detail: { cap: '2', amount: '3.000000' } });
    const rej = mock.next((x) => x.type === 'request.reject' && x.request_id === 'awr_x402own2');
    await call({ cmd: 'reject', request_id: 'awr_x402own2' });
    expect(await rej).toMatchObject({ reason_code: 'unsafe', detail: { code: 'X402_OVER_CAP' } });
  });
});
