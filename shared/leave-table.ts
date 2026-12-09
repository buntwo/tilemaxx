import { defaultEnglishVariant, gameWordLanguage, type BoardTemplate, type Game } from "./model";
import { getTileCounts } from "./tile-pool";

const englishAlphabet = "?ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const danishAlphabet = "?ABCDEFGHIJKLMNOPRSTUVXYZÆØÅ";
const swedishAlphabet = "?ABCDEFGHIJKLMNOPRSTUVXYZÅÄÖ";
const norwegianAlphabet = "?ABCDEFGHIJKLMNOPQRSTUVWXYÜZÆÄØÖÅ";
const tableAlphabets = {
  NWL23: englishAlphabet,
  CSW24: englishAlphabet,
  FRA24: englishAlphabet,
  RD29: "?AÄBCDEFGHIJKLMNOÖPQRSTUÜVWXYZ",
  DSW25: englishAlphabet,
  NSF26: norwegianAlphabet,
  "Tilemaxx-scrabble-da": danishAlphabet,
  "Tilemaxx-wordfeud-da": danishAlphabet,
  "Tilemaxx-scrabble-sv": swedishAlphabet,
  "Tilemaxx-wordfeud-sv": swedishAlphabet,
  "Tilemaxx-wordfeud-sv-strict": swedishAlphabet,
  "Tilemaxx-lexulous-fr": englishAlphabet,
  "Tilemaxx-lexulous-it": "?ABCDEFGHILMNOPQRSTUVZ",
} as const;

type LeaveTableId = keyof typeof tableAlphabets;
export type LeaveContext = Pick<BoardTemplate, "rules" | "englishVariant"> &
  Partial<Pick<BoardTemplate, "id" | "rackSize" | "tileCounts">>;

const byRules: Partial<Record<BoardTemplate["rules"], LeaveTableId>> = {
  "scrabble-fr": "FRA24",
  "wordfeud-fr": "FRA24",
  "lexulous-fr": "Tilemaxx-lexulous-fr",
  "scrabble-de": "RD29",
  "wordfeud-de": "RD29",
  "scrabble-nl": "DSW25",
  "wordfeud-nl": "DSW25",
  "scrabble-nb": "NSF26",
  "wordfeud-nb": "NSF26",
  "wordfeud-nn": "NSF26",
  "scrabble-da": "Tilemaxx-scrabble-da",
  "wordfeud-da": "Tilemaxx-wordfeud-da",
  "scrabble-sv": "Tilemaxx-scrabble-sv",
  "wordfeud-sv": "Tilemaxx-wordfeud-sv",
  "wordfeud-sv-strict": "Tilemaxx-wordfeud-sv-strict",
  "lexulous-it": "Tilemaxx-lexulous-it",
};
const selectedTables = new WeakMap<LeaveContext, LeaveTableId | undefined>();

function languageLeaveTable(context: LeaveContext) {
  const { rules, id, rackSize, tileCounts } = context;
  const table = byRules[rules];
  if (!table) return;
  const platform = rules.split("-")[0];
  if (id === "super-lexulous" || id === "super") return;
  if (rackSize !== undefined && rackSize !== (platform === "lexulous" ? 8 : 7)) return;
  if (tileCounts) {
    const expected = getTileCounts({ id: platform, rules });
    const actual = getTileCounts({ id: id ?? platform, rules, tileCounts });
    if (Object.keys({ ...expected, ...actual }).some(
      (tile) => (expected[tile] ?? 0) !== (actual[tile] ?? 0),
    )) return;
  }
  return table;
}

export function analysisTemplate(
  { template, englishVariant }: Pick<Game, "template" | "englishVariant">,
  wordListName = "",
): BoardTemplate {
  if (gameWordLanguage(template.rules) !== "en") return template;
  const uk = /\b(?:CSW\d*|SOWPODS|COLLINS)\b/i.test(wordListName);
  const us = /\b(?:WOW\d+|NWL\d*|TWL\d*|OTCWL\d*|NASPA)\b/i.test(wordListName);
  const variant = uk !== us ? uk ? "en-GB" : "en-US" : englishVariant ?? defaultEnglishVariant;
  return template.englishVariant === variant ? template : { ...template, englishVariant: variant };
}

const tables = new Map<LeaveTableId, (leave: string) => number | undefined>();

export function leaveTableId(context?: LeaveContext): LeaveTableId | undefined {
  if (!context) return;
  if (!selectedTables.has(context)) {
    const id = gameWordLanguage(context.rules) === "en"
      ? context.englishVariant && (context.englishVariant === "en-GB" ? "CSW24" : "NWL23")
      : languageLeaveTable(context);
    selectedTables.set(context, id);
  }
  return selectedTables.get(context);
}

export function leaveTableUrl(id: LeaveTableId) {
  return `/leave-values/${id}.klv2`;
}

export function learnedLeave(context?: LeaveContext) {
  const id = leaveTableId(context);
  return id && tables.get(id);
}

export function hasLeaveTable(id: LeaveTableId) {
  return tables.has(id);
}

// KLV2 stores a little-endian word graph and then a float32 per accepting
// path, in graph order. Here the paths are sorted multisets of rack tiles.
export function decodeLeaveTable(bytes: Uint8Array, alphabet = englishAlphabet) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tiles = new Map([...alphabet].map((letter, index) => [letter, index]));
  if (bytes.byteLength < 16) throw new Error("Invalid leave table.");
  const size = view.getUint32(0, true);
  const values = 8 + 4 * size;
  if (size < 2 || values > bytes.byteLength) throw new Error("Invalid leave table.");
  const count = view.getUint32(values - 4, true);
  if (!count || values + 4 * count !== bytes.byteLength)
    throw new Error("Invalid leave table.");
  const arc = (node: number) => node & 0x3fffff;
  const nodeAt = (index: number) => view.getUint32(4 + 4 * index, true);
  const accepts = (node: number) => (node >>> 23) & 1;
  const ends = (node: number) => (node & 0x400000) !== 0;
  const counts = new Int32Array(size).fill(-1);
  counts[0] = 0;
  function paths(index: number): number {
    if (index >= size || counts[index] === -2) throw new Error("Invalid leave graph.");
    if (counts[index] >= 0) return counts[index];
    counts[index] = -2;
    const node = nodeAt(index);
    return counts[index] = accepts(node) + paths(arc(node)) + (ends(node) ? 0 : paths(index + 1));
  }
  const root = arc(nodeAt(0));
  if (paths(root) !== count) throw new Error("Invalid leave graph.");
  return (leave: string): number | undefined => {
    if (!leave) return 0;
    if (leave.length > 7) return;
    const ordered: number[] = [];
    for (const letter of leave) {
      const tile = tiles.get(letter);
      if (tile === undefined) return;
      ordered.push(tile);
    }
    ordered.sort((a, b) => a - b);
    let index = root;
    let rank = 0;
    for (let i = 0; i < ordered.length; i++) {
      const tile = ordered[i];
      if (!index) return;
      let node = nodeAt(index);
      while (node >>> 24 < tile) {
        if (ends(node)) return;
        rank += accepts(node) + counts[arc(node)];
        node = nodeAt(++index);
      }
      if (node >>> 24 !== tile) return;
      if (i === ordered.length - 1) return accepts(node) ? view.getFloat32(values + rank * 4, true) : undefined;
      rank += accepts(node);
      index = arc(node);
    }
  };
}

export function installLeaveTable(id: LeaveTableId, bytes: Uint8Array) {
  tables.set(id, decodeLeaveTable(bytes, tableAlphabets[id]));
}
