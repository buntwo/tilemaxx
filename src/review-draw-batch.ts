import { Lexicon, parseWords } from "../shared/lexicon";
import { profileWordHash } from "../shared/player-profile-sampling";
import type { ReviewDraw } from "../shared/review-draws";
import {
  analyzeReviewDraw,
  createGameLuck,
  needsReviewSearch,
  refillKey,
  reviewMetrics,
  type GameLuck,
  type ReviewMetrics,
  type ReviewSearchResult,
} from "../shared/review-luck";
import type { CandidateResult } from "./candidate-analysis-jobs";
import { createCandidatePool } from "./candidate-analysis-pool";
import { loadLeaveTable } from "./load-leave-table";
import {
  openReviewDrawCache,
  readReviewDrawCache,
  writeReviewDrawCache,
  type ReviewCacheKeys,
} from "./review-draw-cache";
import { dictionaryText } from "./word-list-cache";

export type ReviewDrawJob = { key: string; input: ReviewDraw };
export type ReviewDrawUpdate = {
  key: string;
  metrics: ReviewMetrics;
  gameLuck?: GameLuck;
};
export type ReviewDrawBatchRequest = {
  kind: "review-draw-batch";
  dictionaryId: string;
  turns: ReviewDrawJob[];
  priority?: string;
  workerLimit?: number;
};
type PendingDraw = ReviewDrawJob & {
  kind: "review-draw";
  keys: ReviewCacheKeys;
  cached: ReviewSearchResult;
};

export async function reviewDrawBatch(
  { dictionaryId, turns, priority, workerLimit }: ReviewDrawBatchRequest,
  publish: (
    update: ReviewDrawUpdate,
    progress: { completed: number; total: number },
  ) => void,
) {
  if (!turns.length) return;
  const gameLuck = createGameLuck();
  let completed = 0;
  function finish(job: ReviewDrawJob, result: ReviewSearchResult) {
    const metrics = reviewMetrics(job.input, result);
    publish(
      {
        key: job.key,
        metrics,
        gameLuck: gameLuck(job.input.index, result, metrics),
      },
      {
        completed: ++completed,
        total: turns.length,
      },
    );
  }

  const selected = turns.find((job) => job.key === priority);
  const ordered = selected
    ? [selected, ...turns.filter((job) => job !== selected)]
    : turns;
  if (!turns.some(({ input }) => needsReviewSearch(input, {}))) {
    for (const job of ordered) finish(job, {});
    return;
  }

  const db = await openReviewDrawCache();
  let pool: ReturnType<typeof createCandidatePool> | undefined;
  try {
    const rules = turns[0].input.template.rules;
    const words = await dictionaryText(dictionaryId);
    const listVersion = `${dictionaryId}:${words.length}:${profileWordHash(words)}`;
    let lexicon: Lexicon | undefined;
    const loadLexicon = () =>
      (lexicon ??= new Lexicon(parseWords(words, rules), rules));
    const workers = () =>
      (pool ??= createCandidatePool(loadLexicon(), workerLimit));

    if (selected) {
      const first = await prepare(selected);
      if (first) await workers().run([first], receive);
    }
    const remaining: PendingDraw[] = [];
    for (const job of ordered) {
      if (job === selected) continue;
      const pending = await prepare(job);
      if (pending) remaining.push(pending);
    }
    if (remaining.length) await workers().run(remaining, receive);

    async function prepare(
      job: ReviewDrawJob,
    ): Promise<PendingDraw | undefined> {
      const { input } = job;
      if (!needsReviewSearch(input, {})) {
        finish(job, {});
        return;
      }
      let leaveVersion: string;
      try {
        leaveVersion = input.refill?.size
          ? await loadLeaveTable(input.template)
          : "score-only";
      } catch (error) {
        // A raw score comparison is still meaningful if its leave asset failed.
        const rawTurn = { ...input, refill: undefined };
        const raw = needsReviewSearch(rawTurn, {})
          ? analyzeReviewDraw(loadLexicon(), rawTurn)
          : {};
        finish(job, {
          ...raw,
          error: error instanceof Error ? error.message : String(error),
        });
        return;
      }
      const baseline = JSON.stringify([
        listVersion,
        leaveVersion,
        refillKey(input),
      ]);
      const keys: ReviewCacheKeys = {
        baseline,
        actual:
          input.rack === undefined
            ? undefined
            : JSON.stringify([baseline, input.rack]),
      };
      const cached = await readReviewDrawCache(db, keys);
      if (needsReviewSearch(input, cached))
        return { kind: "review-draw", ...job, keys, cached };
      finish(job, cached);
      await writeReviewDrawCache(db, keys, cached);
    }
    async function receive(job: PendingDraw, result: CandidateResult) {
      const review =
        result.kind === "review-draw"
          ? result.review
          : {
              ...job.cached,
              error:
                "message" in result
                  ? result.message
                  : "Could not analyze this turn.",
            };
      await writeReviewDrawCache(db, job.keys, review);
      finish(job, review);
    }
  } finally {
    pool?.close();
    db?.close();
  }
}
