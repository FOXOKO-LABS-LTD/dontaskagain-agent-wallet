import type { NameDict } from './types';

// 관형어 + 명사: 노란 상어. 제외: 여우(비하), 너구리(상품명), 무당벌레, 곰.
export const ko: NameDict = {
  order: 'adj-noun', sep: ' ',
  colors: { yellow: '노란', orange: '주황', red: '빨간', pink: '분홍', purple: '보라', blue: '파란', teal: '청록', green: '초록', lime: '연두' },
  animals: {
    shark: '상어', whale: '고래', dolphin: '돌고래', otter: '수달', seal: '물범', penguin: '펭귄', owl: '부엉이', panda: '판다',
    koala: '코알라', rabbit: '토끼', hedgehog: '고슴도치', squirrel: '다람쥐', beaver: '비버', lynx: '스라소니', tiger: '호랑이',
    lion: '사자', giraffe: '기린', zebra: '얼룩말', elephant: '코끼리', flamingo: '홍학', hummingbird: '벌새', heron: '왜가리',
    crane: '두루미', falcon: '매', octopus: '문어', jellyfish: '해파리', seahorse: '해마', turtle: '거북이', bee: '꿀벌',
    butterfly: '나비', llama: '알파카', kangaroo: '캥거루', narwhal: '일각고래', walrus: '바다코끼리',
  },
};
