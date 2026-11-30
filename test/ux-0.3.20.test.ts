// 0.3.20: two UX fixes.
// 1a. «Add account» ticks several addresses of a phrase at once: found ones ticked, free ones not (the first free
//     one when nothing was found), names from the phrase's synced profile or the default ones; one discoverAdd = one
//     write and one wallet document (agents bound in it), addresses already in the wallet are never added twice.
// 1b. «Connect a chat app» starts with the instructions (the connector address with «Copy»), not a code field; while
//     they are open the page follows the worker: the consent went to its own window → the page says so and then
//     shows the outcome; a side panel in the sign-in page's browser window takes the consent itself; a code typed
//     again after its sign-in was decided gets «already approved».
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { installFakeChrome } from './helpers/fake-chrome';
import { startMockSigner, type MockState } from './helpers/mock-signer';
import { hdAddresses, seedFromMnemonic } from '../src/lib/wallet/derive';
import { profileKeys, sealProfile } from '../src/lib/profile/crypto';
import { chatMcpUrl } from '../src/lib/oauth';
import { setLangPref } from '../src/i18n';

const ABOUT = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const PW = 'correct horse battery';
const S = seedFromMnemonic(ABOUT);
const A = (i: number, s: 'std' | 'ledger_live' = 'std') => hdAddresses(S, i, s);
const K = profileKeys(S);

const fake = installFakeChrome();
const call = fake.call;
// the UI modules read chrome.* / location only when used; import them after the fake chrome is in place
let D: typeof import('../src/ui/popup/Discover');
let O: typeof import('../src/ui/popup/OAuthConsent');
let MA: typeof import('../src/ui/common/McpAddress');
let UI: typeof import('../src/ui/common/ui');

async function until(f: () => boolean | Promise<boolean>, ms = 8000) {
  const t0 = Date.now();
  while (!(await f())) { if (Date.now() - t0 > ms) throw new Error('timeout'); await new Promise((r) => setTimeout(r, 50)); }
}

beforeAll(async () => {
  (globalThis as any).location ??= { search: '', pathname: '/popup.html' };
  D = await import('../src/ui/popup/Discover');
  O = await import('../src/ui/popup/OAuthConsent');
  MA = await import('../src/ui/common/McpAddress');
  UI = await import('../src/ui/common/ui');
});

describe('1a. which addresses are ticked, with which names', () => {
  const c = (scheme: 'std' | 'ledger_live', index: number, used: boolean, extra: any = {}) => ({ scheme, index, used, ...extra });
  it('found ones ticked at once, free ones not; names: the profile’s, else the default one', async () => {
    await setLangPref('ru');
    const list = [c('std', 0, true, { exists: 'main' }), c('std', 1, false), c('std', 2, true, { profile_name: 'Сбережения' }), c('std', 3, false), c('ledger_live', 1, true)];
    // 0.3.29: without a profile name — a friendly one in the UI language (was «Ledger 2»)
    const ru = D.defaultPicks(list as any, true);
    expect(ru['std/2']).toBe('Сбережения');
    expect(ru['ledger_live/1']).toMatch(/^[А-ЯЁ][а-яё]+ [а-яё]+$/);
    expect(D.defaultPicks(list as any, false)).toEqual(ru);
    await setLangPref('auto');
  });
  it('nothing found: the first free address of the standard path on «Add account»; nothing on the import screen', async () => {
    await setLangPref('en');
    const list = [c('std', 0, false, { exists: 'main' }), c('ledger_live', 1, false), c('std', 1, false), c('std', 2, false, { profile_name: 'Old' })];
    const p = D.defaultPicks(list as any, true);
    expect(Object.keys(p)).toEqual(['std/1']);
    expect(p['std/1']).toMatch(/^[A-Z][a-z]+ [A-Z][a-z]+$/); // 0.3.29: «Purple Seal», was «Account 2»
    // unique: a name the wallet already has is not given again
    expect(D.defaultPicks(list as any, true, [p['std/1']])['std/1']).not.toBe(p['std/1']);
    expect(D.defaultPicks(list as any, false)).toEqual({});
    await setLangPref('auto');
  });
  it('the picks sent: only ticked ones not in the wallet, names trimmed', () => {
    const list = [{ scheme: 'std', index: 0, used: true, exists: 'main' }, { scheme: 'std', index: 1, used: false }, { scheme: 'std', index: 2, used: true }] as any;
    expect(D.picksOf(list, { 'std/0': 'x', 'std/1': '  Savings ', 'std/2': 'Ops' })).toEqual([{ scheme: 'std', index: 1, name: 'Savings' }, { scheme: 'std', index: 2, name: 'Ops' }]);
  });
});

