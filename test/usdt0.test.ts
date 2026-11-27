// Package C (USDT bridge through USDT0 / Legacy Mesh), units: routes of v1, SendParam / send encoding against a real
// Mesh send of TRON (captured read-only on 2026-11-27), the recipient as bytes32 (EVM, TRON without 0x41), min receive,
// quoteOFT / quoteSend decoding (real answers) and guards, approve (USDT Ethereum: 0 then the amount), our checks of
// the bytes (recipient, dstEid, value, options, refund, contract), OFTSent / OFTReceived of real logs, delivery
// statuses with a mock Scan. Nothing leaves the process.
import { encodeFunctionResult, getAddress, pad, type Hex } from 'viem';
import fx from './fixtures/usdt0-live-2026-11-27.json';
import cfgJson from '../src/config/usdt0.json';
import { decodeQuoteOFT, decodeQuoteSend, decodeSend, from32, OFT_ABI, OFT_RECEIVED_TOPIC, OFT_SENT_TOPIC, oftReceivedOf, oftSentOf, SEND_SELECTOR, sendData, sendParamOf, to32 } from '../src/lib/usdt0/abi';
import { providerOf, routeOf, RouteError, USDT0_NETWORKS } from '../src/lib/usdt0/config';
import { readQuote, withFeeMargin, type Usdt0Readers } from '../src/lib/usdt0/quote';
import { approvalsFor, verifyEvmApprove, verifyEvmSend, verifySendCall, verifyTronApprove, verifyTronSend } from '../src/lib/usdt0/verify';
import { ageState, checkDelivery, scanMessage, stateOfLz } from '../src/lib/usdt0/track';
import { decodeRaw, rawTrigger, refFromBlockId } from '../src/lib/tron/tx';
import { bytesToHex } from '../src/lib/bytes';
import { tronFromHex41 } from '../src/lib/tron/address';
import { approveData } from '../src/lib/evm/abi';
import { approveData as tronApproveData } from '../src/lib/swap/build';
import type { DecodedTx } from '../src/lib/evm/tx';

const ME_EVM = getAddress('0x9858EfFD232B4033E47d90003D41EC34EcaEda94');
const ME_TRON = tronFromHex41('41' + ME_EVM.slice(2).toLowerCase());
const OTHER = '0x3214a0bf8a5be0d3f2a9f1d2c3b4a5968776b67c';
const MESH_TRON = 'TFG4wBaDQ8sHWWP1ACeSGnoNR6RRzevLPt';

