import type { Dictionary } from "./model";
import type { GameLanguage } from "./presets";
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

export function defaultDictionary(
  dictionaries: readonly Dictionary[],
  language: GameLanguage,
  defaults: Readonly<WordListDefaults> = builtInWordListDefaults,
) {
  return dictionaries.find(({ id }) => id === defaults[language]);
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
