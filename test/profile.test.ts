// 0.3.16: the encrypted profile — keys per phrase, the byte-exact vector shared with the Signer (Go
// TestProfile_Vector), encryption round trip, forgery / relabelling / foreign records refused, signed deletes,
// merge of versions from two devices («newer change wins» per entry) and the plan applied here.
import { hexToBytes } from '../src/lib/bytes';
import { openProfile, profileKeys, sealProfile, signDelete, verifyDeleted, type ProfileRecord } from '../src/lib/profile/crypto';
import { EPOCH, mergeProfiles, normalizeContent, planApply, planIsEmpty, sameContent, type ProfileContent } from '../src/lib/profile/model';
import { hdAddresses, seedFromMnemonic } from '../src/lib/wallet/derive';

const ABOUT = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const LEGAL = 'legal winner thank year wave sausage worth useful legal winner thank yellow';
const SEED_HEX = '5eb00bbddcf069084889a8ab9155568165f5c453ccb85e70811aaed6f6da5fc19a5ac40b389cd370d086206dec8aa6c43daea6690f20ad3d8d48b2d2ce9e38e4';
const k = profileKeys(seedFromMnemonic(ABOUT));
const other = profileKeys(seedFromMnemonic(LEGAL));

describe('profile keys and the shared vector', () => {
  it('HKDF of the seed: the same keys and id as the Signer computes (Go TestProfile_Vector)', async () => {
    expect(Buffer.from(seedFromMnemonic(ABOUT)).toString('hex')).toBe(SEED_HEX);
    expect(Buffer.from(k.enc).toString('hex')).toBe('d8c8ea8770b55649be8e1d72e72a60f884a93ac9d809ff398a2e979e71ef5019');
    expect(Buffer.from(k.pub).toString('base64url')).toBe('_8MSLPXhrx9OveiTqcOP-VIE-ggNxLcNUguLZR86pBs');
    expect(k.pid).toBe('prf_0iAasYIUFOcl9nHxkCKUSWRsfTfnsR4LJwXaSouEJ6M');
    const r = await sealProfile(k, 1, '2026-11-26T12:00:00Z', '{"v":1,"accounts":[]}', hexToBytes('000102030405060708090a0b'));
    expect(r).toEqual({ v: 'daa-profile-1', pid: k.pid, pub: '_8MSLPXhrx9OveiTqcOP-VIE-ggNxLcNUguLZR86pBs', version: 1, updated_at: '2026-11-26T12:00:00Z',
      n: 'AAECAwQFBgcICQoL', ct: 'KxxxgAV5G6mi25DPLv4fnG3ujptmj7Hf-trxTOiZlcLMTz2dhg',
      sig: '0mMk_4yzvJS7TtqUpJRp6_wlz9dcqZ33C6H-SDLqTMNZmgjpWbTjrUaBgsb8-9HF4b00Omw5c5uR70Q6cuNfAg' });
  });
  it('a separate key and id per phrase; the id is not an address of the phrase', () => {
    expect(other.pid).not.toBe(k.pid);
    expect(Buffer.from(other.enc).equals(Buffer.from(k.enc))).toBe(false);
    const a = hdAddresses(seedFromMnemonic(ABOUT), 0);
    expect(k.pid).not.toContain(a.tron);
    expect(k.pid.length).toBe(4 + 43);
  });
});

