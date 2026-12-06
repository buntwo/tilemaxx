import { parseWords } from "../shared/lexicon";
import { dictionaryText } from "./word-list-cache";

export type WordListSource = string | File;
export type WordListCheckRequest = {
  id: number;
  word: string;
  source: WordListSource;
  rules?: string;
};
export type WordListCheckReply = { id: number } & (
  | { found: boolean }
  | { error: string }
);
export type WordListBatchRequest = Omit<WordListCheckRequest, "word"> & { words: string[] };
export type WordListBatchReply = { id: number } & (
  | { missing: string[] }
  | { error: string }
);

let words: Promise<Set<string>> | undefined;

async function readWords(source: WordListSource, rules?: string) {
  if (typeof source !== "string" && source.size > 12_000_000)
    throw new Error("Choose a text file smaller than 12 MB.");
  const text =
    typeof source === "string"
      ? await dictionaryText(source)
      : await source.text();
  const list = new Set(parseWords(text, rules));
  if (!list.size)
    throw new Error("This file contains no valid word list entries.");
  return list;
}

// Each worker serves one list and parses it only once.
self.onmessage = async ({
  data,
}: MessageEvent<WordListCheckRequest | WordListBatchRequest>) => {
  const { id, source, rules } = data;
  const pending = (words ??= readWords(source, rules));
  let reply: WordListCheckReply | WordListBatchReply;
  try {
    const list = await pending;
    reply = "words" in data
      ? { id, missing: data.words.filter((word) => !list.has(word)) }
      : { id, found: list.has(data.word) };
  } catch (error) {
    if (words === pending) words = undefined;
    reply = { id, error: (error as Error).message };
  }
  self.postMessage(reply);
};
