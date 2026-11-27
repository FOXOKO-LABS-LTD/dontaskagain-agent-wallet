// Package C through the service worker against the mock Signer (loopback, mock RPC, mock TRON node, mock gateway):
// agent bridges with provider usdt0 — Arbitrum → Optimism (OFT, one send), Ethereum → TRON (Mesh: approve(0) +
// approve + send, the recipient is the account's TRON address), TRON → Ethereum (Mesh: approve + send with call_value
// and the x402 resources of both steps, 0 TRX burned), TRON → Optimism (two operations through Arbitrum), a pool
// without liquidity; the human's own USDT bridge (own.bridge). Nothing leaves the process, nothing is broadcast.
import { encodeFunctionResult, getAddress, type Hex } from 'viem';
import { installFakeChrome } from './helpers/fake-chrome';
import { startMockSigner, type MockState } from './helpers/mock-signer';
import { hdAddresses, seedFromMnemonic } from '../src/lib/wallet/derive';
import { decodeTx } from '../src/lib/evm/tx';
import { decodeRaw } from '../src/lib/tron/tx';
import { tronToHex41 } from '../src/lib/tron/address';
import { decodeSend, OFT_ABI, to32 } from '../src/lib/usdt0/abi';
import { routeOf } from '../src/lib/usdt0/config';
import { verifyEvmApprove, verifyEvmSend, verifyTronApprove, verifyTronSend } from '../src/lib/usdt0/verify';
import { buildOp } from '../src/lib/op';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const ABOUT = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const A0 = hdAddresses(seedFromMnemonic(ABOUT), 0);
const E = 10n ** 18n;
const MESH_TRON = 'TFG4wBaDQ8sHWWP1ACeSGnoNR6RRzevLPt';
const QUOTE_OFT = '0x0d35b415', QUOTE_SEND = '0x3b6f743b';
/** what the contracts answer (per source network): liquidity, the token fee in bps, the LayerZero fee */
const chainQ: Record<string, { limit: bigint; feeBps: bigint; native: bigint }> = {
  'evm:42161': { limit: 2n ** 64n - 1n, feeBps: 0n, native: 9_017_879_000_592n },
  'evm:1': { limit: 24_000_000_000_000n, feeBps: 3n, native: 5_999_850_681_437_295n },
  tron: { limit: 1_725_286_956_658n, feeBps: 3n, native: 5_041_948n },
};
const answer = (net: string, data: string): string | null => {
  const sel = data.slice(0, 10).toLowerCase();
  const q = chainQ[net];
  if (sel === QUOTE_OFT) {
    const amount = BigInt('0x' + data.slice(10 + 64 * 3, 10 + 64 * 4));
    return encodeFunctionResult({ abi: OFT_ABI, functionName: 'quoteOFT', result: [{ minAmountLD: 0n, maxAmountLD: q.limit }, [], { amountSentLD: amount, amountReceivedLD: amount - (amount * q.feeBps) / 10_000n }] as any });
  }
  if (sel === QUOTE_SEND) return encodeFunctionResult({ abi: OFT_ABI, functionName: 'quoteSend', result: { nativeFee: q.native, lzTokenFee: 0n } as any });
  return null;
};
const NET_OF: Record<number, string> = { 1: 'evm:1', 42161: 'evm:42161', 10: 'evm:10', 137: 'evm:137' };
let tronAllowance = 0n;
const tronCalls: any[] = [];
const st: MockState = {
  accounts: { [A0.tron]: { exists: true, balanceSun: 20_000_000, energy: 0, freeNet: 600, usdt: 800_000_000n } },
  usdcMicro: 12_500_000n, coverPrice: '0.48', energyUsed: 40_000, x402Quote: '0.30',
  evm: { native: { 1: E, 42161: E / 100n, 10: E / 100n, 137: 0n, 8453: E / 100n }, usdc: { 8453: 20_000_000n }, usdt: { 42161: 100_000_000n, 1: 600_000_000n, 10: 0n }, allowance: { 1: 7n, 42161: 0n } },
  hooks: {
    evm: (chain, method, p) => {
      if (method !== 'eth_call') return undefined;
      const a = answer(NET_OF[chain] ?? '', String(p[0]?.data ?? ''));
      return a ? { result: a } : undefined;
    },
    tron: (method, b) => {
      if (method !== 'triggerconstantcontract' || b.function_selector || !b.data) return undefined;
      tronCalls.push(b);
      const d = '0x' + String(b.data);
      const a = answer('tron', d);
      if (a) return { result: { result: true }, constant_result: [a.slice(2)], energy_used: 1856 };
      if (d.startsWith('0xdd62ed3e')) return { result: { result: true }, constant_result: [tronAllowance.toString(16).padStart(64, '0')] };
      if (d.startsWith('0x70a08231')) return { result: { result: true }, constant_result: [st.accounts[A0.tron].usdt.toString(16).padStart(64, '0')] };
      if (d.startsWith('0x095ea7b3')) return { result: { result: true }, energy_used: 99_764, constant_result: [''] };
      if (d.startsWith('0xc7c7f5b3')) return { result: { result: true }, energy_used: 198_477, constant_result: [''] };
      return undefined;
    },
  },
};
const fake = installFakeChrome();
const call = fake.call;
let mock: Awaited<ReturnType<typeof startMockSigner>>;
const newReq = (id: string, network: string, intent: any) => ({ type: 'request.new', id: `n-${id}`, request: { request_id: id, agent: { id: 'ag_x', name: 'claude-bot' },
  account: { id: '', name: 'main' }, type: 'bridge', network, intent, reason: 'USDT в другую сеть', status: 'pending', created_at: new Date().toISOString(), expires_at: new Date(Date.now() + 3600_000).toISOString() } });