describe('routes of v1', () => {
  it('OFT between the four EVM networks, Adapter from Ethereum, Mesh TRON ↔ Ethereum / Arbitrum', () => {
    expect(USDT0_NETWORKS.sort()).toEqual(['evm:1', 'evm:10', 'evm:137', 'evm:42161', 'tron']);
    expect(routeOf('evm:1', 'evm:42161')).toMatchObject({ mechanism: 'adapter', srcContract: '0x6C96dE32CEa08842dcc4058c14d3aaAD7Fa41dee', dstContract: '0x14E4A1B13bf7F943c8ff7C51fb60FA964A298D92', approve: true, approveReset: true });
    expect(routeOf('evm:42161', 'evm:10')).toMatchObject({ mechanism: 'oft', approve: false, approveReset: false, dst: { eid: 30111 } });
    expect(routeOf('evm:137', 'evm:1')).toMatchObject({ mechanism: 'oft', dstContract: '0x6C96dE32CEa08842dcc4058c14d3aaAD7Fa41dee' });
    expect(routeOf('tron', 'evm:1')).toMatchObject({ mechanism: 'legacy_mesh', srcContract: MESH_TRON, dstContract: '0x1F748c76dE468e9D11bd340fA9D5CBADf315dFB0', approve: true, approveReset: false, etaSec: 240 });
    expect(routeOf('evm:1', 'tron')).toMatchObject({ mechanism: 'legacy_mesh', srcContract: '0x1F748c76dE468e9D11bd340fA9D5CBADf315dFB0', approveReset: true, dst: { eid: 30420 } });
    expect(routeOf('evm:42161', 'tron')).toMatchObject({ mechanism: 'legacy_mesh', srcContract: '0x77652D5aba086137b595875263FC200182919B92', approveReset: false });
  });
  it('TRON ↔ Optimism / Polygon: two operations through Arbitrum; Base / BNB / Avalanche: no USDT0', () => {
    const e1 = (() => { try { routeOf('tron', 'evm:10'); } catch (e) { return e as RouteError; } })()!;
    expect(e1.code).toBe('BRIDGE_NO_ROUTE');
    expect(e1.detail).toMatchObject({ via: 'evm:42161', alternatives: [{ steps: [{ from_network: 'tron', to_network: 'evm:42161' }, { from_network: 'evm:42161', to_network: 'evm:10' }] }] });
    const e2 = (() => { try { routeOf('evm:137', 'tron'); } catch (e) { return e as RouteError; } })()!;
    expect(e2.detail).toMatchObject({ via: 'evm:42161', alternatives: [{ steps: [{ from_network: 'evm:137', to_network: 'evm:42161' }, { from_network: 'evm:42161', to_network: 'tron' }] }] });
    for (const n of ['evm:8453', 'evm:56', 'evm:43114']) expect(() => routeOf('evm:42161', n)).toThrow(/BRIDGE_NO_ROUTE/);
    const b = (() => { try { routeOf('evm:8453', 'evm:1'); } catch (e) { return e as RouteError; } })()!;
    expect(b.detail.alternatives).toEqual([{ asset: 'USDC', provider: 'cctp' }]);
    expect(() => routeOf('evm:1', 'evm:1')).toThrow(/SAME_NETWORK/);
  });
  it('provider by default: USDT → usdt0, USDC → cctp', () => {
    expect(providerOf({ asset: 'USDT' })).toBe('usdt0');
    expect(providerOf({ asset: 'usdt' })).toBe('usdt0');
    expect(providerOf({ asset: 'USDC' })).toBe('cctp');
    expect(providerOf({ asset: 'USDT', provider: 'cctp' })).toBe('cctp');
    expect(providerOf({ provider: 'usdt0' })).toBe('usdt0');
  });
  it('usdt0.json matches the addresses checked on chain', () => {
    expect((cfgJson.chains as any)['evm:1'].token).toBe('0xdAC17F958D2ee523a2206206994597C13D831ec7');
    expect((cfgJson.chains as any).tron.mesh.address).toBe(MESH_TRON);
    expect((cfgJson.chains as any)['evm:10'].token).toBe('0x01bFF41798a0BcF287b996046Ca68b395DbC1071');
  });
});

describe('encoding', () => {
  it('the recipient: EVM padded, TRON = 20 bytes without 0x41 padded; back again', () => {
    expect(to32(ME_EVM)).toBe(pad(ME_EVM.toLowerCase() as Hex, { size: 32 }));
    expect(to32('TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t')).toBe('0x000000000000000000000000a614f803b6fd780986a42c78ec9c7f77e6ded13c');
    expect(to32(ME_TRON)).toBe(to32(ME_EVM)); // one key: the same 20 bytes, two formats
    expect(from32(to32(ME_TRON), 'tron')).toBe(ME_TRON);
    expect(from32(to32(ME_EVM), 'evm:1')).toBe(ME_EVM);
    expect(() => from32(('0x' + 'ff'.repeat(32)) as Hex, 'evm:1')).toThrow(/INTENT_MISMATCH/);
  });
  it('a real Mesh send of TRON (2026-11-27) decodes and re-encodes byte for byte with our encoder', () => {
    const data = ('0x' + fx.tron_send.data) as Hex;
    expect(data.startsWith(SEND_SELECTOR)).toBe(true);
    const s = decodeSend(data);
    // the USDT0 widget puts the empty type-3 options header 0x0003; the wallet puts 0x (both = the enforced options only;
    // send with 0x simulated on chain on 2026-11-27 — 198 477 energy, no revert)
    expect(s.param).toMatchObject({ dstEid: 30101, extraOptions: '0x0003', composeMsg: '0x', oftCmd: '0x' });
    expect(s.nativeFee).toBe(BigInt(fx.tron_send.call_value)); // call_value = MessagingFee.nativeFee
    expect(s.lzTokenFee).toBe(0n);
    expect(s.param.minAmountLD).toBeLessThanOrEqual(s.param.amountLD);
    const again = sendData(s.param, s.nativeFee, s.refund);
    expect(again).toBe(data.toLowerCase());
    // the refund is the sender's own 20 bytes
    expect('41' + s.refund.slice(2)).toBe(fx.tron_send.owner_hex);
  });
  it('non-canonical send calldata is refused', () => {
    const d = sendData(sendParamOf({ dstEid: 30110, to: ME_EVM, amount: 5n, minAmount: 5n }), 7n, ME_EVM);
    expect(() => decodeSend((d + '00') as Hex)).toThrow(/INTENT_MISMATCH/);
    expect(() => decodeSend(('0x095ea7b3' + d.slice(10)) as Hex)).toThrow(/INTENT_MISMATCH/);
  });
  it('quoteOFT / quoteSend: real answers of the TRON Mesh (100 USDT → Ethereum): 99.97 arrive, the fee in SUN', () => {
    const o = decodeQuoteOFT(('0x' + fx.tron_quote_30101.quoteOFT) as Hex);
    expect(o).toMatchObject({ sent: 100_000_000n, received: 99_970_000n, limitMin: 0n, fees: [] });
    expect(o.limitMax).toBeGreaterThan(1_000_000_000_000n);
    const q = decodeQuoteSend(('0x' + fx.tron_quote_30101.quoteSend) as Hex);
    expect(q.lzTokenFee).toBe(0n);
    expect(q.nativeFee).toBeGreaterThan(1_000_000n);
    expect(withFeeMargin(5_041_948n)).toBe(5_546_143n); // × 1.1, up
  });
});

