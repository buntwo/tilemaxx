import { defaultEnglishVariant, gameWordLanguage, type BoardTemplate, type Game } from "./model";

type LeaveTableId = "NWL23" | "CSW24";
export type LeaveContext = Pick<BoardTemplate, "rules" | "englishVariant">;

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
  if (!context?.englishVariant || gameWordLanguage(context.rules) !== "en") return;
  const variant = context.englishVariant;
  return variant === "en-GB" ? "CSW24" : "NWL23";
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
export function decodeLeaveTable(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const size = view.getUint32(0, true);
  const values = 8 + 4 * size;
  const count = view.getUint32(values - 4, true);
  if (size < 2 || count !== 914_624 || values + 4 * count !== bytes.byteLength)
    throw new Error("Invalid Woogles leave table.");
  const arc = (node: number) => node & 0x3fffff;
  const nodeAt = (index: number) => view.getUint32(4 + 4 * index, true);
  const accepts = (node: number) => (node >>> 23) & 1;
  const ends = (node: number) => (node & 0x400000) !== 0;
  const counts = new Int32Array(size).fill(-1);
  counts[0] = 0;
  function paths(index: number): number {
    if (index >= size || counts[index] === -2) throw new Error("Invalid Woogles leave graph.");
    if (counts[index] >= 0) return counts[index];
    counts[index] = -2;
    const node = nodeAt(index);
    return counts[index] = accepts(node) + paths(arc(node)) + (ends(node) ? 0 : paths(index + 1));
  }
  const root = arc(nodeAt(0));
  if (paths(root) !== count) throw new Error("Invalid Woogles leave graph.");
  return (leave: string): number | undefined => {
    if (!leave) return 0;
    if (leave.length > 6) return;
    // Rack ordering is independent of the graph’s ordering, which puts blanks first.
    const ordered = [...leave].sort();
    let index = root;
    let rank = 0;
    for (let i = 0; i < ordered.length; i++) {
      const letter = ordered[i];
      if (letter !== "?" && (letter < "A" || letter > "Z")) return;
      const tile = letter === "?" ? 0 : letter.charCodeAt(0) - 64;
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
  tables.set(id, decodeLeaveTable(bytes));
}
