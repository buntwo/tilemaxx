import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { normalizeWord } from "../shared/alphabet";
import type { DefinitionLanguage, DefinitionLookup } from "../shared/definitions";
import { wordListImportRules } from "../shared/dictionaries";
import { decodeWordFrequencies, wordFrequencyUrl } from "../shared/word-familiarity";

// The index records the first spelling and compressed size of each sorted block.
// A lookup decompresses at most one small block per requested word.
function decodeScoreTable(data: Buffer) {
  const indexEnd = 4 + data.readUInt32LE();
  const index: [string, number][] = JSON.parse(data.toString("utf8", 4, indexEnd));
  let offset = indexEnd;
  const blocks = index.map(([first, size]) => {
    const block = { first, start: offset, end: offset + size };
    offset = block.end;
    return block;
  });
  if (!blocks.length || offset !== data.length) throw new Error("Invalid definition score index.");
  return (words: string[]) => {
    const decoded = new Map<number, Map<string, number>>();
    return words.map((word) => {
      let low = 0;
      let high = blocks.length;
      while (low < high) {
        const mid = (low + high) >>> 1;
        if (blocks[mid].first <= word) low = mid + 1;
        else high = mid;
      }
      const blockIndex = low - 1;
      if (blockIndex < 0) return null;
      let scores = decoded.get(blockIndex);
      if (!scores) {
        const { start, end } = blocks[blockIndex];
        const rows: [string, number][] = JSON.parse(gunzipSync(data.subarray(start, end)).toString("utf8"));
        scores = new Map(rows);
        decoded.set(blockIndex, scores);
      }
      return scores.get(word) ?? null;
    });
  };
}

type ScoreLookup = (words: string[]) => (number | null)[];

export function createDefinitionScoreLookup(root: string, dataDir: string) {
  const assets = new Map<string, Promise<ScoreLookup | undefined>>();
  function load(path: string, decode: (data: Buffer) => ScoreLookup, optional = false) {
    const existing = assets.get(path);
    if (existing) return existing;
    const pending = readFile(path).then(decode).catch((error: NodeJS.ErrnoException) => {
      if (optional && error.code === "ENOENT") return undefined;
      assets.delete(path);
      console.error("Could not load definition scores.", error);
      return undefined;
    });
    assets.set(path, pending);
    return pending;
  }

  return async (language: DefinitionLanguage, words: string[]): Promise<Pick<DefinitionLookup, "wordFrequencyZipf" | "wordFamiliarity">> => {
    if (language === "fr") return {};
    const keys = words.map((word) => normalizeWord(word, wordListImportRules[language]));
    if (language === "en") {
      const lookup = await load(join(root, "public", wordFrequencyUrl("en")), (data) => {
        const scores = decodeWordFrequencies(gunzipSync(data), "en");
        return (spellings) => spellings.map((word) => scores.get(word) ?? null);
      });
      return { wordFrequencyZipf: lookup?.(keys) };
    }

    const [frequency, familiarity] = await Promise.all([
      load(join(root, "server", "assets", "definition-scores", `${language}.bin`), decodeScoreTable),
      language === "de"
        ? load(join(dataDir, "definitions", "familiarity-de.bin"), decodeScoreTable, true)
        : undefined,
    ]);
    return { wordFrequencyZipf: frequency?.(keys), wordFamiliarity: familiarity?.(keys) };
  };
}
