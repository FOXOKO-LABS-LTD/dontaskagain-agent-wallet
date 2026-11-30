import type { legal as R } from '../ru/legal';
import type { Entry } from '..';

// 0.3.21: Terms of Use, Privacy Policy and Cookie Policy (links to the site; the documents are in English only).
export const legal: { [K in keyof typeof R]: Entry } = {
  'legal.consent': '{terms} metnini kabul ediyorum ve {privacy} metnini okudum.',
  'legal.terms': 'Kullanım Koşulları',
  'legal.privacy': 'Gizlilik Politikası',
  'legal.privacyWith': 'Gizlilik Politikası',
  'legal.cookies': 'Çerez Politikası',
  'legal.enOnly': 'Belgeler İngilizcedir; İngilizce metin geçerlidir.',
  'legal.noticeTitle': 'Kullanım Koşulları ve Gizlilik Politikası',
  'legal.noticeFirst': 'Cüzdanın {terms} ve {privacy} metinleri yayımlandı (sürüm {v}). Cüzdanı kullanmaya devam ederek bunları kabul etmiş olursunuz.',
  'legal.noticeUpdated': '{terms} ve {privacy} metinleri güncellendi (sürüm {v}). Cüzdanı kullanmaya devam ederek yeni sürümü kabul etmiş olursunuz.',
  'legal.noticeOk': 'Kabul et',
  'legal.about': 'Cüzdan hakkında',
  'legal.docs': 'Belgeler',
  'legal.acceptedAt': 'Kabul edildi: sürüm {v}, {date}',
  'legal.notAccepted': 'Henüz kabul edilmedi',
  'legal.license': 'Apache License 2.0 altında açık kaynak',
  'legal.source': 'GitHub’da kaynak kodu',
  'legal.publisher': 'Yayıncı: FOXOKO LABS LTD',
};
