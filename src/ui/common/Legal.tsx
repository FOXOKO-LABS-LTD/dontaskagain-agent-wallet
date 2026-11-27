// 0.3.21: the legal documents in the wallet — the first-run consent box, the one-time notice of a new version on the
// main screen, and the «About the wallet» card in Settings. Links open the site (English documents) in a new tab.
import { Fragment, useEffect, useState, type ReactNode } from 'react';
import { fmtDateTime, getLang, t, type Key } from '../../i18n';
import { useLang } from '../../i18n/react';
import { LEGAL_VERSION, LICENSE_URL, SOURCE_URL, acceptCurrent, getAccepted, legalUrl, noticeKind, type LegalAccepted, type LegalDoc } from '../../lib/legal';
import { I } from './icons';

export function DocLink({ doc, label }: { doc: LegalDoc; label?: string }) {
  const k: Record<LegalDoc, Key> = { terms: 'legal.terms', privacy: 'legal.privacy', cookies: 'legal.cookies' };
  return <a className="link" href={legalUrl(doc)} target="_blank" rel="noopener noreferrer" hrefLang="en">{label ?? t(k[doc])}</a>;
}

/** A dictionary text with {terms} / {privacy} / {cookies}: each becomes a link to the document. */
export function LegalText({ text, privacyLabel }: { text: string; privacyLabel?: string }) {
  const parts = text.split(/(\{terms\}|\{privacy\}|\{cookies\})/);
  return <>{parts.map((p, i): ReactNode => {
    if (p === '{terms}') return <DocLink key={i} doc="terms" />;
    if (p === '{privacy}') return <DocLink key={i} doc="privacy" label={privacyLabel} />;
    if (p === '{cookies}') return <DocLink key={i} doc="cookies" />;
    return <Fragment key={i}>{p}</Fragment>;
  })}</>;
}

/** First run: the unticked box before «Create wallet» / «Import». */
export function LegalConsent({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  useLang();
  return (
    <label className="check legal-consent">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span><LegalText text={t('legal.consent')} privacyLabel={t('legal.privacyWith')} />
        {getLang() !== 'en' && <span className="small muted"> {t('legal.enOnly')}</span>}</span>
    </label>
  );
}

/** Main screen: once per new version of the documents (or once for a wallet made before they existed). Never blocks. */
export function LegalNotice() {
  useLang();
  const [kind, setKind] = useState<'none' | 'first' | 'updated'>('none');
  useEffect(() => { let on = true; void getAccepted().then((a) => { if (on) setKind(noticeKind(a)); }); return () => { on = false; }; }, []);
  if (kind === 'none') return null;
  return (
    <div className="screen" style={{ paddingBottom: 0 }}>
      <div className="plate info small legal-notice" role="status">
        <b>{t('legal.noticeTitle')}</b>
        <div><LegalText text={t(kind === 'first' ? 'legal.noticeFirst' : 'legal.noticeUpdated', { v: LEGAL_VERSION })} />
          {getLang() !== 'en' && <> {t('legal.enOnly')}</>}</div>
        <div className="row"><span className="grow" /><button className="btn sm primary" onClick={() => void acceptCurrent().then(() => setKind('none'))}>{t('legal.noticeOk')}</button></div>
      </div>
    </div>
  );
}

/** Settings → «About the wallet»: documents, accepted version, extension version, licence, source code. */
export function AboutCard({ version, extensionId }: { version: string; extensionId?: string }) {
  useLang();
  const [acc, setAcc] = useState<LegalAccepted | null>(null);
  useEffect(() => { let on = true; void getAccepted().then((a) => { if (on) setAcc(a); }); return () => { on = false; }; }, []);
  return (
    <div className="card about-card">
      <h2>{t('legal.about')}</h2>
      <div className="small">{t('settings.extension', { v: version })}{extensionId ? <> · id <span className="mono">{extensionId}</span></> : null}</div>
      <h3>{t('legal.docs')}</h3>
      <ul className="legal-links">
        {(['terms', 'privacy', 'cookies'] as LegalDoc[]).map((d) => <li key={d}><DocLink doc={d} /> <I.externalLink size={12} /></li>)}
      </ul>
      <div className="small muted">{acc && acc.rev >= 1 ? t('legal.acceptedAt', { v: acc.version, date: fmtDateTime(acc.at, { day: '2-digit', month: '2-digit', year: 'numeric' }) }) : t('legal.notAccepted')}{getLang() !== 'en' && <> · {t('legal.enOnly')}</>}</div>
      <ul className="legal-links" style={{ marginTop: 10 }}>
        <li><a className="link" href={LICENSE_URL} target="_blank" rel="noopener noreferrer">{t('legal.license')}</a> <I.externalLink size={12} /></li>
        <li><a className="link" href={SOURCE_URL} target="_blank" rel="noopener noreferrer">{t('legal.source')}</a> <I.externalLink size={12} /></li>
      </ul>
      <div className="small subtle">{t('legal.publisher')}</div>
    </div>
  );
}
