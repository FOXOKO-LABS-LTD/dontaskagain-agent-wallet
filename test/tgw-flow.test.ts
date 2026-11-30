// The Telegram wallet bot against a mock Signer (E2E, nothing broadcast): binding by the wallet's signature with the
// check code computed by the wallet, links checked by the wallet key; «Reject» in Telegram applied to a pending
// request (a status signed by the wallet, via telegram), ignored for a signed one; the race at «Sign» (lost → never
// signed); the outcomes the wallet reports; a rejection for an envelope that comes later; the pause from Telegram; an
// older Signer without tgw.*.
import { installFakeChrome } from './helpers/fake-chrome';
import { startMockSigner, type MockState } from './helpers/mock-signer';
import { hdAddresses, seedFromMnemonic } from '../src/lib/wallet/derive';
import { b64u, decrypt, generateKeys, nowAt, pairProof, parseBundle, seal, verifyEnvelope, type KeyPair } from '../src/lib/e2e/crypto';
import { randomBytes } from '../src/lib/bytes';
import { checkCode, linkSignText, signLink } from '../src/lib/tgw';
import { ed25519 } from '@noble/curves/ed25519.js';

const ABOUT = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const seed = seedFromMnemonic(ABOUT);
const A0 = hdAddresses(seed, 0), A1 = hdAddresses(seed, 1);
const BOOK = hdAddresses(seed, 5).tron;
const PW = 'correct horse battery';
const BOT = 'daa_wallet_bot';

/** what the mock Signer's bot decides: envelope id → the answer of tgw.decide */
const decided: Record<string, any> = {};
let unknownTypes = false;
/** 0.3.19 test: the Signer has no wallet key yet (tgw.status says enabled:false) */
let statusOff = false;
const st: MockState = {
  accounts: {
    [A0.tron]: { exists: true, balanceSun: 10_000_000, energy: 0, freeNet: 600, usdt: 0n },
    [A1.tron]: { exists: true, balanceSun: 50_000_000, energy: 500_000, freeNet: 5_000, usdt: 50_000_000n },
    [BOOK]: { exists: true, balanceSun: 1, energy: 0, freeNet: 600, usdt: 1n },
  },
  usdcMicro: 12_500_000n, coverPrice: '0.48', energyUsed: 64_285, e2eMode: 'on',
  tgw: {
    hello: { enabled: true, bot: BOT, links: [], rejected: [] },
    handle: (m) => {
      if (unknownTypes) return 'UNKNOWN';
      switch (m.type) {
        case 'tgw.decide': {
          if (decided[m.envelope_id] === 'DISABLED') throw Object.assign(new Error('bot off'), { code: 'TGW_DISABLED' });
          const d = decided[m.envelope_id];
          if (d) return d;
          decided[m.envelope_id] = { won: false, outcome: m.outcome, via: m.outcome === 'other' ? 'wallet' : 'wallet' };
          return { won: true, outcome: m.outcome, via: 'wallet' };
        }
        case 'tgw.link': return { link_id: 'tgk_test', code: 'C0DE', url: `https://t.me/${BOT}?start=C0DE`, bot: BOT, expires_at: new Date(Date.now() + 600_000).toISOString() };
        case 'tgw.status': return { enabled: !statusOff, bot: BOT, links: links, pending: [], paused: false, rejected: [] };
        case 'tgw.confirm': return { link: confirmLink(m) };
        case 'tgw.unlink': { const n = m.link_id ? links.filter((l) => l.link_id === m.link_id).length : links.length; links = m.link_id ? links.filter((l) => l.link_id !== m.link_id) : []; return { unlinked: n }; }
        case 'tgw.applied': return { applied: m.items?.length ?? 0 };
        default: return {};
      }
    },
  },
};
let links: any[] = [];
let walletSigPub: Uint8Array;
let host = '';
/** the Signer side of tgw.confirm: it builds the text from its own data and checks the wallet's signature */
function confirmLink(m: any) {
  const text = linkSignText({ wallet_id: 'wal_test', service: host, bot: BOT, link_id: m.link_id, tg_user_id: 123456789, chat_id: 123456789, at: m.at });
  const ok = ed25519.verify(Buffer.from(m.sig, 'base64url'), new TextEncoder().encode(text), walletSigPub);
  if (!ok) throw Object.assign(new Error('bad signature'), { code: 'BAD_SIGNATURE' });
  const link = { link_id: m.link_id, tg_user_id: 123456789, chat_id: 123456789, username: 'human_tg', lang: 'ru', created_at: nowAt(), text, sig: m.sig };
  links = [...links.filter((l) => l.link_id !== m.link_id), link];
  return link;
}

