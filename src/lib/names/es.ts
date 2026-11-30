import type { NameDict } from './types';

// Sustantivo + adjetivo concordado: Tiburón amarillo, Jirafa amarilla. Fuera: ballena, foca, conejo, mariposa, pulpo
// (insultos o argot regional).
export const es: NameDict = {
  order: 'noun-adj', sep: ' ',
  colors: {
    yellow: ['amarillo', 'amarilla'], orange: 'naranja', red: ['rojo', 'roja'], pink: 'rosa', purple: ['morado', 'morada'],
    blue: 'azul', teal: 'turquesa', green: 'verde', lime: 'verde lima',
  },
  animals: {
    shark: ['tiburón', 'm'], dolphin: ['delfín', 'm'], otter: ['nutria', 'f'], penguin: ['pingüino', 'm'], owl: ['búho', 'm'],
    panda: ['panda', 'm'], koala: ['koala', 'm'], fox: ['zorro', 'm'], hedgehog: ['erizo', 'm'], squirrel: ['ardilla', 'f'],
    beaver: ['castor', 'm'], raccoon: ['mapache', 'm'], lynx: ['lince', 'm'], tiger: ['tigre', 'm'], lion: ['león', 'm'],
    giraffe: ['jirafa', 'f'], zebra: ['cebra', 'f'], elephant: ['elefante', 'm'], flamingo: ['flamenco', 'm'],
    toucan: ['tucán', 'm'], hummingbird: ['colibrí', 'm'], swan: ['cisne', 'm'], heron: ['garza', 'f'], crane: ['grulla', 'f'],
    falcon: ['halcón', 'm'], jellyfish: ['medusa', 'f'], seahorse: ['caballito de mar', 'm'], turtle: ['tortuga', 'f'],
    bee: ['abeja', 'f'], llama: ['llama', 'f'], kangaroo: ['canguro', 'm'], lemur: ['lémur', 'm'], narwhal: ['narval', 'm'],
    walrus: ['morsa', 'f'],
  },
};
