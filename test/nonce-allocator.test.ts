// 0.3.27: one nonce allocator per (account, network). Three operations of one account signed at once on Base (two USDC
// transfers and a CCTP bridge with its approve) get consecutive nonces — 0.3.26 gave the bridge approve the nonce of
// another operation («nonce too low»). A step refused with «nonce too low» is signed again with a fresh nonce and the
// same content, and a step that fails otherwise leaves the operation failed in every part (not «burning»). E2E mode:
// the wallet is the executor, the Signer only gets send jobs. Loopback only, nothing is broadcast.
import type { Hex } from 'viem';
import { installFakeChrome } from './helpers/fake-chrome';
import { startMockSigner, type MockState } from './helpers/mock-signer';
import { hdAddresses, seedFromMnemonic } from '../src/lib/wallet/derive';
import { decodeTx } from '../src/lib/evm/tx';

const ABOUT = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const A0 = hdAddresses(seedFromMnemonic(ABOUT), 0);
const E = 10n ** 18n;
const TO = '0x3214a0bf8a5be0d3f2a9f1d2c3b4a5968776b67c';
const st: MockState = {
  accounts: { [A0.tron]: { exists: true, balanceSun: 10_000_000, energy: 0, freeNet: 600, usdt: 0n } },
  usdcMicro: 0n, coverPrice: '0.48', energyUsed: 40_000, e2eMode: 'on',
  evm: { native: { 1: E, 42161: E / 100n, 10: 0n, 137: 0n, 8453: E / 10n }, usdc: { 8453: 100_000_000n }, usdt: {}, allowance: { 8453: 0n }, nonce: { 8453: 10 } },
};
const fake = installFakeChrome();
const call = fake.call;
let mock: Awaited<ReturnType<typeof startMockSigner>>;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(f: () => T | undefined | null | false | Promise<T | undefined | null | false>, ms = 10_000): Promise<T> {
  const t0 = Date.now();
  for (;;) { const v = await f(); if (v) return v; if (Date.now() - t0 > ms) throw new Error('until: timeout'); await wait(25); }
}
const nonces = async (job: any) => Promise.all(job.steps.map(async (s: any) => (await decodeTx(s.signed.raw as Hex)).nonce));

beforeAll(async () => { mock = await startMockSigner(st); await import('../src/background/index'); });
afterAll(async () => { await call({ cmd: 'disconnect' }).catch(() => {}); await mock.close(); });

