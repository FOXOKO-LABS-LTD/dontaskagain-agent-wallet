// 0.3.21: Terms of Use, Privacy Policy and Cookie Policy (links to the site; the documents are in English only).
import type { legal as R } from '../ru/legal';
import type { Entry } from '..';

export const legal: { [K in keyof typeof R]: Entry } = {
  'legal.consent': 'Aceito os {terms} e li a {privacy}.',
  'legal.terms': 'Termos de Uso',
  'legal.privacy': 'Política de Privacidade',
  'legal.privacyWith': 'Política de Privacidade',
  'legal.cookies': 'Política de Cookies',
  'legal.enOnly': 'Os documentos estão em inglês; vale a versão em inglês.',
  'legal.noticeTitle': 'Termos de Uso e Política de Privacidade',
  'legal.noticeFirst': 'Os {terms} e a {privacy} da carteira foram publicados (versão {v}). Ao continuar usando a carteira, você os aceita.',
  'legal.noticeUpdated': 'Os {terms} e a {privacy} foram atualizados (versão {v}). Ao continuar usando a carteira, você aceita a nova versão.',
  'legal.noticeOk': 'Aceitar',
  'legal.about': 'Sobre a carteira',
  'legal.docs': 'Documentos',
  'legal.acceptedAt': 'Aceito: versão {v}, {date}',
  'legal.notAccepted': 'Ainda não aceito',
  'legal.license': 'Código aberto sob a Apache License 2.0',
  'legal.source': 'Código-fonte no GitHub',
  'legal.publisher': 'Editor: FOXOKO LABS LTD',
};
