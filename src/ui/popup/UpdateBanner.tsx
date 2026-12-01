// 0.3.30: the extension's own update — «Version X is available» with «Update now» while it waits for a safe moment,
// «The wallet was updated to X» once after it (with «What's new»), and the reason of the lock on the unlock screen.
import { useState } from 'react';
import type { StatusView } from '../../shared/api';
import { api, useAsync, Err } from '../common/ui';
import { whatsNewUrl } from '../../lib/guide';
import { t } from '../../i18n';

export function UpdateBanner({ st }: { st: StatusView }) {
  const u = st.update;
  const { busy, err, run } = useAsync();
  const [busyOps, setBusyOps] = useState(false);
  if (!u?.ready && !u?.updated) return null;
  const now = (force: boolean) => void run(async () => {
    const r = await api<{ blockers: string[] }>({ cmd: 'updateNow', force });
    if (r.blockers.length) setBusyOps(true); // an operation is in flight: the human decides
  });
  return (
    <div className="screen" style={{ paddingBottom: 0 }}>
      {u.ready && <div className="plate info small update-banner" role="status">
        <b>{t('upd.ready', { v: u.ready })}</b> {t('upd.auto')}
        {busyOps ? <div className="col" style={{ gap: 6, marginTop: 6 }}>
          <span>{t('upd.busy')}</span>
          <div className="row" style={{ gap: 8 }}>
            <button className="btn sm" disabled={busy} onClick={() => setBusyOps(false)}>{t('upd.wait')}</button>
            <button className="btn sm danger" disabled={busy} onClick={() => now(true)}>{t('upd.anyway')}</button>
          </div>
        </div> : <div className="row" style={{ marginTop: 6 }}><button className="btn primary sm" disabled={busy} onClick={() => now(false)}>{t('upd.now')}</button></div>}
        <Err msg={err} />
      </div>}
      {u.updated && !u.ready && <div className="plate ok small update-banner" role="status">
        {t('upd.done', { v: u.updated.to })}{' '}
        <a className="link" href={whatsNewUrl()} target="_blank" rel="noopener noreferrer">{t('upd.whatsNew')}</a>
        <button className="link" style={{ marginLeft: 8 }} onClick={() => void api({ cmd: 'updateDismiss' })}>{t('upd.ok')}</button>
      </div>}
    </div>
  );
}

/** On the unlock screen: why the wallet asks for the password again. */
export const LockedByUpdate = ({ st }: { st: StatusView }) =>
  (st.update?.locked_by_update ? <div className="plate info small" role="status">{t('upd.locked', { v: st.update.locked_by_update })}</div> : null);
