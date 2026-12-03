import { languageRule, type LanguageRules } from "./language-rules";
import type { Dictionary, Rules } from "./model";
import { wordListLanguage, wordListLanguageAliases, type GameLanguage } from "./presets";
import type { DefinitionLanguage } from "./definitions";

export const grammalecteDownloadName = "fr.d61940ba";

export function isGrammalecte(name: string) {
  return /\bgrammalecte\b/i.test(name) || name === grammalecteDownloadName;
}

export type WordListDefaults = Partial<Record<GameLanguage, string | null>>;

export const builtInWordListDefaults: Readonly<WordListDefaults> = {
  en: "wordnik",
  "en-US": "wordnik",
};

// Library import accepts spellings understood by any preset for the language.
export const wordListImportRules = {
  da: "scrabble-da",
  de: "scrabble-de",
  nl: "scrabble-nl",
  nb: "scrabble-nb",
  nn: "wordfeud-nn",
  sv: "scrabble-sv",
} as const satisfies Record<string, LanguageRules>;

export const importedWordListLanguages = Object.keys(wordListImportRules) as
  (keyof typeof wordListImportRules)[];

export function consolidateWordListDefaults(defaults: Readonly<WordListDefaults>) {
  const shared = { ...defaults };
  for (const [alias, language] of Object.entries(wordListLanguageAliases)) {
    const previous = shared[alias as GameLanguage];
    if (previous !== undefined && shared[language] == null) shared[language] = previous;
    delete shared[alias as GameLanguage];
  }
  return shared;
}

export function defaultDictionary(
  dictionaries: readonly Dictionary[],
  language: GameLanguage,
  defaults: Readonly<WordListDefaults> = builtInWordListDefaults,
) {
  const id = consolidateWordListDefaults(defaults)[wordListLanguage(language)];
  return dictionaries.find((dictionary) =>
    dictionary.id === id && dictionaryMatchesLanguage(dictionary, language),
  );
}

export function dictionaryWordListLanguage(dictionary: Dictionary) {
  const language = dictionary.rules && languageRule(dictionary.rules)?.language;
  return language && wordListLanguage(language);
}

export function dictionaryMatchesLanguage(dictionary: Dictionary, language: GameLanguage) {
  if (dictionary.rules) return dictionaryWordListLanguage(dictionary) === wordListLanguage(language);
  return language === "en" || language === "en-US" || language === "en-GB" ||
    language === "fr" || language === "it";
}

export function dictionaryMatchesRules(dictionary: Dictionary, rules: Rules) {
  const language = languageRule(rules)?.language;
  return language ? dictionaryMatchesLanguage(dictionary, language) : !dictionary.rules;
}

export function dictionaryDefinitionLanguage(
  id: string,
  defaults: Readonly<WordListDefaults>,
): DefinitionLanguage | undefined {
  const english = defaults.en === id || defaults["en-US"] === id || defaults["en-GB"] === id;
  const french = defaults.fr === id;
  if (defaults.it === id || (english && french)) return undefined;
  if (french) return "fr";
  if (english || id === "enable" || id === "wordnik") return "en";
}