describe('encryption, forgery, relabelling', () => {
  const content: ProfileContent = { v: 1, accounts: [{ k: 'std/0', name: 'main', tron: 'T1', evm: '0x1', at: '2026-11-26T10:00:00Z' }] };
  it('round trip; a random nonce each time', async () => {
    const r1 = await sealProfile(k, 3, '2026-11-26T12:00:00Z', content);
    const r2 = await sealProfile(k, 3, '2026-11-26T12:00:00Z', content);
    expect(r1.n).not.toBe(r2.n);
    expect(await openProfile(k, r1)).toEqual(content);
  });
  it('a changed ciphertext, version or time → refused (signature over all of it)', async () => {
    const r = await sealProfile(k, 3, '2026-11-26T12:00:00Z', content);
    const flip = (s: string) => (s[5] === 'A' ? s.slice(0, 5) + 'B' + s.slice(6) : s.slice(0, 5) + 'A' + s.slice(6));
    await expect(openProfile(k, { ...r, ct: flip(r.ct) })).rejects.toThrow('PROFILE_BAD_SIGNATURE');
    await expect(openProfile(k, { ...r, version: 4 })).rejects.toThrow('PROFILE_BAD_SIGNATURE');
    await expect(openProfile(k, { ...r, updated_at: '2026-11-27T12:00:00Z' })).rejects.toThrow('PROFILE_BAD_SIGNATURE');
  });
  it('a record of another key — even under our id — is never opened', async () => {
    const foreign = await sealProfile(other, 9, '2026-11-26T12:00:00Z', { v: 1, accounts: [] });
    await expect(openProfile(k, foreign)).rejects.toThrow('PROFILE_FOREIGN');
    await expect(openProfile(k, { ...foreign, pid: k.pid })).rejects.toThrow('PROFILE_FOREIGN');
    await expect(openProfile(k, { ...foreign, pid: k.pid, pub: Buffer.from(k.pub).toString('base64url') })).rejects.toThrow('PROFILE_BAD_SIGNATURE');
  });
  it('a valid signature over a ciphertext of another key (the server cannot encrypt for us) → refused at decryption', async () => {
    // an attacker who somehow had our signing key but not the encryption key: the AES tag fails
    const fake = { ...other, sk: k.sk, pub: k.pub, pid: k.pid };
    const r = await sealProfile(fake as any, 2, '2026-11-26T12:00:00Z', { v: 1, accounts: [] });
    await expect(openProfile(k, r)).rejects.toThrow('PROFILE_BAD_CIPHERTEXT');
  });
  it('size: a profile over 64 KiB is refused before it leaves', async () => {
    await expect(sealProfile(k, 1, '2026-11-26T12:00:00Z', 'x'.repeat(70_000))).rejects.toThrow('PROFILE_TOO_LARGE');
  });
  it('a signed delete is believed; a delete without the phrase\'s signature is not', () => {
    const d = signDelete(k, 5, '2026-11-26T12:00:00Z');
    const pub = Buffer.from(k.pub).toString('base64url');
    expect(verifyDeleted(k, { ...d, pub })).toBe(true);
    expect(verifyDeleted(k, { ...d, version: 6, pub })).toBe(false);
    expect(verifyDeleted(k, { ...signDelete(other, 5, d.at), pub })).toBe(false);
    expect(verifyDeleted(k, { version: 5, at: d.at, pub })).toBe(false);
  });
});

