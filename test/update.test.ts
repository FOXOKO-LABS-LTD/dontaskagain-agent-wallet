// 0.3.30: the extension's own updates. Chrome applies a downloaded update only while the extension is idle (ours rarely
// is), so the worker reloads itself at a safe moment: no extension page open while unlocked, no step that lives only in
// chrome.storage.session (a reload clears it). Banners: «Version X is available» + «Update now», «updated to X» once,
// the reason of the lock on the unlock screen.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { manualBlockers, reloadBlockers, type ReloadInput } from '../src/lib/update';
import { installFakeChrome } from './helpers/fake-chrome';
import { t } from '../src/i18n';

const NOW = 1_800_000_000_000;
const base = (o: Partial<ReloadInput> = {}): ReloadInput => ({ now: NOW, unlocked: true, pages: 0, session: {}, ...o });

describe('is it safe to reload now', () => {
  it('nothing open, nothing in flight → reload', () => {
    expect(reloadBlockers(base())).toEqual([]);
  });
  it('an extension page open (popup, panel, sign window) while unlocked → wait; locked → open pages do not matter', () => {
    expect(reloadBlockers(base({ pages: 1 }))).toEqual(['pages']);
    expect(reloadBlockers(base({ pages: 2, unlocked: false }))).toEqual([]);
  });
  it('steps that live only in the session wait — also when locked (a mint waiting for the unlock would be lost)', () => {
    expect(reloadBlockers(base({ unlocked: false, session: { pendingMints: { b1: {} } } }))).toEqual(['mint']);
    expect(reloadBlockers(base({ session: { pendingPays: [{}] } }))).toEqual(['pay']);
    expect(reloadBlockers(base({ session: { approvals: { a: { created_at: NOW - 60_000, expires_at: NOW + 60_000 } } } }))).toEqual(['pay']);
    expect(reloadBlockers(base({ session: { approvals: { a: { created_at: NOW - 60_000, expires_at: NOW - 1 } } } }))).toEqual([]);
    expect(reloadBlockers(base({ session: { approvals: { a: { created_at: NOW - 2 * 3_600_000 } } } }))).toEqual([]);
    expect(reloadBlockers(base({ session: { signedOnce: { r: { at: NOW - 1000, until: NOW + 30_000 } } } }))).toEqual(['signed']);
    expect(reloadBlockers(base({ session: { signedOnce: { r: { at: NOW - 1000, until: NOW + 30_000, acked: true } } } }))).toEqual([]);
    expect(reloadBlockers(base({ session: { e2eBuf: { reqs: {} } } }))).toEqual(['e2e_buffer']);
    expect(reloadBlockers(base({ session: { e2eInbox: [] } }))).toEqual([]);
  });
  it('«Update now» by hand: the asking page itself does not block, the steps in flight do', () => {
    expect(manualBlockers(base({ pages: 1 }))).toEqual([]);
    expect(manualBlockers(base({ pages: 1, session: { pendingMints: { b: {} } } }))).toEqual(['mint']);
  });
});

