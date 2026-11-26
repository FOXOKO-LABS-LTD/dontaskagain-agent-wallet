// 0.3.17: Settings → «Telegram» with the public wallet bot (E2E): connect a Telegram account (a one-time link + QR),
// confirm a connection by the check code the wallet computes itself, the connected accounts (each checked against the
// wallet key), what the bot can do, and how it names the agents.
import { useEffect, useState } from 'react';
import type { TgView } from '../../shared/api';
import { I } from '../common/icons';
import { Copy, Err, api, fmtTime, useAsync, useWorkerChanged } from '../common/ui';
import { Qr } from '../common/Qr';
import { t, type Key } from '../../i18n';
import type { ScreenProps } from './screen';

const who = (u: string, id: string) => (u ? `@${u.replace(/^@/, '')}` : `id ${id}`);

export function Telegram({ st }: ScreenProps) {
  const [v, setV] = useState<TgView | null>(null);
  const { busy, err, setErr, run } = useAsync();
  const load = (fresh = false) => api<TgView>({ cmd: 'tgwStatus', fresh }).then(setV).catch((e) => setErr((e as Error).message));
  useEffect(() => { void load(true); }, [st.signer.connected, st.unlocked]); // eslint-disable-line react-hooks/exhaustive-deps
  useWorkerChanged(() => { void load(); });
  const act = (f: () => Promise<unknown>) => void run(async () => { await f(); await load(); });
  if (!v) return <div className="screen"><div className="muted small">…</div><Err msg={err} /></div>;
  const live = st.signer.connected && v.enabled;
  return (
    <div className="screen">
      <div className="card">
        <h2 className="with-mascot"><I.telegram size={18} />Telegram</h2>
        <p className="small">{t('tgw.what')}</p>
        <p className="small" style={{ fontWeight: 700 }}>{t('tgw.onlyWallet')}</p>
        {v.wallet_tag && <div className="small muted">{t('tgw.walletTag', { tag: v.wallet_tag })}</div>}
        {v.bot && <div className="small muted">{t('tgw.botName', { bot: v.bot })}</div>}
        {!st.signer.connected && <div className="plate warn small">{t('tgw.offline')}</div>}
        {st.signer.connected && !v.enabled && <div className="plate info small">{t('tgw.notHere')}</div>}
      </div>

      {v.pending.map((p) => (
        <div key={p.link_id} className="card" role="alert">
          <h2>{t('tgw.pendingTitle')}</h2>
          <p>{t('tgw.pendingWho', { who: who(p.username, p.tg_user_id), id: p.tg_user_id })}</p>
          <div className="plate info" style={{ fontSize: 15 }}>{t('tgw.checkLabel')}<div className="mono" style={{ fontSize: 22, fontWeight: 800, letterSpacing: 2, marginTop: 4 }}>{p.check || '—'}</div><div className="small">{t('tgw.checkSame')}</div></div>
          {!p.check_ok && <div className="plate bad small" role="alert">{t('tgw.checkMismatch', { server: p.server_check || '—' })}</div>}
          {p.expired && <div className="plate warn small">{t('tgw.pendingExpired')}</div>}
          <div className="row">
            <button className="btn primary" disabled={busy || !live || !p.check_ok || p.expired || !st.unlocked} onClick={() => act(() => api({ cmd: 'tgwConfirm', link_id: p.link_id }))}>{t('tgw.confirm')}</button>
            <button className="btn" disabled={busy || !live} onClick={() => act(() => api({ cmd: 'tgwCancel', link_id: p.link_id }))}>{t('tgw.cancel')}</button>
          </div>
        </div>
      ))}

      <div className="card">
        <h2>{t('tgw.linksTitle')}</h2>
        {!v.links.length && <p className="small muted">{t('tgw.noLinks')}</p>}
        <div className="list">
          {v.links.map((l) => (
            <div key={l.link_id} className="list-item">
              <div className="row between"><b style={l.valid ? undefined : { color: 'var(--danger-ink)' }}>{who(l.username, l.tg_user_id)}</b>
                <button className="link red small" disabled={busy || !live} onClick={() => { if (confirm(t('tgw.unlinkConfirm', { who: who(l.username, l.tg_user_id) }))) act(() => api({ cmd: 'tgwUnlink', link_id: l.link_id })); }}>{t('tgw.unlink')}</button></div>
              <div className="small muted">id {l.tg_user_id}{l.created_at ? ` · ${t('tgw.linkedAt', { t: fmtTime(l.created_at) })}` : ''}</div>
              {!l.valid && <div className="plate bad small" role="alert">{t('tgw.badLink', { why: t(`tgw.why.${l.why ?? 'signature'}` as Key) })}</div>}
            </div>
          ))}
        </div>
        <div className="row wrap" style={{ marginTop: 8 }}>
          <button className="btn primary" disabled={busy || !live} onClick={() => act(() => api({ cmd: 'tgwLink' }))}><I.telegram size={14} /> {t('tgw.connect')}</button>
          {v.links.length > 1 && <button className="btn" disabled={busy || !live} onClick={() => { if (confirm(t('tgw.unlinkAllConfirm'))) act(() => api({ cmd: 'tgwUnlink' })); }}>{t('tgw.unlinkAll')}</button>}
        </div>
        {v.link && live && <div style={{ marginTop: 10 }}>
          <p className="small muted">{t('tgw.linkHint')}</p>
          <div className="row" style={{ justifyContent: 'center' }}><Qr text={v.link.url} size={176} /></div>
          <div className="token" style={{ marginTop: 8, wordBreak: 'break-all' }}><a className="link" href={v.link.url} target="_blank" rel="noreferrer">{v.link.url}</a></div>
          <div className="row between small"><span className="muted">{v.link.expires_at ? t('tgw.linkUntil', { t: fmtTime(v.link.expires_at) }) : ''}</span><Copy text={v.link.url} small /></div>
        </div>}
      </div>

      <div className="card">
        <h2>{t('tgw.agentsTitle')}</h2>
        <p className="small muted">{t('tgw.agentsHint')}</p>
        {!st.unlocked ? <p className="small muted">{t('tgw.lockedAgents')}</p> : !v.agents.length ? <p className="small muted">{t('tgw.noAgents')}</p> : (
          <table className="small" style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr><th style={{ textAlign: 'left' }}>{t('tgw.agentsTg')}</th><th style={{ textAlign: 'left' }}>{t('tgw.agentsLocal')}</th></tr></thead>
            <tbody>{v.agents.map((a, i) => <tr key={i}><td className="mono">{a.server}{a.cloud ? ` (${t('tgw.cloud')})` : ''}</td><td><b>{a.local}</b></td></tr>)}</tbody>
          </table>
        )}
      </div>
      <Err msg={err} />
    </div>
  );
}
