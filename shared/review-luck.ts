import type { Lexicon } from "./lexicon";
import { randomGenerator, sampleTiles, weightedDraws } from "./move-analysis";
import { profileWordHash } from "./player-profile-sampling";
import { rackComposition } from "./rack-entry";
import type { ReviewDraw } from "./review-draws";
import { createSolverFactory, SEARCH_LIMITS, SearchLimitError } from "./solver";
import { getTileCounts } from "./tile-pool";

export const REVIEW_REFILL_SAMPLES = 2048;
const TURN_BUDGET_MS = 30_000;
const GAME_SAMPLES = 16_384;

type EquityDistribution = [equity: number, weight: number][];
export type RefillBaseline = {
  equity: EquityDistribution;
  expectedDenied?: number;
};
export type ActualReviewScores = { equity?: number; denied?: number };
export type ReviewSearchResult = {
  baseline?: RefillBaseline;
  actual?: ActualReviewScores;
  error?: string;
};

export type ReviewMetrics = {
  luckEquity?: number;
  luckRating?: number;
  expectedDenied?: number;
  actualDenied?: number;
  error?: string;
};
export type GameLuck = { equity: number; rating: number; draws: number };

export function refillKey({ template, board, before, refill }: ReviewDraw) {
  const { rules, start, size, rackSize, bingo, additionalBonuses, premiums } =
    template;
  return JSON.stringify([
    1,
    REVIEW_REFILL_SAMPLES,
    rules,
    start,
    size,
    rackSize,
    bingo,
    additionalBonuses,
    Object.entries(getTileCounts(template)).sort(),
    premiums,
    board,
    before,
    refill && [refill.keep, refill.pool, refill.size],
  ]);
}

export function reviewRefillRacks(
  { keep, pool, size }: NonNullable<ReviewDraw["refill"]>,
  seed: number,
) {
  const tiles = [...pool];
  const random = randomGenerator(seed);
  const racks = new Map<string, number>();
  const refills =
    size <= 2
      ? weightedDraws(tiles, size)
      : Array.from({ length: REVIEW_REFILL_SAMPLES }, () => ({
          draw: sampleTiles(tiles, size, random),
          weight: 1,
        }));
  for (const { draw, weight } of refills) {
    const rack = rackComposition(keep + draw);
    racks.set(rack, (racks.get(rack) ?? 0) + weight);
  }
  return racks;
}

export function needsReviewSearch(
  turn: ReviewDraw,
  cached: ReviewSearchResult,
) {
  const flat = turn.before?.every((tile, index) => tile === turn.board[index]);
  return (
    (!!turn.refill?.size &&
      (!cached.baseline ||
        (turn.rack !== undefined && cached.actual?.equity === undefined))) ||
    (turn.rack !== undefined &&
      !!turn.before &&
      !flat &&
      cached.actual?.denied === undefined)
  );
}

