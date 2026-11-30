import type { NameDict } from './types';

// Nom + adjectif accordé : Requin jaune, Baleine verte. Couleurs tirées d'un nom (orange) et composées (vert clair)
// invariables. Exclus : phoque, blaireau, grue (homophonie, argot).
export const fr: NameDict = {
  order: 'noun-adj', sep: ' ',
  colors: {
    yellow: 'jaune', orange: 'orange', red: 'rouge', pink: 'rose', purple: ['violet', 'violette'], blue: ['bleu', 'bleue'],
    teal: 'turquoise', green: ['vert', 'verte'], lime: 'vert clair',
  },
  animals: {
    shark: ['requin', 'm'], whale: ['baleine', 'f'], dolphin: ['dauphin', 'm'], otter: ['loutre', 'f'], penguin: ['pingouin', 'm'],
    owl: ['hibou', 'm'], panda: ['panda', 'm'], koala: ['koala', 'm'], fox: ['renard', 'm'], rabbit: ['lapin', 'm'],
    hedgehog: ['hérisson', 'm'], squirrel: ['écureuil', 'm'], beaver: ['castor', 'm'], raccoon: ['raton laveur', 'm'],
    lynx: ['lynx', 'm'], tiger: ['tigre', 'm'], lion: ['lion', 'm'], giraffe: ['girafe', 'f'], zebra: ['zèbre', 'm'],
    elephant: ['éléphant', 'm'], flamingo: ['flamant', 'm'], toucan: ['toucan', 'm'], hummingbird: ['colibri', 'm'],
    swan: ['cygne', 'm'], heron: ['héron', 'm'], falcon: ['faucon', 'm'], octopus: ['pieuvre', 'f'], jellyfish: ['méduse', 'f'],
    seahorse: ['hippocampe', 'm'], turtle: ['tortue', 'f'], bee: ['abeille', 'f'], butterfly: ['papillon', 'm'],
    llama: ['lama', 'm'], kangaroo: ['kangourou', 'm'], lemur: ['lémurien', 'm'], narwhal: ['narval', 'm'], walrus: ['morse', 'm'],
  },
};
