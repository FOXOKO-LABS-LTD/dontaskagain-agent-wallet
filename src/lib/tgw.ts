// The public wallet bot in Telegram (E2E wallets): the text the wallet signs to bind a Telegram account, the check code
// both the bot and the wallet show, the check of a stored link, and the short marks of a request and a wallet the bot
// uses in its messages. Pure functions (the worker and the tests use them).
import { ed25519 } from '@noble/curves/ed25519.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { base32 } from '@scure/base';
import { utf8 } from './bytes';
import { b64u, unb64u } from './e2e/crypto';

export const TG_LINK_V = 'daa-tg-link-1';
export const TG_CHECK_V = 'daa-tg-check-1';

export interface TgLinkFields { wallet_id: string; service: string; bot: string; link_id: string; tg_user_id: string | number; chat_id: string | number; at: string }

/** A Telegram id as the text carries it: a decimal integer (a private chat id = the user id, positive). */
export function tgId(x: unknown): string {
  const s = typeof x === 'number' && Number.isSafeInteger(x) ? String(x) : typeof x === 'string' ? x.trim() : '';
  if (!/^-?[1-9]\d{0,19}$/.test(s)) throw new Error('TG_BAD_ID');
  return s;
}
/** RFC 3339, UTC, seconds. */
export const tgAt = (d = new Date()): string => d.toISOString().replace(/\.\d{3}Z$/, 'Z');

/** The text the wallet signs with its E2E Ed25519 key: UTF-8, lines joined by \n, no trailing newline. */
export function linkSignText(f: TgLinkFields): string {
  for (const [k, v] of Object.entries({ wallet_id: f.wallet_id, service: f.service, bot: f.bot, link_id: f.link_id, at: f.at })) {
    if (typeof v !== 'string' || !v || /[\r\n]/.test(v)) throw new Error(`TG_BAD_FIELD: ${k}`);
  }
  return [TG_LINK_V, `wallet_id: ${f.wallet_id}`, `service: ${f.service}`, `bot: ${f.bot.replace(/^@/, '')}`, `link_id: ${f.link_id}`,
    `tg_user_id: ${tgId(f.tg_user_id)}`, `chat_id: ${tgId(f.chat_id)}`, `at: ${f.at}`].join('\n');
}

/** base32(sha256("daa-tg-check-1\n" + link_id + "\n" + tg_user_id + "\n" + chat_id))[0:8] as XXXX-XXXX. */
export function checkCode(link_id: string, tg_user_id: string | number, chat_id: string | number): string {
  const h = sha256(utf8(`${TG_CHECK_V}\n${link_id}\n${tgId(tg_user_id)}\n${tgId(chat_id)}`));
  const s = base32.encode(h).replace(/=+$/, '').slice(0, 8);
  return `${s.slice(0, 4)}-${s.slice(4)}`;
}
/** The check code as people type or the server sends it (any case, with or without the dash). */
export const normCheck = (s: unknown): string => String(s ?? '').toUpperCase().replace(/[^A-Z2-7]/g, '');

export function signLink(text: string, sigPriv: Uint8Array): string { return b64u(ed25519.sign(utf8(text), sigPriv)); }

/** Parse the signed text back into its fields (exactly the format of linkSignText, nothing more). */
export function parseLinkText(text: string): TgLinkFields | null {
  if (typeof text !== 'string') return null;
  const l = text.split('\n');
  if (l.length !== 8 || l[0] !== TG_LINK_V) return null;
  const keys = ['wallet_id', 'service', 'bot', 'link_id', 'tg_user_id', 'chat_id', 'at'] as const;
  const out: Record<string, string> = {};
  for (let i = 0; i < keys.length; i++) {
    const p = `${keys[i]}: `;
    if (!l[i + 1].startsWith(p)) return null;
    out[keys[i]] = l[i + 1].slice(p.length);
  }
  try { if (linkSignText(out as unknown as TgLinkFields) !== text) return null; } catch { return null; }
  return out as unknown as TgLinkFields;
}

export type LinkCheck = { ok: true } | { ok: false; why: 'text' | 'wallet' | 'account' | 'service' | 'bot' | 'signature' };
/**
 * A link the Signer lists is the wallet's only if the wallet signed it: the signature over `text` by the wallet's
 * current E2E key, and in `text` this wallet, this link and the very Telegram account and chat the Signer says.
 */
export function verifyLink(link: any, want: { wallet_id: string; sigPub: Uint8Array; service?: string; bot?: string }): LinkCheck {
  const f = parseLinkText(link?.text);
  if (!f) return { ok: false, why: 'text' };
  if (f.wallet_id !== want.wallet_id) return { ok: false, why: 'wallet' };
  let same = false;
  try { same = f.link_id === link.link_id && f.tg_user_id === tgId(link.tg_user_id) && f.chat_id === tgId(link.chat_id); } catch { same = false; }
  if (!same) return { ok: false, why: 'account' };
  if (want.service && f.service !== want.service) return { ok: false, why: 'service' };
  if (want.bot && f.bot !== want.bot.replace(/^@/, '')) return { ok: false, why: 'bot' };
  let good = false;
  try { good = ed25519.verify(unb64u(String(link.sig ?? '')), utf8(link.text), want.sigPub); } catch { good = false; }
  return good ? { ok: true } : { ok: false, why: 'signature' };
}

export { shortEnvId, walletTag } from './tgwMarks';
