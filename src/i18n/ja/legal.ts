// 0.3.21: Terms of Use, Privacy Policy and Cookie Policy (links to the site; the documents are in English only).
import type { legal as R } from '../ru/legal';
import type { Entry } from '..';

export const legal: { [K in keyof typeof R]: Entry } = {
  'legal.consent': '{terms}に同意し、{privacy}を読みました。',
  'legal.terms': '利用規約',
  'legal.privacy': 'プライバシーポリシー',
  'legal.privacyWith': 'プライバシーポリシー',
  'legal.cookies': 'Cookie ポリシー',
  'legal.enOnly': '文書は英語のみです。英語版が適用されます。',
  'legal.noticeTitle': '利用規約とプライバシーポリシー',
  'legal.noticeFirst': 'ウォレットの{terms}と{privacy}を公開しました（バージョン {v}）。ウォレットを引き続き使用することで、これらに同意したものとみなされます。',
  'legal.noticeUpdated': '{terms}と{privacy}を更新しました（バージョン {v}）。ウォレットを引き続き使用することで、新しいバージョンに同意したものとみなされます。',
  'legal.noticeOk': '同意する',
  'legal.about': 'ウォレットについて',
  'legal.docs': '文書',
  'legal.acceptedAt': '同意済み：バージョン {v}、{date}',
  'legal.notAccepted': '未同意',
  'legal.license': 'Apache License 2.0 によるオープンソース',
  'legal.source': 'GitHub のソースコード',
  'legal.publisher': '発行元：FOXOKO LABS LTD',
};
