import type { NameDict } from './types';

// Left out: Beaver (slang). Blocked pairs: Blue Falcon (military slang), Pink Flamingo (a film title).
export const en: NameDict = {
  order: 'adj-noun', sep: ' ',
  colors: { yellow: 'Yellow', orange: 'Orange', red: 'Red', pink: 'Pink', purple: 'Purple', blue: 'Blue', teal: 'Teal', green: 'Green', lime: 'Lime' },
  animals: {
    shark: 'Shark', whale: 'Whale', dolphin: 'Dolphin', otter: 'Otter', seal: 'Seal', penguin: 'Penguin', owl: 'Owl', panda: 'Panda',
    koala: 'Koala', fox: 'Fox', rabbit: 'Rabbit', hedgehog: 'Hedgehog', squirrel: 'Squirrel', raccoon: 'Raccoon', lynx: 'Lynx',
    tiger: 'Tiger', lion: 'Lion', giraffe: 'Giraffe', zebra: 'Zebra', elephant: 'Elephant', flamingo: 'Flamingo', toucan: 'Toucan',
    hummingbird: 'Hummingbird', swan: 'Swan', heron: 'Heron', crane: 'Crane', falcon: 'Falcon', octopus: 'Octopus',
    jellyfish: 'Jellyfish', seahorse: 'Seahorse', turtle: 'Turtle', bee: 'Bee', butterfly: 'Butterfly', llama: 'Llama',
    kangaroo: 'Kangaroo', lemur: 'Lemur', narwhal: 'Narwhal', walrus: 'Walrus',
  },
  block: [['blue', 'falcon'], ['pink', 'flamingo']],
};
