// 0.3.16: the real service worker on the in-memory chrome.* + the mock Signer: the encrypted profile of a phrase —
// local only before sign-in, written after it; the Signer holds only ciphertext; names come back on a new device;
// a conflict with another device is merged; an older version (rollback) and a forged record are never applied;
// a signed delete turns sync off here and on the other devices. Also the discovery job end to end.
import { installFakeChrome } from './helpers/fake-chrome';
import { startMockSigner, type MockState } from './helpers/mock-signer';
import { hdAddresses, seedFromMnemonic } from '../src/lib/wallet/derive';
import { openProfile, profileKeys, sealProfile, signDelete } from '../src/lib/profile/crypto';
import { normalizeContent } from '../src/lib/profile/model';

const ABOUT = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const LEGAL = 'legal winner thank year wave sausage worth useful legal winner thank yellow';
const PW = 'correct horse battery';
const S = seedFromMnemonic(ABOUT);
const A = (i: number, s: 'std' | 'ledger_live' = 'std') => hdAddresses(S, i, s);
const K = profileKeys(S);
const st: MockState = { accounts: { [A(4).tron]: { exists: true, balanceSun: 2_000_000, energy: 0, freeNet: 600, usdt: 0n } }, usdcMicro: 0n, coverPrice: '0.48', energyUsed: 0,
  profiles: { on: true, store: {} } };
const fake = installFakeChrome();
const call = fake.call;
let mock: Awaited<ReturnType<typeof startMockSigner>>;
let profileMod: typeof import('../src/background/profile');
beforeAll(async () => { mock = await startMockSigner(st); await import('../src/background/index'); profileMod = await import('../src/background/profile'); });
afterAll(async () => { await call({ cmd: 'disconnect' }).catch(() => {}); await mock.close(); });

const P = () => st.profiles!;
const remote = async () => normalizeContent(await openProfile(K, P().store[K.pid]));
const names = async () => Object.fromEntries((await call({ cmd: 'status' })).accounts.map((a: any) => [`${a.scheme ?? 'imported'}/${a.hd_index}`, a.name]));
async function until(f: () => boolean | Promise<boolean>, ms = 8000) {
  const t0 = Date.now();
  while (!(await f())) { if (Date.now() - t0 > ms) throw new Error('timeout'); await new Promise((r) => setTimeout(r, 50)); }
}
let seedId = '';
let v1: any;