export function analyzeReviewDraw(
  lexicon: Lexicon,
  turn: ReviewDraw,
  cached: ReviewSearchResult = {},
): ReviewSearchResult {
  if (!needsReviewSearch(turn, cached)) return cached;
  const { template, before, board, rack, refill } = turn;
  const flat = before?.every((tile, index) => tile === board[index]);
  const rateLuck = !!refill?.size;
  const prepare = createSolverFactory(lexicon, template);
  const afterSolver = prepare(board);
  const beforeSolver = before && !flat ? prepare(before) : undefined;
  const deadline = performance.now() + TURN_BUDGET_MS;
  const result = { ...cached };
  function limits() {
    const remaining = deadline - performance.now();
    if (remaining <= 0) throw new SearchLimitError("time");
    return { maxMs: Math.min(remaining, SEARCH_LIMITS.maxMs) };
  }
  function afterValues(letters: string): { score: number; equity?: number } {
    return rateLuck
      ? afterSolver.bestScoreAndEquity(letters, limits())
      : { score: afterSolver.bestScore(letters, limits()) };
  }
  function solve(letters: string): ActualReviewScores {
    const after = afterValues(letters);
    return {
      equity: after.equity,
      denied: beforeSolver
        ? beforeSolver.bestScore(letters, limits()) - after.score
        : flat
          ? 0
          : undefined,
    };
  }
  function report(error: unknown) {
    if (!(error instanceof SearchLimitError)) throw error;
    result.error = "The search reached its time or complexity limit.";
  }

  if (
    rack !== undefined &&
    ((rateLuck && result.actual?.equity === undefined) ||
      (beforeSolver && result.actual?.denied === undefined))
  ) {
    result.actual = { ...result.actual };
    let afterScore: number | undefined;
    try {
      const after = afterValues(rack);
      result.actual.equity = after.equity;
      afterScore = after.score;
    } catch (error) {
      report(error);
    }
    if (beforeSolver && result.actual.denied === undefined) {
      try {
        afterScore ??= afterSolver.bestScore(rack, limits());
        result.actual.denied =
          beforeSolver.bestScore(rack, limits()) - afterScore;
      } catch (error) {
        report(error);
      }
    } else if (flat) result.actual.denied = 0;
  }

  if (refill?.size && !result.baseline) {
    const histogram = new Map<number, number>();
    let mass = 0;
    let denied = 0;
    try {
      for (const [letters, weight] of reviewRefillRacks(
        refill,
        profileWordHash(refillKey(turn)),
      )) {
        const known = letters === rack ? result.actual : undefined;
        const value =
          known?.equity !== undefined && (!before || known.denied !== undefined)
            ? known
            : solve(letters);
        const equity = value.equity!;
        histogram.set(equity, (histogram.get(equity) ?? 0) + weight);
        mass += weight;
        denied += (value.denied ?? 0) * weight;
      }
      result.baseline = {
        equity: [...histogram].sort(([a], [b]) => a - b),
        expectedDenied: before ? denied / mass : undefined,
      };
    } catch (error) {
      report(error);
    }
  }
  return result;
}

export function reviewMetrics(
  turn: ReviewDraw,
  { baseline, actual, error }: ReviewSearchResult,
): ReviewMetrics {
  const flat = turn.before?.every((tile, index) => tile === turn.board[index]);
  const actualDenied = flat ? 0 : actual?.denied;
  const expectedDenied = flat
    ? 0
    : turn.refill?.size === 0
      ? actualDenied
      : baseline?.expectedDenied;
  const equity = actual?.equity;
  if (equity === undefined || !baseline)
    return { expectedDenied, actualDenied, error };
  let mass = 0,
    sum = 0,
    rank = 0;
  for (const [value, weight] of baseline.equity) {
    mass += weight;
    sum += value * weight;
    rank += (value < equity ? 1 : value === equity ? 0.5 : 0) * weight;
  }
  return {
    luckEquity: equity - sum / mass,
    luckRating: (200 * rank) / mass - 100,
    expectedDenied,
    actualDenied,
    error,
  };
}

/** Each simulation adds an independent outcome from each fixed historical position. */
export function createGameLuck() {
  const totals = new Float64Array(GAME_SAMPLES);
  let actual = 0,
    equity = 0,
    draws = 0;
  let singleRating = 0;
  return function add(
    index: number,
    result: ReviewSearchResult,
    metrics: ReviewMetrics,
  ): GameLuck | undefined {
    if (
      metrics.luckEquity !== undefined &&
      metrics.luckRating !== undefined &&
      result.baseline &&
      result.actual?.equity !== undefined
    ) {
      singleRating = metrics.luckRating;
      actual += result.actual.equity;
      equity += metrics.luckEquity;
      draws++;
      let mass = 0;
      const values = result.baseline.equity.map(([value, weight]) => {
        mass += weight;
        return { value, mass };
      });
      const random = randomGenerator(profileWordHash(`game luck ${index}`));
      for (let i = 0; i < totals.length; i++) {
        const target = random() * mass;
        let low = 0,
          high = values.length - 1;
        while (low < high) {
          const middle = (low + high) >>> 1;
          if (target < values[middle].mass) high = middle;
          else low = middle + 1;
        }
        totals[i] += values[low].value;
      }
    }
    if (!draws) return;
    if (draws === 1) return { equity, rating: singleRating, draws };
    let rank = 0;
    for (const value of totals) {
      // The summands can arrive in a different order than the actual turns.
      rank += Math.abs(value - actual) < 1e-8 ? 0.5 : value < actual ? 1 : 0;
    }
    return { equity, rating: (200 * rank) / totals.length - 100, draws };
  };
}