/** Mock readers answering quoteOFT / quoteSend of one route. */
function quoteReaders(o: { limitMax?: bigint; received?: (a: bigint) => bigint; nativeFee?: bigint; lzTokenFee?: bigint; revert?: boolean }): Usdt0Readers {
  const answer = (data: string): string => {
    const sel = data.slice(0, 10);
    const amount = BigInt('0x' + data.slice(10 + 64 * 3, 10 + 64 * 4)); // SendParam tuple: offset, dstEid, to, amountLD…
    if (sel === '0x0d35b415') return encodeFunctionResult({ abi: OFT_ABI, functionName: 'quoteOFT', result: [{ minAmountLD: 0n, maxAmountLD: o.limitMax ?? 10n ** 18n }, [], { amountSentLD: amount, amountReceivedLD: (o.received ?? ((a) => a))(amount) }] as any });
    return encodeFunctionResult({ abi: OFT_ABI, functionName: 'quoteSend', result: { nativeFee: o.nativeFee ?? 1000n, lzTokenFee: o.lzTokenFee ?? 0n } as any });
  };
  return ({
    evm: { rpc: async (_c: number, m: string, p: any[]) => { if (m !== 'eth_call') throw new Error(m); if (o.revert) throw new Error('execution reverted'); return answer(p[0].data); } },
    tron: { call: async (_m: string, b: any) => (o.revert ? { result: { result: false, message: '00' } } : { result: { result: true }, constant_result: [answer('0x' + b.data).slice(2)] }) },
  }) as unknown as Usdt0Readers;
}

describe('quotes (mock RPC)', () => {
  it('OFT: what arrives = the amount, the fee in the native coin; Mesh: amount − 0.03 %', async () => {
    const q = await readQuote(quoteReaders({ nativeFee: 9_000_000_000_000n }), routeOf('evm:42161', 'evm:137'), 100_000_000n, ME_EVM, ME_EVM);
    expect(q).toMatchObject({ received: 100_000_000n, fee_token: 0n, native_fee: 9_000_000_000_000n });
    const m = await readQuote(quoteReaders({ received: (a) => a - (a * 3n) / 10_000n, nativeFee: 5_041_948n, limitMax: 2_000_000_000n }), routeOf('tron', 'evm:1'), 500_000_000n, ME_TRON, ME_EVM);
    expect(m).toMatchObject({ received: 499_850_000n, fee_token: 150_000n, native_fee: 5_041_948n, limit_max: 2_000_000_000n });
  });
  it('guards: a token fee above the ceiling, an OFT that takes a fee, an LZ-token fee, a revert', async () => {
    await expect(readQuote(quoteReaders({ received: (a) => a - a / 100n }), routeOf('tron', 'evm:1'), 100_000_000n, ME_TRON, ME_EVM)).rejects.toThrow(/BRIDGE_FEE_ABOVE_MAX/);
    await expect(readQuote(quoteReaders({ received: (a) => a - 1n }), routeOf('evm:42161', 'evm:10'), 100_000_000n, ME_EVM, ME_EVM)).rejects.toThrow(/BRIDGE_FEE_ABOVE_MAX/);
    await expect(readQuote(quoteReaders({ lzTokenFee: 1n }), routeOf('evm:42161', 'evm:10'), 100n, ME_EVM, ME_EVM)).rejects.toThrow(/QUOTE_UNAVAILABLE/);
    await expect(readQuote(quoteReaders({ received: (a) => a + 1n }), routeOf('evm:42161', 'evm:10'), 100n, ME_EVM, ME_EVM)).rejects.toThrow(/QUOTE_UNAVAILABLE/);
    await expect(readQuote(quoteReaders({ revert: true }), routeOf('tron', 'evm:42161'), 100n, ME_TRON, ME_EVM)).rejects.toThrow(/QUOTE_UNAVAILABLE/);
  });
});