describe('EVM nonces: one allocator per account and network', () => {
  let main = '';
  const rids: string[] = [];
  let transferJob: any, bridgeJob: any;

  it('three operations prepared together and signed at once get consecutive nonces', async () => {
    await call({ cmd: 'createWallet', mnemonic: ABOUT, password: 'correct horse battery' });
    main = (await call({ cmd: 'status' })).accounts[0].id;
    await call({ cmd: 'settings', patch: { signer_url: mock.url, e2e_reads: 'direct', e2e_tron_node: mock.url, e2e_rpc: { 8453: `${mock.url}/rpc/8453`, 42161: `${mock.url}/rpc/42161` } } });
    await call({ cmd: 'e2eEnable', on: true });
    const sync = mock.next((m) => m.type === 'wallet.sync' && m.doc?.mode === 'e2e');
    await call({ cmd: 'connect' });
    await sync;
    // all three are built from the same pending count (10): the windows show nonce 10
    const t1 = await call({ cmd: 'evmPrepare', account_id: main, network: 'evm:8453', asset: 'USDC', to: TO, amount: '0.5' });
    const t2 = await call({ cmd: 'evmPrepare', account_id: main, network: 'evm:8453', asset: 'USDC', to: TO, amount: '0.7' });
    const br = await call({ cmd: 'bridgePrepare', account_id: main, from_network: 'evm:8453', to_network: 'evm:42161', amount: '10', mode: 'standard', delivery: 'self' });
    for (const v of [t1, t2, br]) expect(v.blocked ?? null).toBeNull();
    expect(br.bridge.steps.map((x: any) => x.step)).toEqual(['approve', 'burn']);
    const out = await Promise.all([
      call({ cmd: 'evmSign', key: t1.key, addressChecked: true, build_id: t1.build_id }),
      call({ cmd: 'evmSign', key: br.key, addressChecked: true, build_id: br.build_id }),
      call({ cmd: 'evmSign', key: t2.key, addressChecked: true, build_id: t2.build_id }),
    ]);
    for (const r of out) { expect(r.status).toBe('submitted'); rids.push(r.request_id); }
    const jobs = await until(() => { const j = mock.jobs.filter((x) => x.steps?.[0]?.network === 'evm:8453'); return j.length === 3 && j; });
    const all = (await Promise.all(jobs.map(nonces))).flat().sort((a, b) => a - b);
    expect(all).toEqual([10, 11, 12, 13]); // four transactions, no nonce twice
    bridgeJob = jobs.find((j) => j.steps.length === 2);
    const bn = await nonces(bridgeJob);
    expect(bn[1]).toBe(bn[0] + 1); // approve then burn, back to back
    transferJob = jobs.find((j) => j !== bridgeJob);
  });

  it('«nonce too low» at broadcast → the same transaction signed again with a fresh nonce, a new job; nothing else changes', async () => {
    const before = await decodeTx(transferJob.steps[0].signed.raw);
    const n0 = mock.jobs.length;
    mock.push({ type: 'e2e.job.update', id: 'nl1', job_id: transferJob.job_id, step: 0, state: 'failed', error: { code: 'BROADCAST_REJECTED', message: 'nonce too low: next nonce 14, tx nonce ' + before.nonce } });
    const again = await until(() => mock.jobs.length > n0 && mock.jobs[mock.jobs.length - 1]);
    const after = await decodeTx(again.steps[0].signed.raw);
    expect(after.nonce).toBe(14); // past every nonce issued so far
    expect({ to: after.to, value: after.value, data: after.data, chainId: after.chainId, gas: after.gas, maxFeePerGas: after.maxFeePerGas })
      .toEqual({ to: before.to, value: before.value, data: before.data, chainId: before.chainId, gas: before.gas, maxFeePerGas: before.maxFeePerGas });
    expect(after.from).toBe(before.from);
    const ops = await Promise.all(rids.map((id) => call({ cmd: 'op', request_id: id })));
    expect(ops.every((o: any) => o.status !== 'failed')).toBe(true);
  });

  it('a step that fails otherwise: the bridge is failed in every part — approve failed, burn and mint not sent', async () => {
    mock.push({ type: 'e2e.job.update', id: 'bf1', job_id: bridgeJob.job_id, step: 0, state: 'failed', error: { code: 'BROADCAST_REJECTED', message: 'insufficient funds for gas * price + value' } });
    const { e2eRequest } = await import('../src/background/e2e');
    const rid = await until(async () => { for (const id of rids) { const r = await e2eRequest(id); if (r?.type === 'bridge' && r.status === 'failed') return id; } return null; });
    const r = await e2eRequest(rid);
    expect(r.bridge.state).toBe('failed');
    expect(r.bridge.steps.map((x: any) => [x.step, x.status])).toEqual([['approve', 'failed'], ['burn', 'not_sent'], ['mint', 'not_sent']]);
    const op = await until(async () => { const o = await call({ cmd: 'op', request_id: rid }); return o.final ? o : null; }); // the operation view follows the request
    expect(op.final).toBe(true);
    expect(op.steps.some((x: any) => x.state === 'active')).toBe(false);
  });
});

describe('EVM nonces: what never left gives its nonce back', () => {
  it('the bridge failed before broadcast → its nonces are released; the next operation gets the lowest of them', async () => {
    const { e2eRequest } = await import('../src/background/e2e');
    const jobs = mock.jobs.filter((x) => x.steps?.[0]?.network === 'evm:8453' && x.steps.length === 2);
    const bn = await nonces(jobs[0]);
    const t3 = await call({ cmd: 'evmPrepare', account_id: (await call({ cmd: 'status' })).accounts[0].id, network: 'evm:8453', asset: 'USDC', to: TO, amount: '0.3' });
    const n0 = mock.jobs.length;
    const r = await call({ cmd: 'evmSign', key: t3.key, addressChecked: true, build_id: t3.build_id });
    expect(r.status).toBe('submitted');
    const job = await until(() => mock.jobs.length > n0 && mock.jobs[mock.jobs.length - 1]);
    expect((await nonces(job))[0]).toBe(bn[0]); // the gap of the failed bridge is filled, nothing waits behind it
    expect((await e2eRequest(r.request_id))?.status).not.toBe('failed');
  });
});
