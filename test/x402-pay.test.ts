// x402_pay (0.3.24), pure parts: EIP-3009 against the reference vectors (and an independent EIP-712 encoding), the
// agent's fields, the choice of accepts[] and every refusal before the window (X402_OVER_CAP with what to tell the
// human), the seller memory, the E2E normalization, and the regression «no window-less path for a seller».
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { keccak_256 } from '@noble/hashes/sha3.js';
import { hashTypedData, recoverTypedDataAddress, getAddress } from 'viem';
import { AUTH_TYPES, decodePaymentRequired, pickResourceTerms, signExactEip3009 } from '../src/lib/x402/pay';
import { X402Error, allSellerNets, capRaw, checkCap, checkFields, decodeSeller, pickSellerTerms, sellerNets, sellerText, siteOf, isIdn } from '../src/lib/x402/seller';
import { rememberSeller, sellerSeen, MAX_ORIGINS } from '../src/lib/x402/memory';
import { forAgent, normalizeRequest } from '../src/lib/e2e/protocol';
import { bytesToBase64, hexToBytes, utf8 } from '../src/lib/bytes';
import x402cfg from '../src/config/x402.json';

let fixedRandom: Uint8Array | null = null;
vi.mock('../src/lib/bytes', async (orig) => {
  const m: any = await orig();
  return { ...m, randomBytes: (n: number) => (fixedRandom && n === fixedRandom.length ? fixedRandom : m.randomBytes(n)) };
});

const V = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'x402-vectors.json'), 'utf8'));
const BASE_USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', POLY_USDC = '0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359', SEP_USDC = '0x036CbD53842c5426634e7929541eC2318f3dCF7e';
const PAY_TO = '0x209693Bc6afc0C5328bA36FaF03C514EF312287C';
const ME = '0x2c7536E3605D9C16a7a3D7b1898e529396a65c23';
const TRUSTED = ['tron', 'evm:1', 'evm:42161', 'evm:10', 'evm:137', 'evm:56', 'evm:43114', 'evm:8453'];
const NETS = sellerNets({ trusted: TRUSTED, testnets: false });

const accept = (o: any = {}) => ({ scheme: 'exact', network: 'eip155:8453', amount: '10000', asset: BASE_USDC, payTo: PAY_TO, maxTimeoutSeconds: 60, extra: { name: 'USD Coin', version: '2' }, ...o });
const pr402 = (accepts: any[], o: any = {}) => ({ x402Version: 2, resource: { url: 'https://api.example.com/v1/report', description: 'Report', mimeType: 'application/json' }, accepts, ...o });
const b64 = (v: unknown) => bytesToBase64(utf8(JSON.stringify(v)));
const fields = (o: any = {}) => checkFields({ url: 'https://api.example.com/v1/report?id=42', method: 'GET', max_amount: '0.05', payment_required: b64(pr402([accept()])), ...o });
const code = (f: () => unknown) => { try { f(); } catch (e) { return e instanceof X402Error ? { code: e.code, detail: e.detail } : { code: 'OTHER', detail: { msg: (e as Error).message } }; } return null; };

// ---- an independent EIP-712 encoding of TransferWithAuthorization (keccak only, no viem typed-data code) ----
const kk = (b: Uint8Array) => keccak_256(b);
const hex = (b: Uint8Array) => '0x' + Buffer.from(b).toString('hex');
const w = (h: string) => h.replace(/^0x/, '').toLowerCase().padStart(64, '0');
const num = (v: string | number) => BigInt(v).toString(16).padStart(64, '0');
function digestOf(v: any): string {
  const dt = kk(utf8('EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)'));
  const ds = kk(hexToBytes(hex(dt).slice(2) + hex(kk(utf8(v.domain.name))).slice(2) + hex(kk(utf8(v.domain.version))).slice(2) + num(v.domain.chainId) + w(v.domain.verifyingContract)));
  const th = kk(utf8('TransferWithAuthorization(address from,address to,uint256 value,uint256 validAfter,uint256 validBefore,bytes32 nonce)'));
  const m = v.message;
  const sh = kk(hexToBytes(hex(th).slice(2) + w(m.from) + w(m.to) + num(m.value) + num(m.validAfter) + num(m.validBefore) + w(m.nonce)));
  return hex(kk(hexToBytes('1901' + hex(ds).slice(2) + hex(sh).slice(2))));
}

