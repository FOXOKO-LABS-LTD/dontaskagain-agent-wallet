import type { NameDict } from './types';

// 颜色 + 动物，不加空格：金色海豚。黄色用「金色」（「黄色」有色情含义）。不用：乌龟、兔子、狐狸、猫头鹰、羊驼、鸭、鸡（俚语或不吉利）。
export const zhCN: NameDict = {
  order: 'adj-noun', sep: '',
  colors: { yellow: '金色', orange: '橙色', red: '红色', pink: '粉色', purple: '紫色', blue: '蓝色', teal: '青色', green: '绿色', lime: '青柠色' },
  animals: {
    shark: '鲨鱼', whale: '鲸鱼', dolphin: '海豚', otter: '水獭', seal: '海豹', penguin: '企鹅', panda: '熊猫', koala: '考拉',
    hedgehog: '刺猬', squirrel: '松鼠', beaver: '河狸', raccoon: '浣熊', lynx: '猞猁', tiger: '老虎', lion: '狮子',
    giraffe: '长颈鹿', zebra: '斑马', elephant: '大象', flamingo: '火烈鸟', toucan: '巨嘴鸟', hummingbird: '蜂鸟', swan: '天鹅',
    heron: '苍鹭', falcon: '猎鹰', octopus: '章鱼', jellyfish: '水母', seahorse: '海马', bee: '蜜蜂', butterfly: '蝴蝶',
    kangaroo: '袋鼠', lemur: '狐猴', narwhal: '独角鲸', walrus: '海象',
  },
};
