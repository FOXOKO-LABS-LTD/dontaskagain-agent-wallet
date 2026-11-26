// The public wallet bot in Telegram (E2E wallets), the wallet side of `tgw.*`:
//  • binding a Telegram account: `tgw.link` (a t.me link + QR), `tgw.pending` (someone pressed Start with the code) →
//    the wallet recomputes the check code itself, the human compares it with the bot's message and confirms → the wallet
//    signs {tg_user_id, chat_id} with its E2E Ed25519 key (`tgw.confirm`); every listed link is checked against that key;
//  • the race between «Reject» in Telegram and the signature in the wallet: `tgw.decide` (the wallet takes the request
//    before it signs; a request already rejected in Telegram is never signed), the outcomes the wallet reports;
//  • nothing the Signer says can make a request signed: its mark can only reject a pending one (e2e.ts applies it).
import { parseBundle, unb64u } from '../lib/e2e/crypto';
import { hostOf } from '../lib/signer/auth';
import { checkCode, linkSignText, normCheck, signLink, tgAt, tgId, verifyLink, walletTag, type LinkCheck } from '../lib/tgw';
import type { TgLinkView, TgPendingView, TgView } from '../shared/api';
import { notifyPages } from './pages';
import { docService, signerUrl, socket } from './signer';
import { getPublic, getSession } from './store';
import { requireUnlocked } from './wallet';

export type TgOutcome = 'signed' | 'rejected' | 'expired' | 'cancelled' | 'failed' | 'other';
export interface TgLink { link_id: string; tg_user_id: string | number; chat_id: string | number; username?: string; lang?: string; created_at?: string; text?: string; sig?: string }
export interface TgPending { link_id: string; tg_user_id: string | number; chat_id: string | number; username?: string; check?: string; expires_at?: string }

interface TgState { enabled: boolean; bot: string; links: TgLink[]; pending: TgPending[]; paused_via?: string; at: number }
/** What the Signer said in this connection (hello.wallet_tg, tgw.status, events). Gone with the connection. */
let tg: TgState | null = null;
/** The Signer answered `UNKNOWN_TYPE` to a tgw.* message: an older Signer, everything as before. */
let unsupported = false;
let helloConn = -1;
/** 0.3.19: hello named the bot, but not for this wallet yet (a new wallet: hello comes before its first E2E document
 * reaches the Signer, so the Signer cannot check a link yet). Asked again after the document is synced. */
let tgLater = false;
/** The link the wallet asked for last (the QR on the screen). */
let lastLink: { link_id: string; url: string; bot?: string; expires_at?: string } | null = null;

const arr = <T>(x: unknown): T[] => (Array.isArray(x) ? (x as T[]) : []);
const botName = (b: unknown) => (typeof b === 'string' ? b.replace(/^@/, '').trim() : '');

/** hello: the bot is configured for this wallet (`wallet_tg`) or not. Returns the envelope ids rejected in Telegram. */
export function onHelloTg(m: any): string[] {
  helloConn = socket.conn;
  unsupported = false;
  const w = m?.wallet_tg;
  tgLater = !!w && typeof w === 'object' && w.enabled !== true;
  if (!w || w.enabled !== true) { tg = null; return []; }
  tg = { enabled: true, bot: botName(w.bot), links: arr<TgLink>(w.links), pending: arr<TgPending>(w.pending), paused_via: typeof w.paused_via === 'string' ? w.paused_via : undefined, at: Date.now() };
  return rejectedIds(w.rejected);
}
/** `rejected` of hello (ids) or of tgw.status ({envelope_id, at}). */
export function rejectedIds(x: unknown): string[] {
  return arr<any>(x).map((r) => (typeof r === 'string' ? r : r?.envelope_id)).filter((s): s is string => typeof s === 'string' && /^env_[A-Za-z0-9_-]{1,64}$/.test(s));
}
/** The bot is there in this connection and the Signer speaks tgw.*. */
export const tgOn = (): boolean => !!tg?.enabled && !unsupported && socket.connected && helloConn === socket.conn;
export const tgPausedVia = (): string | undefined => (tgOn() ? tg?.paused_via : undefined);
export function setTgPausedVia(v: string | undefined): void { if (tg) tg.paused_via = v; }
/** tests: forget everything of the connection */
export function dropTg(): void { tg = null; unsupported = false; helloConn = -1; lastLink = null; tgLater = false; }

const isUnknownType = (e: any) => e?.code === 'UNKNOWN_TYPE' || e?.ack?.error?.code === 'UNKNOWN_TYPE';

/** One tgw.* request; an older Signer (UNKNOWN_TYPE) switches the whole thing off for this connection. */
async function req(type: string, body: Record<string, unknown>): Promise<any> {
  try { return await socket.request(type, body); }
  catch (e) { if (isUnknownType(e)) { unsupported = true; notifyPages(); } throw e; }
}

/**
 * `tgw.decide`: null — nothing to decide with (no bot here, an older Signer, a Signer that answers without `won`).
 * Throws on a connection error (the caller decides what that means).
 */
