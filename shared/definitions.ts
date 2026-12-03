import { normalizeWord, playableWord } from "./alphabet";
import { gameWordLanguage, type Rules } from "./model";
import { wordListImportRules, wordListLanguage } from "./presets";

export const definitionLanguages = ["en", "fr", "da", "de", "nb", "nl", "nn", "sv"] as const;
export type DefinitionLanguage = (typeof definitionLanguages)[number];

export function isDefinitionLanguage(language: string): language is DefinitionLanguage {
  return definitionLanguages.some((supported) => supported === language);
}

export interface WordDefinition {
  source: string;
  spelling: string;
  headword: string;
  partOfSpeech: string;
  glosses: string[];
  sourceUrl: string | null;
  license: string | null;
}

export interface DefinitionLookup {
  available: boolean;
  entries: WordDefinition[][];
  // Aligned with the requested spellings. Null means no estimate.
  wordFrequencyZipf?: (number | null)[];
  wordFamiliarity?: (number | null)[];
}

export function definitionSpelling(word: string) {
  return word.trim().normalize("NFC").toLowerCase().replaceAll("’", "'");
}

export function definitionTileKey(word: string, language: DefinitionLanguage = "en") {
  const rules = wordListImportRules[language];
  if (rules) {
    const normalized = normalizeWord(word, rules);
    return playableWord(normalized, rules) ? normalized.toLowerCase() : null;
  }
  const key = definitionSpelling(word)
    .replaceAll("œ", "oe")
    .replaceAll("æ", "ae")
    .normalize("NFD")
    .replace(/\p{M}/gu, "");
  return /^[a-z]{2,25}$/.test(key) ? key : null;
}

export function definitionLanguageForRules(
  rules: Rules,
): DefinitionLanguage | undefined {
  const language = wordListLanguage(gameWordLanguage(rules));
  return isDefinitionLanguage(language) ? language : undefined;
}
