// 0.3.16: «Wallet profile on the Signer» in Settings — the encrypted profile of each phrase (names, chosen addresses,
// address book, language and theme): on / off, sync now, delete from the Signer; what the Signer sees.
import { useState } from 'react';
import type { StatusView } from '../../shared/api';
import { I } from '../common/icons';
import { Err, api, fmtTime, useAsync } from '../common/ui';
import { t } from '../../i18n';

export function ProfileCard({ st }: { st: StatusView }) {
  const p = st.profile;
  const { busy, err, run } = useAsync();
  const [del, setDel] = useState('');
  const [note, setNote] = useState('');
  if (!p) return null;
  const canTalk = st.signer.connected && p.server === 'yes';
  return (
    <div className="card">
      <h2 className="with-mascot"><I.shield size={18} />{t('prof.title')}</h2>
      <p className="small muted" style={{ marginTop: 0 }}>{t('prof.intro')}</p>
      <p className="small muted">{t('prof.retention')}</p>
      <label className="switch"><span><b>{t('prof.sync')}</b><div className="small muted">{t('prof.syncHint')}</div></span>
        <input type="checkbox" checked={p.enabled} onChange={(e) => void run(async () => { setNote(''); await api({ cmd: 'profileSetSync', on: e.target.checked }); })} /></label>
      {p.server === 'no' && <div className="plate info small">{t('prof.serverNo')}</div>}
      {!st.signer.signed_in && p.enabled && <div className="plate info small">{t('prof.localOnly')}</div>}
      {p.rollback?.length ? <div className="plate warn small" role="alert">{t('prof.rollback')} ({p.rollback.join(', ')})</div> : null}
      {p.deleted_elsewhere && <div className="plate warn small" role="alert">{t('prof.deletedElsewhere')}</div>}
      {p.error && <div className="plate warn small">{t('prof.lastError', { msg: p.error })}</div>}
      {p.enabled && p.phrases.length > 0 && (
        <div className="small muted" style={{ margin: '6px 0' }}>
          {p.phrases.map((x) => `${x.name}: ${x.version ? t('prof.version', { v: x.version }) : t('prof.notYet')}`).join(' · ')}
          {p.last_at ? ` · ${t('prof.lastAt', { at: fmtTime(new Date(p.last_at).toISOString()) })}` : ''}
          {p.running ? ` · ${t('prof.running')}` : ''}
        </div>
      )}
      <details className="small muted"><summary>{t('prof.seesTitle')}</summary><p>{t('prof.sees')}</p><p>{t('prof.notSees')}</p></details>
      <div className="row wrap" style={{ marginTop: 8 }}>
        <button className="btn" disabled={busy || !canTalk || !p.enabled} onClick={() => void run(async () => { setNote(''); await api({ cmd: 'profileSyncNow' }); setNote(t('prof.synced')); })}><I.refresh size={14} /> {t('prof.syncNow')}</button>
      </div>
      {note && <div className="plate ok small">{note}</div>}
      <details style={{ marginTop: 8 }}><summary className="small">{t('prof.deleteTitle')}</summary>
        <p className="small muted">{t('prof.deleteHint')}</p>
        <div className="row"><input value={del} onChange={(e) => setDel(e.target.value)} placeholder="DELETE" />
          <button className="btn danger" disabled={busy || del !== 'DELETE' || !canTalk} onClick={() => void run(async () => { const r = await api<{ deleted: number }>({ cmd: 'profileDelete', confirm: 'DELETE' }); setDel(''); setNote(t('prof.deleted', { n: r.deleted })); })}>{t('prof.delete')}</button></div>
      </details>
      <Err msg={err} />
    </div>
  );
}