describe('EIP-3009 against the reference vectors', () => {
  for (const v of V.vectors) {
    it(`${v.name}: digest (independent encoding = viem), the signature recovers to from`, async () => {
      expect(digestOf(v)).toBe(v.digest);
      const m = { ...v.message, value: BigInt(v.message.value), validAfter: BigInt(v.message.validAfter), validBefore: BigInt(v.message.validBefore) };
      expect(hashTypedData({ domain: v.domain, types: AUTH_TYPES, primaryType: 'TransferWithAuthorization', message: m })).toBe(v.digest);
      expect(await recoverTypedDataAddress({ domain: v.domain, types: AUTH_TYPES, primaryType: 'TransferWithAuthorization', message: m, signature: v.signature })).toBe(V.from);
    });
  }
  it('signExactEip3009 makes exactly the reference signature (fixed nonce and time)', async () => {
    const v = V.vectors[0];
    fixedRandom = hexToBytes(v.message.nonce.slice(2));
    const pr = decodePaymentRequired(pr402([accept()]));
    const s = await signExactEip3009(pr, { network: 'eip155:8453', asset: BASE_USDC, payTo: PAY_TO, amountMicro: 10000n, maxTimeoutSeconds: 60, domain: { name: 'USD Coin', version: '2' }, requirement: pr.accepts[0] }, V.private_key, 1764252600);
    fixedRandom = null;
    const p: any = s.payment_payload;
    expect(p.payload.signature).toBe(v.signature);
    expect(p.payload.authorization).toEqual(v.message);
    expect(p.x402Version).toBe(2);
    expect(p.accepted).toEqual(pr.accepts[0]);
    expect(p.resource).toEqual(pr.resource);
    expect(JSON.parse(Buffer.from(s.payment_signature, 'base64').toString())).toEqual(p);
  });
  it('the seller\'s Base Sepolia domain is «USDC»/2, mainnets «USD Coin»/2 (from the list, never the seller)', () => {
    const all = allSellerNets();
    expect(all.find((n) => n.network === 'evm:84532')).toMatchObject({ asset: SEP_USDC, domain: { name: 'USDC', version: '2' }, testnet: true });
    for (const n of all.filter((x) => !x.testnet)) expect(n.domain).toEqual({ name: 'USD Coin', version: '2' });
    expect(all.map((n) => n.network).sort()).toEqual(['evm:1', 'evm:10', 'evm:137', 'evm:42161', 'evm:43114', 'evm:8453', 'evm:84532']); // no BNB: its USDC has no EIP-3009
  });
});

describe('the agent\'s fields', () => {
  it('https only (http to a private host), no credentials, methods, max_amount, network × accept_index', () => {
    expect(fields().url).toBe('https://api.example.com/v1/report?id=42');
    expect(fields({ url: 'https://api.example.com/x#frag' }).url).toBe('https://api.example.com/x');
    expect(fields({ url: 'http://127.0.0.1:8080/x' }).origin).toBe('http://127.0.0.1:8080');
    for (const [o, f] of [[{ url: 'http://api.example.com/x' }, 'url'], [{ url: 'https://u:p@api.example.com/x' }, 'url'], [{ url: 'ftp://x/y' }, 'url'], [{ method: 'TRACE' }, 'method'],
      [{ max_amount: '0.0000001' }, 'max_amount'], [{ max_amount: '0' }, 'max_amount'], [{ max_amount: '-1' }, 'max_amount'], [{ network: 'evm:8453', accept_index: 0 }, 'accept_index'], [{ payment_required: '' }, 'payment_required'],
      [{ payment_required: 'x'.repeat(16_385) }, 'payment_required']] as const) {
      expect(code(() => fields(o)), JSON.stringify(o).slice(0, 60)).toMatchObject({ code: 'BAD_REQUEST', detail: { field: f } });
    }
    expect(code(() => fields({ network: 'tron' }))).toMatchObject({ code: 'X402_UNSUPPORTED' });
  });
  it('the 402 decodes from base64, a JSON string or an object; v1 → X402_UNSUPPORTED version; junk → X402_BAD_PAYLOAD', () => {
    const pr = pr402([accept()]);
    for (const raw of [b64(pr), JSON.stringify(pr), pr]) expect(decodeSeller(raw).accepts).toHaveLength(1);
    expect(code(() => decodeSeller(b64({ x402Version: 1, accepts: [{ scheme: 'exact', network: 'base', maxAmountRequired: '10000' }] })))).toMatchObject({ code: 'X402_UNSUPPORTED', detail: { reason: 'version' } });
    expect(code(() => decodeSeller('not base64 !'))).toMatchObject({ code: 'X402_BAD_PAYLOAD' });
    expect(code(() => decodeSeller(b64({ x402Version: 2, accepts: [] })))).toMatchObject({ code: 'X402_BAD_PAYLOAD' });
  });
  it('the ceiling: 0.01…100, default 1', () => {
    expect(checkCap('2.50')).toBe('2.5');
    expect(checkCap('100')).toBe('100');
    for (const bad of ['0', '0.001', '100.01', 'abc', '', '1e3']) expect(() => checkCap(bad)).toThrow('BAD_CAP');
    expect(capRaw(undefined)).toBe(1_000_000n);
    expect(capRaw('5')).toBe(5_000_000n);
    expect(capRaw('1000')).toBe(1_000_000n); // out of bounds → the default
  });
});

