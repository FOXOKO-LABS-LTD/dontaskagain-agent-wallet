// 0.3.13: «Connect a chat app» — #/oauth (type the code) and #/oauth/<code> (opened by the Signer's authorize page
// through externally_connectable). Everything shown comes from the Signer over the WebSocket, read by the code: the
// client's name and link (marked «not verified»), the exact host the sign-in returns to (big; a loopback warning),
// the scope; the human picks the accounts and types and names the agent. «Allow» / «Deny» are signed by the root
// account; the cloud agent is then in the wallet document like any other agent.
// 0.3.20: the first screen is how to connect, not a code field — the connector address with «Copy», where to
// paste it in Claude.ai and ChatGPT, «the chat opens the sign-in page, the consent window opens by itself»; the code is
// a folded fallback. While it is open the page follows the flow in the worker: the consent opened in a window of its
// own → «Consent is open in a separate window», then the outcome here too (no window left hanging with a code field);
// an open side panel in the browser window of the sign-in page takes the consent right here. A code whose sign-in was
// already decided gets «already approved», not a second consent.
import { useEffect, useRef, useState } from 'react';
import type { ConsentView } from '../../lib/oauth';
import { normalizeUserCode } from '../../lib/oauth';
import { ALL_TYPES, TYPE_INFO, type RequestType } from '../../lib/wallet/model';
import { Err, More, api, accountTag, fmtTime, humanError, useAsync } from '../common/ui';
import { CloudPlate } from '../common/Cloud';
import { McpAddress } from '../common/McpAddress';
import { TypeLabel } from './AgentSettings';
import { MODE, type ScreenProps } from './screen';
import { t } from '../../i18n';

type Extra = { path: string };

/** What the worker says happened (background/oauth.ts OAuthFlowView). */
export interface FlowView { seq: number; phase: 'idle' | 'code' | 'window' | 'done'; code?: string; result?: Outcome }
/** The outcome of a consent, as the worker answers oauthConsentDecide or tells the pages. */
export interface Outcome { decision: 'approve' | 'deny'; client?: string; name?: string; accounts?: string[]; types?: string[] }

/** The window opened for the consent closes itself when done; inside the popup / panel it goes back to Agents. */
const isOwnWindow = () => new URLSearchParams(location.search).get('w') === 'oauth';

/**
 * 0.3.20: one step of following the flow: only what happened after the page opened (seq above the one it saw first)
 * counts. «code» — this page takes the consent; «window» — it went to a window of its own; «done» — the outcome.
 */
export function flowStep(seenSeq: number, v: FlowView): { seq: number; act: 'none' | 'code' | 'window' | 'done'; code?: string; result?: Outcome } {
  if (v.seq <= seenSeq || v.phase === 'idle') return { seq: Math.max(seenSeq, v.seq), act: 'none' };
  if (v.phase === 'code' && v.code) return { seq: v.seq, act: 'code', code: v.code };
  if (v.phase === 'window') return { seq: v.seq, act: 'window' };
  if (v.phase === 'done' && v.result) return { seq: v.seq, act: 'done', result: v.result };
  return { seq: v.seq, act: 'none' };
}

/** Follow the worker while the instructions are open (twice a second; the worker forgets a page that stopped asking). */
function useFlow(on: boolean, h: { code: (code: string, seq: number) => void; window: () => void; done: (r: Outcome) => void }) {
  const hr = useRef(h);
  hr.current = h;
  useEffect(() => {
    if (!on) return;
    const id = `w${Math.random().toString(36).slice(2, 12)}`;
    let stop = false, seen = -1, tm: ReturnType<typeof setTimeout> | undefined, windowId: number | undefined;
    void (async () => { try { windowId = (await chrome.windows?.getCurrent?.())?.id; } catch { /* no windows API here */ } })();
    const tick = async () => {
      if (stop) return;
      try {
        const v = await api<FlowView>({ cmd: 'oauthFlow', wait: id, ...(windowId !== undefined ? { window_id: windowId } : {}), panel: MODE === 'panel' });
        if (stop) return;
        if (seen < 0) seen = v.seq; // what happened before this page opened is not this page's
        else {
          const s = flowStep(seen, v);
          seen = s.seq;
          if (s.act === 'code') hr.current.code(s.code!, s.seq);
          else if (s.act === 'window') hr.current.window();
          else if (s.act === 'done') hr.current.done(s.result!);
        }
      } catch { /* the worker restarts: ask again */ }
      if (!stop) tm = setTimeout(tick, 500);
    };
    void tick();
    return () => { stop = true; if (tm) clearTimeout(tm); void api({ cmd: 'oauthUnwait', wait: id }).catch(() => {}); };
  }, [on]);
}

