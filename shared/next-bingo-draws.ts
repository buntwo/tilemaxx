import type { HunterBingoHit, HunterOutcome, HunterPosition } from "./bingo-hunter";
import type { BingoDeal } from "./bingo-replies";
import type { Move } from "./model";
import { placeTiles } from "./move-analysis";
import { moveLocation, moveNotation } from "./notation";
import { rackComposition } from "./rack-entry";

type BingoDrawExample = {
  draw: string;
  word: string;
  notation: string;
  location: string;
  direction: Move["direction"];
};

export type NextBingoDraws = {
  patterns: {
    tiles: string;
    anyTiles: number;
    drawAndBingoChance: number;
    bingoIfDrawn: number;
    wordCount: number;
    examples: BingoDrawExample[];
  }[];
  bingoChance: number;
  samples: number;
  exact: boolean;
};

function drawPatterns(draw: string, required: number) {
  if (!required) return [""];
  if (required === 1) return new Set(draw);
  const pairs = new Set<string>();
  for (let i = 0; i < draw.length; i++)
    for (let j = i + 1; j < draw.length; j++)
      pairs.add(draw[i] + draw[j]);
  return pairs;
}

export function summarizeNextBingoDraws(
  position: HunterPosition,
  move: Move,
  outcomes: readonly HunterOutcome[],
  deals: readonly BingoDeal[],
  exact: boolean,
): NextBingoDraws {
  type WordHit = { hit: HunterBingoHit; weight: number };
  type Refill = { draw: string; weight: number; bingoWeight: number; words: Map<string, WordHit> };
  type Pattern = { tiles: string; weight: number; bingoWeight: number; refills: Refill[] };
  const { template, board, bagSize } = position;
  const drawSize = Math.min(bagSize, template.rackSize - move.leave.length);
  // Require two known tiles only when the draw has at least two other slots.
  const required = Math.min(drawSize, drawSize < 4 ? 1 : 2);
  const refills = new Map<string, Refill>();
  let count = 0;
  let bingoCount = 0;

  for (const [index, outcome] of outcomes.entries()) {
    const deal = deals[index];
    const weight = deal.weight ?? 1;
    count += weight;
    const draw = rackComposition(deal.bag.slice(0, drawSize));
    let refill = refills.get(draw);
    if (!refill) refills.set(draw, refill = { draw, weight: 0, bingoWeight: 0, words: new Map() });
    refill.weight += weight;
    if (typeof outcome === "number" || !outcome.bingoHit) continue;
    bingoCount += weight;
    refill.bingoWeight += weight;
    const hit = outcome.bingoHit;
    const word = hit.placement.word;
    const existing = refill.words.get(word);
    if (existing) existing.weight += weight;
    else refill.words.set(word, { hit, weight });
  }

  const summary: NextBingoDraws = {
    patterns: [],
    bingoChance: count ? bingoCount / count : 0,
    samples: outcomes.length,
    exact,
  };
  if (!bingoCount) return summary;

  const groups = new Map<string, Pattern>();
  for (const refill of refills.values()) {
    for (const tiles of drawPatterns(refill.draw, required)) {
      let group = groups.get(tiles);
      if (!group) groups.set(tiles, group = { tiles, weight: 0, bingoWeight: 0, refills: [] });
      group.weight += refill.weight;
      group.bingoWeight += refill.bingoWeight;
      if (refill.bingoWeight) group.refills.push(refill);
    }
  }
  const ranked = [...groups.values()].filter(({ bingoWeight }) => bingoWeight > 0)
    .sort((a, b) => b.bingoWeight - a.bingoWeight || a.weight - b.weight || a.tiles.localeCompare(b.tiles));
  const afterMove = placeTiles(board, move);
  const covered = new Set<Refill>();
  for (const group of ranked) {
    // Other required letters can describe exactly the same successful refills.
    if (group.refills.every((refill) => covered.has(refill))) continue;
    const words = new Map<string, WordHit & { draw: string; exampleWeight: number }>();
    for (const refill of group.refills) {
      covered.add(refill);
      for (const [word, { hit, weight }] of refill.words) {
        const seen = words.get(word);
        if (!seen) words.set(word, { hit, weight, draw: refill.draw, exampleWeight: weight });
        else {
          seen.weight += weight;
          if (weight > seen.exampleWeight) {
            seen.hit = hit;
            seen.draw = refill.draw;
            seen.exampleWeight = weight;
          }
        }
      }
    }
    const examples = [...words.values()]
      .sort((a, b) => b.weight - a.weight || b.hit.placement.score - a.hit.placement.score)
      .slice(0, 3)
      .map(({ draw, hit: { placement, replyTiles } }): BingoDrawExample => ({
        draw,
        word: placement.word,
        notation: moveNotation(placement, template.size, placeTiles(afterMove, { tiles: replyTiles })),
        location: moveLocation(placement),
        direction: placement.direction,
      }));
    summary.patterns.push({
      tiles: group.tiles,
      anyTiles: drawSize - required,
      drawAndBingoChance: group.bingoWeight / count,
      bingoIfDrawn: group.bingoWeight / group.weight,
      wordCount: words.size,
      examples,
    });
    if (summary.patterns.length === 3) break;
  }

  return summary;
}
