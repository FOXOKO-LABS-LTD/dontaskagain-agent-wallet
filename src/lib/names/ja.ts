import type { NameDict } from './types';

// 形容詞+名詞、区切りなし：黄色いサメ。使わない：サギ（詐欺と同音）、タコ・カモ（悪口）。ブロック：赤いキツネ（商品名）。
export const ja: NameDict = {
  order: 'adj-noun', sep: '',
  colors: { yellow: '黄色い', orange: 'オレンジの', red: '赤い', pink: 'ピンクの', purple: '紫の', blue: '青い', teal: '青緑の', green: '緑の', lime: '黄緑の' },
  animals: {
    shark: 'サメ', whale: 'クジラ', dolphin: 'イルカ', otter: 'カワウソ', seal: 'アザラシ', penguin: 'ペンギン', owl: 'フクロウ',
    panda: 'パンダ', koala: 'コアラ', fox: 'キツネ', rabbit: 'ウサギ', hedgehog: 'ハリネズミ', squirrel: 'リス', beaver: 'ビーバー',
    raccoon: 'アライグマ', tiger: 'トラ', lion: 'ライオン', giraffe: 'キリン', zebra: 'シマウマ', elephant: 'ゾウ',
    flamingo: 'フラミンゴ', toucan: 'オオハシ', hummingbird: 'ハチドリ', swan: 'ハクチョウ', crane: 'ツル', falcon: 'ハヤブサ',
    jellyfish: 'クラゲ', seahorse: 'タツノオトシゴ', turtle: 'カメ', bee: 'ミツバチ', butterfly: 'チョウ', llama: 'アルパカ',
    kangaroo: 'カンガルー', narwhal: 'イッカク', walrus: 'セイウチ', sea_otter: 'ラッコ',
  },
  block: [['red', 'fox']],
};
