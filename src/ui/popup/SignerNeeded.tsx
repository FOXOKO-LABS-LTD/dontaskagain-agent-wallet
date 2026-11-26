// 0.3.15: «First connect the wallet to the Signer» — shown instead of the «Connect agent» wizard (and on the Agents tab)
// while the wallet has no connection to a Signer: why, the three steps of the invitation, a way to Settings.
import type { StatusView } from '../../shared/api';
import { More } from '../common/ui';
import { Mascot } from '../common/Mascot';
import { accessUrl } from '../../lib/guide';
import { t } from '../../i18n';
import { useLang } from '../../i18n/react';

export function SignerNeeded({ st, nav, compact }: { st: StatusView; nav: (p: string) => void; compact?: boolean }) {
  useLang();
  const pub = st.settings.signer_mode === 'public';
  return (
    <div className="card signer-needed" role="status">
      <h2 className="with-mascot"><Mascot state="network-error" size={compact ? 32 : 48} />{t('need.title')}</h2>
      <p className="small">{t('need.why')}</p>
      {st.signer.blocked ? <div className="plate bad small">{t('settings.walletBlocked')}</div>
        : st.signer.signed_in ? <div className="plate warn small">{t('need.signedNoWs')}</div>
        : pub ? <>
          <ol className="small need-steps">
            <li>{t('need.step1')} <a className="link" href={accessUrl()} target="_blank" rel="noopener noreferrer">{t('need.request')}</a></li>
            <li>{t('need.step2')}</li>
            <li>{t('need.step3')}</li>
          </ol>
          <p className="small muted">{t('need.already')}</p>
        </> : <div className="plate warn small">{t('need.own')}</div>}
      <div className="row" style={{ marginTop: 8 }}>
        <button className="btn primary sm" onClick={() => nav('/settings')}>{t('need.settings')}</button>
        <span className="grow" /><More to="connect-signer" />
      </div>
    </div>
  );
}
