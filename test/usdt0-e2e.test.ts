// Package C in E2E mode (the wallet is the executor, the Signer a mailbox + send jobs): the human's USDT bridge
// Arbitrum → Optimism through USDT0 → own.bridge stays local → a send job with the signed bytes → the job update
// says confirmed → the wallet reads the guid from OFTSent of its own receipt (direct RPC) → LayerZero Scan (mock)
// INFLIGHT, then DELIVERED → the credit is checked in the destination receipt (OFTReceived to the account) →
// confirmed; a substituted credit (another recipient) never closes it. Loopback only.
import { encodeAbiParameters, encodeFunctionResult, keccak256, type Hex } from 'viem';
import { installFakeChrome } from './helpers/fake-chrome';
import { startMockSigner, type MockState } from './helpers/mock-signer';
import { hdAddresses, seedFromMnemonic } from '../src/lib/wallet/derive';
import { OFT_ABI, OFT_RECEIVED_TOPIC, OFT_SENT_TOPIC, to32 } from '../src/lib/usdt0/abi';
import { setScanGet } from '../src/lib/usdt0/track';

const ABOUT = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const A0 = hdAddresses(seedFromMnemonic(ABOUT), 0);
const E = 10n ** 18n;
const OFT_ARB = '0x14E4A1B13bf7F943c8ff7C51fb60FA964A298D92', OFT_OP = '0xF03b4d9AC1D5d1E7c4cEf54C2A313b9fe051A0aD';
const GUID = ('0x' + '5a'.repeat(32)) as Hex;
const DST_TX = ('0x' + 'd7'.repeat(32)) as Hex;
let sendHash = '';
let creditTo: string = A0.evm;
let scanStatus = 'INFLIGHT';
const receipts = (h: string) => {
  if (h.toLowerCase() === sendHash.toLowerCase()) return { status: '0x1', blockNumber: '0x11', transactionHash: h,
    logs: [{ address: OFT_ARB, topics: [OFT_SENT_TOPIC, GUID, to32(A0.evm)], data: encodeAbiParameters([{ type: 'uint32' }, { type: 'uint256' }, { type: 'uint256' }], [30111, 25_000_000n, 25_000_000n]) }] };
  if (h.toLowerCase() === DST_TX) return { status: '0x1', blockNumber: '0x12', transactionHash: h,
    logs: [{ address: OFT_OP, topics: [OFT_RECEIVED_TOPIC, GUID, to32(creditTo)], data: encodeAbiParameters([{ type: 'uint32' }, { type: 'uint256' }], [30110, 25_000_000n]) }] };
  return undefined;
};
const st: MockState = {
  accounts: { [A0.tron]: { exists: true, balanceSun: 10_000_000, energy: 0, freeNet: 600, usdt: 0n } },
  usdcMicro: 0n, coverPrice: '0.48', energyUsed: 40_000, e2eMode: 'on',
  evm: { native: { 1: E, 42161: E / 100n, 10: E / 100n, 137: 0n, 8453: 0n }, usdc: {}, usdt: { 42161: 100_000_000n }, allowance: { 42161: 0n } },
  hooks: {
    evm: (chain, method, p) => {
      if (method === 'eth_getTransactionReceipt') { const r = receipts(String(p[0])); return r ? { result: r } : undefined; }
      if (method !== 'eth_call' || chain !== 42161) return undefined;
      const d = String(p[0]?.data ?? '');
      if (d.startsWith('0x0d35b415')) { const a = BigInt('0x' + d.slice(10 + 192, 10 + 256)); return { result: encodeFunctionResult({ abi: OFT_ABI, functionName: 'quoteOFT', result: [{ minAmountLD: 0n, maxAmountLD: 2n ** 64n - 1n }, [], { amountSentLD: a, amountReceivedLD: a }] as any }) }; }
      if (d.startsWith('0x3b6f743b')) return { result: encodeFunctionResult({ abi: OFT_ABI, functionName: 'quoteSend', result: { nativeFee: 271_178_154_923n, lzTokenFee: 0n } as any }) };
      return undefined;
    },
  },
};
const fake = installFakeChrome();
const call = fake.call;
let mock: Awaited<ReturnType<typeof startMockSigner>>;
const scanCalls: string[] = [];
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(f: () => T | undefined | null | false | Promise<T | undefined | null | false>, ms = 10_000): Promise<T> {
  const t0 = Date.now();
  for (;;) { const v = await f(); if (v) return v; if (Date.now() - t0 > ms) throw new Error('until: timeout'); await wait(25); }
}