const fake = installFakeChrome();
let mock: Awaited<ReturnType<typeof startMockSigner>>;
const call = fake.call;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(f: () => T | undefined | null | false | Promise<T | undefined | null | false>, ms = 8000): Promise<T> {
  const t0 = Date.now();
  for (;;) { const v = await f(); if (v) return v; if (Date.now() - t0 > ms) throw new Error('until: timeout'); await wait(20); }
}
const got = (type: string, pred: (m: any) => boolean = () => true) => (st.tgw!.got ?? []).filter((m) => m.type === type && pred(m));

class Agent {
  keys: KeyPair = generateKeys();
  seq = 0;
  constructor(public id: string, public wallet: string) {}
  get w() { return parseBundle(this.wallet); }
  async env(payload: any, opts: { id?: string } = {}) {
    return seal({ id: opts.id, wallet_id: 'wal_test', from: this.id, to: 'wallet', payload, senderSigPriv: this.keys.sig_priv, recipientKex: this.w.kex });
  }
  push(env: any) { mock.push({ type: 'e2e.envelope', id: `x${++this.seq}`, seq: 1000 + this.seq, envelope: env }); return 1000 + this.seq; }
  request(extra: any = {}) {
    const now = Date.now();
    return { t: 'request', request_id: `awr_${b64u(randomBytes(12))}`, client_request_id: `crid-${b64u(randomBytes(6))}`, created_at: nowAt(new Date(now)), expires_at: nowAt(new Date(now + 3_600_000)),
      type: 'transfer', network: 'tron', asset: 'USDT', to: BOOK, amount: '1', reason: 'test', account: 'ops', ...extra };
  }
  async inbox(): Promise<any[]> {
    const out = [];
    for (const e of mock.e2eSent.filter((x) => x.to === this.id)) { expect(verifyEnvelope(e, this.w.sig)).toBe(true); out.push(await decrypt(e, this.keys.kex_priv)); }
    return out;
  }
  status(rid: string, status: string) { return until(async () => (await this.inbox()).find((x) => x.t === 'status' && x.request?.request_id === rid && x.request.status === status)); }
}
const envOf = (cmd: string, k: string) => new RegExp(`${k}=([^ ']+)`).exec(cmd)?.[1] ?? '';

let agent!: Agent;
async function pending(extra: any = {}) {
  const q = agent.request(extra);
  const env = await agent.env(q);
  agent.push(env);
  await until(async () => (await call({ cmd: 'requests' })).find((r: any) => r.request_id === q.request_id));
  return { q, env };
}

