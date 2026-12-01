// 0.3.15: a newcomer is never sent into the «Connect agent» wizard without a Signer. Three states of a wallet:
// no Signer at all, a public Signer before the first sign-in (no invitation used yet), signed in and registered.
// Without a connection the wizard, the Agents tab and the main screen say why and what to do (the invitation steps,
// a way to Settings); the pause button is off while there are no agents; the token way is offered only where the
// Signer announces it, the chat-app way is always listed; the Signer's refusals of an agent command are explained.
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AgentWizard, wizardWays } from '../src/ui/popup/AgentWizard';
import { AgentsTab } from '../src/ui/popup/Agents';
import { SignerNeeded } from '../src/ui/popup/SignerNeeded';
import { installFakeChrome } from './helpers/fake-chrome';
import { accessUrl, guideUrl } from '../src/lib/guide';
import { setLangPref, t } from '../src/i18n';

const nav = () => {};
function status(o: { connected?: boolean; signed_in?: boolean; invite_required?: boolean; mode?: 'public' | 'own'; agents?: number; e2e?: Record<string, unknown> }) {
  const agents = Array.from({ length: o.agents ?? 0 }, (_, i) => ({ id: `ag_${i}`, name: `bot-${i}`, accounts: ['acc_main'], allowed_types: ['transfer'], created_at: '2026-11-26T08:00:00Z', new_types: [], mcp_name: `dontaskagain-bot-${i}` }));
  return {
    initialized: true, unlocked: true, has_mnemonic: true, seeds: [], pending: 0, book: [], doc_version: 1, extension_id: 'lfjhjcdnafhiageojbcodejdhlohelea', version: '0.3.15',
    accounts: [{ id: 'acc_main', name: 'main', origin: 'hd', hd_index: 0, seed_id: 's', addresses: { tron: 'T', evm: '0x' }, root: true }],
    settings: { signer_url: o.mode === 'own' ? 'http://127.0.0.1:9985' : 'https://signer.dontaskagain.xyz', signer_mode: o.mode ?? 'public', autolock_min: 30, agents_paused: false, open_in_side_panel: false, debug_direct_node: false },
    signer: { connected: !!o.connected, signed_in: !!o.signed_in, invite_required: !!o.invite_required, server_networks_diff: [], ...(o.connected ? { wallet_id: 'wal_x' } : {}) },
    agents, e2e: o.e2e,
  } as any;
}
const html = (el: any) => renderToStaticMarkup(el);

beforeAll(async () => { await setLangPref('ru'); });

describe('a newcomer without a Signer', () => {
  const st = status({});
  it('the wizard shows «first connect the wallet to the Signer» with a «Connect» button (0.3.30: no invitation), not the name form', () => {
    const h = html(createElement(AgentWizard, { st, nav, reload: () => {} } as any));
    expect(h).toContain(t('need.title'));
    expect(h).toContain(t('need.publicOpen'));
    expect(h).toContain(`>${t('home.connect')}</button>`);
    expect(h).not.toContain(t('need.step1'));
    expect(h).not.toContain(accessUrl('ru'));
    expect(h).toContain(guideUrl('connect-signer', 'ru'));
    expect(h).not.toContain(t('wiz.nameTitle'));
    expect(wizardWays(st).ready).toBe(false);
  });
  it('the Agents tab: no «Connect agent» button, the same explanation; the pause is off while there are no agents', () => {
    const h = html(createElement(AgentsTab, { st, nav, reload: () => {} } as any));
    expect(h).toContain(t('need.title'));
    expect(h).not.toContain(`</svg> ${t('title.agentNew')}`);
    expect(h).toContain(t('agents.pauseNone'));
    expect(h).toMatch(/<button class="btn sm danger" disabled=""/);
  });
  it('an own Signer chosen: the hint points at its address instead of the invitation', () => {
    const h = html(createElement(SignerNeeded, { st: status({ mode: 'own' }), nav }));
    expect(h).toContain(t('need.own'));
    expect(h).not.toContain(t('need.step1'));
  });
});

describe('a public Signer that answered INVITE_REQUIRED (invite mode for a while)', () => {
  it('still no wizard: the steps of the invitation, no «Connect» without the code', () => {
    const st = status({ invite_required: true });
    const h = html(createElement(AgentWizard, { st, nav, reload: () => {} } as any));
    expect(h).toContain(t('need.step3'));
    expect(h).toContain(accessUrl('ru'));
    expect(h).not.toContain(`>${t('home.connect')}</button>`);
    expect(h).not.toContain(t('wiz.nameTitle'));
  });
  it('signed in but the connection dropped: says so, no invitation steps', () => {
    const h = html(createElement(SignerNeeded, { st: status({ signed_in: true }), nav }));
    expect(h).toContain(t('need.signedNoWs'));
    expect(h).not.toContain(t('need.step1'));
  });
});

