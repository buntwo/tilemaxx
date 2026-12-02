import { exactHunterDeals, hunterPool, type HunterPosition } from "./bingo-hunter";
import { sampleBingoDeals, type BingoDeal } from "./bingo-replies";
import { endgameStreaks, nextEndgameStreak } from "./endgame";
import type { Lexicon } from "./lexicon";
import type { Move } from "./model";
import { randomGenerator, sampleTiles } from "./move-analysis";
import { createPremiumSetupScorer } from "./premium-lookahead-lanes";
import { profileWordHash } from "./player-profiles";
import { rackComposition } from "./rack-entry";
import { leaveValue } from "./rack-leave";
import { createSolverFactory, SearchLimitError } from "./solver";

export type PremiumLookaheadPosition = HunterPosition & { solo?: boolean };

export type PremiumLookaheadSettings = {
  turns: 3 | 4;
  scores: number;
  leaves: number;
  setups: number;
  finalists: number;
  screenDeals: number;
  deals: number;
};

export const PREMIUM_LOOKAHEAD: PremiumLookaheadSettings = {
  turns: 3,
  scores: 5,
  leaves: 5,
  setups: 5,
  finalists: 6,
  screenDeals: 16,
  deals: 48,
};

export type PremiumLookaheadUtility = {
  kind: "premium-lookahead";
  score: number;
  future: number[];
  opponentPoints?: number;
  highest: number;
  total: number;
  samples: number;
  exact: boolean;
};

type RankedPremiumMove = { move: Move; utility: PremiumLookaheadUtility };
export type PremiumLookaheadProgress = {
  phase: "premium-screen" | "premium-refine";
  done: number;
  total: number;
  stage: number;
};

type Outcome = { own: number[]; opponent: number };

const byScore = (a: Move, b: Move) => b.score - a.score || a.id.localeCompare(b.id);
const byLeave = (a: Move, b: Move) =>
  b.score + leaveValue(b.leave) - (a.score + leaveValue(a.leave)) || byScore(a, b);

function* shortlist(position: PremiumLookaheadPosition, moves: readonly Move[], settings: PremiumLookaheadSettings) {
  const scores = [...moves].sort(byScore).slice(0, settings.scores);
  const byRack = new Map<string, Move>();
  for (const [i, move] of moves.entries()) {
    if ((i & 255) === 0) yield;
    const saved = byRack.get(move.leave);
    if (!saved || byScore(move, saved) < 0) byRack.set(move.leave, move);
  }
  const leaves = [...byRack.values()].sort(byLeave).slice(0, settings.leaves);
  const candidates = new Set([...scores, ...leaves]);
  if (settings.setups && position.bagSize) {
    const setup = createPremiumSetupScorer(position.board, position.template);
    const ranked: { move: Move; value: number }[] = [];
    for (const [i, move] of moves.entries()) {
      if ((i & 127) === 0) yield;
      if (candidates.has(move)) continue;
      const value = setup(move);
      if (value <= 0) continue;
      const prior = move.score + leaveValue(move.leave) + 2 * value;
      if (ranked.length === settings.setups && prior < ranked.at(-1)!.value) continue;
      ranked.push({ move, value: prior });
      ranked.sort((a, b) => b.value - a.value || byScore(a.move, b.move));
      ranked.splice(settings.setups);
    }
    for (const { move } of ranked) candidates.add(move);
  }
  return [...candidates];
}

const limits = { maxMs: 90 };
const peakScore = (move: Move, outcome: Outcome) => Math.max(move.score, ...outcome.own);