beforeAll(async () => {
  mock = await startMockSigner(st);
  setScanGet(async (u) => { scanCalls.push(u); return { data: [{ guid: GUID, status: { name: scanStatus }, destination: scanStatus === 'DELIVERED' ? { tx: { txHash: DST_TX } } : {} }] }; });
  await import('../src/background/index');
});
afterAll(async () => { await call({ cmd: 'disconnect' }).catch(() => {}); await mock.close(); });

describe('USDT0 bridge in E2E mode: the wallet follows the delivery itself', () => {
  let main = '', rid = '';
  it('E2E on, the own bridge is signed and handed to a send job', async () => {
    await call({ cmd: 'createWallet', mnemonic: ABOUT, password: 'correct horse battery' });
    main = (await call({ cmd: 'status' })).accounts[0].id;
    await call({ cmd: 'settings', patch: { signer_url: mock.url, e2e_reads: 'direct', e2e_tron_node: mock.url, e2e_rpc: { 42161: `${mock.url}/rpc/42161`, 10: `${mock.url}/rpc/10`, 8453: `${mock.url}/rpc/8453` } } });
    await call({ cmd: 'e2eEnable', on: true });
    const sync = mock.next((m) => m.type === 'wallet.sync' && m.doc?.mode === 'e2e');
    await call({ cmd: 'connect' });
    await sync;
    const v = await call({ cmd: 'usdt0Prepare', account_id: main, from_network: 'evm:42161', to_network: 'evm:10', amount: '25' });
    expect(v.blocked).toBeNull();
    const r = await call({ cmd: 'usdt0Sign', key: v.key, build_id: v.build_id });
    expect(r.status).toBe('submitted');
    rid = r.request_id;
    expect(mock.received.some((m) => m.type === 'own.bridge')).toBe(false); // E2E: no content at the Signer
    const job = await until(() => mock.jobs.find((j) => j.steps?.[0]?.network === 'evm:42161'));
    expect(job.steps).toHaveLength(1);
    expect(JSON.stringify(job)).not.toContain('usdt0'); // the job carries the signed bytes only
    sendHash = keccak256(job.steps[0].signed.raw);
    mock.push({ type: 'e2e.job.update', id: 'ju1', job_id: job.job_id, step: 0, state: 'confirmed', txid: sendHash });
  });

  it('confirmed send → guid from its own receipt → in flight with the LayerZero Scan link', async () => {
    const op = await until(async () => { const o = await call({ cmd: 'op', request_id: rid }); return o.steps.find((s: any) => s.key === 'deliver')?.state === 'active' && o; });
    expect(op.final).toBe(false);
    expect(op.steps.find((s: any) => s.key === 'deliver').tx.url).toBe(`https://layerzeroscan.com/tx/${GUID}`);
    expect(scanCalls[0]).toBe(`https://scan.layerzero-api.com/v1/messages/guid/${GUID}`);
  });

  it('Scan DELIVERED, the destination receipt credits another address → still in flight (Scan alone never closes)', async () => {
    creditTo = '0x3214a0bf8a5be0d3f2a9f1d2c3b4a5968776b67c';
    scanStatus = 'DELIVERED';
    await wait(20_100); // the poll is at most every 20 s per bridge
    const { pollUsdt0E2E } = await import('../src/background/e2e');
    await pollUsdt0E2E();
    const op = await call({ cmd: 'op', request_id: rid });
    expect(op.final).toBe(false);
  }, 30_000);

  it('the credit to the account → confirmed, the destination tx linked', async () => {
    creditTo = A0.evm;
    await wait(20_100);
    const { pollUsdt0E2E } = await import('../src/background/e2e');
    await pollUsdt0E2E();
    const op = await until(async () => { const o = await call({ cmd: 'op', request_id: rid }); return o.status === 'confirmed' && o; });
    expect(op.steps.find((s: any) => s.key === 'deliver')).toMatchObject({ state: 'done', tx: { url: `https://optimistic.etherscan.io/tx/${DST_TX}` } });
    expect(op.status_label).toMatch(/USDT/);
  }, 30_000);
});
