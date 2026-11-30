// 0.3.21: Terms of Use, Privacy Policy and Cookie Policy (links to the site; the documents are in English only).
import type { legal as R } from '../ru/legal';
import type { Entry } from '..';

export const legal: { [K in keyof typeof R]: Entry } = {
  'legal.consent': 'Tôi chấp nhận {terms} và đã đọc {privacy}.',
  'legal.terms': 'Điều khoản sử dụng',
  'legal.privacy': 'Chính sách quyền riêng tư',
  'legal.privacyWith': 'Chính sách quyền riêng tư',
  'legal.cookies': 'Chính sách cookie',
  'legal.enOnly': 'Các tài liệu bằng tiếng Anh; bản tiếng Anh có hiệu lực.',
  'legal.noticeTitle': 'Điều khoản sử dụng và Chính sách quyền riêng tư',
  'legal.noticeFirst': '{terms} và {privacy} của ví đã được công bố (phiên bản {v}). Khi tiếp tục dùng ví, bạn chấp nhận các tài liệu này.',
  'legal.noticeUpdated': '{terms} và {privacy} đã được cập nhật (phiên bản {v}). Khi tiếp tục dùng ví, bạn chấp nhận phiên bản mới.',
  'legal.noticeOk': 'Chấp nhận',
  'legal.about': 'Về ví',
  'legal.docs': 'Tài liệu',
  'legal.acceptedAt': 'Đã chấp nhận: phiên bản {v}, {date}',
  'legal.notAccepted': 'Chưa chấp nhận',
  'legal.license': 'Mã nguồn mở theo Apache License 2.0',
  'legal.source': 'Mã nguồn trên GitHub',
  'legal.publisher': 'Nhà phát hành: FOXOKO LABS LTD',
};
