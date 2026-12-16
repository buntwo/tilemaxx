import { parseWords, wordListContains } from "../shared/lexicon";
import { wordListUploadLimitBytes, wordListUploadLimitMB } from "../shared/dictionaries";
import { relatedWords, wordInfoGroups, type RelatedWord, type WordInfoGroup, type WordInfoResults } from "../shared/word-info";
import { dictionaryText } from "./word-list-cache";

export type WordListSource = string | File;
export type WordListCheckRequest = {
  id: number;
  word: string;
  source: WordListSource;
  rules?: string;
  page?: { group: WordInfoGroup; offset: number };
};
export type WordGroupPage = { items: RelatedWord[]; total: number };
export type WordGroupPages = Record<WordInfoGroup, WordGroupPage>;
export type WordListCheckReply = { id: number } & (
  | { found: boolean; groups: WordGroupPages }
  | { page: WordGroupPage }
  | { error: string }
);
export type WordListBatchRequest = Omit<WordListCheckRequest, "word" | "page"> & {
  words: string[];
  prefixes: string[];
};
export type WordListBatchReply = { id: number } & (
  | { missing: string[]; prefixes: string[] }
  | { error: string }
);
export type WordListCompareRequest = {
  id: number;
  comparisons: { source: string; word: string; rules?: string }[];
};
export type WordListComparison = { source: string; found: boolean | null };
export type WordListCompareReply = { id: number; comparisons: WordListComparison[] };

let words: Promise<{ list: string[]; lookup: Set<string> }> | undefined;
let lastQuery: { word: string; groups: WordInfoResults } | undefined;

async function readWords(source: WordListSource, rules?: string) {
  if (typeof source !== "string" && source.size > wordListUploadLimitBytes)
    throw new Error(`Choose a text file of ${wordListUploadLimitMB} MB or less.`);
  const text =
    typeof source === "string"
      ? await dictionaryText(source)
      : await source.text();
  const list = parseWords(text, rules);
  if (!list.length)
    throw new Error("This file contains no valid word list entries.");
  return { list, lookup: new Set(list) };
}

function hasContinuation(list: readonly string[], prefix: string) {
  // parseWords sorts the list. Find the first entry strictly after the prefix.
  let left = 0;
  let right = list.length;
  while (left < right) {
    const middle = Math.floor((left + right) / 2);
    if (list[middle] <= prefix) left = middle + 1;
    else right = middle;
  }
  return list[left]?.startsWith(prefix) ?? false;
}

function groupPage(items: RelatedWord[], offset = 0): WordGroupPage {
  return { items: items.slice(offset, offset + (offset ? 12 : 6)), total: items.length };
}

async function compareLists({ id, comparisons }: WordListCompareRequest) {
  const results: WordListComparison[] = [];
  // Compare one list at a time and release its text before opening the next.
  for (const { source, word, rules } of comparisons) {
    try {
      results.push({ source, found: wordListContains(await dictionaryText(source), word, rules) });
    } catch {
      results.push({ source, found: null });
    }
  }
  self.postMessage({ id, comparisons: results } satisfies WordListCompareReply);
}

// Check and batch workers each serve one list and parse it only once.
self.onmessage = async ({
  data,
}: MessageEvent<WordListCheckRequest | WordListBatchRequest | WordListCompareRequest>) => {
  if ("comparisons" in data) return compareLists(data);
  const { id, source, rules } = data;
  const pending = (words ??= readWords(source, rules));
  let reply: WordListCheckReply | WordListBatchReply;
  try {
    const { list, lookup } = await pending;
    if ("words" in data) {
      reply = {
        id,
        missing: data.words.filter((word) => !lookup.has(word)),
        prefixes: data.prefixes.filter((prefix) => hasContinuation(list, prefix)),
      };
    } else {
      const { word, page } = data;
      if (lastQuery?.word !== word) lastQuery = { word, groups: relatedWords(word, list, lookup, rules) };
      const { groups } = lastQuery;
      reply = page
        ? { id, page: groupPage(groups[page.group], page.offset) }
        : {
            id,
            found: lookup.has(word),
            groups: Object.fromEntries(wordInfoGroups.map((group) => [group, groupPage(groups[group])])) as WordGroupPages,
          };
    }
  } catch (error) {
    if (words === pending) words = undefined;
    reply = { id, error: (error as Error).message };
  }
  self.postMessage(reply);
};