describe('1b. the instructions (render)', () => {
  const st: any = { signer: { connected: true }, e2e: { active: true, oauth: true }, settings: { signer_url: 'https://signer.dontaskagain.xyz' }, accounts: [{ id: 'acc_1', name: 'main' }], agents: [] };
  it('no code field on the first screen: the address, Copy, where to paste it, «More», the folded fallback', async () => {
    await setLangPref('ru');
    const html = renderToStaticMarkup(createElement(O.OAuthConsent, { st, nav: () => {}, reload: () => {}, account: st.accounts[0], path: '/oauth' } as any));
    expect(html).not.toContain('oauth-code');
    expect(html).not.toContain('<input');
    expect(html).toContain('https://signer.dontaskagain.xyz/mcp');
    expect(html).toContain('data-copy="https://signer.dontaskagain.xyz/mcp"');
    expect(html).toContain('Копировать адрес');
    expect(html).toContain('Add custom connector');
    expect(html).toContain('Apps &amp; Connectors');
    expect(html).toContain('https://dontaskagain.xyz/ru/guide/#chat-app');
    expect(html).toContain('окно согласия откроется само');
    expect(html).toContain('Окно не открылось? Введите код со страницы входа');
    await setLangPref('en');
    const en = renderToStaticMarkup(createElement(O.OAuthConsent, { st, nav: () => {}, reload: () => {}, account: st.accounts[0], path: '/oauth' } as any));
    expect(en).toContain('Copy address');
    expect(en).toContain('https://dontaskagain.xyz/guide/#chat-app');
    expect(en).not.toContain('<input');
    await setLangPref('auto');
  });
  it('the human’s own Signer: its address + /mcp', () => {
    expect(chatMcpUrl('https://my-signer.example/')).toBe('https://my-signer.example/mcp');
    expect(renderToStaticMarkup(createElement(MA.McpAddress, { signerUrl: 'https://my-signer.example' }))).toContain('data-copy="https://my-signer.example/mcp"');
  });
  it('the consent’s own window (opened with the code) shows the code form, not the instructions', () => {
    const html = renderToStaticMarkup(createElement(O.OAuthConsent, { st, nav: () => {}, reload: () => {}, account: st.accounts[0], path: '/oauth/ABCD-EFGH' } as any));
    expect(html).toContain('oauth-code');
    expect(html).toContain('value="ABCD-EFGH"');
    expect(html).not.toContain('data-copy=');
  });
  it('«Copy» writes exactly the address', async () => {
    let got = '';
    const nav = (globalThis as any).navigator;
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { clipboard: { writeText: async (v: string) => { got = v; } } } });
    try {
      const url = chatMcpUrl('https://signer.dontaskagain.xyz');
      expect(await UI.copyFrom({ dataset: { copy: url } as any })).toBe(url);
      expect(got).toBe('https://signer.dontaskagain.xyz/mcp');
    } finally { Object.defineProperty(globalThis, 'navigator', { configurable: true, value: nav }); }
  });
  it('the outcome: «Chat connected: <client>», accounts, types; or «Denied»', async () => {
    await setLangPref('ru');
    const ok = renderToStaticMarkup(createElement(O.OutcomeView, { st, r: { decision: 'approve', client: 'ChatGPT', name: 'GPT helper', accounts: ['acc_1'], types: ['transfer'] }, onClose: () => {} }));
    expect(ok).toContain('Чат подключён: ChatGPT');
    expect(ok).toContain('main');
    expect(ok).toContain('GPT helper');
    const no = renderToStaticMarkup(createElement(O.OutcomeView, { st, r: { decision: 'deny', client: 'ChatGPT' }, onClose: () => {} }));
    expect(no).toContain('Отклонено: ChatGPT');
    await setLangPref('auto');
  });
  it('the wizard’s «Chat app» way shows the same address with «Copy»', async () => {
    const W = await import('../src/ui/popup/AgentWizard');
    expect(typeof W.AgentWizard).toBe('function');
    // the wizard's step 2 is behind state; the component it shows is the same McpAddress (checked above)
    const src = (await import('node:fs')).readFileSync(new URL('../src/ui/popup/AgentWizard.tsx', import.meta.url), 'utf8');
    expect(src).toMatch(/<McpAddress signerUrl=\{st\.settings\.signer_url\} \/>/);
  });
});