describe('versions from two devices: merge and plan', () => {
  const A = hdAddresses(seedFromMnemonic(ABOUT), 0), B = hdAddresses(seedFromMnemonic(ABOUT), 1), C = hdAddresses(seedFromMnemonic(ABOUT), 2);
  const acc = (k: string, name: string, a: { tron: string; evm: string }, at: string, hidden = false) => ({ k, name, tron: a.tron, evm: a.evm, at, ...(hidden ? { hidden } : {}) });
  it('different accounts renamed on two devices: both changes kept; the same account: the later name wins', () => {
    const dev1: ProfileContent = { v: 1, accounts: [acc('std/0', 'Main', A, '2026-11-26T10:00:00Z'), acc('std/1', 'Ops-1', B, '2026-11-26T10:05:00Z')] };
    const dev2: ProfileContent = { v: 1, accounts: [acc('std/0', 'main', A, EPOCH), acc('std/1', 'Ops-2', B, '2026-11-26T10:07:00Z'), acc('std/2', 'Savings', C, '2026-11-26T10:01:00Z')] };
    const m = mergeProfiles(dev1, dev2);
    expect(m.accounts.map((a) => a.name)).toEqual(['Main', 'Ops-2', 'Savings']);
    expect(mergeProfiles(dev2, dev1)).toEqual(m); // the same result whichever device merges
    expect(sameContent(m, mergeProfiles(m, dev1))).toBe(true);
  });
  it('book: a removal on one device beats an older entry on the other; a newer re-add wins back', () => {
    const add = { k: 'tron|TX1', label: 'Shop', network: 'tron', address: 'TX1', at: '2026-11-26T09:00:00Z' };
    const del = { ...add, label: '', deleted: true, at: '2026-11-26T09:30:00Z' };
    expect(mergeProfiles({ v: 1, accounts: [], book: [add] }, { v: 1, accounts: [], book: [del] }).book).toEqual([del]);
    const re = { ...add, label: 'Shop 2', at: '2026-11-26T10:00:00Z' };
    expect(mergeProfiles({ v: 1, accounts: [], book: [re] }, { v: 1, accounts: [], book: [del] }).book).toEqual([re]);
  });
  it('UI settings: one entry, the newer one', () => {
    const m = mergeProfiles({ v: 1, accounts: [], ui: { lang: 'ru', at: '2026-11-26T10:00:00Z' } }, { v: 1, accounts: [], ui: { lang: 'en', theme: 'dark', at: '2026-11-26T11:00:00Z' } });
    expect(m.ui).toEqual({ lang: 'en', theme: 'dark', at: '2026-11-26T11:00:00Z' });
  });
  it('plan on a new device: accounts created with names; the default name of account 0 replaced; nothing for equal content', () => {
    const merged: ProfileContent = { v: 1, seed: { name: 'Main phrase', at: '2026-11-20T00:00:00Z' }, accounts: [acc('std/0', 'Treasury', A, '2026-11-26T10:00:00Z'), acc('std/2', 'Savings', C, '2026-11-26T10:01:00Z'), acc('std/1', 'Old', B, '2026-11-26T10:02:00Z', true)] };
    const derive = (key: string) => { const i = Number(key.split('/')[1]); return hdAddresses(seedFromMnemonic(ABOUT), i); };
    const p = planApply(merged, { accounts: [{ id: 'acc_0', k: 'std/0', name: 'main', tron: A.tron, evm: A.evm, hidden: false, root: true }], seed: { name: 'Основная' } }, derive);
    expect(p.create.map((x) => x.k)).toEqual(['std/2']); // the hidden one is not created
    expect(p.rename).toEqual([{ id: 'acc_0', name: 'Treasury', at: '2026-11-26T10:00:00Z' }]);
    expect(p.seedName).toBe('Main phrase');
    const same = planApply(merged, { accounts: [{ id: 'a0', k: 'std/0', name: 'Treasury', tron: A.tron, evm: A.evm, hidden: false, root: true, at: '2026-11-26T10:00:00Z' }, { id: 'a2', k: 'std/2', name: 'Savings', tron: C.tron, evm: C.evm, hidden: false, root: false, at: '2026-11-26T10:01:00Z' }, { id: 'a1', k: 'std/1', name: 'Old', tron: B.tron, evm: B.evm, hidden: true, root: false, at: '2026-11-26T10:02:00Z' }], seed: { name: 'Main phrase', at: '2026-11-20T00:00:00Z' } }, derive);
    expect(planIsEmpty(same)).toBe(true);
  });
  it('an entry whose addresses are not this phrase\'s keys is never applied; the root account is never hidden', () => {
    const merged: ProfileContent = { v: 1, accounts: [acc('std/5', 'Fake', A, '2026-11-26T10:00:00Z'), acc('std/0', 'main', A, '2026-11-26T11:00:00Z', true)] };
    const derive = (key: string) => hdAddresses(seedFromMnemonic(ABOUT), Number(key.split('/')[1]));
    const p = planApply(merged, { accounts: [{ id: 'acc_0', k: 'std/0', name: 'main', tron: A.tron, evm: A.evm, hidden: false, root: true }] }, derive);
    expect(p.mismatch).toEqual(['std/5']);
    expect(p.create).toEqual([]);
    expect(p.hide).toEqual([]);
  });
  it('normalizeContent keeps only known, bounded fields', () => {
    const n = normalizeContent({ v: 1, accounts: [{ k: 'std/1', name: 'x', tron: 'T', evm: '0x', at: '2026-11-26T10:00:00Z', extra: 1 }, { k: '../1', name: 'bad', tron: 'T', evm: '0x' }, { k: 'std/2', name: '', tron: 'T', evm: '0x' }], junk: true });
    expect(n).toEqual({ v: 1, accounts: [{ k: 'std/1', name: 'x', tron: 'T', evm: '0x', at: '2026-11-26T10:00:00Z' }] });
  });
});

export type { ProfileRecord };
