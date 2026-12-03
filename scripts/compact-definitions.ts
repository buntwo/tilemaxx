import { statSync } from "node:fs";
import { resolve } from "node:path";
import { compactDefinitionIndex } from "../server/definition-index";
import { definitionIndexPath } from "../server/definitions";

const dataDir = resolve(process.env.DATA_DIR || "data");
const database = definitionIndexPath(dataDir);
const size = (bytes: number) => `${(bytes / 1024 ** 2).toFixed(1)} MiB`;
try {
  const file = statSync(database, { throwIfNoEntry: false });
  if (!file) throw new Error("No installed definition index was found.");
  const before = file.size;
  console.log("Checking the installed definition index…");
  if (compactDefinitionIndex(database)) {
    console.log(`Definition index compacted from ${size(before)} to ${size(statSync(database).size)}.`);
  } else {
    console.log(`Definition index is already compact (${size(before)}).`);
  }
  console.log(`Definition index location: ${database}`);
} catch (error) {
  console.error(`Definition compaction failed: ${(error as Error).message}`);
  process.exitCode = 1;
}