describe('1b. following the flow (pure step)', () => {
  it('only what happened after the page opened counts', () => {
    expect(O.flowStep(3, { seq: 3, phase: 'window' })).toMatchObject({ act: 'none', seq: 3 });
    expect(O.flowStep(3, { seq: 4, phase: 'window' })).toEqual({ seq: 4, act: 'window' });
    expect(O.flowStep(4, { seq: 5, phase: 'code', code: 'ABCD-EFGH' })).toEqual({ seq: 5, act: 'code', code: 'ABCD-EFGH' });
    const result = { decision: 'approve' as const, client: 'Claude', accounts: ['a'], types: ['transfer'] };
    expect(O.flowStep(5, { seq: 6, phase: 'done', result })).toEqual({ seq: 6, act: 'done', result });
  });
});

describe('against the worker and the mock Signer', () => {
  const st: MockState = { accounts: { [A(4).tron]: { exists: true, balanceSun: 2_000_000, energy: 0, freeNet: 600, usdt: 0n } }, usdcMicro: 0n, coverPrice: '0.48', energyUsed: 0, e2eMode: 'on',
    oauth: { consents: {} }, profiles: { on: true, store: {} } };
  let mock: Awaited<ReturnType<typeof startMockSigner>>;
  let seedId = '';
  let agent = '';
  const consent = (id: string) => ({ view: { id, client: { id: 'https://claude.ai/oauth/client.json', name: 'Claude', kind: 'cimd', verified: false },
    redirect_uri: 'https://claude.ai/api/mcp/auth_callback', redirect_host: 'claude.ai', redirect_loopback: false, scope: 'wallet', expires_at: new Date(Date.now() + 600_000).toISOString() } });
  beforeAll(async () => { mock = await startMockSigner(st); await import('../src/background/index'); });
  afterAll(async () => { await call({ cmd: 'disconnect' }).catch(() => {}); await mock.close(); });

  it('setup: an E2E wallet, connected; the phrase’s profile on the Signer has a hidden account std/2 «Old savings»', async () => {
    const r = await call({ cmd: 'importWallet', mnemonic: ABOUT, password: PW, seed_name: 'Main', account_name: 'main' });
    seedId = r.seed_id;
    const at = '2026-11-20T10:00:00Z';
    st.profiles!.store[K.pid] = await sealProfile(K, 1, at, { v: 1, seed: { name: 'Main', at }, accounts: [
      { k: 'std/0', name: 'main', tron: A(0).tron, evm: A(0).evm, at },
      { k: 'std/2', name: 'Old savings', tron: A(2).tron, evm: A(2).evm, hidden: true, at },
    ] });
    await call({ cmd: 'settings', patch: { signer_url: mock.url } });
    await call({ cmd: 'e2eEnable', on: true });
    await call({ cmd: 'connect' });
    await until(async () => { const s = await call({ cmd: 'status' }); return s.signer.connected && s.e2e?.active && s.profile?.server === 'yes'; });
    agent = (await call({ cmd: 'agentCreate', name: 'helper', accounts: [(await call({ cmd: 'status' })).accounts[0].id], launch: 'remote' })).id;
  });

  it('1a: «Add account» lists the profile’s name for an address not in this wallet', async () => {
    await call({ cmd: 'profileSyncSeed', seed_id: seedId });
    const v0 = await call({ cmd: 'discoverStart', seed_id: seedId, mode: 'add' });
    let v = v0;
    await until(async () => { v = await call({ cmd: 'discoverStatus', id: v0.id }); return v.state !== 'running'; }, 20_000);
    const two = v.candidates.find((c: any) => c.scheme === 'std' && c.index === 2);
    expect(two).toMatchObject({ profile_name: 'Old savings', tron: A(2).tron });
    expect(two.exists).toBeUndefined();
    expect(v.candidates.find((c: any) => c.scheme === 'std' && c.index === 1)?.profile_name).toBeUndefined();
    const picks = D.defaultPicks(v.candidates, true);
    expect(picks['std/4']).toBeDefined(); // used (2 TRX on TRON): ticked
    expect(picks['std/1']).toBeUndefined(); // free: not ticked (something was found)
  }, 30_000);

  it('1a: several at once — one write, one wallet document, the ticked agent gets them in that same document', async () => {
    const before = mock.docs.length;
    const r = await call({ cmd: 'discoverAdd', seed_id: seedId, agent_ids: [agent], picks: [
      { scheme: 'std', index: 1, name: 'Account 2' }, { scheme: 'std', index: 2, name: 'Old savings' }, { scheme: 'std', index: 4, name: 'Account 5' }, { scheme: 'ledger_live', index: 1, name: 'Ledger 2' }] });
    expect(r.added).toHaveLength(4);
    expect(r.skipped).toBe(0);
    expect(r.bind_error).toBeUndefined();
    await until(() => mock.docs.length > before);
    await new Promise((x) => setTimeout(x, 300));
    expect(mock.docs.length).toBe(before + 1);
    const s = await call({ cmd: 'status' });
    const by = Object.fromEntries(s.accounts.map((a: any) => [`${a.scheme ?? 'std'}/${a.hd_index}`, a.name]));
    expect(by).toMatchObject({ 'std/0': 'main', 'std/1': 'Account 2', 'std/2': 'Old savings', 'std/4': 'Account 5', 'ledger_live/1': 'Ledger 2' });
    const ag = s.agents.find((a: any) => a.id === agent);
    for (const id of r.added) expect(ag.accounts).toContain(id);
    expect(mock.docs.at(-1).doc.agents[agent].accounts).toEqual(expect.arrayContaining(r.added));
  });

  it('1a: addresses already in the wallet are skipped, not added twice (a second click, a slot ticked twice)', async () => {
    const n = (await call({ cmd: 'status' })).accounts.length;
    const docs = mock.docs.length;
    const r = await call({ cmd: 'discoverAdd', seed_id: seedId, picks: [{ scheme: 'std', index: 1, name: 'again' }, { scheme: 'std', index: 3, name: 'Account 4' }, { scheme: 'std', index: 3, name: 'twice' }] });
    expect(r.added).toHaveLength(1);
    expect(r.skipped).toBe(2);
    const s = await call({ cmd: 'status' });
    expect(s.accounts.length).toBe(n + 1);
    expect(s.accounts.filter((a: any) => (a.scheme ?? 'std') === 'std' && a.hd_index === 1).map((a: any) => a.name)).toEqual(['Account 2']);
    expect(s.accounts.find((a: any) => a.hd_index === 3 && (a.scheme ?? 'std') === 'std').name).toBe('Account 4');
    await until(() => mock.docs.length > docs);
    const again = await call({ cmd: 'discoverAdd', seed_id: seedId, picks: [{ scheme: 'std', index: 3, name: 'x' }] });
    expect(again).toMatchObject({ added: [], skipped: 1 });
  });

  it('1b: the consent comes from outside → its own window; the waiting page sees «window», then the outcome', async () => {
    const page = await call({ cmd: 'oauthFlow', wait: 'pageA1', window_id: 7, panel: false });
    const seen = page.seq;
    st.oauth!.consents['ABCD-EFGH'] = consent('oc_flow001');
    const w0 = fake.windows.length;
    expect(await fake.external({ type: 'daa.oauth.consent', user_code: 'abcd-efgh' }, { origin: new URL(mock.url).origin, tab: { windowId: 9 } })).toEqual({ ok: true });
    await until(async () => (await call({ cmd: 'oauthFlow', wait: 'pageA1', window_id: 7 })).phase === 'window');
    expect(fake.windows.length).toBe(w0 + 1);
    expect(fake.created.at(-1).url).toContain('popup.html?w=oauth#/oauth/ABCD-EFGH');
    const v1 = await call({ cmd: 'oauthFlow', wait: 'pageA1' });
    expect(O.flowStep(seen, v1).act).toBe('window');
    // the window reads the consent by the code and the human allows it there
    const c = await call({ cmd: 'oauthConsentGet', user_code: 'ABCD-EFGH' });
    const acc = (await call({ cmd: 'status' })).accounts[0].id;
    await call({ cmd: 'oauthConsentDecide', consent_id: c.id, decision: 'approve', accounts: [acc], allowed_types: ['transfer', 'swap'], name: 'Claude' });
    const v2 = await call({ cmd: 'oauthFlow', wait: 'pageA1' });
    const step = O.flowStep(v1.seq, v2);
    expect(step.act).toBe('done');
    expect(step.result).toMatchObject({ decision: 'approve', client: 'Claude', name: 'Claude', accounts: [acc], types: ['transfer', 'swap'] });
    await call({ cmd: 'oauthUnwait', wait: 'pageA1' });
  });

  it('1b: a code typed after its sign-in was approved → «already approved», nothing asked again', async () => {
    await expect(call({ cmd: 'oauthConsentGet', user_code: 'abcd efgh' })).rejects.toThrow(/^CONSENT_DONE_APPROVED/);
    await setLangPref('ru');
    expect(UI.humanError('CONSENT_DONE_APPROVED')).toBe('Этот вход уже подтверждён: чат-приложение подключено. Вернитесь в чат.');
    await setLangPref('auto');
    // decided elsewhere (the Signer says CONSENT_DONE): denied → «already denied»
    st.oauth!.consents['QQQQ-1111'] = { ...consent('oc_other01'), status: 'denied' };
    await expect(call({ cmd: 'oauthConsentGet', user_code: 'QQQQ-1111' })).rejects.toThrow(/^CONSENT_DONE_DENIED/);
    st.oauth!.consents['QQQQ-2222'] = { ...consent('oc_other02'), status: 'delivered' };
    await expect(call({ cmd: 'oauthConsentGet', user_code: 'QQQQ-2222' })).rejects.toThrow(/^CONSENT_DONE_APPROVED/);
  });

  it('1b: a side panel with the instructions in the sign-in page’s browser window takes the consent itself — no window', async () => {
    await call({ cmd: 'oauthFlow', wait: 'panelB1', window_id: 9, panel: true });
    st.oauth!.consents['WXYZ-2345'] = consent('oc_flow002');
    const w0 = fake.windows.length;
    // the panel keeps asking; when it sees «code» it claims it
    let claimed = false;
    const loop = (async () => {
      for (let i = 0; i < 40 && !claimed; i++) {
        const v = await call({ cmd: 'oauthFlow', wait: 'panelB1', window_id: 9, panel: true });
        if (v.phase === 'code' && v.code === 'WXYZ-2345') claimed = await call({ cmd: 'oauthClaim', seq: v.seq });
        await new Promise((r) => setTimeout(r, 100));
      }
    })();
    await fake.external({ type: 'daa.oauth.consent', user_code: 'WXYZ-2345' }, { origin: new URL(mock.url).origin, tab: { windowId: 9 } });
    await loop;
    await new Promise((r) => setTimeout(r, 200));
    expect(claimed).toBe(true);
    expect(fake.windows.length).toBe(w0);
    await call({ cmd: 'oauthUnwait', wait: 'panelB1' });
    // a panel that does not take it in time (closed meanwhile): the consent still gets its window
    await call({ cmd: 'oauthFlow', wait: 'panelB2', window_id: 9, panel: true });
    st.oauth!.consents['WXYZ-3456'] = consent('oc_flow003');
    await new Promise((r) => setTimeout(r, 3_100)); // the window debounce of the worker
    await fake.external({ type: 'daa.oauth.consent', user_code: 'WXYZ-3456' }, { origin: new URL(mock.url).origin, tab: { windowId: 9 } });
    await until(() => fake.windows.length === w0 + 1, 5000);
  }, 20_000);
});
