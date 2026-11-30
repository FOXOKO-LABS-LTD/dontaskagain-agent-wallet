import type { NameDict } from './types';

// Nome + aggettivo concordato: Delfino giallo, Lontra gialla. Esclusi: balena, foca, civetta, gufo, squalo, coniglio,
// farfalla (insulti, gergo, «gufare»).
export const it: NameDict = {
  order: 'noun-adj', sep: ' ',
  colors: {
    yellow: ['giallo', 'gialla'], orange: 'arancione', red: ['rosso', 'rossa'], pink: 'rosa', purple: 'viola', blue: 'blu',
    teal: 'turchese', green: 'verde', lime: 'verde lime',
  },
  animals: {
    dolphin: ['delfino', 'm'], otter: ['lontra', 'f'], penguin: ['pinguino', 'm'], panda: ['panda', 'm'], koala: ['koala', 'm'],
    fox: ['volpe', 'f'], hedgehog: ['riccio', 'm'], squirrel: ['scoiattolo', 'm'], beaver: ['castoro', 'm'],
    raccoon: ['procione', 'm'], lynx: ['lince', 'f'], tiger: ['tigre', 'f'], lion: ['leone', 'm'], giraffe: ['giraffa', 'f'],
    zebra: ['zebra', 'f'], elephant: ['elefante', 'm'], flamingo: ['fenicottero', 'm'], toucan: ['tucano', 'm'],
    hummingbird: ['colibrì', 'm'], swan: ['cigno', 'm'], heron: ['airone', 'm'], crane: ['gru', 'f'], falcon: ['falco', 'm'],
    octopus: ['polpo', 'm'], jellyfish: ['medusa', 'f'], seahorse: ['cavalluccio marino', 'm'], turtle: ['tartaruga', 'f'],
    bee: ['ape', 'f'], llama: ['lama', 'm'], kangaroo: ['canguro', 'm'], lemur: ['lemure', 'm'], narwhal: ['narvalo', 'm'],
    walrus: ['tricheco', 'm'],
  },
};
