// 0.3.15: «More» links to the user guide on the site (the same anchors in every language).
import { getLang, type Lang } from '../i18n';

export const GUIDE_BASE = 'https://dontaskagain.xyz';

export type GuideAnchor = 'how' | 'signer' | 'ways' | 'install' | 'wallet' | 'connect-signer' | 'local-agent'
  | 'fingerprint' | 'chat-app' | 'first-request' | 'pause' | 'now' | 'faq';

/** The site's language prefix: «» for English, «/ru», «/de», «/zh-cn», «/pt-br»… (the site keeps paths lower-case). */
export const sitePrefix = (lang: Lang): string => (lang === 'en' ? '' : `/${lang.toLowerCase()}`);

/** https://dontaskagain.xyz[/<lang>]/guide/#<anchor> in the UI language. */
export function guideUrl(anchor: GuideAnchor, lang: Lang = getLang()): string {
  return `${GUIDE_BASE}${sitePrefix(lang)}/guide/#${anchor}`;
}

/** The access request form of the public Signer on the site. */
export function accessUrl(lang: Lang = getLang()): string {
  return `${GUIDE_BASE}${sitePrefix(lang)}/#access`;
}

/** 0.3.30: «What's new» after an update — the user guide in the UI language. */
export function whatsNewUrl(lang: Lang = getLang()): string {
  return `${GUIDE_BASE}${sitePrefix(lang)}/guide/`;
}
