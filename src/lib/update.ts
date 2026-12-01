// 0.3.30: applying a downloaded update of the extension. Chrome applies one only while the extension is idle, and ours
// rarely is (the Signer's WebSocket, alarms, open pages), so the worker reloads itself at a safe moment.
// A reload clears chrome.storage.session — the decrypted vault (the wallet locks), the Signer session (signed in again
// by itself, 0.3.27) and the operation state kept only there. What is on disk (the E2E executor's journal, x402, CoW
// and USDT0 jobs) carries on after the unlock. So the reload waits while any session-only step is in flight.

/** Why the update waits now (none → safe to reload). */
export type Blocker = 'pages' | 'mint' | 'pay' | 'signed' | 'e2e_buffer';

export interface ReloadInput {
  now: number;
  unlocked: boolean;
  /** extension pages open: the popup, the side panel, the sign window, operation pages */
  pages: number;
  session: {
    pendingMints?: Record<string, unknown>;
    pendingPays?: unknown[];
    approvals?: Record<string, { created_at: number; expires_at?: number }>;
    signedOnce?: Record<string, { acked?: boolean; until?: number; at: number }>;
    e2eBuf?: unknown;
    e2eInbox?: unknown;
  };
}

/** A resource-payment approval is live until its transaction expires (or for an hour when it has no expiration). */
const APPROVAL_LIVE_MS = 3_600_000;
/** A signature not yet taken by the Signer is re-sent as is while it may be valid (EVM: no expiry — 24 h). */
const SIGNED_LIVE_MS = 24 * 3_600_000;

const nonEmpty = (x: unknown) => (Array.isArray(x) ? x.length > 0 : !!x && typeof x === 'object' && Object.keys(x as object).length > 0);

/**
 * What keeps the reload waiting. A locked wallet does not wait for open pages (nothing can be signed in them), but
 * still for steps that live only in the session (a mint waiting for the unlock would be lost).
 */
export function reloadBlockers(i: ReloadInput): Blocker[] {
  const out: Blocker[] = [];
  const s = i.session;
  if (i.unlocked && i.pages > 0) out.push('pages');
  if (nonEmpty(s.pendingMints)) out.push('mint');
  const liveApproval = Object.values(s.approvals ?? {}).some((a) => (a.expires_at ?? a.created_at + APPROVAL_LIVE_MS) > i.now);
  if (nonEmpty(s.pendingPays) || liveApproval) out.push('pay');
  if (Object.values(s.signedOnce ?? {}).some((r) => !r.acked && (r.until ?? r.at + SIGNED_LIVE_MS) > i.now)) out.push('signed');
  if (nonEmpty(s.e2eBuf) || nonEmpty(s.e2eInbox)) out.push('e2e_buffer');
  return out;
}

/** «Update now» by hand: the page that asks is open itself, so open pages never block; the steps in flight do. */
export const manualBlockers = (i: ReloadInput): Blocker[] => reloadBlockers({ ...i, pages: 0 });

/** How often the worker asks Chrome for an update (Chrome throttles more frequent checks itself). */
export const UPDATE_CHECK_MIN = 360;
/** How often a waiting update looks for a safe moment. */
export const UPDATE_RETRY_MIN = 3;

/** What the pages show (status.update). */
export interface UpdateView {
  /** a downloaded version waits for a safe moment */
  ready?: string;
  blockers?: Blocker[];
  /** the extension was just updated (shown once, until dismissed) */
  updated?: { from: string; to: string };
  /** the wallet was locked by the update's reload to this version (the unlock screen says why) */
  locked_by_update?: string;
}
