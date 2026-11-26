// The Telegram wallet bot, pure parts: the text the wallet signs to bind a Telegram account (byte for byte), the check
// code (a fixed vector — the Go side must give the same), the check of a stored link, the short marks.
import { ed25519 } from '@noble/curves/ed25519.js';
import { checkCode, linkSignText, normCheck, parseLinkText, shortEnvId, signLink, verifyLink, walletTag } from '../src/lib/tgw';
import { b64u } from '../src/lib/e2e/crypto';

const PRIV = new Uint8Array(32).map((_, i) => i + 1);
const PUB = ed25519.getPublicKey(PRIV);
const F = { wallet_id: 'wal_7Kx2abcdEFGH', service: 'signer.example.org', bot: 'daa_wallet_bot', link_id: 'tgk_test', tg_user_id: 123456789, chat_id: 123456789, at: '2026-11-26T12:00:00Z' };

describe('link text', () => {
  it('is exactly the format: 8 lines, \\n, no trailing newline, UTF-8', () => {
    const text = linkSignText(F);
    expect(text).toBe('daa-tg-link-1\nwallet_id: wal_7Kx2abcdEFGH\nservice: signer.example.org\nbot: daa_wallet_bot\nlink_id: tgk_test\ntg_user_id: 123456789\nchat_id: 123456789\nat: 2026-11-26T12:00:00Z');
    const bytes = new TextEncoder().encode(text);
    expect(bytes[bytes.length - 1]).not.toBe(0x0a);
    expect(Buffer.from(bytes).toString('hex')).toBe(Buffer.from(text, 'utf8').toString('hex'));
    expect(linkSignText({ ...F, bot: '@daa_wallet_bot', tg_user_id: '123456789', chat_id: '123456789' })).toBe(text); // bot without @, ids as strings
    expect(parseLinkText(text)).toMatchObject({ wallet_id: F.wallet_id, link_id: 'tgk_test', tg_user_id: '123456789', chat_id: '123456789' });
    expect(parseLinkText(text + '\n')).toBeNull();
    expect(() => linkSignText({ ...F, chat_id: '12x' })).toThrow(/TG_BAD_ID/);
    expect(() => linkSignText({ ...F, bot: 'a\nb' })).toThrow(/TG_BAD_FIELD/);
  });
});

describe('check code', () => {
  it('vector: tgk_test / 123456789 / 123456789 → TGLP-DR6J', () => {
    // sha256("daa-tg-check-1\ntgk_test\n123456789\n123456789") = 9996f1c7c9…, base32 of it starts TGLPDR6J
    expect(checkCode('tgk_test', 123456789, '123456789')).toBe('TGLP-DR6J');
    expect(checkCode('tgk_test', 123456789, 123456780)).not.toBe('TGLP-DR6J');
    expect(normCheck('tglp-dr6j')).toBe(normCheck('TGLP-DR6J'));
  });
});

describe('link check', () => {
  const text = linkSignText(F);
  const link = { link_id: 'tgk_test', tg_user_id: 123456789, chat_id: 123456789, username: 'someone', text, sig: signLink(text, PRIV) };
  const want = { wallet_id: F.wallet_id, sigPub: PUB, service: F.service, bot: F.bot };
  it('a link signed by the wallet key is valid', () => { expect(verifyLink(link, want)).toEqual({ ok: true }); });
  it('another wallet id, a changed chat or user id, another key, a changed text — not valid', () => {
    expect(verifyLink(link, { ...want, wallet_id: 'wal_other' })).toEqual({ ok: false, why: 'wallet' });
    expect(verifyLink({ ...link, chat_id: 987654321 }, want)).toEqual({ ok: false, why: 'account' });
    expect(verifyLink({ ...link, tg_user_id: 987654321 }, want)).toEqual({ ok: false, why: 'account' });
    const t2 = linkSignText({ ...F, chat_id: 987654321 });
    expect(verifyLink({ ...link, chat_id: 987654321, text: t2 }, want)).toEqual({ ok: false, why: 'signature' }); // the server re-wrote the text
    expect(verifyLink(link, { ...want, sigPub: ed25519.getPublicKey(new Uint8Array(32).fill(9)) })).toEqual({ ok: false, why: 'signature' });
    expect(verifyLink({ ...link, sig: b64u(new Uint8Array(64)) }, want)).toEqual({ ok: false, why: 'signature' });
    expect(verifyLink({ ...link, text: text.replace('daa-tg-link-1', 'daa-tg-link-2') }, want)).toEqual({ ok: false, why: 'text' });
    expect(verifyLink(link, { ...want, service: 'evil.example' })).toEqual({ ok: false, why: 'service' });
  });
});

describe('marks', () => {
  it('wallet ·ABCD and request #xxxxxx', () => {
    expect(walletTag('wal_7kx2abcd')).toBe('·7KX2');
    expect(shortEnvId('env_AbC12xYZ')).toBe('#AbC12x');
    expect(shortEnvId('awr_x')).toBeUndefined();
  });
});
