// 0.3.27: the nonce allocator on its own — consecutive nonces, a released nonce filled first, and a «hole»: the lowest
// issued nonce above the network's pending count, issued more than HOLE_MS ago and unknown to the network, is forgotten
// when the next nonce is issued (no background polling). A stub read path; nothing leaves the process.
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { installFakeChrome } from './helpers/fake-chrome';
import type { EvmReader } from '../src/lib/net';

installFakeChrome();
const key = generatePrivateKey();
const from = privateKeyToAccount(key).address;
let pending = 10;
const seenHashes = new Set<string>();
const reads: string[] = [];
const r: EvmReader = {
  async rpc(_c: number, method: string, p: unknown[]): Promise<any> {
    reads.push(method);
    if (method === 'eth_getTransactionCount') return '0x' + pending.toString(16);
    if (method === 'eth_getTransactionByHash' || method === 'eth_getTransactionReceipt') return seenHashes.has(String(p[0])) ? { hash: p[0] } : null;
    throw new Error('not here');
  },
};
const tx = () => ({ u: { chainId: 8453, nonce: 0, to: '0x3214a0bf8a5be0d3f2a9f1d2c3b4a5968776b67c' as `0x${string}`, value: 1n, data: '0x' as `0x${string}`, gas: 21_000n, maxFeePerGas: 10n ** 9n, maxPriorityFeePerGas: 10n ** 6n } });

describe('nonce allocator', () => {
  it('consecutive across calls; a released nonce is issued again first; parallel calls never share one', async () => {
    const { signWithNonces, releaseIssued, resetNonces } = await import('../src/background/nonces');
    await resetNonces();
    const a = [tx(), tx()];
    const sa = await signWithNonces(r, from, a, key);
    expect(a.map((x) => x.u.nonce)).toEqual([10, 11]);
    const b = [tx()];
    await signWithNonces(r, from, b, key);
    expect(b[0].u.nonce).toBe(12);
    await releaseIssued([sa[0].hash]); // the first one never left
    const c = [tx()];
    await signWithNonces(r, from, c, key);
    expect(c[0].u.nonce).toBe(10);
    const par = [[tx()], [tx()], [tx()]];
    await Promise.all(par.map((x) => signWithNonces(r, from, x, key)));
    expect(par.map((x) => x[0].u.nonce).sort((p, q) => p - q)).toEqual([13, 14, 15]);
  });

  it('a hole older than HOLE_MS and unknown to the network is forgotten at the next issue; a known one is kept', async () => {
    const { signWithNonces, releaseIssued, resetNonces, HOLE_MS } = await import('../src/background/nonces');
    await resetNonces();
    pending = 20;
    const t0 = Date.now() - HOLE_MS - 5_000;
    const a = [tx(), tx()];
    const sa = await signWithNonces(r, from, a, key, undefined, t0);
    expect(a.map((x) => x.u.nonce)).toEqual([20, 21]);
    await releaseIssued([sa[0].hash]); // 20 never left; 21 holds a hole (nothing of ours at 20)
    const b = [tx(), tx()];
    await signWithNonces(r, from, b, key);
    expect(b.map((x) => x.u.nonce)).toEqual([20, 21]); // 21 forgotten: the pair fits from the pending count again
    // the same situation, but the network knows the transaction at 22 → it is kept (the pool of the read path sees it)
    pending = 30;
    const c = [tx(), tx()];
    const sc = await signWithNonces(r, from, c, key, undefined, t0);
    await releaseIssued([sc[0].hash]);
    seenHashes.add(sc[1].hash);
    const d = [tx(), tx()];
    await signWithNonces(r, from, d, key);
    expect(d.map((x) => x.u.nonce)).toEqual([32, 33]); // 31 stays issued → the first free pair after it
  });
});
