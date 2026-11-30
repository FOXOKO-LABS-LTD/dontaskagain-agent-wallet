// 0.3.22: «Delete my data from the Signer». The deletion text is signed only when it names our host,
// extension, wallet and roots; the word DELETE is required; afterwards the wallet is disconnected, does not reconnect
// and shows that the Signer holds nothing of it — also when the operator deleted it (wallet.deleted / 4410).
import { installFakeChrome } from './helpers/fake-chrome';
import { startMockSigner, type MockState } from './helpers/mock-signer';
import { hdAddresses, seedFromMnemonic } from '../src/lib/wallet/derive';
import { checkDeleteChallenge, expectedDeleteText } from '../src/lib/signer/deleteText';
import { expectedChallenge } from '../src/lib/signer/auth';

const ABOUT = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const A0 = hdAddresses(seedFromMnemonic(ABOUT), 0);
const st: MockState = { accounts: { [A0.tron]: { exists: true, balanceSun: 1, energy: 0, freeNet: 600, usdt: 0n } }, usdcMicro: 0n, coverPrice: '0.48', energyUsed: 0,
  walletDelete: { on: false } };
const fake = installFakeChrome();
const call = fake.call;
let mock: Awaited<ReturnType<typeof startMockSigner>>;
beforeAll(async () => { mock = await startMockSigner(st); await import('../src/background/index'); });
afterAll(async () => { await call({ cmd: 'disconnect' }).catch(() => {}); await mock.close(); });

const EXT = 'abcdefghijklmnopabcdefghijklmnop';
const now = Date.parse('2026-11-28T10:00:00Z');
const base = { host: 'signer.example.com', extensionId: EXT, walletId: 'wal_abc', tron: A0.tron, evm: A0.evm, nonce: 'n'.repeat(22),
  issuedAt: '2026-11-28T10:00:00Z', expiresAt: '2026-11-28T10:05:00Z' };
const want = { host: base.host, extensionId: EXT, walletId: base.walletId, tron: A0.tron, evm: A0.evm };

describe('deletion text', () => {
  it('accepts exactly the agreed text', () => {
    expect(() => checkDeleteChallenge({ nonce: base.nonce, message: expectedDeleteText(base), expires_at: base.expiresAt }, want, now)).not.toThrow();
  });
  it('refuses another wallet, host, extension, root, window — and a sign-in text', () => {
    const bad: [Partial<typeof base>, RegExp][] = [[{ walletId: 'wal_other' }, /wallet id/], [{ host: 'evil.example.com' }, /service/],
      [{ extensionId: 'b'.repeat(32) }, /extension/], [{ tron: hdAddresses(seedFromMnemonic(ABOUT), 1).tron }, /TRON/],
      [{ expiresAt: '2026-11-28T10:30:00Z' }, /window/], [{ issuedAt: '2026-11-28T09:00:00Z', expiresAt: '2026-11-28T09:05:00Z' }, /expired/]];
    for (const [p, rx] of bad) expect(() => checkDeleteChallenge({ nonce: base.nonce, message: expectedDeleteText({ ...base, ...p }), expires_at: '' }, want, now)).toThrow(rx);
    const signIn = expectedChallenge({ host: base.host, extensionId: EXT, tron: A0.tron, evm: A0.evm, nonce: base.nonce, issuedAt: base.issuedAt, expiresAt: base.expiresAt });
    expect(() => checkDeleteChallenge({ nonce: base.nonce, message: signIn, expires_at: '' }, want, now)).toThrow(/unexpected text/);
  });
});

const status = async () => (await call({ cmd: 'status' })).signer;
const waitConnected = async () => { for (let i = 0; i < 100 && !(await status()).connected; i++) await new Promise((r) => setTimeout(r, 50)); };

describe('delete my data from the Signer', () => {
  it('an older Signer (no hello.wallet_delete): the button says so, nothing is sent', async () => {
    await call({ cmd: 'createWallet', mnemonic: ABOUT, password: 'correct horse battery' });
    await call({ cmd: 'settings', patch: { signer_url: mock.url } });
    await call({ cmd: 'connect' });
    await waitConnected();
    expect(await status()).toMatchObject({ connected: true, delete_supported: false });
    await expect(call({ cmd: 'signerDeleteData', confirm: 'DELETE' })).rejects.toThrow(/UNSUPPORTED/);
  });
  it('a Signer that deletes: the word is required, a text for another wallet is not signed', async () => {
    st.walletDelete = { on: true };
    await call({ cmd: 'disconnect' });
    await call({ cmd: 'connect' });
    await waitConnected();
    expect(await status()).toMatchObject({ connected: true, delete_supported: true });
    await expect(call({ cmd: 'signerDeleteData', confirm: 'delete' } as any)).rejects.toThrow(/BAD_REQUEST/);
    st.walletDelete.tamper = 'wallet';
    await expect(call({ cmd: 'signerDeleteData', confirm: 'DELETE' })).rejects.toThrow(/wallet id differs/);
    st.walletDelete.tamper = 'host';
    await expect(call({ cmd: 'signerDeleteData', confirm: 'DELETE' })).rejects.toThrow(/service/);
    expect(st.walletDelete.deletes ?? []).toHaveLength(0);
  });
  it('deletes: signed by the roots, the wallet disconnects, does not reconnect and shows that the Signer holds nothing', async () => {
    const r = await call({ cmd: 'signerDeleteData', confirm: 'DELETE' });
    expect(r).toMatchObject({ wallet_id: 'wal_test' });
    expect(st.walletDelete!.deletes).toHaveLength(1);
    expect(st.walletDelete!.deletes![0].confirm).toBe('DELETE');
    const auths = st.wsAuths ?? 0;
    await new Promise((res) => setTimeout(res, 2500)); // a socket would retry after 1 s
    const s = await status();
    expect(s).toMatchObject({ connected: false, signed_in: false });
    expect(s.wallet_id).toBeUndefined();
    expect(s.deleted).toMatchObject({ wallet_id: 'wal_test' });
    expect(st.wsAuths ?? 0).toBe(auths);
    // keys and funds stay: the wallet is still there and unlocked
    expect((await call({ cmd: 'status' })).unlocked).toBe(true);
  });
  it('signing in again is a new wallet on the Signer; the note goes', async () => {
    const before = st.wsAuths ?? 0;
    await call({ cmd: 'connect' });
    await waitConnected();
    // «connected» is the socket open, before the Signer has read the auth: wait until the Signer counted it, or the
    // next test takes its count of sign-ins too early (under load: «expected 3 to be 2»)
    for (let i = 0; i < 200 && (st.wsAuths ?? 0) <= before; i++) await new Promise((r) => setTimeout(r, 25));
    expect(st.wsAuths ?? 0).toBe(before + 1);
    const s = await status();
    expect(s.connected).toBe(true);
    expect(s.deleted).toBeUndefined();
  });
  it('deleted by the operator: wallet.deleted / 4410 — no reconnect, the same note', async () => {
    const auths = st.wsAuths ?? 0;
    mock.deleteWallet();
    await new Promise((res) => setTimeout(res, 2500));
    const s = await status();
    expect(s).toMatchObject({ connected: false, signed_in: false });
    expect(s.deleted).toMatchObject({ wallet_id: 'wal_test' });
    expect(st.wsAuths ?? 0).toBe(auths);
  });
});
