import { createReadStream } from "node:fs";
import { writeFile } from "node:fs/promises";
import { createInterface } from "node:readline";
import { gzipSync } from "node:zlib";
import { normalizeWord, playableWord } from "../shared/alphabet";
import { isDefinitionLanguage } from "../shared/definitions";
import { wordListImportRules } from "../shared/dictionaries";

const [language, unit, source, target] = process.argv.slice(2);
if (!language || !isDefinitionLanguage(language) || !["zipf", "per-million", "rating"].includes(unit) || !source || !target) {
  throw new Error("Usage: node --import tsx scripts/pack-definition-scores.ts LANGUAGE zipf|per-million|rating INPUT.tsv OUTPUT.bin");
}

const rules = wordListImportRules[language];
const scores = new Map<string, number>();
const lines = createInterface({ input: createReadStream(source, { encoding: "utf8" }), crlfDelay: Infinity });
for await (const line of lines) {
  const [text, value] = line.split("\t", 2);
  if (!value?.trim()) continue;
  const score = Number(value);
  if (!Number.isFinite(score) || score <= 0 && unit !== "zipf") continue;
  const spelling = normalizeWord(text, rules);
  if (!playableWord(spelling, rules)) continue;
  const previous = scores.get(spelling);
  scores.set(spelling, previous === undefined ? score : unit === "per-million" ? previous + score : Math.max(previous, score));
}
if (!scores.size) throw new Error("No valid definition scores found.");

const words = [...scores.keys()].sort();
const index: [string, number][] = [];
const blocks: Buffer[] = [];
const blockSize = 2048;
for (let start = 0; start < words.length; start += blockSize) {
  const rows = words.slice(start, start + blockSize).map((word) => {
    const score = scores.get(word)!;
    if (unit === "rating") return [word, +Math.min(7, Math.max(1, score)).toFixed(2)];
    return [word, unit === "per-million" ? Math.log10(score) + 3 : score];
  });
  const block = gzipSync(JSON.stringify(rows));
  blocks.push(block);
  index.push([words[start], block.length]);
}
const header = Buffer.from(JSON.stringify(index));
const headerSize = Buffer.alloc(4);
headerSize.writeUInt32LE(header.length);
await writeFile(target, Buffer.concat([headerSize, header, ...blocks]));
console.log(`Packed ${scores.size.toLocaleString("en")} spellings for ${language}.`);
