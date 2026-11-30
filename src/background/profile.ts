// 0.3.16: the encrypted profile of each phrase on the Signer — sync engine of the worker.
// The keys are derived from the phrase's seed while the wallet is unlocked and dropped with the seeds on lock
// (onKeysCleared). The Signer keeps only ciphertext + version + times + the signature of the phrase's key.
//   read  GET  /v1/ext/profiles/<pid>          → record | 404 PROFILE_NOT_FOUND | 410 PROFILE_DELETED (signed delete)
//   write PUT  /v1/ext/profiles/<pid>          → version = stored + 1, else 409 PROFILE_CONFLICT → read, merge, again
//   del   POST /v1/ext/profiles/<pid>/delete   → signed «delete version N at T»
// Before the wallet is registered on the Signer (no session) everything stays local; the first sync after sign-in
// writes the profile. A version lower than one this wallet already saw is a rollback: never applied, shown.
import { HttpError } from '../lib/net';
import { onKeysCleared, seedBytes, hdAddressesOf } from '../lib/wallet/keys';
import { type ProfileKeys, type ProfileRecord, openProfile, profileKeys, sealProfile, signDelete, verifyDeleted } from '../lib/profile/crypto';
import {
  EPOCH, accKey, bookKey, mergeProfiles, normalizeContent, parseAccKey, planApply, planIsEmpty, sameContent,
  type ApplyPlan, type ProfileContent, type ProfileUI,
} from '../lib/profile/model';
import type { SeedSecret, VaultData, PublicState } from '../lib/wallet/model';
import { randomId } from '../lib/bytes';
import { isLang } from '../i18n';
import { currentSession, signerUrl } from './signer';
import { getPublic, setPublic } from './store';
import { requireUnlocked, updateVault, withVaultLock } from './wallet';
import type { ProfileView } from '../shared/api';
export type { ProfileView };

// ---- keys (memory, until lock) ----
const keyCache = new Map<string, ProfileKeys>();
onKeysCleared((seedId) => {
  for (const [id, k] of keyCache) if (!seedId || id === seedId) { k.enc.fill(0); k.sk.fill(0); keyCache.delete(id); }
  for (const id of [...profileNames.keys()]) if (!seedId || id === seedId) profileNames.delete(id);
});
/**
 * 0.3.20: names of the phrase's accounts as the last synced profile has them (slot «scheme/index» → name), hidden ones
 * included — «Add account» offers them for addresses not in this wallet. Memory only, while unlocked.
 */
const profileNames = new Map<string, Map<string, string>>();
export function profileNamesOf(seedId: string): Map<string, string> { return profileNames.get(seedId) ?? new Map(); }
function rememberNames(seedId: string, c: ProfileContent): void { profileNames.set(seedId, new Map(c.accounts.map((a) => [a.k, a.name]))); }
export function keysOfSeed(s: SeedSecret): ProfileKeys {
  let k = keyCache.get(s.id);
  if (!k) { k = profileKeys(seedBytes(s)); keyCache.set(s.id, k); }
  return k;
}

// ---- state for the pages ----
let server: ProfileView['server'] = 'unknown';
let maxBytes = 65_536;
let running = false;
let last: { at: number; error?: string; applied?: ProfileView['applied'] } | null = null;
let rollback: string[] = [];
let deletedElsewhere = false;
let onApplied: () => Promise<void> = async () => {};
/** The worker tells: the wallet document changed (accounts created / renamed by a sync) — sign and send it. */
export function setProfileHooks(h: { onApplied: () => Promise<void> }): void { onApplied = h.onApplied; }

export function onHelloProfiles(m: any): void {
  const p = m?.profiles;
  server = p && p.v === 'daa-profile-1' ? 'yes' : 'no';
  if (server === 'yes' && Number(p.max_bytes) > 0) maxBytes = Math.min(65_536, Number(p.max_bytes));
}
export const profileServer = () => server;
/** tests: how many phrases' profile keys are held now (0 after lock) */
export const profileKeyCount = () => keyCache.size;

export async function profileView(): Promise<ProfileView> {
  const pub = await getPublic();
  let phrases: ProfileView['phrases'] = [];
  try {
    const { vault } = await requireUnlocked();
    phrases = (vault.secrets.seeds ?? []).map((s) => ({ seed_id: s.id, name: s.name, version: vault.profile?.seen?.[keysOfSeed(s).pid] ?? 0 }));
  } catch { /* locked */ }
  return {
    enabled: pub?.settings.profile_sync !== false, server, running,
    ...(last ? { last_at: last.at, ...(last.error ? { error: last.error } : {}), ...(last.applied ? { applied: last.applied } : {}) } : {}),
    ...(rollback.length ? { rollback: [...rollback] } : {}), ...(deletedElsewhere ? { deleted_elsewhere: true } : {}), phrases,
  };
}

