import { alphabetFor } from "./alphabet";
import { tileScore, type BoardTemplate } from "./model";
import { getTileCounts } from "./tile-pool";

export const wordInfoGroups = [
  "front", "back", "insert", "remove", "replace", "swap", "anagram", "add", "short",
] as const;
export type WordInfoGroup = typeof wordInfoGroups[number];

export type RelatedWord = {
  word: string;
  changed?: readonly [index: number, count: number];
  tile?: { letter: string; change: "add" | "remove" };
};
export type WordInfoResults = Record<WordInfoGroup, RelatedWord[]>;

export function wordTileFacts(word: string, template: Pick<BoardTemplate, "id" | "rules" | "tileCounts">) {
  const counts = getTileCounts(template);
  const remaining = { ...counts };
  let blanks = 0;
  let points = 0;
  const tiles = [...word].map((letter) => {
    const left = remaining[letter] ?? 0;
    if (left <= 0) {
      blanks++;
      return letter.toLowerCase();
    }
    remaining[letter] = left - 1;
    points += tileScore(letter, template.rules);
    return letter;
  });
  return { tiles, blanks, points, availableBlanks: counts["?"] ?? 0 };
}

/** The list and lookup contain the same normalized words. The list is sorted as in parseWords. */
export function relatedWords(
  word: string,
  list: readonly string[],
  lookup: ReadonlySet<string>,
  rules?: string,
): WordInfoResults {
  const alphabet = alphabetFor(rules);
  const groups: Record<WordInfoGroup, Map<string, RelatedWord>> = {
    front: new Map(), back: new Map(), insert: new Map(), remove: new Map(), replace: new Map(),
    swap: new Map(), anagram: new Map(), add: new Map(), short: new Map(),
  };
  function add(group: WordInfoGroup, entry: RelatedWord) {
    if (entry.word !== word && lookup.has(entry.word) && !groups[group].has(entry.word))
      groups[group].set(entry.word, entry);
  }
  for (let index = 0; index <= word.length; index++) {
    const prefix = word.slice(0, index);
    const suffix = word.slice(index);
    const insert = index === 0 ? "front" : index === word.length ? "back" : "insert";
    for (const letter of alphabet.letters)
      add(insert, { word: prefix + letter + suffix, changed: [index, 1] });
    if (!suffix) continue;
    const [letter, adjacent] = suffix;
    const tail = suffix.slice(1);
    add("remove", { word: prefix + tail, tile: { letter, change: "remove" } });
    for (const replacement of alphabet.letters)
      add("replace", { word: prefix + replacement + tail, changed: [index, 1] });
    if (adjacent)
      add("swap", { word: prefix + adjacent + letter + suffix.slice(2), changed: [index, 2] });
  }
  for (const group of [groups.front, groups.back])
    for (const hook of group.keys()) groups.insert.delete(hook);

  const remaining = new Uint8Array(alphabet.count);
  for (let index = 0; index < word.length; index++) remaining[alphabet.codeAt(word, index)]++;
  const maxLength = Math.min(25, word.length + 1);

  // Use the sorted list as a trie. Each child covers a contiguous range, so
  // an unusable letter skips every word under it without building another index.
  function visit(start: number, end: number, depth: number, extra?: string) {
    const entry = list[start];
    if (entry.length === depth) {
      if (extra === undefined) {
        if (entry !== word) {
          const group = depth < word.length ? "short" : "anagram";
          groups[group].set(entry, { word: entry });
        }
      } else if (depth === word.length + 1) {
        groups.add.set(entry, { word: entry, tile: { letter: extra, change: "add" } });
      }
      start++;
    }
    if (depth >= maxLength) return;
    while (start < end) {
      const child = list[start];
      const letter = child[depth];
      const code = alphabet.codeAt(child, depth);
      const character = child.charCodeAt(depth);
      let left = start + 1;
      let right = end;
      while (left < right) {
        const middle = (left + right) >>> 1;
        if (list[middle].charCodeAt(depth) <= character) left = middle + 1;
        else right = middle;
      }
      if (remaining[code]) {
        remaining[code]--;
        visit(start, left, depth + 1, extra);
        remaining[code]++;
      } else if (extra === undefined && maxLength > word.length) {
        visit(start, left, depth + 1, letter);
      }
      start = left;
    }
  }
  if (list.length) visit(0, list.length, 0);

  const results = {} as WordInfoResults;
  for (const group of wordInfoGroups) {
    results[group] = [...groups[group].values()].sort((a, b) =>
      (group === "short" ? b.word.length - a.word.length : 0) ||
      (a.word < b.word ? -1 : a.word > b.word ? 1 : 0),
    );
  }
  return results;
}
