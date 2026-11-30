import type { NameDict } from './types';

// Danh từ + tính từ, không có giống. Không dùng: cú (điềm xấu), bướm và các tên có «chim» ngoài chim cánh cụt (tiếng
// lóng). Chặn: Hồng hạc hồng (lặp từ).
export const vi: NameDict = {
  order: 'noun-adj', sep: ' ',
  colors: { yellow: 'vàng', orange: 'cam', red: 'đỏ', pink: 'hồng', purple: 'tím', blue: 'xanh dương', teal: 'xanh ngọc', green: 'xanh lá', lime: 'xanh chanh' },
  animals: {
    shark: 'Cá mập', whale: 'Cá voi', dolphin: 'Cá heo', otter: 'Rái cá', seal: 'Hải cẩu', penguin: 'Chim cánh cụt',
    panda: 'Gấu trúc', koala: 'Gấu túi', fox: 'Cáo', rabbit: 'Thỏ', hedgehog: 'Nhím', squirrel: 'Sóc', beaver: 'Hải ly',
    raccoon: 'Gấu mèo', lynx: 'Linh miêu', tiger: 'Hổ', lion: 'Sư tử', giraffe: 'Hươu cao cổ', zebra: 'Ngựa vằn', elephant: 'Voi',
    flamingo: 'Hồng hạc', swan: 'Thiên nga', heron: 'Diệc', crane: 'Sếu', octopus: 'Bạch tuộc', jellyfish: 'Sứa',
    seahorse: 'Cá ngựa', turtle: 'Rùa', bee: 'Ong', kangaroo: 'Chuột túi', lemur: 'Vượn cáo', walrus: 'Hải mã',
  },
  block: [['pink', 'flamingo']],
};