export function createPremiumLookaheadSearch(
  lexicon: Lexicon,
  position: PremiumLookaheadPosition,
  moves: readonly Move[],
  settings = PREMIUM_LOOKAHEAD,
) {
  const { board, template, bagSize, solo } = position;
  const { rackSize, rules } = template;
  const { pool, opponentSize } = hunterPool(position);
  const seed = profileWordHash(`${board.join(".")}:${rackComposition(position.rack)}:${bagSize}`);
  const exact = bagSize <= 2;
  const drawSize = Math.min(bagSize, (solo ? 2 : 4) * rackSize);
  const deals = exact ? exactHunterDeals(pool, bagSize) : sampleBingoDeals(
    pool, opponentSize, drawSize, settings.deals, randomGenerator(seed),
  );
  if (settings.turns === 4 && bagSize > drawSize) {
    // Deeper searches reuse the shallower search's scenarios, then extend each bag.
    const extra = Math.min(bagSize - drawSize, (solo ? 1 : 2) * rackSize);
    const random = randomGenerator(seed ^ 0x178ac561);
    for (const deal of deals) {
      const remaining = [...pool];
      for (const tile of deal.opponent + deal.bag) remaining.splice(remaining.indexOf(tile), 1);
      deal.bag += sampleTiles(remaining, extra, random);
    }
  }
  const factory = createSolverFactory(lexicon, template, true);
  const rule = endgameStreaks[rules];
  let ranked: RankedPremiumMove[] = [];
  let limited = false;

  function* rollout(move: Move, after: ReturnType<typeof factory.place>, deal: BingoDeal): Generator<undefined, Outcome> {
    let current = after;
    let bag = deal.bag;
    let remaining = bagSize;
    const crossplay = !solo && rules === "crossplay";
    let finalTurns = crossplay && bagSize === 0
      ? position.opponentHasFinalTurn === false ? 1 : 2
      : undefined;
    const finishTurn = () => {
      if (finalTurns !== undefined) finalTurns--;
      else if (crossplay && !remaining) finalTurns = 2;
    };
    const refill = (leave: string) => {
      const draw = Math.min(bag.length, rackSize - leave.length);
      const rack = rackComposition(leave + bag.slice(0, draw));
      bag = bag.slice(draw);
      remaining -= draw;
      return rack;
    };
    let ownRack = refill(move.leave);
    let opponentRack = deal.opponent;
    let streak = rule ? nextEndgameStreak(rule, position.scorelessTurns, move) : 0;
    let opponent = 0;
    const own = Array<number>(settings.turns - 1).fill(0);
    const finished = (rack: string) =>
      finalTurns === 0 || (!crossplay && !remaining && !rack) || (!!rule && streak >= rule.limit);
    finishTurn();
    if (finished(ownRack)) return { own, opponent };
    for (let turn = 0; turn < own.length; turn++) {
      if (!solo) {
        const reply = opponentRack ? factory(current).bestReply(opponentRack, true, limits) : null;
        if (rule) streak = nextEndgameStreak(rule, streak, reply);
        if (reply) {
          opponent += reply.score;
          opponentRack = refill(reply.leave);
          current = factory.place(current, reply);
        }
        finishTurn();
        yield;
        if (finished(opponentRack)) break;
      }
      const last = turn === own.length - 1;
      if (last) {
        own[turn] = ownRack ? factory(current).bestScore(ownRack, limits) : 0;
        yield;
        break;
      }
      const next = ownRack ? factory(current).bestReply(ownRack, false, limits) : null;
      if (rule) streak = nextEndgameStreak(rule, streak, next);
      if (next) {
        own[turn] = next.score;
        ownRack = refill(next.leave);
        current = factory.place(current, next);
      }
      finishTurn();
      yield;
      if (finished(ownRack)) break;
    }
    return { own, opponent };
  }

  function summarize(move: Move, outcomes: readonly Outcome[]): RankedPremiumMove {
    const future = Array<number>(settings.turns - 1).fill(0);
    let opponent = 0, weight = 0, peaks = 0, highest = move.score;
    for (const [i, result] of outcomes.entries()) {
      const count = deals[i].weight ?? 1;
      weight += count;
      opponent += result.opponent * count;
      const peak = peakScore(move, result);
      peaks += peak * count;
      highest = Math.max(peak, highest);
      for (const [turn, score] of result.own.entries()) future[turn] += score * count;
    }
    const averages = future.map((points) => points / weight);
    return {
      move,
      utility: {
        kind: "premium-lookahead", score: move.score, future: averages,
        opponentPoints: solo ? undefined : opponent / weight,
        total: peaks / weight, highest,
        samples: outcomes.length, exact,
      },
    };
  }

  const compare = (a: RankedPremiumMove, b: RankedPremiumMove) =>
    b.utility.total - a.utility.total || byScore(a.move, b.move);

  function* run(): Generator<PremiumLookaheadProgress | undefined> {
    if (!moves.length) return;
    yield { phase: "premium-screen", done: 0, total: 0, stage: 1 };
    const candidates = yield* shortlist(position, moves, settings);
    const results = new Map<Move, { board: typeof board; outcomes: Outcome[] }>();
    const screenCount = exact ? deals.length : Math.min(settings.screenDeals, deals.length);
    function* evaluate(move: Move, count: number) {
      const result = results.get(move) ?? { board: factory.place(board, move), outcomes: [] };
      results.set(move, result);
      try {
        while (result.outcomes.length < count) {
          const outcome = yield* rollout(move, result.board, deals[result.outcomes.length]);
          result.outcomes.push(outcome);
        }
        return summarize(move, result.outcomes);
      } catch (error) {
        if (!(error instanceof SearchLimitError)) throw error;
        limited = true;
        return undefined;
      }
    }

    const screened: RankedPremiumMove[] = [];
    for (const [index, move] of candidates.entries()) {
      const row = yield* evaluate(move, screenCount);
      if (row) screened.push(row);
      yield { phase: "premium-screen", done: index + 1, total: candidates.length, stage: 1 };
    }
    screened.sort(compare);
    ranked = screened;
    if (screenCount === deals.length) return;

    const finalists = screened.slice(0, settings.finalists);
    yield { phase: "premium-refine", done: 0, total: finalists.length, stage: 2 };
    const refined: RankedPremiumMove[] = [];
    for (const [index, { move }] of finalists.entries()) {
      const row = yield* evaluate(move, deals.length);
      if (row) refined.push(row);
      yield { phase: "premium-refine", done: index + 1, total: finalists.length, stage: 2 };
    }
    // Keep the previous ranking if refinement cannot compare every finalist on the same draws.
    if (refined.length && refined.length === finalists.length) ranked = refined.sort(compare);
  }

  return { steps: run(), result: () => ({ ranked, limited }) };
}
