// 0.3.30: the extension's own updates — found (onUpdateAvailable, a check every UPDATE_CHECK_MIN), applied by a reload
// at a safe moment (lib/update reloadBlockers), announced once after (onInstalled reason «update»). What is kept in
// chrome.storage.local: `update_ready` (the version waiting), `update_done` (from → to, dismissed by the human) and
// `update_locked` (the wallet was unlocked when the update reloaded it: the unlock screen says why it asks again).
import { UPDATE_CHECK_MIN, UPDATE_RETRY_MIN, manualBlockers, reloadBlockers, type Blocker, type ReloadInput, type UpdateView } from '../lib/update';
import { getSession } from './store';

const ALARM_CHECK = 'update-check';
const ALARM_RETRY = 'update-retry';
const RELOAD_AGAIN_MS = 30 * 60_000;

interface Ready { version: string; at: number }
interface Done { from: string; to: string; at: number; seen?: boolean }

const local = async <T>(k: string): Promise<T | undefined> => ((await chrome.storage.local.get(k)) as Record<string, T>)[k];
const setLocal = (o: Record<string, unknown>) => chrome.storage.local.set(o);

/** Extension pages open now (popup, side panel, sign window, operation pages). */
async function openPages(): Promise<number> {
  try {
    const ctx = await (chrome.runtime as any).getContexts?.({ contextTypes: ['POPUP', 'SIDE_PANEL', 'TAB'] });
    if (Array.isArray(ctx)) return ctx.length;
  } catch { /* older Chrome: below */ }
  const s = await getSession();
  return s.signWindowId ? 1 : 0;
}

async function input(): Promise<ReloadInput> {
  const s = (await getSession()) as any;
  return { now: Date.now(), unlocked: !!s.unlocked, pages: await openPages(), session: s };
}

/** For tests: what reload() is. */
export const updateHooks = { reload: () => chrome.runtime.reload() };

async function apply(): Promise<void> {
  const i = await input();
  const ready = await local<Ready>('update_ready');
  await setLocal({ update_locked: i.unlocked, ...(ready ? { update_tried: { version: ready.version, at: Date.now() } } : {}) });
  updateHooks.reload();
}

/** A downloaded version waits: reload now when it is safe, else look again every UPDATE_RETRY_MIN. */
export async function tryApplyUpdate(): Promise<Blocker[] | null> {
  const ready = await local<Ready>('update_ready');
  const cur = chrome.runtime.getManifest().version;
  if (ready?.version === cur) await chrome.storage.local.remove('update_ready'); // already this version
  if (!ready || ready.version === cur) { await chrome.alarms.clear?.(ALARM_RETRY); return null; }
  // a reload that did not bring the new version (Chrome had not finished it): not again for RELOAD_AGAIN_MS
  const tried = await local<{ version: string; at: number }>('update_tried');
  if (tried?.version === ready.version && Date.now() - tried.at < RELOAD_AGAIN_MS) return ['pages'];
  const b = reloadBlockers(await input());
  if (b.length) {
    if (!(await chrome.alarms.get?.(ALARM_RETRY))) await chrome.alarms.create(ALARM_RETRY, { periodInMinutes: UPDATE_RETRY_MIN });
    return b;
  }
  await apply();
  return [];
}

export async function onUpdateAvailable(version: string): Promise<void> {
  await setLocal({ update_ready: { version: String(version ?? '').slice(0, 32), at: Date.now() } satisfies Ready });
  await tryApplyUpdate();
}

/** «Update now»: steps in flight are reported first (the page asks the human); `force` reloads anyway. */
export async function updateNow(force = false): Promise<{ blockers: Blocker[] }> {
  const b = manualBlockers(await input());
  if (b.length && !force) return { blockers: b };
  await apply();
  return { blockers: [] };
}

/** onInstalled: after an update — the note «updated to X» (once), the reason of the lock. */
export async function onInstalledUpdate(reason: string, previousVersion?: string): Promise<void> {
  if (reason !== 'update') return;
  const to = chrome.runtime.getManifest().version;
  if (previousVersion && previousVersion !== to) await setLocal({ update_done: { from: previousVersion, to, at: Date.now() } satisfies Done });
  await chrome.storage.local.remove('update_ready');
}

export async function ensureUpdateAlarm(): Promise<void> {
  if (!(await chrome.alarms.get?.(ALARM_CHECK))) await chrome.alarms.create(ALARM_CHECK, { periodInMinutes: UPDATE_CHECK_MIN, delayInMinutes: 1 });
}

/** The alarms of this module; true when the alarm was ours. */
export async function onUpdateAlarm(name: string): Promise<boolean> {
  if (name === ALARM_RETRY) { await tryApplyUpdate(); return true; }
  if (name !== ALARM_CHECK) return false;
  try {
    const r: any = await (chrome.runtime as any).requestUpdateCheck?.();
    // [status, details] (callback form) or {status, version} (promise form)
    const status = Array.isArray(r) ? r[0] : r?.status;
    const version = Array.isArray(r) ? r[1]?.version : r?.version;
    // Chrome downloads it now; onUpdateAvailable comes when it is ready (marking it here could reload into the old one)
    if (status === 'update_available' && version) console.info('[agent-wallet] update available', version);
  } catch { /* throttled / no update URL (an unpacked build): quietly */ }
  return true;
}

/** The unlock clears the «locked by the update» line. */
export async function clearUpdateLock(): Promise<void> { if (await local('update_locked')) await setLocal({ update_locked: false }); }
export async function dismissUpdated(): Promise<void> { const d = await local<Done>('update_done'); if (d) await setLocal({ update_done: { ...d, seen: true } }); }

export async function updateView(): Promise<UpdateView> {
  const [ready, done, locked] = await Promise.all([local<Ready>('update_ready'), local<Done>('update_done'), local<boolean>('update_locked')]);
  const v: UpdateView = {};
  if (ready && ready.version !== chrome.runtime.getManifest().version) { v.ready = ready.version; v.blockers = manualBlockers(await input()); }
  if (done && !done.seen) v.updated = { from: done.from, to: done.to };
  if (locked && done && Date.now() - done.at < 24 * 3_600_000) v.locked_by_update = done.to;
  return v;
}