beforeAll(async () => {
  mock = await startMockSigner(st);
  host = new URL(mock.url).host;
  await import('../src/background/index');
  await call({ cmd: 'createWallet', mnemonic: ABOUT, password: PW });
  await call({ cmd: 'addAccount', name: 'ops' });
  await call({ cmd: 'settings', patch: { signer_url: mock.url, x402_gateway_url: `${mock.url}/gw/x402/v1`, e2e_tron_node: mock.url, e2e_reads: 'direct' } });
  await call({ cmd: 'e2eEnable', on: true });
  const sync = mock.next((m) => m.type === 'wallet.sync' && m.doc?.mode === 'e2e');
  await call({ cmd: 'connect' });
  const doc = await sync;
  walletSigPub = parseBundle(doc.doc.e2e.wallet_key).sig;
  const r = await call({ cmd: 'agentCreate', name: 'claude-bot', accounts: [(await call({ cmd: 'status' })).accounts[1].id], launch: 'npx' });
  agent = new Agent(r.id, envOf(r.claude, 'DAA_WALLET'));
  const code = envOf(r.claude, 'DAA_PAIR');
  const sig = b64u(agent.keys.sig), kex = b64u(agent.keys.kex), fp = doc.doc.e2e.fp;
  agent.push(await agent.env({ t: 'pair', agent_id: agent.id, keys: { sig, kex }, wallet_fp: fp, proof: pairProof(code, { wallet_id: 'wal_test', agent_id: agent.id, sig, kex, wallet_fp: fp }), client: { name: 'test', version: '0' } }));
  await until(async () => (await agent.inbox()).find((x) => x.t === 'paired'));
});
afterAll(async () => { await call({ cmd: 'disconnect' }).catch(() => {}); await mock.close(); });