export function OAuthConsent({ st, nav, path }: ScreenProps & Extra) {
  const fromPath = decodeURIComponent(path.split('/')[2] ?? '');
  const [code, setCode] = useState(fromPath);
  const [c, setC] = useState<ConsentView | null>(null);
  const [done, setDone] = useState<Outcome | null>(null);
  const [elsewhere, setElsewhere] = useState(false);
  const [fallback, setFallback] = useState(!!fromPath);
  const { busy, err, setErr, run } = useAsync();
  const ready = st.signer.connected && !!st.e2e?.active;
  const load = (raw: string) => void run(async () => {
    const n = normalizeUserCode(raw);
    if (!n) throw new Error(t('oauth.badCode'));
    setC(await api<ConsentView>({ cmd: 'oauthConsentGet', user_code: n }));
  });
  useEffect(() => { if (fromPath && ready && !c && !done) load(fromPath); }, [fromPath, ready]); // eslint-disable-line react-hooks/exhaustive-deps
  useFlow(!fromPath && !c && !done, {
    code: (x, seq) => void api<boolean>({ cmd: 'oauthClaim', seq }).then((ok) => { if (ok) { setErr(''); load(x); } }).catch(() => {}),
    window: () => setElsewhere(true),
    done: (r) => { setElsewhere(false); setDone(r); },
  });

  const close = () => { if (isOwnWindow()) window.close(); else nav('/agents'); };
  if (done) return <OutcomeView st={st} r={done} onClose={close} />;
  if (c) return <ConsentCard c={c} st={st} onDone={setDone} onCancel={close} />;
  const already = /^CONSENT_DONE_/.test(err);
  const codeForm = (
    <form className="card oauth-fallback" onSubmit={(e) => { e.preventDefault(); load(code); }}>
      <h2>{t('oauth.codeTitle')}</h2>
      <p className="small muted">{t('oauth.codeHint')}</p>
      <label className="field"><span>{t('oauth.codeField')}</span>
        <input className="mono oauth-code" value={code} maxLength={20} autoFocus placeholder="XXXX-XXXX" autoComplete="off" spellCheck={false}
          onChange={(e) => { setCode(e.target.value.toUpperCase()); if (already) setErr(''); }} /></label>
      {already && <div className={`plate ${err === 'CONSENT_DONE_APPROVED' ? 'ok' : 'info'} small`} role="status">{humanError(err)}</div>}
      <div className="row"><button type="button" className="btn" onClick={close}>{t('wiz.cancel')}</button><span className="grow" />
        <button className="btn primary" disabled={busy || !ready || !normalizeUserCode(code)}>{t('oauth.next')}</button></div>
      {!already && <Err msg={err} />}
    </form>
  );
  // the consent's own window (opened with the code): the code, loading — nothing to instruct
  if (fromPath) return <div className="screen">{!ready && <div className="plate warn small">{t('oauth.needSigner')}</div>}{codeForm}</div>;
  if (elsewhere) return (
    <div className="screen">
      <div className="card" role="status">
        <h2 style={{ marginTop: 0 }}>{t('oauth.elsewhereTitle')}</h2>
        <div className="disc-progress"><span className="spin" aria-hidden /><span>{t('oauth.elsewhere')}</span></div>
      </div>
      <button className="btn block" onClick={close}>{t('oauth.close')}</button>
    </div>
  );
  return (
    <div className="screen">
      {!ready && <div className="plate warn small">{t('oauth.needSigner')}</div>}
      <ChatGuide signerUrl={st.settings.signer_url} waiting={ready} />
      {!fallback
        ? <button type="button" className="btn block oauth-fallback" onClick={() => setFallback(true)}>{t('oauth.fallback')}</button>
        : codeForm}
    </div>
  );
}

/** 0.3.20: the instructions — step 1 the connector address, step 2 the consent window opens by itself. */
export function ChatGuide({ signerUrl, waiting }: { signerUrl: string; waiting: boolean }) {
  return (
    <div className="card oauth-guide">
      <h2 style={{ marginTop: 0 }}>{t('oauth.guideTitle')}</h2>
      <div className="oauth-step"><span className="num">1</span><div className="body"><b>{t('oauth.step1')}</b><McpAddress signerUrl={signerUrl} /></div></div>
      <div className="oauth-step"><span className="num">2</span><div className="body"><b>{t('oauth.step2')}</b><span className="small muted">{t('oauth.step2Hint')}</span></div></div>
      {waiting && <div className="disc-progress" role="status" style={{ marginTop: 12 }}><span className="spin" aria-hidden /><span>{t('oauth.waiting')}</span></div>}
    </div>
  );
}

