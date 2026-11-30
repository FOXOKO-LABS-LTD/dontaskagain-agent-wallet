// 0.3.21: Terms of Use, Privacy Policy and Cookie Policy (links to the site; the documents are in English only).
import type { legal as R } from '../ru/legal';
import type { Entry } from '..';

export const legal: { [K in keyof typeof R]: Entry } = {
  'legal.consent': 'Accetto i {terms} e ho letto l\'{privacy}.',
  'legal.terms': 'Termini di utilizzo',
  'legal.privacy': 'Informativa sulla privacy',
  'legal.privacyWith': 'Informativa sulla privacy',
  'legal.cookies': 'Informativa sui cookie',
  'legal.enOnly': 'I documenti sono in inglese; vale la versione inglese.',
  'legal.noticeTitle': 'Termini di utilizzo e Informativa sulla privacy',
  'legal.noticeFirst': 'I {terms} e l\'{privacy} del wallet sono stati pubblicati (versione {v}). Continuando a usare il wallet, li accetti.',
  'legal.noticeUpdated': 'I {terms} e l\'{privacy} sono stati aggiornati (versione {v}). Continuando a usare il wallet, accetti la nuova versione.',
  'legal.noticeOk': 'Accetto',
  'legal.about': 'Informazioni sul wallet',
  'legal.docs': 'Documenti',
  'legal.acceptedAt': 'Accettati: versione {v}, {date}',
  'legal.notAccepted': 'Non ancora accettati',
  'legal.license': 'Open source con licenza Apache License 2.0',
  'legal.source': 'Codice sorgente su GitHub',
  'legal.publisher': 'Editore: FOXOKO LABS LTD',
};