describe('Telegram wallet bot', () => {
  it('the screen: bot on, wallet mark, the agent as the bot names it', async () => {
    const s = await call({ cmd: 'status' });
    expect(s.wallet_tg).toEqual({ enabled: true });
    const v = await call({ cmd: 'tgwStatus', fresh: true });
    expect(v).toMatchObject({ enabled: true, bot: BOT, wallet_tag: '·TEST', links: [], pending: [] });
    expect(v.agents).toEqual([{ server: expect.stringMatching(/^agent-[a-z0-9x]{4}$/), local: 'claude-bot', cloud: false }]);
  });

  it('connect: link + QR; a pending connection with the wrong check code cannot be confirmed', async () => {
    const l = await call({ cmd: 'tgwLink' });
    expect(l.url).toBe(`https://t.me/${BOT}?start=C0DE`);
    mock.push({ type: 'tgw.pending', id: 'p1', link_id: 'tgk_test', tg_user_id: 123456789, chat_id: 123456789, username: 'human_tg', check: 'AAAA-AAAA', expires_at: new Date(Date.now() + 600_000).toISOString() });
    const v = await until(async () => { const x = await call({ cmd: 'tgwStatus' }); return x.pending.length ? x : null; });
    expect(v.pending[0]).toMatchObject({ check: 'TGLP-DR6J', server_check: 'AAAA-AAAA', check_ok: false, username: 'human_tg' });
    await expect(call({ cmd: 'tgwConfirm', link_id: 'tgk_test' })).rejects.toThrow(/TG_CHECK_MISMATCH/);
    expect(got('tgw.confirm')).toHaveLength(0);
  });

  it('the right code: the wallet signs the exact text; the link is listed as valid; a tampered one is red', async () => {
    mock.push({ type: 'tgw.pending', id: 'p2', link_id: 'tgk_test', tg_user_id: 123456789, chat_id: 123456789, username: 'human_tg', check: checkCode('tgk_test', 123456789, 123456789), expires_at: new Date(Date.now() + 600_000).toISOString() });
    await until(async () => (await call({ cmd: 'tgwStatus' })).pending[0]?.check_ok);
    const v = await call({ cmd: 'tgwConfirm', link_id: 'tgk_test' });
    const m = got('tgw.confirm')[0];
    expect(m.at).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
    expect(Math.abs(Date.parse(m.at) - Date.now())).toBeLessThan(60_000);
    expect(v.links).toEqual([expect.objectContaining({ link_id: 'tgk_test', username: 'human_tg', valid: true })]);
    expect(v.pending).toEqual([]);
    // the server swaps the chat of a link (the text and signature stay): red, the wallet offers to unlink
    links = [...links, { ...links[0], link_id: 'tgk_forged', chat_id: 555 }, { ...links[0], link_id: 'tgk_other', text: links[0].text.replace('wal_test', 'wal_evil'), sig: signLink(links[0].text.replace('wal_test', 'wal_evil'), new Uint8Array(32).fill(7)) }];
    const v2 = await call({ cmd: 'tgwStatus', fresh: true });
    expect(v2.links.map((x: any) => [x.link_id, x.valid, x.why ?? null])).toEqual([['tgk_test', true, null], ['tgk_forged', false, 'account'], ['tgk_other', false, 'wallet']]);
    await call({ cmd: 'tgwUnlink', link_id: 'tgk_forged' });
    await call({ cmd: 'tgwUnlink', link_id: 'tgk_other' });
    expect((await call({ cmd: 'tgwStatus' })).links.map((x: any) => x.link_id)).toEqual(['tgk_test']);
  });

  it('«Reject» in Telegram on a pending request: signed status rejected via telegram, out of the queue, applied', async () => {
    const { q, env } = await pending();
    const applied = mock.next((m) => m.type === 'tgw.applied');
    mock.push({ type: 'tgw.rejected', id: 'r1', envelope_id: env.id, at: nowAt() });
    expect((await applied).items).toEqual([{ envelope_id: env.id }]);
    const s = await agent.status(q.request_id, 'rejected');
    expect(s.request.decision).toMatchObject({ by: 'human', via: 'telegram' });
    expect(s.request.error.code).toBe('REJECTED_BY_HUMAN');
    expect((await call({ cmd: 'requests' })).find((r: any) => r.request_id === q.request_id)).toBeUndefined();
    const h = (await call({ cmd: 'history' })).find((r: any) => r.request_id === q.request_id);
    expect(h).toMatchObject({ status: 'rejected', by: 'telegram' });
    const op = await call({ cmd: 'op', request_id: q.request_id });
    expect(op).toMatchObject({ status_label: 'отклонено в Telegram', via_telegram: true, short_id: `#${env.id.slice(4, 10)}` });
    // the wallet did not report its own decision for it (the rejection came from Telegram)
    expect(got('tgw.decide', (m) => m.envelope_id === env.id)).toHaveLength(0);
  });

  it('sign: the wallet takes the request first (tgw.decide signed before the send job); a later Telegram mark → actual signed', async () => {
    const { q, env } = await pending({ amount: '2' });
    const v = await call({ cmd: 'prepare', request_id: q.request_id });
    expect(v.blocked ?? null).toBeNull();
    expect(v.short_id).toBe(`#${env.id.slice(4, 10)}`);
    const jobP = mock.next((m) => m.type === 'e2e.job');
    const r = await call({ cmd: 'sign', request_id: q.request_id, addressChecked: true });
    expect(r.status).toBe('signed');
    await jobP;
    const idx = mock.received.findIndex((m) => m.type === 'tgw.decide' && m.envelope_id === env.id);
    expect(mock.received[idx]).toMatchObject({ outcome: 'signed' });
    expect(idx).toBeLessThan(mock.received.findIndex((m) => m.type === 'e2e.job'  && JSON.stringify(m).includes(v.tx.txID)));
    const applied = mock.next((m) => m.type === 'tgw.applied');
    mock.push({ type: 'tgw.rejected', id: 'r2', envelope_id: env.id, at: nowAt() });
    expect((await applied).items).toEqual([{ envelope_id: env.id, actual: 'signed' }]);
    expect((await call({ cmd: 'op', request_id: q.request_id })).status).not.toBe('rejected');
  });

  it('the race lost (already rejected in Telegram): not signed, no job, closed as rejected in Telegram', async () => {
    const { q, env } = await pending({ amount: '3' });
    decided[env.id] = { won: false, outcome: 'rejected', via: 'telegram' };
    await call({ cmd: 'prepare', request_id: q.request_id });
    const jobs = mock.jobs.length;
    const r = await call({ cmd: 'sign', request_id: q.request_id, addressChecked: true });
    expect(r.status).toBe('tg_rejected');
    await wait(100);
    expect(mock.jobs.length).toBe(jobs);
    const s = await agent.status(q.request_id, 'rejected');
    expect(s.request.decision.via).toBe('telegram');
    expect((await call({ cmd: 'requests' })).find((x: any) => x.request_id === q.request_id)).toBeUndefined();
    await until(() => got('tgw.applied', (m) => m.items?.some((x: any) => x.envelope_id === env.id && !x.actual)).length);
  });

  it('outcomes the wallet reports: rejected in the wallet, cancelled by the agent, not a request (cancel envelope)', async () => {
    const a = await pending({ amount: '4' });
    await call({ cmd: 'reject', request_id: a.q.request_id });
    await until(() => got('tgw.decide', (m) => m.envelope_id === a.env.id && m.outcome === 'rejected').length);
    const b = await pending({ amount: '5' });
    const cancel = await agent.env({ t: 'cancel', request_id: b.q.request_id });
    agent.push(cancel);
    await agent.status(b.q.request_id, 'cancelled');
    await until(() => got('tgw.decide', (m) => m.envelope_id === b.env.id && m.outcome === 'cancelled').length);
    await until(() => got('tgw.decide', (m) => m.envelope_id === cancel.id && m.outcome === 'other').length);
  });

  it('a rejection for an envelope the wallet has not got yet: applied when it comes, never shown as waiting', async () => {
    const q = agent.request({ amount: '6' });
    const env = await agent.env(q);
    mock.push({ type: 'tgw.rejected', id: 'r3', envelope_id: env.id, at: nowAt() });
    await wait(150);
    expect(got('tgw.applied', (m) => m.items?.some((x: any) => x.envelope_id === env.id))).toHaveLength(0);
    const applied = mock.next((m) => m.type === 'tgw.applied' && m.items?.some((x: any) => x.envelope_id === env.id));
    agent.push(env);
    expect((await applied).items).toEqual([{ envelope_id: env.id }]);
    const s = await agent.status(q.request_id, 'rejected');
    expect(s.request.decision.via).toBe('telegram');
    expect((await call({ cmd: 'requests' })).find((x: any) => x.request_id === q.request_id)).toBeUndefined();
  });

  it('pause from Telegram: local pause, what waits is refused, the mark says Telegram; «Resume» as usual', async () => {
    const { q } = await pending({ amount: '7' });
    mock.push({ type: 'wallet.extension', id: 'w1', paused: true, paused_via: 'telegram' });
    const s = await until(async () => { const x = await call({ cmd: 'status' }); return x.settings.agents_paused ? x : null; });
    expect(s.wallet_tg).toEqual({ enabled: true, paused_via: 'telegram' });
    const r = await agent.status(q.request_id, 'rejected');
    expect(r.request.error.code).toBe('AGENTS_PAUSED');
    expect((await call({ cmd: 'requests' })).length).toBe(0);
    const resume = mock.next((m) => m.type === 'wallet.resume');
    await call({ cmd: 'pauseAgents', paused: false });
    await resume;
    const s2 = await call({ cmd: 'status' });
    expect(s2.settings.agents_paused).toBe(false);
    expect(s2.wallet_tg).toEqual({ enabled: true });
  });

  it('hello after being away: hello.wallet_tg.rejected applied, the pause set from Telegram meanwhile', async () => {
    const a = await pending({ amount: '9' });
    const b = await pending({ amount: '10' });
    await call({ cmd: 'disconnect' });
    const keep = st.tgw!.hello;
    st.tgw!.hello = { enabled: true, bot: BOT, links, paused_via: 'telegram', rejected: [a.env.id] };
    st.paused = true;
    const applied = mock.next((m) => m.type === 'tgw.applied' && m.items?.some((x: any) => x.envelope_id === a.env.id));
    await call({ cmd: 'connect' });
    expect((await applied).items).toEqual([{ envelope_id: a.env.id }]);
    expect((await agent.status(a.q.request_id, 'rejected')).request.decision.via).toBe('telegram');
    expect((await agent.status(b.q.request_id, 'rejected')).request.error.code).toBe('AGENTS_PAUSED');
    const s = await until(async () => { const x = await call({ cmd: 'status' }); return x.signer.connected && x.settings.agents_paused ? x : null; });
    expect(s.wallet_tg).toEqual({ enabled: true, paused_via: 'telegram' });
    st.tgw!.hello = keep;
    await call({ cmd: 'pauseAgents', paused: false });
    expect((await call({ cmd: 'status' })).settings.agents_paused).toBe(false);
  });

  it('never «signed» from the server: a Telegram mark on an unknown envelope settles as unknown, nothing changes', async () => {
    const { settleTgRejected, TG_SETTLE_MS } = await import('../src/background/e2e');
    mock.push({ type: 'tgw.rejected', id: 'r4', envelope_id: 'env_neverCame000000001', at: nowAt() });
    await wait(100);
    const applied = mock.next((m) => m.type === 'tgw.applied' && m.items?.some((x: any) => x.envelope_id === 'env_neverCame000000001'));
    await settleTgRejected(Date.now() + TG_SETTLE_MS + 1000);
    expect((await applied).items).toEqual([{ envelope_id: 'env_neverCame000000001', actual: 'unknown' }]);
  });

  it('the bot says it does not track the envelope (tracked:false) or is off (TGW_DISABLED): signed as before', async () => {
    for (const ans of [{ won: false, outcome: 'rejected', via: 'telegram', tracked: false }, 'DISABLED']) {
      const { q, env } = await pending({ amount: '11' });
      decided[env.id] = ans;
      await call({ cmd: 'prepare', request_id: q.request_id });
      const jobP = mock.next((m) => m.type === 'e2e.job');
      expect((await call({ cmd: 'sign', request_id: q.request_id, addressChecked: true })).status).toBe('signed');
      await jobP;
    }
  });

  it('0.3.19: a new wallet — hello before its first document says «not for this wallet yet»; after the document the bot is there', async () => {
    const keep = st.tgw!.hello;
    await call({ cmd: 'disconnect' });
    st.tgw!.hello = { enabled: false, bot: BOT, links: 0, rejected: [] };
    statusOff = true;
    await call({ cmd: 'connect' });
    await until(async () => (await call({ cmd: 'status' })).signer.connected);
    // «connected» is the socket open; the hello of this connection («not for this wallet yet») comes after it
    await until(async () => (await call({ cmd: 'status' })).wallet_tg?.enabled === false);
    expect((await call({ cmd: 'status' })).wallet_tg).toEqual({ enabled: false });
    statusOff = false; // the document reaches the Signer: the bot works for this wallet now
    const sync = mock.next((m) => m.type === 'wallet.sync');
    const s0 = await call({ cmd: 'status' });
    await call({ cmd: 'renameAccount', id: s0.accounts[1].id, name: 'ops-2' }); // any change → the document goes
    await sync;
    await until(async () => (await call({ cmd: 'status' })).wallet_tg?.enabled === true);
    expect((await call({ cmd: 'tgwStatus' })).bot).toBe(BOT);
    await call({ cmd: 'renameAccount', id: s0.accounts[1].id, name: 'ops' });
    st.tgw!.hello = keep;
  });

  it('an older Signer without tgw.* (UNKNOWN_TYPE): signing goes on as before', async () => {
    unknownTypes = true;
    const { q } = await pending({ amount: '8' });
    await call({ cmd: 'prepare', request_id: q.request_id });
    const jobP = mock.next((m) => m.type === 'e2e.job');
    const r = await call({ cmd: 'sign', request_id: q.request_id, addressChecked: true });
    expect(r.status).toBe('signed');
    await jobP;
    unknownTypes = false;
  });
});
