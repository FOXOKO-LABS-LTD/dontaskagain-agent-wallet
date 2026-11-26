// 0.3.15: «More» links to the user guide on the site (the same anchors in both languages).
import { getLang, type Lang } from '../i18n';

export const GUIDE_BASE = 'https://dontaskagain.xyz';

export type GuideAnchor = 'how' | 'signer' | 'ways' | 'install' | 'wallet' | 'connect-signer' | 'local-agent'
  | 'fingerprint' | 'chat-app' | 'first-request' | 'pause' | 'now' | 'faq';

/** https://dontaskagain.xyz[/ru]/guide/#<anchor> in the UI language. */
export function guideUrl(anchor: GuideAnchor, lang: Lang = getLang()): string {
  return `${GUIDE_BASE}${lang === 'ru' ? '/ru' : ''}/guide/#${anchor}`;
}

/** The access request form of the public Signer on the site. */
export function accessUrl(lang: Lang = getLang()): string {
  return `${GUIDE_BASE}${lang === 'ru' ? '/ru' : ''}/#access`;
}
