// Package A through the service worker, own Signer mode (the mock Signer on loopback, its relay to a mock CoW order
// book, a mock RPC, Chainlink from a table — nothing leaves the process): an agent's swap request arrives (request.new)
// → the window: network, give / get at least, the rate against Chainlink, fees (our 0), the recipient, the approve of
// exactly the amount → «Sign» → request.sign carries the order (EIP-712, recovers to the account), its appData, the uid
// and the approve transaction(s). USDT on Ethereum resets the allowance to 0 first. A quote > 5 % worse than Chainlink
// is blocked, > 2 % warns, no Chainlink → blocked; Optimism → no swap; a request naming another recipient → refused.
import { installFakeChrome } from './helpers/fake-chrome';
import { startMockSigner, type MockState } from './helpers/mock-signer';
import { cowHandler, cowMock, feedTable, pairKey, signerOf } from './helpers/cow-mock';
import { hdAddresses, seedFromMnemonic } from '../src/lib/wallet/derive';
import { decodeTx } from '../src/lib/evm/tx';
import { appDataHash } from '../src/lib/cow/appData';
import cfg from '../src/config/swap_evm.json';

const ABOUT = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const A0 = hdAddresses(seedFromMnemonic(ABOUT), 0);
const E = 10n ** 18n;
const USDT_ARB = '0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9', USDC_ARB = '0xaf88d065e77c8cC2239327C5EDb3A432268e5831';
const USDT_ETH = '0xdAC17F958D2ee523a2206206994597C13D831ec7', USDC_ETH = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';
const cow = cowMock();
const st: MockState = {
  accounts: { [A0.tron]: { exists: true, balanceSun: 10_000_000, energy: 0, freeNet: 600, usdt: 0n } }, usdcMicro: 0n, coverPrice: '0.48', energyUsed: 40_000,
  evm: { native: { 42161: E / 100n, 1: E / 10n }, usdc: { 42161: 0n, 1: 0n }, usdt: { 42161: 300_000_000n, 1: 500_000_000n }, allowance: { 42161: 0n, 1: 5n } },
};
st.cow = cowHandler(cow);
cow.quotes[pairKey(USDT_ARB, USDC_ARB)] = { sell: '249992732', fee: '7268', buy: '249873355' };
cow.quotes[pairKey(USDT_ETH, USDC_ETH)] = { sell: '99000000', fee: '1000000', buy: '98990000' };
const fake = installFakeChrome();
const call = fake.call;
let mock: Awaited<ReturnType<typeof startMockSigner>>;
const prices: Record<string, Record<string, bigint>> = { 'evm:42161': { USDT: 100_000_000n, USDC: 100_000_000n, ETH: 300_000_000_000n }, 'evm:1': { USDT: 100_000_000n, USDC: 100_000_000n, ETH: 300_000_000_000n } };

beforeAll(async () => {
  mock = await startMockSigner(st);
  await import('../src/background/index');
  const { ChainlinkReader } = await import('../src/lib/chainlink');
  (await import('../src/background/swap')).setChainlink(new ChainlinkReader(() => ['https://feed-a.example', 'https://feed-b.example'], feedTable(prices)));
});
afterAll(async () => { await call({ cmd: 'disconnect' }).catch(() => {}); await mock.close(); });