describe('profile on the Signer', () => {
  it('before sign-in the profile stays local: nothing is sent', async () => {
    const r = await call({ cmd: 'importWallet', mnemonic: ABOUT, password: PW, seed_name: 'Main', account_name: 'main' });
    seedId = r.seed_id;
    expect(seedId).toMatch(/^seed_/);
    await call({ cmd: 'settings', patch: { signer_url: mock.url } });
    expect(await call({ cmd: 'profileSyncSeed', seed_id: seedId })).toEqual({ state: 'unavailable' });
    expect(P().store).toEqual({});
    expect((await call({ cmd: 'status' })).profile).toMatchObject({ enabled: true, server: 'unknown' });
  });

  it('after sign-in it is written; the Signer holds only ciphertext (no names, no addresses)', async () => {
    const sync = mock.next((m) => m.type === 'wallet.sync');
    await call({ cmd: 'connect' });
    await sync;
    await until(() => !!P().store[K.pid]);
    v1 = structuredClone(P().store[K.pid]);
    expect(v1.version).toBe(1);
    const c = await remote();
    expect(c.accounts.map((a) => [a.k, a.name, a.tron])).toEqual([['std/0', 'main', A(0).tron]]);
    expect(c.seed?.name).toBe('Main');
    const raw = JSON.stringify(P().store);
    for (const leak of ['main', 'Main', A(0).tron, A(0).evm.slice(2).toLowerCase(), A(0).evm.slice(2)]) expect(raw).not.toContain(leak);
    expect((await call({ cmd: 'status' })).profile).toMatchObject({ server: 'yes', enabled: true });
  });

  it('renames and chosen addresses (any scheme) go into the next version', async () => {
    const st0 = await call({ cmd: 'status' });
    await call({ cmd: 'renameAccount', id: st0.accounts[0].id, name: 'Treasury' });
    await call({ cmd: 'discoverAdd', seed_id: seedId, picks: [{ scheme: 'std', index: 3, name: 'Savings' }, { scheme: 'ledger_live', index: 2, name: 'Ledger 3' }] });
    await call({ cmd: 'profileSyncNow' });
    const c = await remote();
    expect(c.accounts.map((a) => [a.k, a.name])).toEqual([['ledger_live/2', 'Ledger 3'], ['std/0', 'Treasury'], ['std/3', 'Savings']]);
    expect(c.accounts.find((a) => a.k === 'ledger_live/2')?.evm).toBe(A(2, 'ledger_live').evm);
    expect(P().store[K.pid].version).toBeGreaterThanOrEqual(2);
  });

  it('another device writes meanwhile (409): read again, merge per account, write — both changes kept', async () => {
    const st0 = await call({ cmd: 'status' });
    const ledger = st0.accounts.find((a: any) => a.scheme === 'ledger_live');
    P().beforePut = () => {
      // device B: renames std/3 and adds std/1, a newer version written to the Signer
      const cur = P().store[K.pid];
      void (async () => {
        const c = normalizeContent(await openProfile(K, cur));
        const later = new Date(Date.now() + 60_000).toISOString();
        c.accounts = c.accounts.map((a) => (a.k === 'std/3' ? { ...a, name: 'Savings B', at: later } : a));
        c.accounts.push({ k: 'std/1', name: 'Ops', tron: A(1).tron, evm: A(1).evm, at: later });
        P().store[K.pid] = await sealProfile(K, cur.version + 1, later.replace(/\.\d{3}Z$/, 'Z'), c);
      })();
    };
    await call({ cmd: 'renameAccount', id: ledger.id, name: 'Cold' });
    await new Promise((r) => setTimeout(r, 100)); // the device-B write lands
    await call({ cmd: 'profileSyncNow' });
    await until(async () => (await remote()).accounts.some((a) => a.k === 'ledger_live/2' && a.name === 'Cold') && (await remote()).accounts.some((a) => a.k === 'std/1'));
    const c = await remote();
    expect(Object.fromEntries(c.accounts.map((a) => [a.k, a.name]))).toEqual({ 'std/0': 'Treasury', 'std/1': 'Ops', 'std/3': 'Savings B', 'ledger_live/2': 'Cold' });
    expect(await names()).toMatchObject({ 'std/1': 'Ops', 'std/3': 'Savings B', 'ledger_live/2': 'Cold' });
  });

  it('a rollback (the Signer serves an older version) is never applied and is shown', async () => {
    const before = await names();
    P().serve = { [K.pid]: v1 };
    expect((await call({ cmd: 'profileSyncSeed', seed_id: seedId })).state).toBe('rollback');
    expect(await names()).toEqual(before);
    expect((await call({ cmd: 'status' })).profile.rollback).toEqual(['Main']);
    delete P().serve;
  });

  it('0.3.19: after the Signer dropped the profile (90 days without access) another device starts over — a lower version signed later is a new history, not a rollback', async () => {
    const before = await names();
    const content = await remote();
    const seen = P().store[K.pid].version;
    expect(seen).toBeGreaterThan(1);
    // a lower version signed earlier than the one seen here: still a rollback
    P().serve = { [K.pid]: await sealProfile(K, 1, '2026-01-01T00:00:00Z', content) };
    expect((await call({ cmd: 'profileSyncSeed', seed_id: seedId })).state).toBe('rollback');
    delete P().serve;
    // the Signer deleted the row; another device wrote version 1 later: accepted and merged here
    const at = new Date(Date.now() + 2_000).toISOString().replace(/\.\d{3}Z$/, 'Z');
    P().store[K.pid] = await sealProfile(K, 1, at, content);
    const x = await call({ cmd: 'profileSyncSeed', seed_id: seedId });
    expect(['same', 'written']).toContain(x.state);
    expect(x.version).toBeLessThanOrEqual(2);
    expect(await names()).toEqual(before);
    expect((await call({ cmd: 'status' })).profile.phrases[0].version).toBe(x.version);
    // the old history (versions up to the one seen before) is a rollback now
    P().serve = { [K.pid]: await sealProfile(K, 1, '2026-02-01T00:00:00Z', content) };
    if (x.version === 2) expect((await call({ cmd: 'profileSyncSeed', seed_id: seedId })).state).toBe('rollback');
    delete P().serve;
  });

  it('a forged record (another phrase\'s key under our id) is refused, nothing applied', async () => {
    const before = await names();
    const evil = profileKeys(seedFromMnemonic(LEGAL));
    const rec = await sealProfile(evil, 99, '2026-11-26T12:00:00Z', { v: 1, accounts: [{ k: 'std/0', name: 'Hacked', tron: A(0).tron, evm: A(0).evm, at: '2030-01-01T00:00:00Z' }] });
    P().serve = { [K.pid]: { ...rec, pid: K.pid } };
    await expect(call({ cmd: 'profileSyncSeed', seed_id: seedId })).rejects.toThrow(/PROFILE_FOREIGN/);
    expect(await names()).toEqual(before);
    delete P().serve;
  });

  it('a new device: the phrase imported again → accounts come back with their names and paths', async () => {
    await call({ cmd: 'resetWallet', confirm: 'DELETE' });
    const r = await call({ cmd: 'importWallet', mnemonic: ABOUT, password: PW, seed_name: 'Основная', account_name: 'main' });
    await call({ cmd: 'settings', patch: { signer_url: mock.url } });
    await call({ cmd: 'connect' });
    await until(async () => (await call({ cmd: 'status' })).profile.server === 'yes');
    const x = await call({ cmd: 'profileSyncSeed', seed_id: r.seed_id });
    expect(['same', 'written']).toContain(x.state);
    await until(async () => Object.keys(await names()).length === 4);
    expect(await names()).toEqual({ 'std/0': 'Treasury', 'std/1': 'Ops', 'std/3': 'Savings B', 'ledger_live/2': 'Cold' });
    const acc = (await call({ cmd: 'status' })).accounts.find((a: any) => a.scheme === 'ledger_live');
    expect(acc.addresses).toEqual({ tron: A(2, 'ledger_live').tron, evm: A(2, 'ledger_live').evm });
    expect((await call({ cmd: 'status' })).seeds[0].name).toBe('Main'); // the phrase's name too
    seedId = r.seed_id;
  });

  it('delete from the Signer: a signed tombstone, sync off; turning it on again writes above it', async () => {
    expect(await call({ cmd: 'profileDelete', confirm: 'DELETE' })).toEqual({ deleted: 1 });
    expect(P().store[K.pid].deleted_at).toBeTruthy();
    expect(P().store[K.pid].ct).toBeUndefined();
    const tomb = P().store[K.pid].version;
    expect((await call({ cmd: 'status' })).profile.enabled).toBe(false);
    await new Promise((r) => setTimeout(r, 1100)); // profile_sync_at (seconds) after the deletion
    await call({ cmd: 'profileSetSync', on: true });
    await until(() => !P().store[K.pid].deleted_at);
    expect(P().store[K.pid].version).toBe(tomb + 1);
  });

  it('deleted by the phrase on another device (signed, later than sync was turned on): sync turns off here', async () => {
    const cur = P().store[K.pid];
    const at = new Date(Date.now() + 5_000).toISOString().replace(/\.\d{3}Z$/, 'Z');
    const d = signDelete(K, cur.version, at);
    P().store[K.pid] = { pid: K.pid, pub: cur.pub, version: cur.version, at, sig: d.sig, deleted_at: new Date().toISOString() };
    await call({ cmd: 'profileSyncNow' });
    const pv = (await call({ cmd: 'status' })).profile;
    expect(pv).toMatchObject({ enabled: false, deleted_elsewhere: true });
    // a «deleted» answer without the phrase's signature is not believed
    P().store[K.pid] = { ...P().store[K.pid], sig: signDelete(profileKeys(seedFromMnemonic(LEGAL)), cur.version, at).sig };
    await call({ cmd: 'profileSetSync', on: true });
    await expect(call({ cmd: 'profileSyncSeed', seed_id: seedId })).rejects.toThrow(/PROFILE_BAD_DELETE/);
  });

  it('the profile keys live only while the wallet is unlocked', async () => {
    await call({ cmd: 'status' });
    expect(profileMod.profileKeyCount()).toBeGreaterThan(0);
    await call({ cmd: 'lock' });
    expect(profileMod.profileKeyCount()).toBe(0);
    await call({ cmd: 'unlock', password: PW });
  });
});

describe('discovery job (worker)', () => {
  it('walks the phrase through the Signer relay and finds a used address; EVM unanswered → marked incomplete', async () => {
    const v0 = await call({ cmd: 'discoverStart', seed_id: seedId, mode: 'import' });
    expect(v0.reads).toBe('signer');
    let v = v0;
    await until(async () => { v = await call({ cmd: 'discoverStatus', id: v0.id }); return v.state !== 'running'; }, 20_000);
    expect(v.state).toBe('done');
    const found = v.candidates.find((c: any) => c.scheme === 'std' && c.index === 4);
    expect(found).toMatchObject({ used: true, tron: A(4).tron });
    expect(found.activity.tron).toEqual({ activated: true, trx: '2', usdt: '0' });
    expect(v.candidates.find((c: any) => c.index === 0)?.exists).toBe('Treasury');
    expect(v.partial).toBe(true);
    // what went to the relay: only the whitelisted reads, never a phrase or a key
    const relayed = JSON.stringify(st.relay);
    expect(relayed).not.toMatch(/abandon|xprv|privateKey/);
    expect(st.relay!.some((x) => x.path === '/v1/ext/net/tron/getaccount' && x.body.address === A(4).tron)).toBe(true);
  }, 30_000);
});
