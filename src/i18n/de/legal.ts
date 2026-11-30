// 0.3.21: Terms of Use, Privacy Policy and Cookie Policy (links to the site; the documents are in English only).
import type { legal as R } from '../ru/legal';
import type { Entry } from '..';

export const legal: { [K in keyof typeof R]: Entry } = {
  'legal.consent': 'Ich akzeptiere die {terms} und habe die {privacy} gelesen.',
  'legal.terms': 'Nutzungsbedingungen',
  'legal.privacy': 'Datenschutzerklärung',
  'legal.privacyWith': 'Datenschutzerklärung',
  'legal.cookies': 'Cookie-Richtlinie',
  'legal.enOnly': 'Die Dokumente sind auf Englisch; es gilt die englische Fassung.',
  'legal.noticeTitle': 'Nutzungsbedingungen und Datenschutzerklärung',
  'legal.noticeFirst': 'Die {terms} und die {privacy} der Wallet sind veröffentlicht (Version {v}). Indem du die Wallet weiter nutzt, akzeptierst du sie.',
  'legal.noticeUpdated': 'Die {terms} und die {privacy} wurden aktualisiert (Version {v}). Indem du die Wallet weiter nutzt, akzeptierst du die neue Version.',
  'legal.noticeOk': 'Akzeptieren',
  'legal.about': 'Über die Wallet',
  'legal.docs': 'Dokumente',
  'legal.acceptedAt': 'Akzeptiert: Version {v}, {date}',
  'legal.notAccepted': 'Noch nicht akzeptiert',
  'legal.license': 'Open Source unter der Apache License 2.0',
  'legal.source': 'Quellcode auf GitHub',
  'legal.publisher': 'Herausgeber: FOXOKO LABS LTD',
};
