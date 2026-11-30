import type { NameDict } from './types';

// Starke Adjektivendung ohne Artikel: Gelber Hai (m), Gelbe Eule (f), Gelbes Zebra (n). Nicht dabei: Marienkäfer
// (religiöses Wort). Gesperrt: Roter Falke (Jugendverband).
export const de: NameDict = {
  order: 'adj-noun', sep: ' ',
  colors: {
    yellow: ['Gelber', 'Gelbe', 'Gelbes'], orange: ['Oranger', 'Orange', 'Oranges'], red: ['Roter', 'Rote', 'Rotes'],
    pink: ['Pinker', 'Pinke', 'Pinkes'], purple: ['Violetter', 'Violette', 'Violettes'], blue: ['Blauer', 'Blaue', 'Blaues'],
    teal: ['Türkiser', 'Türkise', 'Türkises'], green: ['Grüner', 'Grüne', 'Grünes'], lime: ['Hellgrüner', 'Hellgrüne', 'Hellgrünes'],
  },
  animals: {
    shark: ['Hai', 'm'], whale: ['Wal', 'm'], dolphin: ['Delfin', 'm'], otter: ['Otter', 'm'], seal: ['Robbe', 'f'],
    penguin: ['Pinguin', 'm'], owl: ['Eule', 'f'], panda: ['Panda', 'm'], koala: ['Koala', 'm'], fox: ['Fuchs', 'm'],
    rabbit: ['Hase', 'm'], hedgehog: ['Igel', 'm'], squirrel: ['Eichhörnchen', 'n'], beaver: ['Biber', 'm'],
    raccoon: ['Waschbär', 'm'], lynx: ['Luchs', 'm'], tiger: ['Tiger', 'm'], lion: ['Löwe', 'm'], giraffe: ['Giraffe', 'f'],
    zebra: ['Zebra', 'n'], elephant: ['Elefant', 'm'], flamingo: ['Flamingo', 'm'], toucan: ['Tukan', 'm'],
    hummingbird: ['Kolibri', 'm'], swan: ['Schwan', 'm'], heron: ['Reiher', 'm'], crane: ['Kranich', 'm'], falcon: ['Falke', 'm'],
    octopus: ['Krake', 'm'], jellyfish: ['Qualle', 'f'], seahorse: ['Seepferdchen', 'n'], turtle: ['Schildkröte', 'f'],
    bee: ['Biene', 'f'], butterfly: ['Schmetterling', 'm'], llama: ['Lama', 'n'], kangaroo: ['Känguru', 'n'],
    lemur: ['Lemur', 'm'], narwhal: ['Narwal', 'm'], walrus: ['Walross', 'n'],
  },
  block: [['red', 'falcon']],
};