describe('the update in the worker', () => {
  const fake = installFakeChrome();
  const call = fake.call;
  let reloads = 0;
  let pages = 0;
  const alarms = new Set<string>();
  let version = '0.3.29';
  let onUpd: ((d: { version: string }) => void) | undefined;
  let onInst: ((d: { reason: string; previousVersion?: string }) => void) | undefined;
  beforeAll(async () => {
    const c = fake.chrome;
    c.runtime.getManifest = () => ({ version });
    c.runtime.getContexts = async () => Array.from({ length: pages }, () => ({ contextType: 'POPUP' }));
    c.runtime.onUpdateAvailable = { addListener: (f: any) => { onUpd = f; } };
    c.runtime.onInstalled = { addListener: (f: any) => { onInst = f; } };
    c.alarms.create = async (n: string) => { alarms.add(n); };
    c.alarms.get = async (n: string) => (alarms.has(n) ? { name: n } : undefined);
    c.alarms.clear = async (n: string) => alarms.delete(n);
    await import('../src/background/index');
    const { updateHooks } = await import('../src/background/update');
    updateHooks.reload = () => { reloads++; };
    await call({ cmd: 'createWallet', mnemonic: 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about', password: 'correct horse battery' });
  });
  const until = async (f: () => boolean | Promise<boolean>) => { for (let i = 0; i < 200 && !(await f()); i++) await new Promise((r) => setTimeout(r, 10)); };

  it('downloaded while the popup is open and the wallet unlocked: waits (banner «Version X is available»), checks again by an alarm', async () => {
    pages = 1;
    onUpd!({ version: '0.3.30' });
    await until(async () => !!(await call({ cmd: 'status' })).update?.ready);
    const st = await call({ cmd: 'status' });
    expect(st.update.ready).toBe('0.3.30');
    expect(reloads).toBe(0);
    expect(alarms.has('update-retry')).toBe(true);
    expect(alarms.has('update-check')).toBe(true);
    const h = renderToStaticMarkup(createElement((await import('../src/ui/popup/UpdateBanner')).UpdateBanner, { st }));
    expect(h).toContain(t('upd.ready', { v: '0.3.30' }));
    expect(h).toContain(t('upd.now'));
  });
  it('the popup closes → the next alarm reloads; the wallet was unlocked: the lock gets its reason', async () => {
    pages = 0;
    const { onUpdateAlarm } = await import('../src/background/update');
    await onUpdateAlarm('update-retry');
    expect(reloads).toBe(1);
    // Chrome restarts the extension with the new version
    version = '0.3.30';
    onInst!({ reason: 'update', previousVersion: '0.3.29' });
    await until(async () => !!(await call({ cmd: 'status' })).update?.updated);
    await call({ cmd: 'lock' });
    const st = await call({ cmd: 'status' });
    expect(st.update).toMatchObject({ updated: { from: '0.3.29', to: '0.3.30' }, locked_by_update: '0.3.30' });
    expect(st.update.ready).toBeUndefined();
    const { LockedByUpdate, UpdateBanner } = await import('../src/ui/popup/UpdateBanner');
    expect(renderToStaticMarkup(createElement(LockedByUpdate, { st }))).toContain(t('upd.locked', { v: '0.3.30' }));
    const h = renderToStaticMarkup(createElement(UpdateBanner, { st }));
    expect(h).toContain(t('upd.done', { v: '0.3.30' }));
    expect(h).toContain('https://dontaskagain.xyz/ru/guide/');
  });
  it('the unlock clears the reason; «Got it» hides the note for good', async () => {
    await call({ cmd: 'unlock', password: 'correct horse battery' });
    expect((await call({ cmd: 'status' })).update.locked_by_update).toBeUndefined();
    await call({ cmd: 'updateDismiss' });
    expect((await call({ cmd: 'status' })).update).toEqual({});
  });
  it('«Update now» with a step in flight: the page is told, nothing reloads; «Update anyway» reloads', async () => {
    version = '0.3.30';
    onUpd!({ version: '0.3.31' });
    await until(async () => (await call({ cmd: 'status' })).update?.ready === '0.3.31');
    await (fake.chrome.storage.session as any).set({ pendingMints: { b1: { at: 1 } } });
    const { dropStorageCache } = await import('../src/background/store');
    dropStorageCache();
    const n = reloads;
    expect(await call({ cmd: 'updateNow' })).toEqual({ blockers: ['mint'] });
    expect(reloads).toBe(n);
    await call({ cmd: 'updateNow', force: true });
    expect(reloads).toBe(n + 1);
  });
  it('the same version again after a reload that did not bring it: no reload loop', async () => {
    const { tryApplyUpdate } = await import('../src/background/update');
    await (fake.chrome.storage.session as any).set({ pendingMints: undefined });
    const { dropStorageCache } = await import('../src/background/store');
    dropStorageCache();
    const n = reloads;
    await tryApplyUpdate(); // update_tried of 0.3.31 is fresh
    expect(reloads).toBe(n);
  });
  it('a locked wallet reloads at once, even with the popup open', async () => {
    await call({ cmd: 'lock' });
    await fake.chrome.storage.local.remove(['update_tried']);
    pages = 1;
    const n = reloads;
    onUpd!({ version: '0.3.32' });
    await until(() => reloads > n);
    expect(reloads).toBe(n + 1);
  });
});