/** «Chat connected: <client>, accounts, types» or «Denied». */
export function OutcomeView({ st, r, onClose }: { st: ScreenProps['st']; r: Outcome; onClose: () => void }) {
  const names = (r.accounts ?? []).map((id) => st.accounts.find((a) => a.id === id)?.name ?? id);
  const types = (r.types ?? []).map((ty) => TYPE_INFO[ty as RequestType]?.label ?? ty);
  return (
    <div className="screen oauth-result">
      {r.decision === 'approve' ? (
        <div className="card">
          <div className="plate ok" role="status">{t('oauth.connected', { client: r.client ?? r.name ?? '' })}</div>
          <div className="kv">
            {r.name && <><span className="k">{t('oauth.name')}</span><span>{r.name}</span></>}
            <span className="k">{t('title.accounts')}</span><span>{names.join(', ') || '—'}</span>
            <span className="k">{t('oauth.types')}</span><span>{types.join(', ') || '—'}</span>
          </div>
          <p className="small muted">{t('oauth.backToChat')}</p>
        </div>
      ) : <div className="plate info" role="status">{t('oauth.deniedOf', { client: r.client ?? '' })}</div>}
      <button className="btn primary block" onClick={onClose}>{t('oauth.close')}</button>
    </div>
  );
}

export function ConsentCard({ c, st, onDone, onCancel, preview }: { c: ConsentView; st: ScreenProps['st']; onDone: (d: Outcome) => void; onCancel?: () => void; preview?: boolean }) {
  const [name, setName] = useState(c.client.name.slice(0, 48));
  const [accs, setAccs] = useState<string[]>(st.accounts[0] ? [st.accounts[0].id] : []);
  const [types, setTypes] = useState<string[]>([...ALL_TYPES]);
  const { busy, err, run } = useAsync();
  const decide = (decision: 'approve' | 'deny') => void run(async () => {
    if (preview) return;
    const r = await api<Outcome>({ cmd: 'oauthConsentDecide', consent_id: c.id, decision, accounts: accs, allowed_types: types, ...(decision === 'approve' ? { name: name.trim() } : {}) });
    onDone(r ?? { decision, client: c.client.name });
  });
  return (
    <div className="screen oauth">
      <div className="card">
        <span className="eyebrow">{t('title.oauth')}</span>
        <h2 style={{ marginTop: 8 }}>{c.client.name} <span className="badge warn">{t('oauth.unverified')}</span></h2>
        <div className="small">{t('oauth.asks')}</div>
        {c.client.uri && <div className="small muted mono">{c.client.uri}</div>}
        <p className="small muted">{t('oauth.unverifiedHint')}</p>
        <div className="field"><span>{t('oauth.redirect')}</span>
          <div className="oauth-host mono" style={{ fontSize: 20, fontWeight: 800, wordBreak: 'break-all' }}>{c.redirect_host}</div>
          <div className="small muted mono" style={{ wordBreak: 'break-all' }}>{c.redirect_uri}</div></div>
        {c.redirect_loopback && <div className="plate bad small">{t('oauth.loopback')}</div>}
        <div className="small muted">{t('oauth.redirectHint')}</div>
        <div className="small" style={{ marginTop: 6 }}>{t('oauth.scope', { scope: c.scope })}</div>
        {c.expires_at && <div className="small subtle">{t('oauth.expires', { t: fmtTime(c.expires_at) })}</div>}
      </div>
      <CloudPlate />
      <div className="card">
        <label className="field"><span>{t('oauth.name')}</span><input value={name} maxLength={48} onChange={(e) => setName(e.target.value)} /></label>
        <h2>{t('oauth.accounts')}</h2>
        <div className="col">{st.accounts.map((a) => <label key={a.id} className="check"><input type="checkbox" checked={accs.includes(a.id)} onChange={(e) => setAccs(e.target.checked ? [...accs, a.id] : accs.filter((x) => x !== a.id))} />
          <span><b>{a.name}</b> <span className="small muted">· {accountTag(st, a)}</span>{accs[0] === a.id && <span className="badge pop" style={{ marginLeft: 6 }}>{t('agents.default')}</span>}</span></label>)}</div>
        <h2 style={{ marginTop: 10 }}>{t('oauth.types')}</h2>
        <div className="col">{ALL_TYPES.map((ty) => <label key={ty} className="check"><input type="checkbox" checked={types.includes(ty)} onChange={(e) => setTypes(e.target.checked ? [...types, ty] : types.filter((x) => x !== ty))} /><TypeLabel t={ty} /></label>)}</div>
        <div className="plate info small" style={{ marginTop: 8 }}>{t('agents.humanOnly')}</div>
      </div>
      <div className="row">
        <button className="btn ghost-danger" disabled={busy} onClick={() => decide('deny')}>{t('oauth.deny')}</button>
        <span className="grow" />
        <button className="btn primary" disabled={busy || !accs.length || !name.trim()} onClick={() => decide('approve')}>{t('oauth.allow')}</button>
      </div>
      <Err msg={err} />
    </div>
  );
}
