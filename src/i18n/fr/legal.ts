// 0.3.21: Terms of Use, Privacy Policy and Cookie Policy (links to the site; the documents are in English only).
import type { legal as R } from '../ru/legal';
import type { Entry } from '..';

export const legal: { [K in keyof typeof R]: Entry } = {
  'legal.consent': 'J’accepte les {terms} et j’ai pris connaissance de la {privacy}.',
  'legal.terms': 'Conditions d’utilisation',
  'legal.privacy': 'Politique de confidentialité',
  'legal.privacyWith': 'Politique de confidentialité',
  'legal.cookies': 'Politique relative aux cookies',
  'legal.enOnly': 'Les documents sont en anglais ; la version anglaise fait foi.',
  'legal.noticeTitle': 'Conditions d’utilisation et Politique de confidentialité',
  'legal.noticeFirst': 'Les {terms} et la {privacy} du portefeuille sont publiées (version {v}). En continuant à utiliser le portefeuille, vous les acceptez.',
  'legal.noticeUpdated': 'Les {terms} et la {privacy} ont été mises à jour (version {v}). En continuant à utiliser le portefeuille, vous acceptez la nouvelle version.',
  'legal.noticeOk': 'Accepter',
  'legal.about': 'À propos du portefeuille',
  'legal.docs': 'Documents',
  'legal.acceptedAt': 'Acceptées : version {v}, {date}',
  'legal.notAccepted': 'Pas encore acceptées',
  'legal.license': 'Open source sous Apache License 2.0',
  'legal.source': 'Code source sur GitHub',
  'legal.publisher': 'Éditeur : FOXOKO LABS LTD',
};
