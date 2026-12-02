import { exactHunterDeals, hunterPool, type HunterPosition } from "./bingo-hunter";
import { sampleBingoDeals, type BingoDeal } from "./bingo-replies";
import { endgameStreaks, nextEndgameStreak } from "./endgame";
import type { Lexicon } from "./lexicon";
import type { Move, Player } from "./model";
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

export type PremiumLookaheadTurn = {
  player: Player;
  move: Move | null;
  rack: string;
  draw: string;
};

export type PremiumLookaheadUtility = {
  kind: "premium-lookahead";
  score: number;
  future: number[];
  opponentPoints?: number;
  highest: number;
  bestLine?: PremiumLookaheadTurn[];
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

type Outcome = { own: number[]; opponent: number; peak: number; highest: number };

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
const FIRST_REPLY_COUNT = 5;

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
  const crossplay = !solo && rules === "crossplay";
  let ranked: RankedPremiumMove[] = [];
  let limited = false;

  function* rollout(
    move: Move, after: typeof board, deal: BingoDeal,
  ): Generator<undefined, Outcome & { bestLine?: PremiumLookaheadTurn[] }> {
    function refill(leave: string, cursor: number) {
      const draw = Math.min(deal.bag.length - cursor, rackSize - leave.length);
      return { rack: rackComposition(leave + deal.bag.slice(cursor, cursor + draw)), cursor: cursor + draw };
    }

    const start = refill(move.leave, 0);
    const initialStreak = rule ? nextEndgameStreak(rule, position.scorelessTurns, move) : 0;
    // Crossplay gives both sides one final turn after the draw that empties the bag.
    const finalTurnsAfterSetup = crossplay && start.cursor === bagSize
      ? bagSize > 0 ? 2 : position.opponentHasFinalTurn === false ? 0 : 1
      : undefined;
    const finished = (rack: string, cursor: number, streak: number, finalTurns?: number) =>
      finalTurns === 0 || (!crossplay && cursor === bagSize && !rack) || (!!rule && streak >= rule.limit);
    const result: Outcome & { bestLine?: PremiumLookaheadTurn[] } = {
      own: Array<number>(settings.turns - 1).fill(0), opponent: 0, peak: 0, highest: 0,
    };
    if (finished(start.rack, start.cursor, initialStreak, finalTurnsAfterSetup)) return result;

    const firstReplies = !solo && deal.opponent
      ? factory(after).bestReplies(deal.opponent, FIRST_REPLY_COUNT, limits)
      : [];
    const replies = firstReplies.length ? firstReplies : [null];
    yield;

    function* playLine(firstReply: Move | null) {
      let current = after;
      let { rack: ownRack, cursor } = start;
      let opponentRack = deal.opponent;
      let streak = initialStreak;
      let finalTurns = finalTurnsAfterSetup;
      let opponent = 0;
      const own = Array<number>(settings.turns - 1).fill(0);
      const turns: PremiumLookaheadTurn[] = [];
      const finishTurn = () => {
        if (finalTurns !== undefined) finalTurns--;
        else if (crossplay && cursor === bagSize) finalTurns = 2;
      };

      for (let turn = 0; turn < own.length; turn++) {
        if (!solo) {
          const reply = turn === 0 ? firstReply
            : opponentRack ? factory(current).bestReply(opponentRack, true, limits) : null;
          if (rule) streak = nextEndgameStreak(rule, streak, reply);
          const entry: PremiumLookaheadTurn = { player: "opponent", move: reply, rack: opponentRack, draw: "" };
          turns.push(entry);
          if (reply) {
            opponent += reply.score;
            const refillStart = cursor;
            ({ rack: opponentRack, cursor } = refill(reply.leave, cursor));
            entry.draw = deal.bag.slice(refillStart, cursor);
            current = factory.place(current, reply);
          }
          finishTurn();
          yield;
          if (finished(opponentRack, cursor, streak, finalTurns)) break;
        }
        const next = ownRack ? factory(current).bestReply(ownRack, false, limits) : null;
        const entry: PremiumLookaheadTurn = { player: "you", move: next, rack: ownRack, draw: "" };
        turns.push(entry);
        own[turn] = next?.score ?? 0;
        if (turn === own.length - 1) {
          yield;
          break;
        }
        if (rule) streak = nextEndgameStreak(rule, streak, next);
        if (next) {
          const refillStart = cursor;
          ({ rack: ownRack, cursor } = refill(next.leave, cursor));
          entry.draw = deal.bag.slice(refillStart, cursor);
          current = factory.place(current, next);
        }
        finishTurn();
        yield;
        if (finished(ownRack, cursor, streak, finalTurns)) break;
      }
      return { own, opponent, turns };
    }

    // Each deal has the same weight regardless of how many first replies it offers.
    for (const reply of replies) {
      const { own, opponent, turns } = yield* playLine(reply);
      const peak = Math.max(...own);
      result.peak += peak;
      if (peak > result.highest) {
        const last = turns.findIndex((turn) => turn.player === "you" && turn.move?.score === peak);
        result.highest = peak;
        result.bestLine = [
          { player: "you", move, rack: rackComposition(position.rack), draw: deal.bag.slice(0, start.cursor) },
          ...turns.slice(0, last),
          { ...turns[last], draw: "" },
        ];
      }
      result.opponent += opponent;
      for (const [turn, score] of own.entries()) result.own[turn] += score;
    }
    result.own = result.own.map((score) => score / replies.length);
    result.peak /= replies.length;
    result.opponent /= replies.length;
    return result;
  }

  function summarize(move: Move, outcomes: readonly Outcome[], bestLine?: PremiumLookaheadTurn[]): RankedPremiumMove {
    const future = Array<number>(settings.turns - 1).fill(0);
    let opponent = 0, weight = 0, peaks = 0, highest = 0;
    for (const [i, result] of outcomes.entries()) {
      const count = deals[i].weight ?? 1;
      weight += count;
      opponent += result.opponent * count;
      peaks += result.peak * count;
      highest = Math.max(result.highest, highest);
      for (const [turn, score] of result.own.entries()) future[turn] += score * count;
    }
    const averages = future.map((points) => points / weight);
    return {
      move,
      utility: {
        kind: "premium-lookahead", score: move.score, future: averages,
        opponentPoints: solo ? undefined : opponent / weight,
        total: peaks / weight, highest, bestLine,
        samples: outcomes.length, exact,
      },
    };
  }

  const compare = (a: RankedPremiumMove, b: RankedPremiumMove) =>
    b.utility.total - a.utility.total || a.move.id.localeCompare(b.move.id);

  function* run(): Generator<PremiumLookaheadProgress | undefined> {
    if (!moves.length) return;
    yield { phase: "premium-screen", done: 0, total: 0, stage: 1 };
    const candidates = yield* shortlist(position, moves, settings);
    const results = new Map<Move, { board: typeof board; outcomes: Outcome[]; bestLine?: PremiumLookaheadTurn[] }>();
    const screenCount = exact ? deals.length : Math.min(settings.screenDeals, deals.length);
    function* evaluate(move: Move, count: number) {
      const result = results.get(move) ?? { board: factory.place(board, move), outcomes: [] };
      results.set(move, result);
      try {
        while (result.outcomes.length < count) {
          const { bestLine, ...outcome } = yield* rollout(move, result.board, deals[result.outcomes.length]);
          const previousScore = result.bestLine?.at(-1)?.move?.score ?? 0;
          if (bestLine && outcome.highest > previousScore) result.bestLine = bestLine;
          result.outcomes.push(outcome);
        }
        return summarize(move, result.outcomes, result.bestLine);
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