export async function tgDecide(envelope_id: string | undefined, outcome: TgOutcome): Promise<{ won: boolean; outcome?: string; via?: string } | null> {
  if (!envelope_id || !tgOn()) return null;
  let a: any;
  try { a = await req('tgw.decide', { envelope_id, outcome }); }
  catch (e) { if (isUnknownType(e) || (e as any)?.code === 'TGW_DISABLED') return null; throw e; } // no bot: as before
  if (typeof a?.won !== 'boolean' || a?.tracked === false) return null; // not tracked by the bot: nothing to race with
  return { won: a.won, outcome: typeof a.outcome === 'string' ? a.outcome : undefined, via: typeof a.via === 'string' ? a.via : undefined };
}
/** Best effort: the bot edits its message by it (never blocks the wallet). */
export function tgDecideBg(envelope_id: string | undefined, outcome: TgOutcome): void {
  if (!envelope_id || !tgOn()) return;
  void tgDecide(envelope_id, outcome).catch((e) => console.warn('[agent-wallet] tgw.decide', outcome, (e as Error)?.message ?? e));
}
/** `tgw.applied`: what the wallet did with the Telegram rejections. */
export async function tgApplied(items: { envelope_id: string; actual?: string }[]): Promise<void> {
  if (!items.length || !tgOn()) return;
  await req('tgw.applied', { items }).catch((e) => console.warn('[agent-wallet] tgw.applied', (e as Error)?.message ?? e));
}

// ---------------- binding ----------------
async function walletBits(): Promise<{ wallet_id: string; sigPub: Uint8Array; service: string }> {
  const pub = await getPublic();
  const wallet_id = pub?.wallet_id ?? (await getSession()).signer?.wallet_id;
  if (!wallet_id || !pub?.e2e_key?.bundle) throw new Error('TG_NOT_E2E: the Telegram bot works with an end-to-end encrypted wallet');
  // the same host the wallet document names in «Service:» (the Signer builds the text from it too)
  return { wallet_id, sigPub: parseBundle(pub.e2e_key.bundle).sig, service: (await docService().catch(() => undefined)) ?? hostOf(signerUrl()) };
}

/** S→E tgw.pending: someone pressed Start with our code. */
export function onTgPending(m: any): void {
  if (!tg) return;
  const p = m?.pending ?? m;
  if (typeof p?.link_id !== 'string') return;
  tg.pending = [...tg.pending.filter((x) => x.link_id !== p.link_id), p];
  notifyPages();
}
/** S→E tgw.linked / tgw.unlinked: the list changed — read it again. */
export async function onTgChanged(m: any): Promise<void> {
  if (!tg) return;
  if (m?.type === 'tgw.unlinked' && typeof m.link_id === 'string') tg.links = tg.links.filter((x) => x.link_id !== m.link_id);
  if (m?.type === 'tgw.linked' && typeof m.link_id === 'string') tg.pending = tg.pending.filter((x) => x.link_id !== m.link_id);
  await refresh().catch(() => {});
  notifyPages();
}

/** tgw.status → the state of this connection; returns the ids rejected in Telegram it listed. */
export async function refresh(): Promise<string[]> {
  if (!tgOn() && !(tgLater && !unsupported && socket.connected && helloConn === socket.conn)) return [];
  const a = await req('tgw.status', {});
  if (a?.enabled === false) { tg = null; return []; }
  tgLater = false;
  tg = { enabled: true, bot: botName(a?.bot) || tg?.bot || '', links: arr<TgLink>(a?.links), pending: arr<TgPending>(a?.pending), paused_via: typeof a?.paused_via === 'string' ? a.paused_via : tg?.paused_via, at: Date.now() };
  return rejectedIds(a?.rejected);
}

export async function tgwLink(): Promise<{ link_id: string; url: string; bot?: string; expires_at?: string }> {
  if (!tgOn()) throw new Error('TG_OFF: the Signer has no wallet bot');
  await walletBits();
  const a = await req('tgw.link', {});
  if (typeof a?.url !== 'string' || !/^https:\/\/t\.me\/[A-Za-z0-9_]{3,64}\?start=[A-Za-z0-9_-]{1,64}$/.test(a.url) || typeof a?.link_id !== 'string') throw new Error('TG_BAD_LINK: the Signer returned an unexpected link');
  lastLink = { link_id: a.link_id, url: a.url, bot: botName(a.bot) || tg?.bot, expires_at: a.expires_at };
  if (tg && botName(a.bot)) tg.bot = botName(a.bot);
  return lastLink;
}

/** The check code the wallet computes itself, and whether the Signer's one is the same. */
function pendingView(p: TgPending): TgPendingView {
  let local = '', ok = false;
  try { local = checkCode(p.link_id, p.tg_user_id, p.chat_id); ok = normCheck(p.check) === normCheck(local); } catch { ok = false; }
  return { link_id: p.link_id, tg_user_id: String(p.tg_user_id ?? ''), chat_id: String(p.chat_id ?? ''), username: typeof p.username === 'string' ? p.username.slice(0, 64) : '', check: local, server_check: String(p.check ?? ''), check_ok: ok,
    expires_at: p.expires_at, expired: !!p.expires_at && Date.parse(p.expires_at) <= Date.now() };
}

