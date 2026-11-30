// 0.3.21: Terms of Use, Privacy Policy and Cookie Policy (links to the site; the documents are in English only).
import type { legal as R } from '../ru/legal';
import type { Entry } from '..';

export const legal: { [K in keyof typeof R]: Entry } = {
  'legal.consent': 'Acepto los {terms} y he leído la {privacy}.',
  'legal.terms': 'Términos de uso',
  'legal.privacy': 'Política de privacidad',
  'legal.privacyWith': 'Política de privacidad',
  'legal.cookies': 'Política de cookies',
  'legal.enOnly': 'Los documentos están en inglés; rige la versión en inglés.',
  'legal.noticeTitle': 'Términos de uso y Política de privacidad',
  'legal.noticeFirst': 'Se publicaron los {terms} y la {privacy} de la billetera (versión {v}). Si sigues usando la billetera, los aceptas.',
  'legal.noticeUpdated': 'Se actualizaron los {terms} y la {privacy} (versión {v}). Si sigues usando la billetera, aceptas la nueva versión.',
  'legal.noticeOk': 'Aceptar',
  'legal.about': 'Acerca de la billetera',
  'legal.docs': 'Documentos',
  'legal.acceptedAt': 'Aceptado: versión {v}, {date}',
  'legal.notAccepted': 'Aún no aceptado',
  'legal.license': 'Código abierto con Apache License 2.0',
  'legal.source': 'Código fuente en GitHub',
  'legal.publisher': 'Editor: FOXOKO LABS LTD',
};
