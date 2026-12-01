// 0.3.15: «First connect the wallet to the Signer» — shown instead of the «Connect agent» wizard (and on the Agents tab)
// while the wallet has no connection to a Signer: why, what to do, a way to Settings.
// 0.3.30: the public Signer registers new wallets without an invitation (open registration, proof of work): the card
// connects right here with one button and shows the progress; the invitation steps come back only when the Signer
// answers that it wants an invitation (its own Signer in invite mode, or the public one for a while).
import type { StatusView } from '../../shared/api';
import { Err, More, api, useAsync } from '../common/ui';
import { Mascot } from '../common/Mascot';
import { accessUrl } from '../../lib/guide';
import { t } from '../../i18n';
import { useLang } from '../../i18n/react';

/** «Connect» to the Signer of the settings: the host permission of the public Signer is asked on this click. */
export function useSignerConnect(st: StatusView) {
  const { busy, err, setErr, run } = useAsync();
  const connect = (invite?: string) => run(async () => {
    if (st.settings.signer_mode === 'public') {
      const origin = new URL(st.settings.signer_url).origin;
      if (!(await chrome.permissions.request({ origins: [origin + '/*'] }))) throw new Error(t('settings.noPermission', { origin }));
    }
    await api({ cmd: 'connect', ...(invite ? { invite } : {}) });
  });
  return { busy, err, setErr, connect };
}

/** «Connecting to the Signer…» while the sign-in runs; the share of the proof of work while the wallet registers. */
export function ConnectProgress({ st, busy }: { st: StatusView; busy: boolean }) {
  const r = st.signer.registering;
  if (r) return <div className="plate info small disc-progress" role="status"><span className="spin" aria-hidden />{t('settings.registering', { pct: Math.min(99, Math.round((100 * r.tried) / r.expected)) })}</div>;
  if (!busy) return null;
  return <div className="plate info small disc-progress" role="status"><span className="spin" aria-hidden />{t('settings.connecting')}</div>;
}

export function SignerNeeded({ st, nav, compact }: { st: StatusView; nav: (p: string) => void; compact?: boolean }) {
  useLang();
  const pub = st.settings.signer_mode === 'public';
  const c = useSignerConnect(st);
  // the invitation is asked only when the Signer said so (INVITE_REQUIRED) — never up front on the public Signer
  const invite = pub && !!st.signer.invite_required;
  return (
    <div className="card signer-needed" role="status">
      <h2 className="with-mascot"><Mascot state="network-error" size={compact ? 32 : 48} />{t('need.title')}</h2>
      <p className="small">{t('need.why')}</p>
      {st.signer.blocked ? <div className="plate bad small">{t('settings.walletBlocked')}</div>
        : st.signer.region_blocked ? <div className="plate warn small">{t('bg.regionBlocked')}</div>
        : st.signer.registration_closed ? <div className="plate warn small">{t('settings.registrationClosed')}</div>
        : st.signer.signed_in ? <div className="plate warn small">{t('need.signedNoWs')}</div>
        : invite ? <>
          <ol className="small need-steps">
            <li>{t('need.step1')} <a className="link" href={accessUrl()} target="_blank" rel="noopener noreferrer">{t('need.request')}</a></li>
            <li>{t('need.step2')}</li>
            <li>{t('need.step3')}</li>
          </ol>
          <p className="small muted">{t('need.already')}</p>
        </> : pub ? <p className="small">{t('need.publicOpen')}</p>
        : <div className="plate warn small">{t('need.own')}</div>}
      <ConnectProgress st={st} busy={c.busy} />
      <Err msg={c.err} />
      <div className="row" style={{ marginTop: 8 }}>
        {pub && !invite && !st.signer.blocked && !st.signer.registration_closed
          ? <button className="btn primary sm" disabled={c.busy || !!st.signer.registering || !st.unlocked} onClick={() => void c.connect()}>{c.busy || st.signer.registering ? t('home.connecting') : t('home.connect')}</button>
          : <button className="btn primary sm" onClick={() => nav('/settings')}>{t('need.settings')}</button>}
        {pub && !invite && <button className="btn sm" onClick={() => nav('/settings')}>{t('need.settings')}</button>}
        <span className="grow" /><More to="connect-signer" />
      </div>
    </div>
  );
}
