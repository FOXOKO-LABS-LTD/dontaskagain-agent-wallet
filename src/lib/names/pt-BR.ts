import type { NameDict } from './types';

// Substantivo + adjetivo concordado: Tubarão amarelo, Coruja amarela. Fora: veado, baleia, foca (ofensas), leão
// (o Leão da Receita), tucano (símbolo partidário).
export const ptBR: NameDict = {
  order: 'noun-adj', sep: ' ',
  colors: {
    yellow: ['amarelo', 'amarela'], orange: 'laranja', red: ['vermelho', 'vermelha'], pink: 'rosa', purple: ['roxo', 'roxa'],
    blue: 'azul', teal: 'turquesa', green: 'verde', lime: 'verde-limão',
  },
  animals: {
    shark: ['tubarão', 'm'], dolphin: ['golfinho', 'm'], otter: ['lontra', 'f'], penguin: ['pinguim', 'm'], owl: ['coruja', 'f'],
    panda: ['panda', 'm'], koala: ['coala', 'm'], fox: ['raposa', 'f'], rabbit: ['coelho', 'm'], hedgehog: ['ouriço', 'm'],
    squirrel: ['esquilo', 'm'], beaver: ['castor', 'm'], raccoon: ['guaxinim', 'm'], lynx: ['lince', 'm'], tiger: ['tigre', 'm'],
    giraffe: ['girafa', 'f'], zebra: ['zebra', 'f'], elephant: ['elefante', 'm'], flamingo: ['flamingo', 'm'],
    hummingbird: ['beija-flor', 'm'], swan: ['cisne', 'm'], heron: ['garça', 'f'], falcon: ['falcão', 'm'], octopus: ['polvo', 'm'],
    jellyfish: ['água-viva', 'f'], seahorse: ['cavalo-marinho', 'm'], turtle: ['tartaruga', 'f'], bee: ['abelha', 'f'],
    butterfly: ['borboleta', 'f'], llama: ['lhama', 'f'], kangaroo: ['canguru', 'm'], lemur: ['lêmure', 'm'],
    narwhal: ['narval', 'm'], walrus: ['morsa', 'f'],
  },
};