export async function tgwConfirm(link_id: string): Promise<void> {
  if (!tgOn() || !tg) throw new Error('TG_OFF: the Signer has no wallet bot');
  const p = tg.pending.find((x) => x.link_id === link_id);
  if (!p) throw new Error('TG_NO_PENDING: no such connection waits');
  const v = pendingView(p);
  if (!v.check_ok) throw new Error('TG_CHECK_MISMATCH: the check code differs — do not confirm');
  if (!tg.bot) throw new Error('TG_NO_BOT: the Signer did not name its bot');
  const { wallet_id, service } = await walletBits();
  const { vault } = await requireUnlocked();
  if (!vault.e2e) throw new Error('E2E_NO_KEYS');
  const at = tgAt();
  const text = linkSignText({ wallet_id, service, bot: tg.bot, link_id, tg_user_id: tgId(p.tg_user_id), chat_id: tgId(p.chat_id), at });
  const sig = signLink(text, unb64u(vault.e2e.sig_priv));
  const a = await req('tgw.confirm', { link_id, at, sig });
  tg.pending = tg.pending.filter((x) => x.link_id !== link_id);
  if (a?.link?.link_id) tg.links = [...tg.links.filter((x) => x.link_id !== a.link.link_id), a.link];
  if (lastLink?.link_id === link_id) lastLink = null;
  await refresh().catch(() => {});
}

export async function tgwCancel(link_id: string): Promise<void> {
  if (!tgOn()) throw new Error('TG_OFF: the Signer has no wallet bot');
  await req('tgw.cancel', { link_id });
  if (tg) tg.pending = tg.pending.filter((x) => x.link_id !== link_id);
  if (lastLink?.link_id === link_id) lastLink = null;
}
export async function tgwUnlink(link_id?: string): Promise<{ unlinked: number }> {
  if (!tgOn()) throw new Error('TG_OFF: the Signer has no wallet bot');
  const a = await req('tgw.unlink', link_id ? { link_id } : {});
  if (tg) tg.links = link_id ? tg.links.filter((x) => x.link_id !== link_id) : [];
  await refresh().catch(() => {});
  return { unlinked: Number(a?.unlinked ?? 0) };
}

/** For the Telegram screen: the bot state, every link checked by the wallet key, the pending connections with our code. */
export async function tgwView(fresh = false): Promise<TgView> {
  if (fresh && tgOn()) await refresh().catch((e) => console.warn('[agent-wallet] tgw.status', (e as Error)?.message ?? e));
  const pub = await getPublic();
  const wallet_id = pub?.wallet_id ?? (await getSession()).signer?.wallet_id;
  let bits: Awaited<ReturnType<typeof walletBits>> | null = null;
  try { bits = await walletBits(); } catch { bits = null; }
  const links: TgLinkView[] = (tg?.links ?? []).map((l) => {
    const c: LinkCheck = bits ? verifyLink(l, { wallet_id: bits.wallet_id, sigPub: bits.sigPub, service: bits.service }) : { ok: false, why: 'signature' };
    return { link_id: String(l.link_id), username: typeof l.username === 'string' ? l.username.slice(0, 64) : '', tg_user_id: String(l.tg_user_id ?? ''), chat_id: String(l.chat_id ?? ''), created_at: l.created_at,
      valid: c.ok, ...(c.ok ? {} : { why: c.why }) };
  });
  const vault = (await getSession()).unlocked?.vault;
  const agents = vault ? Object.values(vault.agents).filter((a) => !a.revoked_at).map((a) => ({ server: a.cloud?.client_name || a.server_name || '', local: a.name, cloud: !!a.cloud || a.e2e?.mode === 'server' })).filter((a) => a.server) : [];
  return { enabled: tgOn(), bot: tg?.bot ?? '', wallet_tag: walletTag(wallet_id), paused_via: tg?.paused_via, links, pending: (tg?.pending ?? []).map(pendingView), link: lastLink, agents };
}
/** For the status of the pages: is there a wallet bot, and was the pause set from Telegram. */
export const tgBrief = (): { enabled: boolean; paused_via?: string } => ({ enabled: tgOn(), ...(tgOn() && tg?.paused_via ? { paused_via: tg.paused_via } : {}) });

/** After the wallet document reached the Signer: a bot that was not available for this wallet at hello may be now. */
export async function tgAfterDoc(): Promise<void> {
  if (tg || !tgLater) return;
  const rej = await refresh().catch(() => [] as string[]);
  if (tg) { notifyPages(); if (rej.length) afterDocRejected(rej); }
}
let afterDocRejected: (ids: string[]) => void = () => {};
export function setTgAfterDocRejected(f: (ids: string[]) => void): void { afterDocRejected = f; }
