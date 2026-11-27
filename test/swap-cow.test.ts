// Package A (CoW swaps on EVM): the order hash, uid and signature against independent references (the on-chain
// GPv2Settlement.domainSeparator() of every network, viem's hashTypedData / signTypedData), appData, EthFlow calldata,
// the intent rules (receiver, appData, settlement, chainId, Optimism, Velora), exact approve, the reference deviation.
import { describe, expect, it } from 'vitest';
import { hashTypedData, parseTransaction, serializeTransaction, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import vectors from './fixtures/cow-vectors.json';
import cfg from '../src/config/swap_evm.json';
import { cowDomain, domainSeparator, orderDigest, orderUid, parseUid, recoverOrderSigner, signOrderDigest, ORDER_TYPE_HASH, type CowOrder } from '../src/lib/cow/order';
import { appDataHash, appDataJson, checkAppData, ourAppData } from '../src/lib/cow/appData';
import { createOrderData, decodeEthFlowCall, ethFlowIds, invalidateOrderData, normEthFlowData, ordersData, SEL, type EthFlowData } from '../src/lib/cow/ethflow';
import { approvePlan, buildOrder, deviationBps, deviationTone, evmSwapIntent, expectedOut, minOut, SwapEvmError } from '../src/lib/cow/plan';
import { verifyBuilt, verifyEthFlowTx, verifyRefundTx, verifySignature } from '../src/lib/cow/verify';
import { decodeTx } from '../src/lib/evm/tx';
import type { CowQuote } from '../src/lib/cow/api';
import { quoteError } from '../src/lib/cow/api';

const TYPES = { Order: [
  { name: 'sellToken', type: 'address' }, { name: 'buyToken', type: 'address' }, { name: 'receiver', type: 'address' },
  { name: 'sellAmount', type: 'uint256' }, { name: 'buyAmount', type: 'uint256' }, { name: 'validTo', type: 'uint32' },
  { name: 'appData', type: 'bytes32' }, { name: 'feeAmount', type: 'uint256' }, { name: 'kind', type: 'string' },
  { name: 'partiallyFillable', type: 'bool' }, { name: 'sellTokenBalance', type: 'string' }, { name: 'buyTokenBalance', type: 'string' }] } as const;
const KEY = vectors.test_key as Hex;
const ME = vectors.test_address as `0x${string}`;

const err = (f: () => unknown) => { try { f(); } catch (e) { return e as SwapEvmError; } throw new Error('no error'); };

describe('EIP-712 order (independent references)', () => {
  it('typehash and the domain separator of every CoW network = the on-chain domainSeparator()', () => {
    expect(ORDER_TYPE_HASH).toBe(vectors.order_type_hash);
    expect(cfg.cow.order_typehash).toBe(vectors.order_type_hash);
    for (const [chain, ds] of Object.entries(vectors.domain_separators)) expect(domainSeparator(cowDomain(Number(chain)))).toBe(ds);
  });
  it('digest, uid and signature = viem (signed with the test key)', async () => {
    for (const v of vectors.orders) {
      const o = v.order as unknown as CowOrder;
      const d = orderDigest(o, cowDomain(v.chain_id));
      expect(d).toBe(v.digest);
      expect(d).toBe(hashTypedData({ domain: cowDomain(v.chain_id), types: TYPES, primaryType: 'Order', message: { ...o, sellAmount: BigInt(o.sellAmount), buyAmount: BigInt(o.buyAmount), feeAmount: BigInt(o.feeAmount) } }));
      expect(orderUid(d, o.receiver, o.validTo)).toBe(v.uid);
      expect(parseUid(v.uid)).toEqual({ digest: d, owner: ME, validTo: o.validTo });
      const sig = await signOrderDigest(d, KEY);
      expect(sig).toBe(v.signature);
      expect(await recoverOrderSigner(d, sig)).toBe(ME);
      await verifySignature(d, sig, ME);
      const other = privateKeyToAccount(('0x' + '11'.repeat(32)) as Hex);
      await expect(verifySignature(d, await signOrderDigest(d, ('0x' + '11'.repeat(32)) as Hex), ME)).rejects.toThrow(/signature/);
      void other;
    }
  });
  it('one changed field changes the digest (chainId / settlement / receiver / appData)', () => {
    const v = vectors.orders[0];
    const o = v.order as unknown as CowOrder;
    expect(orderDigest(o, cowDomain(1))).not.toBe(v.digest);
    expect(orderDigest(o, { ...cowDomain(v.chain_id), verifyingContract: '0x0000000000000000000000000000000000000001' })).not.toBe(v.digest);
    expect(orderDigest({ ...o, receiver: '0x0000000000000000000000000000000000000002' }, cowDomain(v.chain_id))).not.toBe(v.digest);
    expect(orderDigest({ ...o, appData: ('0x' + '00'.repeat(32)) as Hex }, cowDomain(v.chain_id))).not.toBe(v.digest);
  });
});

describe('appData', () => {
  it('the template, byte for byte; keccak = the vector', () => {
    expect(ourAppData(50).json).toBe(vectors.app_data_json);
    expect(ourAppData(50).hash).toBe(vectors.app_data_hash);
    expect(appDataHash('{}')).toBe('0xb48d38f93eaa084033fc5970bf96e559c33c4cdc07d889ab00b4d63f9590739d'); // the order book's own empty appData
  });
  it('partnerFee only with a fee > 0 (the mechanism; the shipped value is 0)', () => {
    expect(cfg.fee.integrator_bps).toBe(0);
    expect(ourAppData(50).json).not.toContain('partnerFee');
    expect(appDataJson({ slippage_bps: 50, fee_bps: 10, fee_recipient: '0xe46926e12dc753cfaad3990df980e31305389a14' }))
      .toBe('{"appCode":"dontaskagain","metadata":{"partnerFee":{"recipient":"0xe46926E12dC753cfaaD3990dF980E31305389A14","volumeBps":10},"quote":{"slippageBips":50}},"version":"1.6.0"}');
    expect(() => appDataJson({ slippage_bps: 50, fee_bps: 101, fee_recipient: ME })).toThrow(/partner fee/);
  });
  it('someone else\'s appData (hooks, another hash, another slippage) is refused', () => {
    const hooks = '{"appCode":"dontaskagain","metadata":{"hooks":{"pre":[{"target":"0x1","callData":"0x","gasLimit":"1"}]},"quote":{"slippageBips":50}},"version":"1.6.0"}';
    expect(() => checkAppData(hooks, appDataHash(hooks), 50)).toThrow(/template/);
    expect(() => checkAppData(vectors.app_data_json, '0x' + '00'.repeat(32), 50)).toThrow(/hash/);
    expect(() => checkAppData(vectors.app_data_json, vectors.app_data_hash, 51)).toThrow(/template/);
    checkAppData(vectors.app_data_json, vectors.app_data_hash, 50);
  });
});

describe('EthFlow', () => {
  const v = vectors.eth_flow;
  const d = v.data as unknown as EthFlowData;
  it('createOrder / invalidateOrder / orders calldata = viem vectors; digest and uid', () => {
    expect(createOrderData(d)).toBe(v.create_order_calldata);
    expect(invalidateOrderData(d)).toBe(v.invalidate_order_calldata);
    expect(createOrderData(d).slice(0, 10)).toBe(SEL.createOrder);
    expect(invalidateOrderData(d).slice(0, 10)).toBe(SEL.invalidateOrder);
    const ids = ethFlowIds('evm:43114', 43114, d);
    expect(ids.digest).toBe(v.digest);
    expect(ids.uid).toBe(v.uid);
    expect(ordersData(ids.digest)).toBe(v.orders_calldata);
    expect(decodeEthFlowCall(v.create_order_calldata as Hex)).toEqual({ fn: 'createOrder', d: { ...d, buyToken: d.buyToken, receiver: d.receiver } });
    expect(decodeEthFlowCall((v.create_order_calldata + '00') as Hex)).toBeNull(); // trailing bytes
    // a Signer may write quoteId / validTo as numbers: the same Data
    expect(normEthFlowData({ ...d, quoteId: Number(d.quoteId), validTo: String(d.validTo) })).toEqual({ ...d, appData: d.appData.toLowerCase() });
    expect(() => normEthFlowData({ ...d, sellAmount: '-1' })).toThrow(/sellAmount/);
  });
});

const QUOTE = (sell: string, fee: string, buy: string): CowQuote => ({ id: 7, sell_amount_raw: sell, buy_amount_raw: buy, fee_amount_raw: fee, protocol_fee_bps: '0', verified: true, expiration: '', fetched_at: '', raw: {} });
const NOW = 1_795_000_000;

describe('intent rules', () => {
  it('Optimism → SWAP_NO_ROUTE with a hint; Velora → PROVIDER_UNSUPPORTED; forbidden fields', () => {
    const e = err(() => evmSwapIntent({ asset_in: 'USDT', asset_out: 'USDC', amount_in: '10' }, 'evm:10', ME));
    expect(e.code).toBe('SWAP_NO_ROUTE');
    expect(String(e.detail?.hint)).toMatch(/Optimism/);
    expect((e.detail?.alternatives as any[]).length).toBeGreaterThan(0);
    expect(err(() => evmSwapIntent({ asset_in: 'USDT', asset_out: 'USDC', amount_in: '10', provider: 'velora' }, 'evm:42161', ME)).code).toBe('PROVIDER_UNSUPPORTED');
    for (const f of ['to', 'receiver', 'recipient', 'app_data', 'appData', 'hooks', 'partner_fee', 'amount_out_min', 'valid_to', 'settlement']) {
      const x = err(() => evmSwapIntent({ asset_in: 'USDT', asset_out: 'USDC', amount_in: '10', [f]: 'x' }, 'evm:42161', ME));
      expect([x.code, x.field]).toEqual(['BAD_REQUEST', f]);
    }
    expect(err(() => evmSwapIntent({ asset_in: 'USDT', asset_out: 'USDC', amount_in: '10' }, 'evm:84532', ME)).code).toBe('UNSUPPORTED_NETWORK');
    expect(err(() => evmSwapIntent({ asset_in: 'USDT', asset_out: 'USDT', amount_in: '10' }, 'evm:42161', ME)).code).toBe('SAME_ASSET');
    expect(err(() => evmSwapIntent({ asset_in: 'USDT', asset_out: 'USDC', amount_in: '10' }, 'evm:8453', ME)).code).toBe('UNSUPPORTED_ASSET'); // no USDT on Base
    expect(err(() => evmSwapIntent({ asset_in: 'USDT', asset_out: 'USDC', amount_in: '1.1234567' }, 'evm:42161', ME)).code).toBe('BAD_AMOUNT');
    expect(err(() => evmSwapIntent({ asset_in: 'USDT', asset_out: 'USDC', amount_in: '1', slippage_bps: 301 }, 'evm:42161', ME)).code).toBe('BAD_SLIPPAGE');
    expect(err(() => evmSwapIntent({ asset_in: 'USDT', asset_out: 'USDC', amount_in: '1', valid_for_sec: 60 }, 'evm:42161', ME)).code).toBe('BAD_VALIDITY');
    const ok = evmSwapIntent({ asset_in: 'usdt', asset_out: 'usdc', amount_in: '250' }, 'evm:42161', ME.toLowerCase());
    expect(ok).toEqual({ asset_in: 'USDT', asset_out: 'USDC', amount_in: '250', amount_in_raw: '250000000', slippage_bps: 50, valid_for_sec: 600, provider: 'cow', recipient: ME });
  });

  it('the built order is the intent; verifyBuilt refuses any change (receiver, appData, settlement via chainId, amounts)', () => {
    const it0 = evmSwapIntent({ asset_in: 'USDT', asset_out: 'USDC', amount_in: '250' }, 'evm:42161', ME);
    const q = QUOTE('249992732', '7268', '249873355');
    const b = buildOrder('evm:42161', 42161, it0, q, NOW);
    expect(b.kind).toBe('erc20');
    expect(b.order).toMatchObject({ receiver: ME, sellAmount: '250000000', feeAmount: '0', buyAmount: minOut(249873355n, 50).toString(), validTo: NOW + 600, appData: vectors.app_data_hash });
    verifyBuilt('evm:42161', 42161, it0, b, 249873355n, NOW, ME);
    const m = (patch: any, f = 'order') => () => verifyBuilt('evm:42161', 42161, it0, { ...b, [f]: { ...(b as any)[f], ...patch } } as any, 249873355n, NOW, ME);
    expect(m({ receiver: '0x0000000000000000000000000000000000000009' })).toThrow(/receiver/);
    expect(m({ appData: ('0x' + '11'.repeat(32)) })).toThrow(/appData/);
    expect(m({ buyAmount: '1' })).toThrow(/buyAmount/);
    expect(m({ sellAmount: '1' })).toThrow(/sellAmount/);
    expect(m({ feeAmount: '1' })).toThrow(/feeAmount/);
    expect(m({ partiallyFillable: true })).toThrow(/partiallyFillable/);
    expect(() => verifyBuilt('evm:42161', 1, it0, b, 249873355n, NOW, ME)).toThrow(/digest/); // another chain → another domain
    expect(() => verifyBuilt('evm:42161', 42161, it0, b, 249873355n, NOW, '0x0000000000000000000000000000000000000009')).toThrow(/recipient|receiver/);
    expect(() => verifyBuilt('evm:42161', 42161, it0, { ...b, uid: b.uid.replace(/.$/, '0') as Hex }, 249873355n, NOW, ME)).toThrow(/uid/);
    // a quote for another amount is refused before any order
    expect(() => buildOrder('evm:42161', 42161, it0, QUOTE('249992732', '1', '249873355'), NOW)).toThrow(/requested amount/);
  });

  it('native «in» goes through EthFlow (eip1271 order of the EthFlow contract), native «out» is the 0xEeee sentinel', async () => {
    const itN = evmSwapIntent({ asset_in: 'AVAX', asset_out: 'USDC', amount_in: '2' }, 'evm:43114', ME);
    const b = buildOrder('evm:43114', 43114, itN, QUOTE('1990000000000000000', '10000000000000000', '13065326'), NOW);
    expect(b.kind).toBe('eth_flow');
    expect(b.order.sellToken).toBe(cfg.cow.wrapped_native['evm:43114']);
    expect(b.order.validTo).toBe(0xffffffff);
    expect(b.uid.endsWith('ba3cb449bd2b4adddbc894d8697f5170800eadecffffffff')).toBe(true);
    verifyBuilt('evm:43114', 43114, itN, b, 13065326n, NOW, ME);
    // the EthFlow transaction parsed back from its bytes
    const raw = serializeTransaction({ type: 'eip1559', chainId: 43114, nonce: 3, to: cfg.cow.eth_flow as `0x${string}`, value: 2n * 10n ** 18n, data: createOrderData(b.eth_flow!.data), gas: 200000n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n });
    verifyEthFlowTx(await decodeTx(raw), 43114, b);
    const bad = serializeTransaction({ ...parseTransaction(raw) as any, value: 1n });
    await expect((async () => verifyEthFlowTx(await decodeTx(bad as Hex), 43114, b))()).rejects.toThrow(/value/);
    // the refund: invalidateOrder of exactly this Data, value 0
    const refund = serializeTransaction({ type: 'eip1559', chainId: 43114, nonce: 4, to: cfg.cow.eth_flow as `0x${string}`, value: 0n, data: invalidateOrderData(b.eth_flow!.data), gas: 100000n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n });
    verifyRefundTx(await decodeTx(refund), 43114, b.eth_flow);
    const other = { ...b.eth_flow!, data: { ...b.eth_flow!.data, buyAmount: '1' } };
    await expect((async () => verifyRefundTx(await decodeTx(refund), 43114, other))()).rejects.toThrow(/invalidateOrder data/);
    await expect((async () => verifyRefundTx(await decodeTx(refund), 1, b.eth_flow))()).rejects.toThrow(/chainId/);
    const out = buildOrder('evm:1', 1, evmSwapIntent({ asset_in: 'USDT', asset_out: 'ETH', amount_in: '100' }, 'evm:1', ME), QUOTE('99000000', '1000000', '57000000000000000'), NOW);
    expect(out.order.buyToken).toBe('0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE');
  });

  it('exact approve; USDT on Ethereum resets to 0 first', () => {
    const usdtEth = evmSwapIntent({ asset_in: 'USDT', asset_out: 'USDC', amount_in: '100' }, 'evm:1', ME);
    expect(approvePlan('evm:1', usdtEth, 100_000_000n)).toEqual({ reset: false, approve: false });
    expect(approvePlan('evm:1', usdtEth, 0n)).toEqual({ reset: false, approve: true });
    expect(approvePlan('evm:1', usdtEth, 5n)).toEqual({ reset: true, approve: true });
    const usdcEth = evmSwapIntent({ asset_in: 'USDC', asset_out: 'USDT', amount_in: '100' }, 'evm:1', ME);
    expect(approvePlan('evm:1', usdcEth, 5n)).toEqual({ reset: false, approve: true });
    const usdtArb = evmSwapIntent({ asset_in: 'USDT', asset_out: 'USDC', amount_in: '100' }, 'evm:42161', ME);
    expect(approvePlan('evm:42161', usdtArb, 5n)).toEqual({ reset: false, approve: true });
  });

  it('the rate against Chainlink: > 2 % warns, > 5 % blocks, better than the market is negative', () => {
    // 1000 USDT → USDC, both at $1: expected 1000
    const exp = expectedOut(1_000_000_000n, 6, 6, 100_000_000n, 100_000_000n);
    expect(exp).toBe(1_000_000_000n);
    expect(deviationTone(deviationBps(exp, 990_000_000n))).toBe('ok');
    expect(deviationTone(deviationBps(exp, 975_000_000n))).toBe('warn');
    expect(deviationTone(deviationBps(exp, 940_000_000n))).toBe('block');
    expect(deviationBps(exp, 1_001_000_000n)).toBeLessThan(0);
    // 2 AVAX at $6.77 → USDC at $1.0001 (18 → 6 decimals)
    expect(expectedOut(2n * 10n ** 18n, 18, 6, 677_000_000n, 100_010_000n)).toBe(13538646n);
  });

  it('CoW quote errors → the wallet\'s codes', () => {
    expect(quoteError(400, { errorType: 'SellAmountDoesNotCoverFee', description: 'x', data: { fee_amount: '1' } }).code).toBe('AMOUNT_TOO_SMALL');
    expect(quoteError(404, { errorType: 'NoLiquidity', description: 'x' }).code).toBe('SWAP_NO_ROUTE');
    expect(quoteError(500, { errorType: 'InternalServerError', description: 'x' }).code).toBe('QUOTE_UNAVAILABLE');
  });
});
