import type { HunterBingoHit, HunterOutcome, HunterPosition } from "./bingo-hunter";
import type { BingoDeal } from "./bingo-replies";
import { scorePlacement } from "./game-scoring";
import type { Lexicon } from "./lexicon";
import type { Move } from "./model";
import { placeTiles } from "./move-analysis";
import { moveLocation, moveNotation } from "./notation";
import { rackComposition } from "./rack-entry";

export type NextBingoDraw = {
  draw: string;
  chance: number;
  word: string;
  notation: string;
  location: string;
  direction: Move["direction"];
};

export type NextBingoDraws = {
  draws: NextBingoDraw[];
  bingoChance: number;
  samples: number;
  exact: boolean;
};

export function summarizeNextBingoDraws(
  lexicon: Lexicon,
  position: HunterPosition,
  move: Move,
  outcomes: readonly HunterOutcome[],
  deals: readonly BingoDeal[],
  exact: boolean,
): NextBingoDraws {
  type Scenario = { key: string; weight: number; hit: HunterBingoHit };
  type Group = { scenarios: Scenario[]; placements: Map<string, Scenario> };
  const { template, board, bagSize } = position;
  const drawSize = Math.min(bagSize, template.rackSize - move.leave.length);
  const groups = new Map<string, Group>();
  let count = 0;
  let bingoCount = 0;

  for (const [index, outcome] of outcomes.entries()) {
    const deal = deals[index];
    const weight = deal.weight ?? 1;
    count += weight;
    if (typeof outcome === "number" || !outcome.bingoHit) continue;
    bingoCount += weight;
    const hit = outcome.bingoHit;
    const { placement } = hit;
    const draw = rackComposition(deal.bag.slice(0, drawSize));
    let group = groups.get(draw);
    if (!group) groups.set(draw, group = { scenarios: [], placements: new Map() });
    const key = JSON.stringify([
      placement.row, placement.col, placement.direction, placement.word, placement.tiles,
    ]);
    group.scenarios.push({ key, weight, hit });
    const seen = group.placements.get(key);
    if (seen) seen.weight += weight;
    else group.placements.set(key, { key, weight, hit });
  }

  const afterMove = groups.size ? placeTiles(board, move) : board;
  const draws = Array.from(groups, ([draw, { scenarios, placements }]): NextBingoDraw => {
    const best = [...placements.values()].sort((a, b) =>
      b.weight - a.weight || b.hit.placement.score - a.hit.placement.score ||
      a.key.localeCompare(b.key),
    )[0];
    const { placement, replyTiles } = best.hit;
    const start = placement.row * template.size + placement.col;
    let playable = 0;
    for (const { key, weight, hit } of scenarios) {
      if (key === best.key) {
        playable += weight;
        continue;
      }
      // A different bingo won this deal. Check this placement directly in case
      // it was still playable. Deals without any bingo already count as misses.
      const base = placeTiles(afterMove, { tiles: hit.replyTiles });
      if (placement.tiles.some(({ index }) => !!base[index])) continue;
      const scored = scorePlacement(base, placeTiles(base, placement), template, placement.direction);
      if (scored?.bingo && scored.word === placement.word && scored.words[0].cells[0] === start &&
        scored.words.every(({ word }) => lexicon.has(word))) playable += weight;
    }
    return {
      draw,
      chance: playable / count,
      word: placement.word,
      notation: moveNotation(placement, template.size, placeTiles(afterMove, { tiles: replyTiles })),
      location: moveLocation(placement),
      direction: placement.direction,
    };
  });

  return {
    draws: draws.sort((a, b) => b.chance - a.chance || a.draw.localeCompare(b.draw)).slice(0, 3),
    bingoChance: count ? bingoCount / count : 0,
    samples: outcomes.length,
    exact,
  };
}