describe('approve', () => {
  const eth = routeOf('evm:1', 'evm:42161'), arb = routeOf('evm:42161', 'tron'), oft = routeOf('evm:10', 'evm:1'), tron = routeOf('tron', 'evm:1');
  it('USDT on Ethereum: a non-zero other allowance → approve(0) first, then exactly the amount', () => {
    expect(approvalsFor(eth, 7n, 100n)).toEqual({ reset: true, approve: true });
    expect(approvalsFor(eth, 0n, 100n)).toEqual({ reset: false, approve: true });
    expect(approvalsFor(eth, 100n, 100n)).toEqual({ reset: false, approve: false });
    expect(approvalsFor(routeOf('evm:1', 'tron'), 1n, 100n)).toEqual({ reset: true, approve: true });
  });
  it('Arbitrum hub and TRON: approve without reset; OFT: none', () => {
    expect(approvalsFor(arb, 7n, 100n)).toEqual({ reset: false, approve: true });
    expect(approvalsFor(tron, 7n, 100n)).toEqual({ reset: false, approve: true });
    expect(approvalsFor(oft, 0n, 100n)).toEqual({ reset: false, approve: false });
  });
  it('the approve transaction: token, spender = the route contract, exact amount', () => {
    const d = (data: Hex, to = eth.src.token): DecodedTx => ({ chainId: 1, nonce: 1, to: to as any, value: 0n, data, gas: 1n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, call: { fn: 'approve', spender: getAddress(eth.srcContract), amount: 100n } as any });
    verifyEvmApprove(d(approveData(eth.srcContract, 100n)), { chainId: 1, token: eth.src.token, spender: eth.srcContract, amount: 100n });
    expect(() => verifyEvmApprove({ ...d(approveData(eth.srcContract, 100n)), call: { fn: 'approve', spender: getAddress(OTHER), amount: 100n } as any }, { chainId: 1, token: eth.src.token, spender: eth.srcContract, amount: 100n })).toThrow(/spender/);
    expect(() => verifyEvmApprove({ ...d(approveData(eth.srcContract, 101n)), call: { fn: 'approve', spender: getAddress(eth.srcContract), amount: 101n } as any }, { chainId: 1, token: eth.src.token, spender: eth.srcContract, amount: 100n })).toThrow(/amount/);
  });
});