describe('the choice of accepts[] and the refusals before the window', () => {
  const pick = (accepts: any[], o: any = {}, f: any = {}) => pickSellerTerms(decodeSeller(pr402(accepts, o.pr)), fields({ payment_required: b64(pr402(accepts, o.pr)), ...f }), { nets: o.nets ?? NETS, accountEvm: ME, cap: o.cap, balances: o.balances });
  it('Base exact USDC → chosen; amount, payTo, domain from the list', () => {
    const r = pick([accept()]);
    expect(r.terms).toMatchObject({ index: 0, network: 'evm:8453', asset: BASE_USDC, payTo: PAY_TO, amountMicro: 10000n, maxTimeoutSeconds: 60, flow: 'authorization', domain: { name: 'USD Coin', version: '2' } });
  });
  it('the first candidate the account can pay: Base without USDC → Polygon; unknown balance → that one (the window reads again)', () => {
    const two = [accept(), accept({ network: 'eip155:137', asset: POLY_USDC })];
    expect(pick(two, { balances: { 'evm:8453': 0n, 'evm:137': 50_000n } }).terms.network).toBe('evm:137');
    expect(pick(two, { balances: { 'evm:8453': null, 'evm:137': 0n } }).terms.network).toBe('evm:8453');
    expect(code(() => pick(two, { balances: { 'evm:8453': 0n, 'evm:137': 9_999n } }))).toMatchObject({ code: 'X402_INSUFFICIENT_FUNDS', detail: { need: '0.010000', balances: { 'evm:8453': '0', 'evm:137': '0.009999' } } });
  });
  it('network / accept_index narrow it', () => {
    const two = [accept(), accept({ network: 'eip155:137', asset: POLY_USDC })];
    expect(pick(two, {}, { network: 'evm:137' }).terms.index).toBe(1);
    expect(pick(two, {}, { accept_index: 1 }).terms.network).toBe('evm:137');
    expect(code(() => pick([accept()], {}, { network: 'evm:137' }))).toMatchObject({ code: 'X402_UNSUPPORTED' });
  });
  it('unsupported: upto, Permit2, ERC-7710, escrow, Solana, TON, an unknown token, BNB (no EIP-3009)', () => {
    const cases: [any, string][] = [
      [accept({ scheme: 'upto' }), 'scheme:upto'], [accept({ extra: { name: 'USD Coin', version: '2', assetTransferMethod: 'permit2' } }), 'method:permit2'],
      [accept({ extra: { name: 'USD Coin', version: '2', assetTransferMethod: 'erc7710' } }), 'method:erc7710'], [accept({ extra: { name: 'USD Coin', version: '2', paymentFlow: 'escrow' } }), 'flow:escrow'],
      [accept({ network: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp' }), 'network:solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp'], [accept({ network: 'tvm:-239' }), 'network:tvm:-239'],
      [accept({ asset: '0x0000000000000000000000000000000000000bad' }), 'asset'], [accept({ network: 'eip155:56', asset: '0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d' }), 'network:eip155:56'],
    ];
    for (const [a, reason] of cases) expect(code(() => pick([a])), reason).toMatchObject({ code: 'X402_UNSUPPORTED', detail: { reason } });
  });
  it('a wrong EIP-712 domain (the testnet name copied to Base) → X402_UNSAFE, never «fixed»', () => {
    expect(code(() => pick([accept({ extra: { name: 'USDC', version: '2' } })]))).toMatchObject({ code: 'X402_UNSAFE', detail: { reason: 'eip712_domain' } });
    expect(code(() => pick([accept({ extra: {} })]))).toMatchObject({ code: 'X402_UNSAFE' });
  });
  it('malformed: amount, payTo (zero, the token, own, bad checksum), maxTimeoutSeconds outside 30…600', () => {
    const cases: [any, string][] = [
      [accept({ amount: '0' }), 'amount'], [accept({ amount: '1.5' }), 'amount'], [accept({ amount: '1' + '0'.repeat(78) }), 'amount'], [accept({ payTo: '0x0000000000000000000000000000000000000000' }), 'payTo'],
      [accept({ payTo: BASE_USDC }), 'payTo'], [accept({ payTo: ME }), 'payTo:self'], [accept({ payTo: '0x209693bc6afc0c5328ba36faf03c514ef312287C' }), 'payTo:checksum'], [accept({ payTo: 'merchant' }), 'payTo'],
      [accept({ maxTimeoutSeconds: 10 }), 'maxTimeoutSeconds'], [accept({ maxTimeoutSeconds: 3600 }), 'maxTimeoutSeconds'],
    ];
    for (const [a, reason] of cases) expect(code(() => pick([a])), reason).toMatchObject({ code: 'X402_BAD_PAYLOAD', detail: { reason } });
  });
  it('another site\'s 402 → X402_RESOURCE_MISMATCH (origin), another path only shows', () => {
    expect(code(() => pick([accept()], { pr: { resource: { url: 'https://evil.example.net/v1/report' } } }))).toMatchObject({ code: 'X402_RESOURCE_MISMATCH', detail: { reason: 'origin' } });
    expect(code(() => pick([accept()], { pr: { resource: { url: 'http://api.example.com/v1/report' } } }))).toMatchObject({ code: 'X402_RESOURCE_MISMATCH' });
    expect(pick([accept()], { pr: { resource: { url: 'https://api.example.com/other' } } }).resource.same_path).toBe(false);
  });
  it('above max_amount → X402_ABOVE_MAX; above the agent\'s ceiling → X402_OVER_CAP with the sum, the ceiling and what to tell the human', () => {
    expect(code(() => pick([accept({ amount: '60000' })]))).toMatchObject({ code: 'X402_ABOVE_MAX', detail: { amount: '0.060000', max_amount: '0.05' } });
    const r = code(() => pick([accept({ amount: '2000000' })], {}, { max_amount: '5' }));
    expect(r).toMatchObject({ code: 'X402_OVER_CAP', detail: { amount: '2.000000', cap: '1', asset: 'USDC' } });
    expect(String((r!.detail as any).tell_human)).toMatch(/2\.000000 USDC.*ceiling.*1 USDC.*raise/);
    expect(pick([accept({ amount: '2000000' })], { cap: '5' }, { max_amount: '5' }).terms.amountMicro).toBe(2_000_000n);
  });
  it('upfront is allowed (the window warns), authorization is the default', () => {
    expect(pick([accept({ extra: { name: 'USD Coin', version: '2', paymentFlow: 'upfront' } })]).terms.flow).toBe('upfront');
  });
  it('Base Sepolia only with the test networks switch', () => {
    const sep = accept({ network: 'eip155:84532', asset: SEP_USDC, extra: { name: 'USDC', version: '2' } });
    expect(code(() => pick([sep]))).toMatchObject({ code: 'X402_UNSUPPORTED', detail: { reason: 'network:testnet_off' } });
    expect(pick([sep], { nets: sellerNets({ trusted: TRUSTED, testnets: true }) }).terms).toMatchObject({ network: 'evm:84532', domain: { name: 'USDC', version: '2' } });
  });
  it('a network out of networks_trusted is not a candidate', () => {
    expect(code(() => pickSellerTerms(decodeSeller(pr402([accept()])), fields(), { nets: sellerNets({ trusted: ['tron'], testnets: false }), accountEvm: ME }))).toMatchObject({ code: 'X402_UNSUPPORTED', detail: { reason: 'network:not_trusted' } });
  });
});

describe('the window helpers', () => {
  it('site, IDN, seller texts are plain and short', () => {
    expect(siteOf('api.data.example.com')).toBe('example.com');
    expect(siteOf('shop.example.co.uk')).toBe('example.co.uk');
    expect(siteOf('127.0.0.1')).toBe('127.0.0.1');
    expect(isIdn(new URL('https://пример.рф/x').hostname)).toBe(true);
    expect(sellerText('Pay‮ now\u0000 <b>x</b>')).toBe('Pay now <b>x</b>');
    expect(sellerText('a'.repeat(300))!.length).toBe(200);
    expect(sellerText(42)).toBeUndefined();
  });
});

describe('the seller memory (warnings only)', () => {
  it('first time, the same address, another address before; bounded', () => {
    let m = rememberSeller(undefined, 'https://api.example.com', PAY_TO, 'evm:8453:USDC', 10000n, new Date('2026-11-28T10:00:00Z'));
    expect(sellerSeen(m, 'https://api.example.com', PAY_TO.toLowerCase())).toMatchObject({ first_time: false, known_site: true, other_before: [] });
    expect(sellerSeen(m, 'https://api.example.com', ME)).toMatchObject({ first_time: true, other_before: [PAY_TO] });
    expect(sellerSeen(m, 'https://other.example.com', PAY_TO)).toMatchObject({ first_time: true, known_site: false });
    m = rememberSeller(m, 'https://api.example.com', PAY_TO, 'evm:8453:USDC', 5n);
    expect(m['https://api.example.com']).toMatchObject({ count: 2, total_raw_by_asset: { 'evm:8453:USDC': '10005' }, pay_to: [PAY_TO] });
    for (let i = 0; i < MAX_ORIGINS + 5; i++) m = rememberSeller(m, `https://s${i}.example.com`, PAY_TO, 'evm:8453:USDC', 1n);
    expect(Object.keys(m)).toHaveLength(MAX_ORIGINS);
    expect(m['https://api.example.com']).toBeUndefined(); // the oldest went first
  });
});

describe('E2E normalization of an x402_pay envelope', () => {
  const ag = { name: 'claude', accounts: ['acc_1'], allowed_types: ['x402_pay' as const] };
  const accounts = [{ id: 'acc_1', name: 'main', origin: 'hd' as const, addresses: { tron: 'TJRabPrwbZy45sbavfcjinPJC18kjpRTv8', evm: ME as `0x${string}` } }];
  const now = Date.now();
  const env = (o: any = {}) => ({ t: 'request', request_id: 'awr_abcdefgh1234', client_request_id: 'c1', created_at: new Date(now).toISOString().replace(/\.\d{3}Z$/, 'Z'), expires_at: new Date(now + 600_000).toISOString().replace(/\.\d{3}Z$/, 'Z'),
    type: 'x402_pay', url: 'https://api.example.com/v1/report?id=42', method: 'GET', payment_required: b64(pr402([accept()])), max_amount: '0.05', reason: 'report 42', ...o });
  it('the wallet\'s choice in the intent; the raw 402 stays local (not sent back to the agent)', () => {
    const n: any = normalizeRequest(env(), { agent_id: 'ag_x', agent: ag as any, accounts });
    expect(n.ok).toBe(true);
    expect(n.request).toMatchObject({ type: 'x402_pay', network: 'evm:8453', account: { id: 'acc_1', address: ME },
      intent: { url: 'https://api.example.com/v1/report?id=42', method: 'GET', origin: 'https://api.example.com', asset: 'USDC', amount: '0.010000', amount_raw: '10000', to: PAY_TO, accept_index: 0, max_amount: '0.05' } });
    expect(n.request.intent.payment_required_sha256).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(n.request.x402_raw).toBeTruthy();
    const out = forAgent(n.request);
    expect(out.x402_raw).toBeUndefined();
    expect(out.x402_ask).toBeUndefined();
    expect(JSON.stringify(out)).not.toContain(env().payment_required);
  });
  it('refusals carry the wallet code and detail; reason is required; at most 3600 s; type allowed', () => {
    const f = (o: any, a: any = ag) => normalizeRequest(env(o), { agent_id: 'ag_x', agent: a, accounts }) as any;
    expect(f({ payment_required: b64(pr402([accept({ amount: '2000000' })])), max_amount: '9' }).error).toMatchObject({ code: 'X402_OVER_CAP', detail: { cap: '1', amount: '2.000000' } });
    expect(f({ payment_required: b64(pr402([accept({ amount: '2000000' })])), max_amount: '9' }, { ...ag, x402_max_per_request: '3' }).ok).toBe(true);
    expect(f({ reason: '' }).error).toMatchObject({ code: 'BAD_REQUEST', field: 'reason' });
    expect(f({ expires_at: new Date(now + 3_700_000).toISOString().replace(/\.\d{3}Z$/, 'Z') }).error.code).toBe('BAD_EXPIRES');
    expect(f({}, { ...ag, allowed_types: ['transfer'] }).error.code).toBe('TYPE_NOT_ALLOWED');
    expect(f({ to: PAY_TO }).error).toMatchObject({ code: 'BAD_REQUEST', field: 'to' });
    expect(f({ payment_required: b64(pr402([accept({ extra: { name: 'USDC', version: '2' } })])) }).error.code).toBe('X402_UNSAFE');
  });
});

describe('regression: a seller is never paid without its own window', () => {
  const src = (p: string) => readFileSync(join(__dirname, '..', 'src', p), 'utf8');
  it('the gateway path (no second window) takes only the built-in gateway list — a seller payTo is refused there', () => {
    const pr = decodePaymentRequired(pr402([accept()]));
    expect(() => pickResourceTerms(pr)).toThrow(/X402_UNSAFE: payTo not in the built-in list/);
    // even when the seller copied our gateway's payTo: pickResourceTerms is reached only from approvePayment (an approval of a signed TRON transfer)
    const gw = x402cfg.resource_payments[0].pay_to[0];
    expect(pickResourceTerms(decodePaymentRequired(pr402([accept({ payTo: gw })]))).payTo).toBe(getAddress(gw));
    const req = src('background/requests.ts');
    const approve = req.slice(req.indexOf('export async function approvePayment'), req.indexOf('export async function onRequestPay'));
    expect(approve).toContain('pickResourceTerms');
    expect(approve).not.toMatch(/pickSellerTerms|x402_pay|signExactEip3009|x402pay/);
    expect(approve).toContain("if (!a) throw new Error('unsafe: no approval for this request')");
  });
  it('a seller payment is signed only from «Sign» of its own request (signX402Request), never elsewhere', () => {
    const files = ['background/requests.ts', 'background/e2e.ts', 'background/evm.ts', 'background/swap.ts', 'background/index.ts', 'background/signer.ts', 'background/x402pay.ts'];
    const calls = files.flatMap((f) => (src(f).match(/signExactEip3009\(/g) ?? []).map(() => f));
    expect(calls).toEqual(['background/x402pay.ts']);
    const x = src('background/x402pay.ts');
    const fn = x.slice(x.indexOf('export async function signX402Request'), x.indexOf('export async function x402SignedE2E'));
    expect(fn).toContain('signExactEip3009(');
    expect(fn).toContain("buildId !== p.view.build_id"); // only the build the window shows
    expect(fn).toContain('TOO_FAST'); // never faster than the window's delay
    expect(fn).toContain("decision: { by: 'human'");
    // the only caller of signX402Request is signRequest (the window's «Sign» command)
    const r = src('background/requests.ts');
    expect((r.match(/signX402Request\(/g) ?? []).length).toBe(1);
    expect(r.slice(r.indexOf('export async function signRequest'), r.indexOf('export async function markSigned'))).toContain('signX402Request(');
    expect(src('background/index.ts')).not.toContain('signX402Request');
    // request.pay of the Signer and the E2E executor never touch x402_pay
    expect(r.slice(r.indexOf('export async function onRequestPay'))).not.toMatch(/x402_pay|x402pay|signX402/);
  });
  it('the window has no «further without a new window» line for x402_pay', () => {
    const ui = src('ui/common/X402Review.tsx');
    expect(ui).not.toMatch(/oneButton|withoutWindow|noNewWindow/);
    const ru = src('i18n/ru/x402.ts');
    expect(ru).not.toMatch(/без нового окна/i);
    expect(ru).toContain('Повторная — новое окно');
  });
});