// ---- HTTP ----
async function call(method: 'GET' | 'PUT' | 'POST', path: string, body?: unknown): Promise<any> {
  const s = currentSession();
  if (!s) throw new HttpError(401, 'NO_SESSION', 'not signed in to the Signer');
  const r = await fetch(`${signerUrl()}${path}`, {
    method, headers: { Accept: 'application/json', Authorization: `Bearer ${s}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(20_000),
  });
  const t = await r.text();
  let b: any; try { b = JSON.parse(t); } catch { b = t; }
  if (!r.ok) throw new HttpError(r.status, b?.error?.code ?? `HTTP_${r.status}`, b?.error?.message ?? String(t).slice(0, 200), b);
  return b;
}

type Remote = { kind: 'ok'; rec: ProfileRecord } | { kind: 'none' } | { kind: 'deleted'; version: number; verified: boolean; at: string };
async function fetchRemote(k: ProfileKeys): Promise<Remote> {
  try { return { kind: 'ok', rec: await call('GET', `/v1/ext/profiles/${k.pid}`) }; } catch (e) {
    const h = e as HttpError;
    if (h instanceof HttpError && h.code === 'PROFILE_NOT_FOUND') return { kind: 'none' };
    if (h instanceof HttpError && h.code === 'PROFILE_DELETED') {
      const d = (h.body as any)?.error?.detail ?? {};
      return { kind: 'deleted', version: Number(d.version) || 0, verified: verifyDeleted(k, d), at: String(d.at ?? '') };
    }
    if (h instanceof HttpError && h.code === 'NOT_FOUND') server = 'no';
    throw e;
  }
}

// ---- local copy ----
async function uiLocal(): Promise<ProfileUI | undefined> {
  try {
    const got = await chrome.storage.local.get(['ui_lang', 'ui_theme', 'ui_at']);
    if (!got.ui_lang && !got.ui_theme) return undefined;
    return { ...(got.ui_lang ? { lang: String(got.ui_lang) } : {}), ...(got.ui_theme ? { theme: String(got.ui_theme) } : {}), at: typeof got.ui_at === 'string' ? got.ui_at : EPOCH };
  } catch { return undefined; }
}

/** The profile as this wallet has it now (accounts of the phrase; the first phrase also carries the book and UI). */
export function buildLocal(seed: SeedSecret, root: boolean, pub: PublicState, vault: VaultData, ui?: ProfileUI): ProfileContent {
  const first = vault.secrets.seeds?.[0]?.id;
  const accounts = pub.accounts.filter((a) => a.origin === 'hd' && (a.seed_id ?? first) === seed.id && a.hd_index !== undefined && a.addresses.tron && a.addresses.evm)
    .map((a) => ({ k: accKey(a.scheme, a.hd_index!), name: a.name, tron: a.addresses.tron!, evm: a.addresses.evm!, ...(a.removed_at ? { hidden: true } : {}), at: a.changed_at ?? EPOCH }));
  const out: ProfileContent = { v: 1, seed: { name: seed.name, at: seed.name_at ?? EPOCH }, accounts }; // no rename here yet: any name of the profile wins
  if (root) {
    const live = vault.address_book.map((e) => ({ k: bookKey(e.network, e.address), label: e.label, network: e.network, address: e.address, ...(e.memo ? { memo: e.memo } : {}), at: e.added_at ?? EPOCH }));
    const gone = Object.entries(vault.profile?.book_deleted ?? {}).filter(([k]) => !live.some((x) => x.k === k))
      .map(([k, at]) => { const i = k.indexOf('|'); return { k, label: '', network: k.slice(0, i), address: k.slice(i + 1), deleted: true as const, at }; });
    out.book = [...live, ...gone];
    if (ui) out.ui = ui;
  }
  return out;
}

let applyingUi = false;
/** The UI language / theme changed here (not by a sync): remember when, so the newer choice wins between devices. */
export function watchUi(): void {
  chrome.storage?.onChanged?.addListener((ch: Record<string, unknown>, area: string) => {
    if (area !== 'local' || applyingUi || !(('ui_lang' in ch) || ('ui_theme' in ch))) return;
    void chrome.storage.local.set({ ui_at: new Date().toISOString() }).then(() => scheduleProfileSync());
  });
}

/** Apply a plan here: accounts (created, renamed, hidden, shown), the phrase's name, the book, the UI. */
async function applyPlan(seed: SeedSecret, plan: ApplyPlan): Promise<ProfileView['applied']> {
  const applied = { created: 0, renamed: 0, hidden: 0, book: 0 };
  if (planIsEmpty(plan)) return applied;
  let pubOut: PublicState | undefined;
  await updateVault((vault, pub) => {
    const first = vault.secrets.seeds?.[0]?.id;
    const mine = (a: PublicState['accounts'][number]) => a.origin === 'hd' && (a.seed_id ?? first) === seed.id;
    for (const e of plan.create) {
      const slot = parseAccKey(e.k)!;
      if (pub.accounts.some((a) => mine(a) && (a.scheme ?? 'std') === slot.scheme && a.hd_index === slot.index)) continue;
      if (pub.accounts.some((a) => !a.removed_at && a.addresses.evm?.toLowerCase() === e.evm.toLowerCase())) continue; // the same key imported otherwise
      pub.accounts.push({ id: randomId('acc'), name: e.name.trim().slice(0, 32), origin: 'hd', hd_index: slot.index, ...(slot.scheme !== 'std' ? { scheme: slot.scheme } : {}), seed_id: seed.id, addresses: { tron: e.tron, evm: e.evm as `0x${string}` }, changed_at: e.at });
      applied.created++;
    }
    for (const r of plan.rename) { const a = pub.accounts.find((x) => x.id === r.id); if (a && r.name.trim()) { a.name = r.name.trim().slice(0, 32); a.changed_at = r.at; applied.renamed++; } }
    for (const h of plan.hide) {
      const a = pub.accounts.find((x) => x.id === h.id);
      if (!a || a.removed_at) continue;
      a.removed_at = h.at; a.changed_at = h.at; applied.hidden++;
      for (const ag of Object.values(vault.agents)) ag.accounts = ag.accounts.filter((x) => x !== h.id);
    }
    for (const u of plan.unhide) { const a = pub.accounts.find((x) => x.id === u.id); if (a?.removed_at) { delete a.removed_at; a.changed_at = u.at; } }
    const s = vault.secrets.seeds?.find((x) => x.id === seed.id);
    if (s && plan.seedName) { s.name = plan.seedName.slice(0, 32); s.name_at = new Date().toISOString(); }
    for (const e of plan.bookAdd) { vault.address_book.push({ id: randomId('ab'), label: e.label || e.address.slice(0, 8), network: e.network, address: e.address, ...(e.memo ? { memo: e.memo } : {}), added_at: e.at }); applied.book++; }
    if (plan.bookRemove.length) { const rm = new Set(plan.bookRemove); vault.address_book = vault.address_book.filter((e) => !rm.has(e.id)); applied.book += rm.size; }
    pubOut = pub;
  });
  if (pubOut) await setPublic(pubOut);
  if (plan.ui) {
    applyingUi = true;
    try {
      const set: Record<string, string> = { ui_at: plan.ui.at };
      if (plan.ui.lang && (plan.ui.lang === 'auto' || isLang(plan.ui.lang))) set.ui_lang = plan.ui.lang;
      if (plan.ui.theme && ['system', 'light', 'dark'].includes(plan.ui.theme)) set.ui_theme = plan.ui.theme;
      await chrome.storage.local.set(set);
    } finally { setTimeout(() => { applyingUi = false; }, 0); }
  }
  return applied;
}

/** Remember the highest version of pid seen here and its signed time (0.3.19: the time tells a new history after the
 * Signer's 90-day retention from a rollback). restart: a lower version signed later than the one seen — replaces it. */
const setSeen = (pid: string, v: number, at?: string, restart = false) => updateVault((vault) => {
  const p = vault.profile ?? { seen: {} };
  const cur = p.seen[pid] ?? 0;
  if (!restart && (cur > v || (cur === v && (!at || p.seen_at?.[pid] === at)))) return false;
  vault.profile = { ...p, seen: { ...p.seen, [pid]: v }, ...(at ? { seen_at: { ...p.seen_at, [pid]: at } } : {}) };
});

/** A record with a lower version than seen here is a new history only when its signed time is later than the time of
 * the version seen (the Signer dropped the profile after 90 days without access and another device started over).
 * Without a remembered time (seen before 0.3.19) it stays a rollback. */
export function isNewHistory(remoteAt: string, seenAt: string | undefined): boolean {
  if (!seenAt) return false;
  const a = Date.parse(remoteAt), b = Date.parse(seenAt);
  return Number.isFinite(a) && Number.isFinite(b) && a > b;
}

export type SeedSyncResult = { state: 'written' | 'same' | 'rollback' | 'deleted' | 'unavailable'; version?: number; applied?: ProfileView['applied'] };

/** Sync one phrase: read, check, merge, apply here, write back the merge (version + 1); conflicts retried. */
export async function syncSeed(seedId: string): Promise<SeedSyncResult> {
  if (server !== 'yes' || !currentSession()) return { state: 'unavailable' };
  const total = { created: 0, renamed: 0, hidden: 0, book: 0 };
  for (let attempt = 0; attempt < 4; attempt++) {
    const { vault, pub } = await requireUnlocked();
    const seeds = vault.secrets.seeds ?? [];
    const seed = seeds.find((s) => s.id === seedId);
    if (!seed) throw new Error('UNKNOWN_SEED');
    const root = seeds[0]?.id === seed.id;
    const k = keysOfSeed(seed);
    const seen = vault.profile?.seen?.[k.pid] ?? 0;
    const remote = await fetchRemote(k);
    let base = seen;
    let content: ProfileContent | null = null;
    if (remote.kind === 'deleted') {
      if (!remote.verified) throw new Error('PROFILE_BAD_DELETE: the Signer says the profile was deleted, without the phrase\'s signature');
      if ((pub.settings.profile_sync_at ?? EPOCH) <= remote.at) {
        // deleted by the phrase's key (another device, or here) after sync was last turned on: respect it — sync
        // off here, nothing re-uploaded
        deletedElsewhere = true;
        const p = await getPublic();
        if (p && p.settings.profile_sync !== false) { p.settings = { ...p.settings, profile_sync: false }; await setPublic(p); }
        return { state: 'deleted', version: remote.version };
      }
      base = Math.max(seen, remote.version); // the human turned sync on again after the deletion: a new profile above it
    }
    if (remote.kind === 'ok') {
      const restart = remote.rec.version < seen && isNewHistory(remote.rec.updated_at, vault.profile?.seen_at?.[k.pid]);
      if (remote.rec.version < seen && !restart) {
        if (!rollback.includes(seed.name)) rollback.push(seed.name);
        return { state: 'rollback', version: remote.rec.version };
      }
      content = normalizeContent(await openProfile(k, remote.rec)); // signature checked before the time is trusted
      base = remote.rec.version;
      await setSeen(k.pid, base, remote.rec.updated_at, restart);
    }
    const local = buildLocal(seed, root, pub, vault, root ? await uiLocal() : undefined);
    const merged = content ? mergeProfiles(local, content) : local;
    rememberNames(seed.id, merged);
    if (content) {
      const first = seeds[0]?.id;
      const plan = planApply(merged, {
        accounts: pub.accounts.filter((a) => a.origin === 'hd' && (a.seed_id ?? first) === seed.id && a.hd_index !== undefined)
          .map((a) => ({ id: a.id, k: accKey(a.scheme, a.hd_index!), name: a.name, tron: a.addresses.tron, evm: a.addresses.evm, hidden: !!a.removed_at, at: a.changed_at, root: root && a.hd_index === 0 && (a.scheme ?? 'std') === 'std' })),
        seed: { name: seed.name, at: seed.name_at },
        ...(root ? { book: vault.address_book.map((e) => ({ id: e.id, k: bookKey(e.network, e.address), at: e.added_at })), bookDeleted: new Map(Object.entries(vault.profile?.book_deleted ?? {})), ui: await uiLocal() } : {}),
      }, (key) => { const s = parseAccKey(key); if (!s) return null; try { return hdAddressesOf(seed, s.index, s.scheme); } catch { return null; } });
      const a = await applyPlan(seed, plan);
      if (a) { total.created += a.created; total.renamed += a.renamed; total.hidden += a.hidden; total.book += a.book; }
      if (a && (a.created || a.renamed || a.hidden)) await onApplied().catch(() => {});
      if (sameContent(merged, content)) return { state: 'same', version: base, applied: total };
    }
    // a phrase name never renamed carries the time the phrase was added on the device that writes first: a default
    // name typed at a later import elsewhere (no time at all) does not replace it
    if (merged.seed && merged.seed.at === EPOCH && seed.created_at) merged.seed = { ...merged.seed, at: seed.created_at };
    const at = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
    const rec = await sealProfile(k, base + 1, at, merged);
    if (rec.ct.length * 3 / 4 > maxBytes) throw new Error('PROFILE_TOO_LARGE: the profile is larger than the Signer keeps');
    try {
      await call('PUT', `/v1/ext/profiles/${k.pid}`, rec);
      await setSeen(k.pid, base + 1, at);
      return { state: 'written', version: base + 1, applied: total };
    } catch (e) {
      if (e instanceof HttpError && e.code === 'PROFILE_CONFLICT') continue; // another device wrote meanwhile: read again
      throw e;
    }
  }
  throw new Error('PROFILE_CONFLICT: the profile keeps changing on another device, try again');
}

/** Sync every phrase (one at a time). Calls queue: one asked while another runs waits and then runs on fresh state. */
let chain: Promise<unknown> = Promise.resolve();
export function syncAll(): Promise<void> {
  const run = chain.then(syncAllOnce, syncAllOnce);
  chain = run.catch(() => {});
  return run;
}
/** One phrase through the same queue (the discovery page asks it right after an import). */
export function syncSeedQueued(seedId: string): Promise<SeedSyncResult> {
  const run = chain.then(() => syncSeed(seedId), () => syncSeed(seedId));
  chain = run.catch(() => {});
  return run;
}
async function syncAllOnce(): Promise<void> {
  const pub = await getPublic();
  if (pub?.settings.profile_sync === false || server !== 'yes' || !currentSession()) return;
  running = true;
  try {
    const applied = { created: 0, renamed: 0, hidden: 0, book: 0 };
    let error: string | undefined;
    const { vault } = await requireUnlocked();
    for (const s of vault.secrets.seeds ?? []) {
      try {
        const r = await syncSeed(s.id);
        if (r.applied) for (const k of Object.keys(applied) as (keyof typeof applied)[]) applied[k] += r.applied[k];
        if (r.state === 'deleted') break;
      } catch (e) { error = (e as Error).message; if (/^LOCKED/.test(error)) throw e; }
    }
    last = { at: Date.now(), ...(error ? { error } : {}), applied };
  } finally { running = false; }
}

let timer: ReturnType<typeof setTimeout> | undefined;
let notify: () => void = () => {};
export function setProfileNotify(f: () => void): void { notify = f; }
/** After a local change: sync a few seconds later (changes in a row become one write). */
export function scheduleProfileSync(ms = 3000): void {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => { timer = undefined; void syncAll().catch((e) => { if (!/^LOCKED/.test((e as Error).message)) console.warn('[agent-wallet] profile', (e as Error).message); }).finally(notify); }, ms);
}

/** An address book entry was removed here: keep the removal for the merge (bounded). */
export function noteBookRemoved(vault: VaultData, network: string, address: string): void {
  const p = vault.profile ?? { seen: {} };
  const del = { ...(p.book_deleted ?? {}), [bookKey(network, address)]: new Date().toISOString() };
  const keys = Object.keys(del).sort((a, b) => (del[a] < del[b] ? -1 : 1));
  while (keys.length > 500) delete del[keys.shift()!];
  vault.profile = { ...p, book_deleted: del };
}

/** «Delete the profile from the Signer»: every phrase's record is deleted (signed), sync turned off here. */
export async function deleteProfiles(): Promise<{ deleted: number }> {
  if (!currentSession()) throw new Error('NO_SESSION: connect to the Signer first');
  return withVaultLock(async () => {
    const { vault } = await requireUnlocked();
    let deleted = 0;
    for (const s of vault.secrets.seeds ?? []) {
      const k = keysOfSeed(s);
      const r = await fetchRemote(k);
      if (r.kind !== 'ok') continue;
      const at = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
      await call('POST', `/v1/ext/profiles/${k.pid}/delete`, signDelete(k, r.rec.version, at));
      deleted++;
    }
    const p = await getPublic();
    if (p) { p.settings = { ...p.settings, profile_sync: false }; await setPublic(p); }
    deletedElsewhere = false;
    return { deleted };
  });
}

/** Turn sync on / off (on: a sync right away). */
export async function setProfileSync(on: boolean): Promise<void> {
  const p = await getPublic();
  if (!p) throw new Error('NO_WALLET');
  p.settings = { ...p.settings, profile_sync: on, ...(on ? { profile_sync_at: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z') } : {}) };
  await setPublic(p);
  if (on) { deletedElsewhere = false; rollback = []; scheduleProfileSync(100); }
}
