// 0.3.13: «Connect a chat app» — the human's consent to an OAuth client of the Signer. The consent is read from the
// Signer over the WebSocket by its one-time code (never from the page that showed the code), decided here and signed
// by the root account like the wallet document; on «Allow» the Signer creates the cloud agent (it holds the agent's
// E2E key), the wallet adds it to the E2E document with the human's accounts and types, and the Signer then hands
// the authorization code to the chat app.
import { hostOf } from '../lib/signer/auth';
import { consentSignText, normalizeUserCode, parseConsent, type CloudInfo, type ConsentDecision, type ConsentView } from '../lib/oauth';
import { signEvmMessage, signTronMessage } from '../lib/sign';
import { stripBidi } from '../lib/text';
import { ALL_TYPES, rootAccount, type AgentEntry, type RequestType } from '../lib/wallet/model';
import { mcpNameFor } from '../lib/agentConnect';
import { getPublic, getSession } from './store';
import { agentErr, socket, signerUrl, syncDoc } from './signer';
import { bindServerKeys, e2eActive } from './e2e';
import { requireUnlocked, rootKeys, updateVault } from './wallet';

/** Consents read from the Signer in this worker's life (id → view); decide() uses only these. */
const seen = new Map<string, ConsentView & { read_at: number; code?: string }>();
const SEEN_MAX = 20;

// ---- 0.3.20: the flow the «Connect a chat app» page follows ----
// The page that shows the instructions asks the worker (oauthFlow, a few times a second while it is open) what
// happened since it opened: the consent went to a window of its own, or to this very page (an open side panel in the
// browser window of the Signer's sign-in page claims the code), or it was decided — with what. A code typed after its
// sign-in was decided gets «already decided», not a second consent.
export interface ConsentResult { decision: ConsentDecision; client: string; name?: string; accounts: string[]; types: string[]; at: number }
export interface OAuthFlowView { seq: number; phase: 'idle' | 'code' | 'window' | 'done'; code?: string; result?: ConsentResult }
let flow: OAuthFlowView = { seq: 0, phase: 'idle' };
/** pages waiting on the instructions: id → where they are; a page that stopped asking is gone after a few seconds */
const waiters = new Map<string, { window_id?: number; panel: boolean; at: number }>();
const WAITER_TTL = 3_000, CLAIM_MS = 1_500;
/** codes decided here (code → decision), for a code typed again */
const decidedCodes = new Map<string, ConsentDecision>();

export function oauthFlowView(): OAuthFlowView { return structuredClone(flow); }

/** The page with the instructions is open (asks again every ~0.5 s). */
export function oauthWait(id: string, where: { window_id?: unknown; panel?: unknown }): OAuthFlowView {
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{4,40}$/.test(id)) throw new Error('BAD_REQUEST');
  const now = Date.now();
  for (const [k, w] of waiters) if (now - w.at > WAITER_TTL) waiters.delete(k);
  waiters.set(id, { window_id: Number.isInteger(where.window_id) ? (where.window_id as number) : undefined, panel: where.panel === true, at: now });
  if (waiters.size > 20) waiters.delete(waiters.keys().next().value!);
  return oauthFlowView();
}
export function oauthUnwait(id: string): void { waiters.delete(id); }

/** The page took the code it was handed (phase «code»): no window is opened for it. */
export function oauthClaim(seq: number): boolean {
  if (flow.phase !== 'code' || flow.seq !== seq) return false;
  flow = { seq: flow.seq, phase: 'code', code: flow.code };
  claimed = seq;
  return true;
}
let claimed = 0;

/**
 * A code from the Signer's sign-in page (externally_connectable). An open side panel showing the instructions in the
 * same browser window takes it (the consent opens right there); otherwise — or if that panel does not take it in
 * time — the consent gets a window of its own and the pages with the instructions say so.
 */
export async function routeExternalCode(code: string, senderWindow: number | undefined, openWindow: (code: string) => Promise<void>): Promise<'page' | 'window'> {
  const now = Date.now();
  const here = senderWindow !== undefined && [...waiters.values()].some((w) => w.panel && w.window_id === senderWindow && now - w.at <= WAITER_TTL);
  if (here) {
    const seq = ++flow.seq;
    flow = { seq, phase: 'code', code };
    const t0 = Date.now();
    while (Date.now() - t0 < CLAIM_MS && claimed !== seq) await new Promise((r) => setTimeout(r, 100));
    if (claimed === seq) return 'page';
  }
  flow = { seq: flow.seq + 1, phase: 'window' };
  await openWindow(code);
  return 'window';
}

function noteDecided(code: string | undefined, r: Omit<ConsentResult, 'at'>): void {
  if (code) { decidedCodes.set(code, r.decision); while (decidedCodes.size > 50) decidedCodes.delete(decidedCodes.keys().next().value!); }
  flow = { seq: flow.seq + 1, phase: 'done', result: { ...r, at: Date.now() } };
}

/** The Signer's «already decided» in the human's words: approved (or delivered) vs denied. */
function doneErr(decision: ConsentDecision): Error {
  return new Error(decision === 'deny' ? 'CONSENT_DONE_DENIED' : 'CONSENT_DONE_APPROVED');
}

const wsErr = (e: any): Error => agentErr(e);