describe('CoW swap — own Signer', () => {
  let main = '', agentId = '';
  const swapReq = (id: string, network: string, intent: any) => ({ type: 'request.new', request: { request_id: id, type: 'swap', network, status: 'pending', agent: { id: agentId, name: 'claude' },
    account: { id: main, name: 'main' }, intent: { slippage_bps: 50, valid_for_sec: 600, provider: 'cow', recipient: A0.evm, ...intent }, reason: 'USDC для оплаты', expires_at: new Date(Date.now() + 3_600_000).toISOString() } });
  const push = async (m: any) => {
    mock.push(m);
    for (let i = 0; i < 100 && !(await call({ cmd: 'requests' })).some((r: any) => r.request_id === m.request.request_id); i++) await new Promise((r) => setTimeout(r, 50));
  };

  it('wallet, Signer, agent', async () => {
    await call({ cmd: 'createWallet', mnemonic: ABOUT, password: 'correct horse battery' });
    main = (await call({ cmd: 'status' })).accounts[0].id;
    await call({ cmd: 'settings', patch: { signer_url: mock.url } });
    const sync = mock.next((m) => m.type === 'wallet.sync');
    await call({ cmd: 'connect' });
    await sync;
    agentId = (await call({ cmd: 'agentCreate', name: 'claude', accounts: [main] })).id;
  });

  it('the window: network, give / get at least, rate vs Chainlink, fees (ours 0), recipient = the account, exact approve', async () => {
    await push(swapReq('awr_cow1', 'evm:42161', { asset_in: 'USDT', asset_out: 'USDC', amount_in: '250', amount_in_raw: '250000000' }));
    const v = await call({ cmd: 'prepare', request_id: 'awr_cow1' });
    expect(v.blocked).toBeNull();
    expect(v.type).toBe('swap');
    const s = v.swap_evm;
    expect(s).toMatchObject({ provider: 'cow', network: 'evm:42161', network_name: 'Arbitrum One', kind: 'erc20', asset_in: 'USDT', asset_out: 'USDC', amount_in: '250', amount_out: '249.873355',
      amount_out_min: '248.623988', recipient: A0.evm, fee: { integrator_bps: 0, integrator_amount: '0', protocol_bps: '0' }, approve: { needed: true, reset: false, spender: cfg.cow.vault_relayer, amount: '250', current_allowance: '0' } });
    expect(s.reference).toMatchObject({ confirmed: true, tone: 'ok', rpcs: 2 });
    expect(s.reference.deviation_bps).toBe(5); // 250 at $1 → 249.873 USDC
    expect(s.order).toMatchObject({ sellToken: USDT_ARB, buyToken: USDC_ARB, receiver: A0.evm, sellAmount: '250000000', buyAmount: '248623988', feeAmount: '0', kind: 'sell', partiallyFillable: false });
    expect(s.app_data).toBe('{"appCode":"dontaskagain","metadata":{"quote":{"slippageBips":50}},"version":"1.6.0"}');
    expect(s.steps.map((x: any) => x.step)).toEqual(['approve']);
    // the quote went through the Signer's relay with the wallet's own appData and the account as from / receiver
    const q = cow.calls.find((c) => c.path === '/api/v1/quote')!;
    expect(q).toMatchObject({ via: 'relay', body: { sellToken: USDT_ARB, buyToken: USDC_ARB, from: A0.evm, receiver: A0.evm, kind: 'sell', sellAmountBeforeFee: '250000000', signingScheme: 'eip712', priceQuality: 'verified' } });
  });

  it('«Sign» → request.sign: the EIP-712 order recovers to the account, uid, appData, the exact approve', async () => {
    const v = await call({ cmd: 'prepare', request_id: 'awr_cow1' });
    await new Promise((r) => setTimeout(r, 1600));
    const sent = mock.next((m) => m.type === 'request.sign');
    expect((await call({ cmd: 'sign', request_id: 'awr_cow1', addressChecked: false, build_id: v.build_id })).status).toBe('signed');
    const m = await sent;
    expect(m.decision).toMatchObject({ by: 'human', rule: null });
    const sw = m.swap_evm;
    expect(sw).toMatchObject({ provider: 'cow', network: 'evm:42161', kind: 'erc20', signing_scheme: 'eip712', uid: v.swap_evm.uid, digest: v.swap_evm.digest, owner: A0.evm,
      domain: { name: 'Gnosis Protocol', version: 'v2', chainId: 42161, verifyingContract: cfg.cow.settlement }, fee: { integrator_bps: 0 }, quote_id: 4242 });
    expect(sw.app_data_hash).toBe(appDataHash(sw.app_data));
    expect(sw.order.appData).toBe(sw.app_data_hash);
    expect(sw.uid).toBe((sw.digest + A0.evm.slice(2) + sw.order.validTo.toString(16).padStart(8, '0')).toLowerCase());
    const signer = await signerOf({ domain: sw.domain, message: { ...sw.order, sellAmount: BigInt(sw.order.sellAmount), buyAmount: BigInt(sw.order.buyAmount), feeAmount: BigInt(sw.order.feeAmount) }, signature: sw.signature });
    expect(signer).toBe(A0.evm);
    expect(m.steps).toHaveLength(1);
    const d = await decodeTx(m.steps[0].signed.raw);
    expect(d).toMatchObject({ chainId: 42161, to: USDT_ARB, value: 0n, from: A0.evm, call: { fn: 'approve', spender: cfg.cow.vault_relayer, amount: 250_000_000n } });
  });

  it('USDT on Ethereum with a non-zero allowance: approve(0) first, then exactly the amount (nonces in a row)', async () => {
    await push(swapReq('awr_cow2', 'evm:1', { asset_in: 'USDT', asset_out: 'USDC', amount_in: '100', amount_in_raw: '100000000' }));
    const v = await call({ cmd: 'prepare', request_id: 'awr_cow2' });
    expect(v.blocked).toBeNull();
    expect(v.swap_evm.approve).toMatchObject({ needed: true, reset: true, current_allowance: '0.000005' });
    expect(v.swap_evm.steps.map((x: any) => x.step)).toEqual(['approve_reset', 'approve']);
    await new Promise((r) => setTimeout(r, 1600));
    const sent = mock.next((m) => m.type === 'request.sign');
    await call({ cmd: 'sign', request_id: 'awr_cow2', addressChecked: false, build_id: v.build_id });
    const m = await sent;
    const [a, b] = await Promise.all(m.steps.map((x: any) => decodeTx(x.signed.raw)));
    expect(a.call).toMatchObject({ fn: 'approve', spender: cfg.cow.vault_relayer, amount: 0n });
    expect(b.call).toMatchObject({ fn: 'approve', spender: cfg.cow.vault_relayer, amount: 100_000_000n });
    expect(b.nonce).toBe(a.nonce + 1);
  });

  it('the rate: > 2 % worse warns, > 5 % worse blocks, no Chainlink blocks', async () => {
    cow.quotes[pairKey(USDT_ARB, USDC_ARB)] = { sell: '249992732', fee: '7268', buy: '242000000' }; // −3.2 %
    await push(swapReq('awr_cow3', 'evm:42161', { asset_in: 'USDT', asset_out: 'USDC', amount_in: '250', amount_in_raw: '250000000' }));
    let v = await call({ cmd: 'prepare', request_id: 'awr_cow3' });
    expect(v.blocked).toBeNull();
    expect(v.swap_evm.reference.tone).toBe('warn');
    expect(v.warnings.join(' ')).toMatch(/3\.2/);
    cow.quotes[pairKey(USDT_ARB, USDC_ARB)] = { sell: '249992732', fee: '7268', buy: '230000000' }; // −8 %
    v = await call({ cmd: 'prepare', request_id: 'awr_cow3' });
    expect(v.blocked).toMatchObject({ code: 'SWAP_PRICE_DEVIATION', reason_code: 'unsafe' });
    await expect(call({ cmd: 'sign', request_id: 'awr_cow3', addressChecked: false, build_id: v.build_id })).rejects.toThrow(/SWAP_PRICE_DEVIATION/);
    cow.quotes[pairKey(USDT_ARB, USDC_ARB)] = { sell: '249992732', fee: '7268', buy: '249873355' };
    const keep = prices['evm:42161'].USDC;
    delete prices['evm:42161'].USDC;
    const { ChainlinkReader } = await import('../src/lib/chainlink');
    (await import('../src/background/swap')).setChainlink(new ChainlinkReader(() => ['https://feed-a.example', 'https://feed-b.example'], feedTable(prices)));
    v = await call({ cmd: 'prepare', request_id: 'awr_cow3' });
    expect(v.blocked).toMatchObject({ code: 'SWAP_NO_REFERENCE' });
    prices['evm:42161'].USDC = keep;
    (await import('../src/background/swap')).setChainlink(new ChainlinkReader(() => ['https://feed-a.example', 'https://feed-b.example'], feedTable(prices)));
  });

  it('Optimism: no swap; another recipient in the intent: refused; no liquidity: SWAP_NO_ROUTE', async () => {
    await push(swapReq('awr_cow4', 'evm:10', { asset_in: 'USDT', asset_out: 'USDC', amount_in: '10', amount_in_raw: '10000000' }));
    let v = await call({ cmd: 'prepare', request_id: 'awr_cow4' });
    expect(v.blocked).toMatchObject({ code: 'UNSUPPORTED' });
    expect(v.blocked.message).toMatch(/Optimism/);
    await push(swapReq('awr_cow5', 'evm:42161', { asset_in: 'USDT', asset_out: 'USDC', amount_in: '10', amount_in_raw: '10000000', recipient: '0x0000000000000000000000000000000000000bad' }));
    v = await call({ cmd: 'prepare', request_id: 'awr_cow5' });
    expect(v.blocked).toMatchObject({ code: 'INTENT_MISMATCH' });
    await push(swapReq('awr_cow6', 'evm:42161', { asset_in: 'USDC', asset_out: 'ETH', amount_in: '10', amount_in_raw: '10000000' }));
    v = await call({ cmd: 'prepare', request_id: 'awr_cow6' });
    expect(v.blocked).toMatchObject({ code: 'SWAP_NO_ROUTE' });
  });
});
