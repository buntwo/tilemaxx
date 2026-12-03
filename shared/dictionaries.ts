import { languageRule, type LanguageRules } from "./language-rules";
import { gameWordLanguage, type Dictionary, type Rules } from "./model";
import { wordListLanguage, wordListLanguageAliases, wordListImportRules, type GameLanguage } from "./presets";
import { isDefinitionLanguage, type DefinitionLanguage } from "./definitions";

export const grammalecteDownloadName = "fr.d61940ba";
export const wordListUploadLimitMB = 25;
export const wordListUploadLimitBytes = wordListUploadLimitMB * 1_000_000;

export function isGrammalecte(name: string) {
  return /\bgrammalecte\b/i.test(name) || name === grammalecteDownloadName;
}

export type WordListDefaults = Partial<Record<GameLanguage, string | null>>;

export const builtInWordListDefaults: Readonly<WordListDefaults> = {
  en: "wordnik",
  "en-US": "wordnik",
};

export { wordListImportRules };

export type ImportedWordListLanguage = keyof typeof wordListImportRules;
export const importedWordListLanguages = Object.keys(wordListImportRules) as ImportedWordListLanguage[];

export function consolidateWordListDefaults(defaults: Readonly<WordListDefaults>) {
  const shared = { ...defaults };
  if (shared["en-US"] === undefined && shared.en !== undefined) shared["en-US"] = shared.en;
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

export function dictionaryWordListLanguage(dictionary: Dictionary): ImportedWordListLanguage | undefined {
  if (dictionary.language) return dictionary.language;
  const language = dictionary.rules && languageRule(dictionary.rules)?.language;
  return language && (wordListLanguage(language) as ImportedWordListLanguage);
}

export function dictionaryMatchesLanguage(dictionary: Dictionary, language: GameLanguage) {
  const requested = language === "en-US" || language === "en-GB" ? "en" : wordListLanguage(language);
  const tagged = dictionaryWordListLanguage(dictionary);
  if (tagged) return tagged === requested;
  return requested === "en" || requested === "fr" || requested === "it";
}

export function dictionaryMatchesRules(dictionary: Dictionary, rules: Rules) {
  return dictionaryMatchesLanguage(dictionary, gameWordLanguage(rules));
}

export function dictionaryDefinitionLanguage(
  dictionary: Dictionary,
  defaults: Readonly<WordListDefaults>,
): DefinitionLanguage | undefined {
  const language = dictionaryWordListLanguage(dictionary);
  if (language) return isDefinitionLanguage(language) ? language : undefined;
  const { id } = dictionary;
  const english = defaults.en === id || defaults["en-US"] === id || defaults["en-GB"] === id;
  const french = defaults.fr === id;
  if (defaults.it === id || (english && french)) return undefined;
  if (french) return "fr";
  if (english || id === "enable" || id === "wordnik") return "en";
}
