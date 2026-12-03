import {
  languageRule,
  languageRules,
  type LanguageRules,
} from "./language-rules";

export const LATIN_LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const vowels = "AEIOUYÄÅÆÖØÜ";

export function alphabetFor(rules = "scrabble") {
  const rule = languageRule(rules);
  return rule ? alphabets[rules as LanguageRules] : latinAlphabet;
}

function createAlphabet(rules?: LanguageRules) {
  const rule = rules ? languageRules[rules] : undefined;
  // Keep code order identical to string sort order in the DAWG builder.
  const natural = rule
    ? Object.keys(rule.scores).sort().join("")
    : LATIN_LETTERS;
  const letters = [...natural, ...(rule?.blankOnly ?? "")].sort().join("");
  if (letters.length > 32)
    throw new Error("Tile alphabets support at most 32 letters.");
  const codes = new Int8Array(256).fill(-1);
  for (let i = 0; i < letters.length; i++) codes[letters.charCodeAt(i)] = i;
  const count = letters.length;
  return {
    rules: rules ?? "scrabble",
    natural,
    letters,
    count,
    all: count === 32 ? -1 : (1 << count) - 1,
    placementLetters: letters + letters.toLowerCase(),
    physical: [...letters, "?"],
    code: (letter: string) =>
      letter.length === 1 ? (codes[letter.charCodeAt(0)] ?? -1) : -1,
    codeAt: (word: string, index: number) =>
      codes[word.charCodeAt(index)] ?? -1,
    vowel: (letter: string) => (rule ? vowels : "AEIOU").includes(letter),
  };
}
const latinAlphabet = createAlphabet();
const alphabets = Object.fromEntries(
  (Object.keys(languageRules) as LanguageRules[]).map((rules) => [
    rules,
    createAlphabet(rules),
  ]),
) as Record<LanguageRules, ReturnType<typeof createAlphabet>>;

export function normalizeWord(text: string, rules = "scrabble") {
  const alphabet = alphabetFor(rules);
  const fold = languageRule(rules)?.fold;
  let word = text.trim().normalize("NFC");
  if (fold === "german") word = word.replace(/[ßẞ]/g, "SS");
  word = word.toUpperCase();
  if (fold === "acute-e") return word.replaceAll("É", "E");
  if (fold === "dutch" || fold === "ij") word = word.replaceAll("Ĳ", "IJ");
  if (fold === "dutch") word = word.replace(/(?<=\p{L})[-'’](?=\p{L})/gu, "");
  if (fold === "accents" || fold === "dutch" || fold === "german")
    word = [...word]
      .map((letter) =>
        alphabet.code(letter) >= 0
          ? letter
          : letter.normalize("NFD").replace(/\p{M}/gu, ""),
      )
      .join("");
  return word;
}

export function playableWord(word: string, rules = "scrabble") {
  const { code } = alphabetFor(rules);
  return (
    word.length >= 2 &&
    word.length <= 25 &&
    [...word].every((letter) => code(letter) >= 0)
  );
}

// Board and rack entry consume one tile per character, even for spelling
// conventions that can expand a character into two tiles in a word list.
export function tileInputLetter(letter: string, rules: string) {
  if (letter === "?") return "?";
  if (letter.length !== 1) return "";
  const tile = normalizeWord(letter, rules);
  return alphabetFor(rules).code(tile) >= 0 ? tile : "";
}

export function rackTile(letter: string, rules = "scrabble") {
  return (
    letter === "?" ||
    (letter.length === 1 && alphabetFor(rules).natural.includes(letter))
  );
}

export function boardTile(letter: string, rules = "scrabble") {
  return (
    letter === "" ||
    (letter === letter.toUpperCase()
      ? letter !== "?" && rackTile(letter, rules)
      : letter.length === 1 &&
        alphabetFor(rules).code(letter.toUpperCase()) >= 0)
  );
}

export const KNOWN_TILE_LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZÄÅÆÖØÜ";
