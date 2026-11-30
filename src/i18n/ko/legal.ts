import type { legal as R } from '../ru/legal';
import type { Entry } from '..';

// 0.3.21: Terms of Use, Privacy Policy and Cookie Policy (links to the site; the documents are in English only).
export const legal: { [K in keyof typeof R]: Entry } = {
  'legal.consent': '{terms}에 동의하며 {privacy}을 읽었습니다.',
  'legal.terms': '이용약관',
  'legal.privacy': '개인정보 처리방침',
  'legal.privacyWith': '개인정보 처리방침',
  'legal.cookies': '쿠키 정책',
  'legal.enOnly': '문서는 영어로 제공되며, 영어 원문이 적용됩니다.',
  'legal.noticeTitle': '이용약관 및 개인정보 처리방침',
  'legal.noticeFirst': '지갑의 {terms} 및 {privacy}이 게시되었습니다(버전 {v}). 지갑을 계속 사용하면 이에 동의하는 것으로 간주됩니다.',
  'legal.noticeUpdated': '{terms} 및 {privacy}이 업데이트되었습니다(버전 {v}). 지갑을 계속 사용하면 새 버전에 동의하는 것으로 간주됩니다.',
  'legal.noticeOk': '동의',
  'legal.about': '지갑 정보',
  'legal.docs': '문서',
  'legal.acceptedAt': '동의함: 버전 {v}, {date}',
  'legal.notAccepted': '아직 동의하지 않음',
  'legal.license': 'Apache License 2.0 오픈 소스',
  'legal.source': 'GitHub의 소스 코드',
  'legal.publisher': '게시자: FOXOKO LABS LTD',
};