describe('signed in and registered', () => {
  const st = status({ connected: true, agents: 1, e2e: { active: true, server_mode: 'required', oauth: true, remote_mcp: false } });
  it('the wizard starts with the name; the Agents tab has the buttons and an active pause', () => {
    expect(html(createElement(AgentWizard, { st, nav, reload: () => {} } as any))).toContain(t('wiz.nameTitle'));
    const h = html(createElement(AgentsTab, { st, nav, reload: () => {} } as any));
    expect(h).toContain(t('title.agentNew'));
    expect(h).toContain(t('oauth.connect'));
    expect(h).not.toContain(t('need.title'));
    expect(h).not.toMatch(/<button class="btn sm danger" disabled=""/);
  });
  it('ways: npx and the chat app; the token way only when the Signer announces remote_mcp', () => {
    expect(wizardWays(st)).toEqual({ ready: true, npx: true, remote: false, chat: true });
    expect(wizardWays(status({ connected: true, e2e: { active: true, oauth: false, remote_mcp: true } }))).toEqual({ ready: true, npx: true, remote: true, chat: false });
  });
});

describe("the Signer's refusals of an agent command", () => {
  it('UNKNOWN_ACCOUNT, REMOTE_MCP_DISABLED, no connection — in words with an action', async () => {
    installFakeChrome();
    const { agentErr } = await import('../src/background/signer');
    expect(agentErr(Object.assign(new Error('account acc_x is not in the wallet document'), { code: 'UNKNOWN_ACCOUNT' })).message).toBe(`UNKNOWN_ACCOUNT: ${t('bg.unknownAccount')}`);
    expect(agentErr(Object.assign(new Error('the remote MCP is off on this Signer'), { code: 'REMOTE_MCP_DISABLED' })).message).toBe(`REMOTE_MCP_DISABLED: ${t('bg.remoteMcpOff')}`);
    expect(agentErr(new Error('Signer is not connected')).message).toBe(`NOT_CONNECTED: ${t('bg.notConnected')}`);
    expect(agentErr(Object.assign(new Error('limit'), { code: 'AGENTS_LIMIT' })).message).toBe('AGENTS_LIMIT: limit');
  });
});

describe('guide links', () => {
  it('the same anchors in both languages', () => {
    expect(guideUrl('fingerprint', 'en')).toBe('https://dontaskagain.xyz/guide/#fingerprint');
    expect(guideUrl('fingerprint', 'ru')).toBe('https://dontaskagain.xyz/ru/guide/#fingerprint');
    expect(accessUrl('en')).toBe('https://dontaskagain.xyz/#access');
  });
});

describe('0.3.30: Settings → Signer on the public Signer (open registration)', () => {
  beforeAll(() => { (globalThis as any).location ??= { pathname: '/popup.html', search: '', hash: '' }; });
  it('a new wallet: no invite field, «I have an invitation» instead, the «connects right away» note', async () => {
    installFakeChrome();
    const { Settings } = await import('../src/ui/popup/Settings');
    const h = html(createElement(Settings, { st: status({}), nav, reload: () => {}, account: status({}).accounts[0] } as any));
    expect(h).not.toContain(t('settings.inviteCode'));
    expect(h).toContain(t('settings.haveInvite'));
    expect(h).toContain(t('settings.publicFirst'));
    expect(h).not.toContain('invitation'); // en word never leaks into the ru page
  });
  it('the Signer answered INVITE_REQUIRED: the invite field is back (and the «right away» note is not)', async () => {
    installFakeChrome();
    const { Settings } = await import('../src/ui/popup/Settings');
    const st = status({ invite_required: true });
    const h = html(createElement(Settings, { st, nav, reload: () => {}, account: st.accounts[0] } as any));
    expect(h).toContain(t('settings.inviteCode'));
    expect(h).not.toContain(t('settings.haveInvite'));
    expect(h).not.toContain(t('settings.publicFirst'));
  });
  it('proof of work in progress: the share is shown and «Connect» waits', () => {
    const st = status({});
    st.signer.registering = { bits: 20, tried: 524288, expected: 1048576, started_at: 0 };
    const h = html(createElement(SignerNeeded, { st, nav }));
    expect(h).toContain(t('settings.registering', { pct: 50 }));
    expect(h).toContain(`disabled="">${t('home.connecting')}</button>`);
  });
});