/** oauth.consent.get by the code the human typed (or the Signer page handed over). */
export async function consentGet(rawCode: string): Promise<ConsentView> {
  await requireUnlocked();
  const code = normalizeUserCode(rawCode);
  if (!code) throw new Error('BAD_CODE');
  const done = decidedCodes.get(code);
  if (done) throw doneErr(done);
  if (!socket.connected) throw new Error('NOT_CONNECTED');
  if (!(await e2eActive())) throw new Error('E2E_UNAVAILABLE: a chat app connects only with end-to-end encryption on');
  let ack: any;
  try { ack = await socket.request('oauth.consent.get', { user_code: code }); } catch (e) {
    const err = wsErr(e);
    if (/^CONSENT_DONE/.test(err.message)) throw doneErr(/\(denied\)/.test(err.message) ? 'deny' : 'approve');
    throw err;
  }
  const v = parseConsent(ack);
  seen.set(v.id, { ...v, read_at: Date.now(), code });
  while (seen.size > SEEN_MAX) seen.delete(seen.keys().next().value!);
  return v;
}

export interface ConsentAnswer { decision: ConsentDecision; agent_id?: string; name?: string; client?: string; accounts?: string[]; types?: string[] }

/** «Allow» / «Deny»: the signed decision; «Allow» also creates the cloud agent in the vault and the document. */
export async function consentDecide(consentId: string, decision: ConsentDecision, accounts: string[], types: string[], name?: string): Promise<ConsentAnswer> {
  const c = seen.get(consentId);
  if (!c) throw new Error('CONSENT_NOT_FOUND: open the code again');
  if (decision !== 'approve' && decision !== 'deny') throw new Error('BAD_REQUEST');
  const { vault, pub } = await requireUnlocked();
  const walletId = pub.wallet_id ?? (await getSession()).signer?.wallet_id;
  if (!walletId) throw new Error('NOT_SIGNED_IN');
  let accs: string[] = [], tys: RequestType[] = [];
  let n = '';
  if (decision === 'approve') {
    const live = new Set(pub.accounts.filter((a) => !a.removed_at).map((a) => a.id));
    accs = [...new Set(accounts)].filter((a) => live.has(a));
    if (!accs.length) { const root = rootAccount(pub.accounts, vault.secrets); if (root) accs.push(root.id); }
    if (!accs.length) throw new Error('NO_ACCOUNTS');
    const want = new Set(types);
    tys = ALL_TYPES.filter((t) => want.has(t));
    n = stripBidi(name ?? c.client.name).trim().slice(0, 48) || c.client.name.slice(0, 48) || 'chat app';
  }
  const text = consentSignText({ service: hostOf(signerUrl()), wallet_id: walletId, consent_id: c.id, client_id: c.client.id, redirect_uri: c.redirect_uri,
    scope: c.scope, decision, accounts: accs, types: tys });
  const { keys } = await rootKeys();
  const sig_evm = await signEvmMessage(text, keys.evmKey), sig_tron = await signTronMessage(text, keys.tronKey);
  let ack: any;
  try {
    ack = await socket.request('oauth.consent.decide', { consent_id: c.id, decision, accounts: accs, allowed_types: tys, ...(decision === 'approve' ? { name: n } : {}), sig_evm, sig_tron });
  } catch (e) { throw wsErr(e); }
  seen.delete(c.id);
  if (decision === 'deny') { noteDecided(c.code, { decision, client: c.client.name, accounts: [], types: [] }); return { decision, client: c.client.name }; }
  const agentId = ack?.agent?.id;
  if (typeof agentId !== 'string' || !/^ag_[A-Za-z0-9_-]{1,64}$/.test(agentId)) throw new Error('oauth.consent.decide: bad answer');
  const cloud: CloudInfo = { client_id: c.client.id, client_name: c.client.name, redirect_host: c.redirect_host, consent_id: c.id, connected_at: new Date().toISOString() };
  const entry: AgentEntry = { name: n, accounts: accs, allowed_types: tys, created_at: cloud.connected_at, known_types: [...ALL_TYPES], mcp_name: '',
    server_name: typeof ack.agent?.name === 'string' ? ack.agent.name : undefined, cloud };
  bindServerKeys(entry, ack); // the Signer's public keys of this agent, mode server
  await updateVault((v) => {
    if (Object.prototype.hasOwnProperty.call(v.agents, agentId)) throw new Error('oauth: the Signer returned an id that already exists');
    entry.mcp_name = mcpNameFor(n, agentId, Object.entries(v.agents).filter(([, a]) => !a.revoked_at).map(([, a]) => a.mcp_name ?? ''));
    v.agents[agentId] = entry;
  });
  // the document with the agent and its view: only then does the Signer give the chat app its code
  await syncDoc();
  noteDecided(c.code, { decision, client: c.client.name, name: n, accounts: accs, types: tys });
  return { decision, agent_id: agentId, name: n, client: c.client.name, accounts: accs, types: tys };
}

/** Is this agent a cloud one (for the views)? */
export async function cloudAgents(): Promise<Set<string>> {
  const v = (await getSession()).unlocked?.vault;
  return new Set(v ? Object.entries(v.agents).filter(([, a]) => !!a.cloud).map(([id]) => id) : []);
}

/** The origin of the wallet's Signer (externally_connectable senders are compared with it). */
export async function signerOrigin(): Promise<string> {
  const u = (await getPublic())?.settings.signer_url ?? signerUrl();
  try { return new URL(u).origin; } catch { return ''; }
}
