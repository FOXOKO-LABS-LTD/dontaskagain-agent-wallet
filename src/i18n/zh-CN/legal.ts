import type { legal as R } from '../ru/legal';
import type { Entry } from '..';

// 0.3.21: Terms of Use, Privacy Policy and Cookie Policy (links to the site; the documents are in English only).
export const legal: { [K in keyof typeof R]: Entry } = {
  'legal.consent': '我接受{terms}，并已阅读{privacy}。',
  'legal.terms': '使用条款',
  'legal.privacy': '隐私政策',
  'legal.privacyWith': '隐私政策',
  'legal.cookies': 'Cookie 政策',
  'legal.enOnly': '这些文件仅提供英文版，以英文版为准。',
  'legal.noticeTitle': '使用条款和隐私政策',
  'legal.noticeFirst': '本钱包的{terms}和{privacy}已发布（版本 {v}）。继续使用本钱包即表示你接受它们。',
  'legal.noticeUpdated': '{terms}和{privacy}已更新（版本 {v}）。继续使用本钱包即表示你接受新版本。',
  'legal.noticeOk': '接受',
  'legal.about': '关于本钱包',
  'legal.docs': '文件',
  'legal.acceptedAt': '已接受：版本 {v}，{date}',
  'legal.notAccepted': '尚未接受',
  'legal.license': '基于 Apache License 2.0 开源',
  'legal.source': 'GitHub 上的源代码',
  'legal.publisher': '发布方：FOXOKO LABS LTD',
};
