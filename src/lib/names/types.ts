// Friendly account names (0.3.29; 0.3.30: picked by unique-names-generator from these dictionaries): «colour + animal».

/** The colour words of the names (0.3.30: independent of the avatar, which is coloured by its phrase). */
export const COLOR_IDS = ['yellow', 'orange', 'red', 'pink', 'purple', 'blue', 'teal', 'green', 'lime'] as const;
export type HueId = typeof COLOR_IDS[number];

export type Gender = 'm' | 'f' | 'n';
/** An adjective: one form for every gender, or [masculine, feminine, neuter] (neuter defaults to masculine). */
export type Adj = string | [string, string, string?];
/** A noun: the word alone (no gender in the language), or [word, gender]. */
export type Noun = string | [string, Gender];

export interface NameDict {
  /** adj-noun: «Yellow Shark», «Жёлтая акула», «黄色いサメ»; noun-adj: «Requin jaune», «Cá mập vàng» */
  order: 'adj-noun' | 'noun-adj';
  /** between the words: ' ', or '' for Chinese and Japanese */
  sep: string;
  colors: Record<HueId, Adj>;
  /** animal id → the word. The ids are shared (the same id in every language), the lists are not: a language leaves
   * out an animal whose word is an insult, slang or a brand there (each dictionary says what it left out and why). */
  animals: Record<string, Noun>;
  /** colour + animal pairs that read badly in this language (on top of the shared ones in index.ts) */
  block?: [HueId, string][];
}