beforeAll(async () => { mock = await startMockSigner(st); await import('../src/background/index'); });
afterAll(async () => { await call({ cmd: 'disconnect' }).catch(() => {}); await mock.close(); });

describe('USDT bridge (USDT0 / Legacy Mesh) through the worker', () => {
  let main = '', agentId = '';
  const push = async (m: any) => { m.request.account.id = main; m.request.agent.id = agentId; mock.push(m); await new Promise((r) => setTimeout(r, 150)); };

  it('wallet, Signer, agent', async () => {
    await call({ cmd: 'createWallet', mnemonic: ABOUT, password: 'correct horse battery' });
    main = (await call({ cmd: 'status' })).accounts[0].id;
    await call({ cmd: 'settings', patch: { signer_url: mock.url } });
    const sync = mock.next((m) => m.type === 'wallet.sync');
    await call({ cmd: 'connect' });
    await sync;
    agentId = (await call({ cmd: 'agentCreate', name: 'claude-bot', accounts: [main] })).id;
  });

  it('Arbitrum → Optimism (OFT): no approve, one send with value = the LayerZero fee × 1.1, the recipient is the account', async () => {
    await push(newReq('awr_u1', 'evm:42161', { provider: 'usdt0', asset: 'USDT', from_network: 'evm:42161', to_network: 'evm:10', amount: '40' }));
    const v = await call({ cmd: 'prepare', request_id: 'awr_u1' });
    expect(v.blocked).toBeNull();
    expect(v.usdt0).toMatchObject({ mechanism: 'oft', amount: '40', min_receive: '40', fee_token: '0', fee_bps: 0, our_fee: '0', native_symbol: 'ETH', recipient: A0.evm, sender: A0.evm,
      approve: { needed: false }, dst_eid: 30111, src_contract: '0x14E4A1B13bf7F943c8ff7C51fb60FA964A298D92' });
    expect(v.usdt0.evm.steps.map((s: any) => s.step)).toEqual(['send']);
    const sign = mock.next((m) => m.type === 'request.sign' && m.request_id === 'awr_u1');
    expect((await call({ cmd: 'sign', request_id: 'awr_u1', addressChecked: false })).status).toBe('signed');
    const m = await sign;
    expect(m.decision.by).toBe('human');
    expect(m.bridge).toMatchObject({ provider: 'usdt0', mechanism: 'oft', from_network: 'evm:42161', to_network: 'evm:10', recipient: A0.evm, dst_eid: 30111, amount_raw: '40000000', min_receive_raw: '40000000',
      native_fee_quoted_raw: '9017879000592', native_fee_raw: '9919666900652' });
    expect(m.steps.map((s: any) => s.step)).toEqual(['send']);
    const d = await decodeTx(m.steps[0].signed.raw);
    expect(d.from).toBe(A0.evm);
    verifyEvmSend(d, { route: routeOf('evm:42161', 'evm:10'), amount: 40_000_000n, minReceive: 40_000_000n, nativeFee: 9_919_666_900_652n, owner: A0.evm, recipient: A0.evm, chainId: 42161 });
  });

  it('Ethereum → TRON (Mesh): approve(0) first (USDT allowance 7), approve exactly 500, send to the TRON address of the account', async () => {
    await push(newReq('awr_u2', 'evm:1', { provider: 'usdt0', asset: 'USDT', from_network: 'evm:1', to_network: 'tron', amount: '500' }));
    const v = await call({ cmd: 'prepare', request_id: 'awr_u2' });
    expect(v.blocked).toBeNull();
    expect(v.usdt0).toMatchObject({ mechanism: 'legacy_mesh', min_receive: '499.85', fee_token: '0.15', fee_bps: 3, recipient: A0.tron, approve: { needed: true, reset: true, current_allowance: '0.000007' }, limit_max: '24000000' });
    expect(v.usdt0.evm.steps.map((s: any) => s.step)).toEqual(['approve_reset', 'approve', 'send']);
    const sign = mock.next((m) => m.type === 'request.sign' && m.request_id === 'awr_u2');
    await call({ cmd: 'sign', request_id: 'awr_u2', addressChecked: false });
    const m = await sign;
    const [r0, a1, s2] = await Promise.all(m.steps.map((x: any) => decodeTx(x.signed.raw)));
    const r = routeOf('evm:1', 'tron');
    verifyEvmApprove(r0, { chainId: 1, token: r.src.token, spender: r.srcContract, amount: 0n });
    verifyEvmApprove(a1, { chainId: 1, token: r.src.token, spender: r.srcContract, amount: 500_000_000n });
    verifyEvmSend(s2, { route: r, amount: 500_000_000n, minReceive: 499_850_000n, nativeFee: BigInt(m.bridge.native_fee_raw), owner: A0.evm, recipient: A0.tron, chainId: 1 });
    expect([a1.nonce, s2.nonce]).toEqual([r0.nonce + 1, r0.nonce + 2]);
    expect(decodeSend(s2.data).param.to).toBe('0x000000000000000000000000' + tronToHex41(A0.tron).slice(2)); // 20 bytes without 0x41
    expect(m.bridge).toMatchObject({ mechanism: 'legacy_mesh', recipient: A0.tron, fee_token_raw: '150000', dst_eid: 30420 });
  });

  it('TRON → Ethereum (Mesh): approve + send, call_value = the LayerZero fee, resources of both steps through x402, 0 TRX burned', async () => {
    tronAllowance = 0n;
    await push(newReq('awr_u3', 'tron', { provider: 'usdt0', asset: 'USDT', from_network: 'tron', to_network: 'evm:1', amount: '500', resources: { route: 'auto', max_cost_usdc: '5' } }));
    const v = await call({ cmd: 'prepare', request_id: 'awr_u3' });
    expect(v.blocked).toBeNull();
    expect(v.usdt0).toMatchObject({ mechanism: 'legacy_mesh', native_symbol: 'TRX', native_fee: '5.546143', min_receive: '499.85', recipient: A0.evm, sender: A0.tron, src_contract: MESH_TRON,
      approve: { needed: true, reset: false } });
    expect(v.usdt0.tron.burn_trx).toBe('0');
    const steps = v.usdt0.tron.steps;
    expect(steps.map((s: any) => s.step)).toEqual(['approve', 'send']);
    expect(steps[0].energy).toMatchObject({ total: 99_764, source: 'simulation' });
    expect(steps[1].energy).toMatchObject({ total: 240_000, source: 'estimate' }); // before the approve is on chain
    expect(steps[1].call_value_trx).toBe('5.546143');
    expect(v.warnings.join(' ')).toMatch(/240/);
    const sign = mock.next((m) => m.type === 'request.sign' && m.request_id === 'awr_u3');
    await call({ cmd: 'sign', request_id: 'awr_u3', addressChecked: false });
    const m = await sign;
    expect(m.steps.map((s: any) => s.step)).toEqual(['approve', 'send']);
    const now = Date.now();
    const r = routeOf('tron', 'evm:1');
    verifyTronApprove(m.steps[0].signed.tx.raw_data_hex, { owner: A0.tron, token: r.src.token, spender: MESH_TRON, amount: 500_000_000n }, now);
    const d = verifyTronSend(m.steps[1].signed.tx.raw_data_hex, { route: r, amount: 500_000_000n, minReceive: 499_850_000n, nativeFee: 5_546_143n, owner: A0.tron, recipient: A0.evm }, now);
    expect(d.callValue).toBe(5_546_143n);
    for (const s of m.steps) {
      expect(s.resource_plan.route).not.toBe('none');
      expect(Number(s.resource_plan.approved_max_usdc)).toBeGreaterThan(0);
      expect(decodeRaw(s.signed.tx.raw_data_hex).txID).toBe(s.signed.tx.txID);
    }
    // the x402 payments of the steps are approved under <parent>:<step>
    const appr = (await fake.chrome.storage.session.get('approvals')).approvals ?? {};
    expect(Object.keys(appr)).toEqual(expect.arrayContaining(['awr_u3:approve', 'awr_u3:send']));
  });

  it('TRON → Ethereum with the allowance already there: one send, its energy simulated', async () => {
    tronAllowance = 500_000_000n;
    await push(newReq('awr_u3b', 'tron', { provider: 'usdt0', asset: 'USDT', from_network: 'tron', to_network: 'evm:1', amount: '500' }));
    const v = await call({ cmd: 'prepare', request_id: 'awr_u3b' });
    expect(v.usdt0.tron.steps.map((s: any) => s.step)).toEqual(['send']);
    expect(v.usdt0.tron.steps[0].energy).toMatchObject({ total: 198_477, source: 'simulation' });
    const sim = tronCalls.filter((c) => String(c.data).startsWith('c7c7f5b3'));
    expect(sim.at(-1)).toMatchObject({ call_value: 5_546_143, contract_address: MESH_TRON });
    tronAllowance = 0n;
  });

  it('TRON → Optimism: BRIDGE_NO_ROUTE with two operations through Arbitrum; the reject carries the detail', async () => {
    await push(newReq('awr_u4', 'tron', { provider: 'usdt0', asset: 'USDT', from_network: 'tron', to_network: 'evm:10', amount: '5' }));
    const v = await call({ cmd: 'prepare', request_id: 'awr_u4' });
    expect(v.blocked).toMatchObject({ code: 'BRIDGE_NO_ROUTE', detail: { via: 'evm:42161' } });
    expect(v.usdt0_route).toEqual({ from_network: 'tron', to_network: 'evm:10', amount: '5' });
    const rej = mock.next((m) => m.type === 'request.reject' && m.request_id === 'awr_u4');
    await call({ cmd: 'reject', request_id: 'awr_u4' });
    expect(await rej).toMatchObject({ reason_code: 'build_failed', detail: { code: 'BRIDGE_NO_ROUTE', via: 'evm:42161', alternatives: [{ steps: [{ from_network: 'tron', to_network: 'evm:42161' }, { from_network: 'evm:42161', to_network: 'evm:10' }] }] } });
  });

  it('the Mesh pool has less than the amount → BRIDGE_LIQUIDITY with the available amount', async () => {
    const keep = chainQ.tron.limit;
    chainQ.tron.limit = 100_000_000n;
    await push(newReq('awr_u5', 'tron', { provider: 'usdt0', asset: 'USDT', from_network: 'tron', to_network: 'evm:42161', amount: '500' }));
    const v = await call({ cmd: 'prepare', request_id: 'awr_u5' });
    chainQ.tron.limit = keep;
    expect(v.blocked).toMatchObject({ code: 'BRIDGE_LIQUIDITY', detail: { available: '100' } });
  });

  it('not enough ETH for gas + the LayerZero fee → INSUFFICIENT_GAS with lz_fee_native', async () => {
    const keep = st.evm!.native[42161];
    st.evm!.native[42161] = 1_000_000_000n;
    await push(newReq('awr_u6', 'evm:42161', { provider: 'usdt0', asset: 'USDT', from_network: 'evm:42161', to_network: 'evm:1', amount: '1' }));
    const v = await call({ cmd: 'prepare', request_id: 'awr_u6' });
    st.evm!.native[42161] = keep;
    expect(v.blocked).toMatchObject({ code: 'INSUFFICIENT_GAS', detail: { network: 'evm:42161', native: 'ETH' } });
    expect(v.blocked.detail.lz_fee_native).toBeTruthy();
    expect(v.refuel_hint).toEqual({ to_network: 'evm:42161' });
  });

  it('own USDT bridge Arbitrum → Polygon: live line, the window, own.bridge with provider usdt0', async () => {
    const q = await call({ cmd: 'usdt0Quote', account_id: main, from_network: 'evm:42161', to_network: 'evm:137', amount: '10' });
    expect(q).toMatchObject({ ok: true, mechanism: 'oft', min_receive: '10', native_symbol: 'ETH' });
    expect((await call({ cmd: 'usdt0Quote', account_id: main, from_network: 'evm:8453', to_network: 'evm:1', amount: '10' }))).toMatchObject({ ok: false, code: 'BRIDGE_NO_ROUTE' });
    const v = await call({ cmd: 'usdt0Prepare', account_id: main, from_network: 'evm:42161', to_network: 'evm:137', amount: '10' });
    expect(v.kind).toBe('own');
    expect(v.blocked).toBeNull();
    const sub = mock.next((m) => m.type === 'own.bridge');
    const r = await call({ cmd: 'usdt0Sign', key: v.key, build_id: v.build_id });
    expect(r.status).toBe('submitted');
    const m = await sub;
    expect(m.intent).toEqual({ provider: 'usdt0', asset: 'USDT', from_network: 'evm:42161', to_network: 'evm:137', amount: '10' });
    expect(m.bridge).toMatchObject({ provider: 'usdt0', mechanism: 'oft', dst_eid: 30109, recipient: A0.evm });
    const d = await decodeTx(m.steps[0].signed.raw);
    expect(decodeSend(d.data).param.to).toBe(to32(A0.evm));
  });

  it('a stale build is never signed: another build id → a new window', async () => {
    await push(newReq('awr_u7', 'evm:42161', { provider: 'usdt0', asset: 'USDT', from_network: 'evm:42161', to_network: 'evm:10', amount: '2' }));
    await call({ cmd: 'prepare', request_id: 'awr_u7' });
    const r = await call({ cmd: 'sign', request_id: 'awr_u7', addressChecked: false, build_id: 'other' });
    expect(r.status).toBe('changed');
    expect(r.view.usdt0).toBeTruthy();
  });

  it('the operation page: sent → in flight (guid, LayerZero Scan) → credited; stuck says what to do', () => {
    const base = { request_id: 'awr_x', type: 'bridge', status: 'broadcast', agent: { name: 'claude-bot' }, intent: { provider: 'usdt0', asset: 'USDT', from_network: 'tron', to_network: 'evm:1', amount: '500' } };
    const guid = '0x' + 'ab'.repeat(32);
    const b = { provider: 'usdt0', mechanism: 'legacy_mesh', from_network: 'tron', to_network: 'evm:1', amount: '500', min_receive: '499.85', fee_token: '0.15', native_fee: '5.546143', native_symbol: 'TRX', recipient: A0.evm, eta_sec: 240,
      steps: [{ step: 'approve', status: 'confirmed', tx: { tx_id: 'aa'.repeat(32) } }, { step: 'send', status: 'confirmed', tx_id: 'bb'.repeat(32) }, { step: 'deliver', status: 'inflight' }] };
    const fly = buildOp({ ...base, bridge: { ...b, state: 'inflight', guid, lz_status: 'INFLIGHT' } });
    expect(fly.asset).toBe('USDT');
    expect(fly.steps.map((s) => [s.key, s.state])).toEqual([['approve', 'done'], ['send', 'done'], ['deliver', 'active']]);
    expect(fly.steps[2].tx?.url).toBe(`https://layerzeroscan.com/tx/${guid}`);
    expect(fly.facts.find((f) => f.v === guid)).toBeTruthy();
    const stuck = buildOp({ ...base, bridge: { ...b, state: 'stuck', guid, lz_status: 'PAYLOAD_STORED' } });
    expect(stuck.steps[2].note).toMatch(/LayerZero Scan/);
    const done = buildOp({ ...base, status: 'confirmed', bridge: { ...b, state: 'delivered', guid, dst_tx: '0x' + 'cd'.repeat(32), received: '499.85' } });
    expect(done.steps[2]).toMatchObject({ state: 'done', tx: { url: `https://etherscan.io/tx/0x${'cd'.repeat(32)}` } });
    expect(done.status_label).toMatch(/USDT/);
  });

  it('the recipient of the window is always the account: a request with `to` is a Signer matter, the wallet builds its own', async () => {
    // even if a (buggy) Signer passed `to`, the wallet ignores it and sends to the account itself
    await push(newReq('awr_u8', 'evm:42161', { provider: 'usdt0', asset: 'USDT', from_network: 'evm:42161', to_network: 'evm:10', amount: '3', to: '0x3214a0bf8a5be0d3f2a9f1d2c3b4a5968776b67c' }));
    const v = await call({ cmd: 'prepare', request_id: 'awr_u8' });
    expect(getAddress(v.usdt0.recipient)).toBe(A0.evm);
  });

  it('0.3.26: the LayerZero fee above 5 % of the amount — a large warning at the top of the window, signing stays possible', async () => {
    const { feeShare } = await import('../src/background/usdt0');
    expect((await call({ cmd: 'status' })).settings?.x402_testnets ?? false).toBe(false); // x402 test networks stay off unless the human turns them on
    expect(feeShare('3.00', '50')).toEqual({ fee_pct: '6.0', fee_big: true });
    expect(feeShare('2.50', '50')).toEqual({ fee_pct: '5.0', fee_big: false }); // exactly 5 % is not above
    expect(feeShare('19.80', '50')).toEqual({ fee_pct: '40', fee_big: true });
    expect(feeShare(null, '50')).toEqual({ fee_pct: null, fee_big: false }); // no price — no claim
    st.prices = { ETH: { usd: '3000' }, TRX: { usd: '0.30' } };
    const { patchSession } = await import('../src/background/store');
    await patchSession({ prices: undefined } as any);
    const { Usdt0Review } = await import('../src/ui/common/Usdt0Review');
    // Ethereum → TRON, 50 USDT: LayerZero ≈ 0.0066 ETH ≈ 19.80 $ ≈ 40 % of the amount
    await push(newReq('awr_u9', 'evm:1', { provider: 'usdt0', asset: 'USDT', from_network: 'evm:1', to_network: 'tron', amount: '50' }));
    const v = await call({ cmd: 'prepare', request_id: 'awr_u9' });
    expect(v.blocked).toBeNull();
    expect(v.usdt0).toMatchObject({ fee_big: true, fee_pct: '40', native_fee_usd: '19.80' });
    const html = renderToStaticMarkup(createElement(Usdt0Review, { v, busy: false, onSign: () => {} }));
    expect(html).toContain('data-testid="u0-fee-big"');
    expect(html).toMatch(/Плата за доставку — 40 % от суммы/);
    expect(html).not.toMatch(/Permit2|USDC/); // the approve and the credit name the bridge and USDT
    expect(html.indexOf('u0-fee-big')).toBeLessThan(html.indexOf('Плата LayerZero')); // above the details
    // Arbitrum → Optimism, 40 USDT: cents — no warning
    await push(newReq('awr_u10', 'evm:42161', { provider: 'usdt0', asset: 'USDT', from_network: 'evm:42161', to_network: 'evm:10', amount: '40' }));
    const w = await call({ cmd: 'prepare', request_id: 'awr_u10' });
    expect(w.usdt0.fee_big).toBe(false);
    expect(renderToStaticMarkup(createElement(Usdt0Review, { v: w, busy: false, onSign: () => {} }))).not.toContain('u0-fee-big');
    delete st.prices;
  });
});