describe('our check of the send bytes', () => {
  const r = routeOf('evm:42161', 'evm:10');
  const x = { route: r, amount: 100n, minReceive: 100n, nativeFee: 50n, owner: ME_EVM, recipient: ME_EVM };
  const tx = (data: Hex, value = 50n, to: string = r.srcContract): DecodedTx => ({ chainId: 42161, nonce: 1, to: getAddress(to), value, data, gas: 1n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, call: null });
  const good = sendData(sendParamOf({ dstEid: 30111, to: ME_EVM, amount: 100n, minAmount: 100n }), 50n, ME_EVM);
  it('accepts exactly the intent', () => { verifyEvmSend(tx(good), { ...x, chainId: 42161 }); });
  it('refuses another recipient, dstEid, amount, min, value, refund, options, contract, chain', () => {
    const bad = (sp: any, fee = 50n, refund = ME_EVM) => sendData({ ...sendParamOf({ dstEid: 30111, to: ME_EVM, amount: 100n, minAmount: 100n }), ...sp }, fee, refund);
    expect(() => verifyEvmSend(tx(bad({ to: to32(OTHER) })), { ...x, chainId: 42161 })).toThrow(/recipient/);
    expect(() => verifyEvmSend(tx(bad({ dstEid: 30109 })), { ...x, chainId: 42161 })).toThrow(/dstEid/);
    expect(() => verifyEvmSend(tx(bad({ amountLD: 101n })), { ...x, chainId: 42161 })).toThrow(/amountLD/);
    expect(() => verifyEvmSend(tx(bad({ minAmountLD: 1n })), { ...x, chainId: 42161 })).toThrow(/minAmountLD/);
    expect(() => verifyEvmSend(tx(bad({ extraOptions: '0x0003' })), { ...x, chainId: 42161 })).toThrow(/extraOptions/);
    expect(() => verifyEvmSend(tx(bad({ composeMsg: '0x01' })), { ...x, chainId: 42161 })).toThrow(/composeMsg/);
    expect(() => verifyEvmSend(tx(bad({ oftCmd: '0x01' })), { ...x, chainId: 42161 })).toThrow(/oftCmd/);
    expect(() => verifyEvmSend(tx(bad({}, 51n)), { ...x, chainId: 42161 })).toThrow(/nativeFee/);
    expect(() => verifyEvmSend(tx(good, 49n), { ...x, chainId: 42161 })).toThrow(/value/);
    expect(() => verifyEvmSend(tx(bad({}, 50n, OTHER)), { ...x, chainId: 42161 })).toThrow(/refundAddress/);
    expect(() => verifyEvmSend(tx(good, 50n, '0x77652D5aba086137b595875263FC200182919B92'), { ...x, chainId: 42161 })).toThrow(/contract/);
    expect(() => verifyEvmSend(tx(good), { ...x, chainId: 10 })).toThrow(/chainId/);
  });
  it('TRON: approve and send TriggerSmartContract with call_value = the LayerZero fee, recipient = the account on Ethereum', () => {
    const tr = routeOf('tron', 'evm:1');
    const now = 1_795_773_000_000;
    const c = { ...refFromBlockId('0000000004b8a1c2abcdef012345678900112233445566778899aabbccddeeff'), expiration: now + 600_000, timestamp: now, feeLimit: 50_000_000 };
    const ap = bytesToHex(rawTrigger({ ...c, owner: ME_TRON, contract: tr.src.token, dataHex: tronApproveData(MESH_TRON, 500_000_000n) }));
    verifyTronApprove(ap, { owner: ME_TRON, token: tr.src.token, spender: MESH_TRON, amount: 500_000_000n }, now);
    expect(() => verifyTronApprove(ap, { owner: ME_TRON, token: tr.src.token, spender: MESH_TRON, amount: 1n }, now)).toThrow(/amount/);
    const xs = { route: tr, amount: 500_000_000n, minReceive: 499_850_000n, nativeFee: 5_546_143n, owner: ME_TRON, recipient: ME_EVM };
    const data = sendData(sendParamOf({ dstEid: 30101, to: ME_EVM, amount: 500_000_000n, minAmount: 499_850_000n }), 5_546_143n, ME_TRON).slice(2);
    const raw = bytesToHex(rawTrigger({ ...c, owner: ME_TRON, contract: MESH_TRON, dataHex: data, callValue: 5_546_143n }));
    verifyTronSend(raw, xs, now);
    expect(decodeRaw(raw).callValue).toBe(5_546_143n);
    const raw2 = bytesToHex(rawTrigger({ ...c, owner: ME_TRON, contract: MESH_TRON, dataHex: data, callValue: 6_000_000n }));
    expect(() => verifyTronSend(raw2, xs, now)).toThrow(/value/);
    const raw3 = bytesToHex(rawTrigger({ ...c, owner: ME_TRON, contract: tr.src.token, dataHex: data, callValue: 5_546_143n }));
    expect(() => verifyTronSend(raw3, xs, now)).toThrow(/Legacy Mesh/);
    expect(() => verifyTronSend(raw, { ...xs, recipient: OTHER }, now)).toThrow(/recipient/);
  });
  it('verifySendCall on the real TRON send: its own recipient and fee pass, another recipient does not', () => {
    const s = decodeSend(('0x' + fx.tron_send.data) as Hex);
    const owner = tronFromHex41(fx.tron_send.owner_hex);
    const recipient = from32(s.param.to, 'evm:1');
    const x = { route: routeOf('tron', 'evm:1'), amount: s.param.amountLD, minReceive: s.param.minAmountLD, nativeFee: s.nativeFee, owner, recipient };
    // the widget's 0x0003 is not what this wallet signs: refused by our check
    expect(() => verifySendCall(('0x' + fx.tron_send.data) as Hex, BigInt(fx.tron_send.call_value), x)).toThrow(/extraOptions/);
    const ours = sendData({ ...s.param, extraOptions: '0x' }, s.nativeFee, owner);
    verifySendCall(ours, BigInt(fx.tron_send.call_value), x);
    expect(() => verifySendCall(ours, BigInt(fx.tron_send.call_value), { ...x, recipient: OTHER })).toThrow(/recipient/);
  });
});

