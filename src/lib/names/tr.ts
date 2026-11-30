import type { NameDict } from './types';

// Sıfat + isim, cinsiyet yok. Alınmayanlar: baykuş (uğursuzluk), ayı (hakaret), kurt (siyasi simge).
export const tr: NameDict = {
  order: 'adj-noun', sep: ' ',
  colors: { yellow: 'Sarı', orange: 'Turuncu', red: 'Kırmızı', pink: 'Pembe', purple: 'Mor', blue: 'Mavi', teal: 'Turkuaz', green: 'Yeşil', lime: 'Fıstık Yeşili' },
  animals: {
    shark: 'Köpekbalığı', dolphin: 'Yunus', otter: 'Su Samuru', seal: 'Fok', penguin: 'Penguen', panda: 'Panda', koala: 'Koala',
    fox: 'Tilki', rabbit: 'Tavşan', hedgehog: 'Kirpi', squirrel: 'Sincap', beaver: 'Kunduz', raccoon: 'Rakun', lynx: 'Vaşak',
    tiger: 'Kaplan', lion: 'Aslan', giraffe: 'Zürafa', zebra: 'Zebra', elephant: 'Fil', flamingo: 'Flamingo', toucan: 'Tukan',
    hummingbird: 'Sinekkuşu', swan: 'Kuğu', heron: 'Balıkçıl', crane: 'Turna', falcon: 'Şahin', octopus: 'Ahtapot',
    jellyfish: 'Denizanası', seahorse: 'Denizatı', turtle: 'Kaplumbağa', bee: 'Arı', butterfly: 'Kelebek', llama: 'Lama',
    kangaroo: 'Kanguru', lemur: 'Lemur', walrus: 'Mors',
  },
};