describe('events and delivery', () => {
  it('OFTSent of the real TRON send → guid; OFTReceived of the real Ethereum credit', () => {
    const logs = (fx.tron_send_info.log as any[]).map((l) => ({ address: l.address, topics: l.topics, data: l.data ?? '' }));
    const sent = oftSentOf(logs, MESH_TRON)!;
    expect(sent.guid).toBe(fx.scan_guid.data[0].guid);
    expect(sent.dstEid).toBe(30101);
    expect(sent.amountReceived).toBeLessThan(sent.amountSent);
    expect(oftSentOf(logs, '0x14E4A1B13bf7F943c8ff7C51fb60FA964A298D92')).toBeNull(); // another contract's event never counts
    const got = oftReceivedOf(fx.eth_credit_receipt.logs, '0x1F748c76dE468e9D11bd340fA9D5CBADf315dFB0', sent.guid)!;
    expect(got).toMatchObject({ srcEid: 30420, amount: sent.amountReceived });
    expect(oftReceivedOf(fx.eth_credit_receipt.logs, '0x1F748c76dE468e9D11bd340fA9D5CBADf315dFB0', '0x' + '11'.repeat(32))).toBeNull();
    expect(OFT_SENT_TOPIC).toBe('0x85496b760a4b7f8d66384b9df21b381f5d1b1e79f229a47aaf4c232edc2fe59a');
    expect(OFT_RECEIVED_TOPIC).toBe('0xefed6d3500546b29533b128a29e3a94d70788727f0507505ac12eaf2e578fd9c');
  });
  it('LayerZero statuses → our states; age: stuck at 30 min, failed at 24 h', () => {
    expect(stateOfLz('DELIVERED')).toEqual({ state: 'delivered', final: true });
    for (const s of ['INFLIGHT', 'CONFIRMING', '', undefined]) expect(stateOfLz(s as any).state).toBe('inflight');
    for (const s of ['PAYLOAD_STORED', 'FAILED', 'BLOCKED']) expect(stateOfLz(s).state).toBe('stuck');
    for (const s of ['APPLICATION_BURNED', 'APPLICATION_SKIPPED']) expect(stateOfLz(s)).toEqual({ state: 'failed', final: true });
    const t0 = 1_000_000_000_000;
    expect(ageState(t0, t0 + 29 * 60_000)).toBe('ok');
    expect(ageState(t0, t0 + 31 * 60_000)).toBe('stuck');
    expect(ageState(t0, t0 + 25 * 3_600_000)).toBe('expired');
  });
  it('delivery: Scan DELIVERED + the credit in the destination receipt to the account → delivered; otherwise not', async () => {
    const route = routeOf('tron', 'evm:1');
    const guid = fx.scan_guid.data[0].guid as Hex;
    const rcpt = { status: '0x1', logs: fx.eth_credit_receipt.logs };
    const rd = { tron: null, evm: { rpc: async (_c: number, m: string) => (m === 'eth_getTransactionReceipt' ? rcpt : null) } } as unknown as Usdt0Readers;
    const credited = '0x' + fx.eth_credit_receipt.logs[1].topics[2].slice(-40);
    const scan = (status: string, dst = fx.scan_guid.data[0].destination.tx.txHash) => async () => ({ data: [{ ...fx.scan_guid.data[0], status: { name: status }, destination: { tx: { txHash: dst } } }] });
    expect(await checkDelivery(rd, route, guid, credited, scan('DELIVERED'))).toMatchObject({ state: 'delivered', lz_status: 'DELIVERED', amount: 8997300000n });
    expect((await checkDelivery(rd, route, guid, OTHER, scan('DELIVERED'))).state).toBe('inflight'); // Scan alone never closes
    expect((await checkDelivery(rd, route, guid, credited, scan('INFLIGHT'))).state).toBe('inflight');
    expect((await checkDelivery(rd, route, guid, credited, scan('PAYLOAD_STORED'))).state).toBe('stuck');
    expect((await checkDelivery(rd, route, guid, credited, scan('APPLICATION_BURNED'))).state).toBe('failed');
    const nf = async () => { const e: any = new Error('Message not found'); e.status = 404; throw e; };
    expect(await checkDelivery(rd, route, guid, credited, nf)).toEqual({ state: 'inflight', lz_status: 'NOT_INDEXED' });
    expect(await scanMessage(guid, async (u) => { expect(u).toBe(`https://scan.layerzero-api.com/v1/messages/guid/${guid}`); return { data: [] }; })).toBeNull();
    await expect(scanMessage('0x12' as Hex)).rejects.toThrow(/bad guid/);
  });
});
