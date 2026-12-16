import { createMasterEvaluator, type MasterAction, type MasterOutcome, type MasterPolicy } from "../shared/master-evaluation";
import { masterEndgame } from "../shared/master-endgame";
import type { BingoDeal } from "../shared/bingo-replies";
import {
  createBingoEvaluator, type HunterOutcome, type HunterPosition,
} from "../shared/bingo-hunter";
import { findBingoCeiling, prepareCeilingReplies, type BingoCeiling, type CeilingReply } from "../shared/bingo-ceilings";
import { checkBoardBingoMove, type BoardOdds } from "../shared/bingo-odds";
import { EndgameSearchLimitError, type EndgameLine } from "../shared/endgame";
import type { Lexicon } from "../shared/lexicon";
import { createLearnerLineFactory, type LearnerLinePosition } from "../shared/learner-lookahead";
import type { Board, BoardTemplate, Move } from "../shared/model";
import { createIndexedPlayerProfiles, type PlayerProfileIndex } from "../shared/player-profile-index";
import type { createPlayerProfiles } from "../shared/player-profiles";
import { checkExchangeRacks, createExchangeReplyCheck, type ExchangeBatch, type OptimalExchangeRequest } from "../shared/optimal-exchange";
import {
  analyzeOpponentPolicy,
  type OpponentPolicyInput,
  type OpponentPolicyResult,
} from "../shared/opponent-policy";
import {
  exactEndgameRoot,
  REPLY_SUMMARY_TIME_MS,
  createReplyEndgameSession,
  ReplySearchLimitError,
  summarizeReplyBoard,
  type ExactEndgamePosition,
  type ReplyPosition,
  type ReplySearchLimit,
  type sampleReplyRacks,
} from "../shared/reply-analysis";
import { createSolverFactory, prepareSolver, SearchLimitError } from "../shared/solver";
import type { ReviewDraw } from "../shared/review-draws";
import { analyzeReviewDraw, type ReviewSearchResult } from "../shared/review-luck";

type CandidateMove = { position: ReplyPosition; move: Move };
export type CandidateJob =
  | { kind: "review-draw"; input: ReviewDraw; cached: ReviewSearchResult }
  | (CandidateMove & {
      kind: "histogram";
      samples: ReturnType<typeof sampleReplyRacks>;
    })
  | {
      kind: "bingo-hunter";
      position: HunterPosition;
      move: Move;
      deals: BingoDeal[];
      beforeReply: boolean;
      captureBingos?: boolean;
      tactics?: { followUp: boolean; laneDeals: number[] };
      deadline: number;
      wavesRemaining: number;
    }
  | {
      kind: "learner-lines";
      position: LearnerLinePosition;
      action: MasterAction;
      deals: BingoDeal[];
      deadline: number;
      profiles: PlayerProfileIndex;
    }
  | {
      kind: "master-deals";
      position: HunterPosition;
      action: MasterAction;
      policy: MasterPolicy;
      deals: BingoDeal[];
      deadline: number;
    }
  | {
      kind: "master-endgame";
      position: HunterPosition;
      action: MasterAction;
      opponent: string;
      deadline: number;
    }
  | {
      kind: "bingo-ceiling";
      position: HunterPosition;
      move: Move;
      pool: string[];
      opponentSize: number;
      scoutReplyOpenings: boolean;
      deadline: number;
    }
  | {
      kind: "bingo-ceiling-replies";
      position: HunterPosition;
      move: Move;
      ceiling: BingoCeiling;
      racks: string[];
      deadline: number;
    }
  | (CandidateMove & { kind: "endgame"; timeLimitMs?: 5_000 | 10_000; deadline?: number })
  | {
      kind: "opponent-endgame";
      position: ExactEndgamePosition;
      move: Move | null;
      deadline: number;
      minimumSpread?: number;
      timeLimitMs?: number;
    }
  | {
      kind: "board-bingo";
      board: Board;
      template: BoardTemplate;
      move: Move;
      draws: Parameters<typeof checkBoardBingoMove>[4];
      deadline: number;
      wavesRemaining: number;
    }
  | (ExchangeBatch & {
      position: Pick<OptimalExchangeRequest, "board" | "template" | "scorelessTurns">;
      offset: number;
    })
  | {
      kind: "policy-turn";
      key: string;
      input: OpponentPolicyInput;
      deadline: number;
      maxMs?: number;
    };

export type CandidateResult =
  | { kind: "review-draw"; review: ReviewSearchResult }
  | { kind: "histogram"; board: ReturnType<typeof summarizeReplyBoard> }
  | { kind: "bingo-hunter"; outcomes: HunterOutcome[]; blocked?: boolean }
  | { kind: "learner-lines"; outcomes: MasterOutcome[] }
  | { kind: "master-deals"; outcomes: MasterOutcome[]; blocked?: boolean }
  | { kind: "master-endgame"; spread?: number }
  | { kind: "bingo-ceiling"; ceiling?: BingoCeiling }
  | { kind: "bingo-ceiling-replies"; replies: CeilingReply[]; blocked?: boolean }
  | { kind: "endgame"; line: EndgameLine; elapsed: number }
  | { kind: "opponent-endgame"; line?: EndgameLine }
  | { kind: "board-bingo"; odds?: BoardOdds }
  | { kind: "exchange-racks" | "exchange-replies"; hits: ReturnType<typeof checkExchangeRacks> }
  | { kind: "policy-turn"; policy?: OpponentPolicyResult }
  | {
      kind: "limit";
      message: string;
      elapsed: number;
      replyLimit?: ReplySearchLimit;
    }
  | { kind: "error"; message: string };

export function candidateTemplate(job: CandidateJob) {
  if ("position" in job) return job.position.template;
  if ("input" in job) return job.input.template;
  return job.template;
}

export type CandidateRequest = {
  job: CandidateJob;
  dictionary?: Parameters<typeof Lexicon.fromIndex>[0];
};

export const POLICY_TURN_BUDGET_MS = 1_250;

export function createCandidateAnalyzer(
  lexicon: Lexicon,
  learnerProfiles?: (job: Extract<CandidateJob, { kind: "learner-lines" }>) =>
    ReturnType<typeof createPlayerProfiles>,
) {
  // One immutable endgame position stays on this lane across bounded slices.
  let endgame:
    | { key: string; session: ReturnType<typeof createReplyEndgameSession> }
    | undefined;
  // Reuse prepared boards across deals for the current candidate.
  let hunter: { key: string; evaluate: ReturnType<typeof createBingoEvaluator> } | undefined;
  let masterFactory: ReturnType<typeof createSolverFactory> | undefined;
  let masterEvaluator: { key: string; evaluate: ReturnType<typeof createMasterEvaluator> } | undefined;
  // An Optimal Exchange pool handles one position across batches.
  let exchangeSolver: ReturnType<typeof prepareSolver> | undefined;
  let exchangeReplies: ReturnType<typeof createExchangeReplyCheck> | undefined;
  return (job: CandidateJob): CandidateResult => {
    const started = performance.now();
    try {
      switch (job.kind) {
        case "review-draw":
          return { kind: job.kind, review: analyzeReviewDraw(lexicon, job.input, job.cached) };
        case "learner-lines": {
          const deadline = job.deadline - performance.timeOrigin;
          const outcomes: MasterOutcome[] = [];
          if (deadline <= started) return { kind: job.kind, outcomes };
          const { template } = job.position;
          const choose = learnerProfiles?.(job) ?? createIndexedPlayerProfiles(lexicon, template, job.profiles);
          const evaluate = createLearnerLineFactory(
            lexicon, template, choose,
          )(job.position, job.action);
          for (const deal of job.deals) {
            if (performance.now() >= deadline) break;
            let outcome: MasterOutcome;
            try {
              outcome = evaluate(deal, deadline);
            } catch (error) {
              if (!(error instanceof SearchLimitError)) throw error;
              break;
            }
            if (performance.now() >= deadline) break;
            outcomes.push(outcome);
          }
          return { kind: job.kind, outcomes };
        }
        case "bingo-hunter": {
          const deadline = started + (job.deadline - performance.timeOrigin - started) / job.wavesRemaining;
          const outcomes: HunterOutcome[] = [];
          if (deadline <= started) return { kind: "bingo-hunter", outcomes };
          const key = JSON.stringify([job.move.id, job.tactics?.followUp, job.captureBingos]);
          if (hunter?.key !== key)
            hunter = {
              key,
              evaluate: createBingoEvaluator(
                lexicon, job.position, job.move, !!job.tactics, job.tactics?.followUp, job.captureBingos,
              ),
            };
          for (const [index, deal] of job.deals.entries()) {
            if (performance.now() >= deadline) break;
            try {
              const outcome = hunter.evaluate(deal, job.beforeReply, deadline, job.tactics?.laneDeals.includes(index));
              outcomes.push(job.tactics || outcome.bingoHit ? outcome : outcome.bingo);
            } catch (error) {
              if (error instanceof SearchLimitError) {
                if (error.reason === "nodes" || error.reason === "moves")
                  return { kind: "bingo-hunter", outcomes, blocked: true };
                break;
              }
              throw error;
            }
          }
          return { kind: "bingo-hunter", outcomes };
        }
        case "master-deals": {
          const deadline = Math.min(job.deadline - performance.timeOrigin, started + 2_000);
          const outcomes: MasterOutcome[] = [];
          if (deadline <= started) return { kind: job.kind, outcomes };
          masterFactory ??= createSolverFactory(lexicon, job.position.template, true);
          const { action } = job;
          const key = action.move?.id ?? `draw:${action.draw}:${action.leave}`;
          if (masterEvaluator?.key !== key) masterEvaluator = {
            key,
            evaluate: createMasterEvaluator(masterFactory, job.position, action, job.policy),
          };
          for (const deal of job.deals) {
            if (performance.now() >= deadline) break;
            try {
              outcomes.push(masterEvaluator.evaluate(deal, deadline));
            } catch (error) {
              if (!(error instanceof SearchLimitError)) throw error;
              return { kind: job.kind, outcomes, blocked: error.reason !== "time" };
            }
          }
          return { kind: job.kind, outcomes };
        }
        case "master-endgame": {
          masterFactory ??= createSolverFactory(lexicon, job.position.template, true);
          const deadline = Math.min(job.deadline - performance.timeOrigin, started + 200);
          const result = masterEndgame(masterFactory, job.position, job.action, job.opponent, deadline, 400);
          return { kind: job.kind, spread: result };
        }
        case "bingo-ceiling": {
          const deadline = Math.min(started + 350, job.deadline - performance.timeOrigin);
          const ceiling = findBingoCeiling(
            lexicon, job.position, job.move, job.pool,
            job.opponentSize, job.scoutReplyOpenings, deadline,
          );
          return { kind: job.kind, ceiling };
        }
        case "bingo-ceiling-replies": {
          const evaluate = prepareCeilingReplies(lexicon, job.position, job.move, job.ceiling);
          const deadline = job.deadline - performance.timeOrigin;
          const replies: CeilingReply[] = [];
          for (const rack of job.racks) {
            if (performance.now() >= deadline) break;
            try {
              replies.push(evaluate(rack, deadline));
            } catch (error) {
              if (!(error instanceof SearchLimitError)) throw error;
              return { kind: job.kind, replies, blocked: error.reason !== "time" };
            }
          }
          return { kind: job.kind, replies };
        }
        case "histogram":
          return {
            kind: "histogram",
            board: summarizeReplyBoard(
              lexicon,
              job.position,
              job.move,
              job.samples,
              () => started + REPLY_SUMMARY_TIME_MS,
            ),
          };
        case "endgame": {
          const deadline = job.deadline === undefined
            ? started + (job.timeLimitMs ?? 5_000)
            : job.deadline - performance.timeOrigin;
          if (deadline <= started)
            return { kind: "limit", message: "The endgame reached its time limit.", elapsed: 0 };
          const key = JSON.stringify(job.position);
          if (endgame?.key !== key)
            endgame = {
              key,
              session: createReplyEndgameSession(lexicon, job.position),
            };
          const remaining = Math.max(0, deadline - performance.now());
          const line = endgame.session.run(job.move, remaining);
          return {
            kind: "endgame",
            line,
            elapsed: performance.now() - started,
          };
        }
        case "opponent-endgame": {
          const remaining = job.deadline - performance.timeOrigin - started;
          if (remaining <= 0)
            return {
              kind: "limit",
              message: "The endgame reached its time limit.",
              elapsed: 0,
            };
          return {
            kind: "opponent-endgame",
            line: exactEndgameRoot(
              lexicon,
              job.position,
              job.move,
              Math.min(job.timeLimitMs ?? 5_000, remaining),
              job.minimumSpread,
            ),
          };
        }
        case "board-bingo": {
          const remaining = job.deadline - performance.timeOrigin - started;
          const until = started + remaining / job.wavesRemaining;
          const odds =
            job.draws && until <= started
              ? undefined
              : checkBoardBingoMove(
                  lexicon,
                  job.board,
                  job.template,
                  job.move,
                  job.draws,
                  until,
                );
          return { kind: "board-bingo", odds };
        }
        case "exchange-racks":
          exchangeSolver ??= prepareSolver(
            lexicon,
            job.position.board,
            job.position.template,
          );
          return {
            kind: "exchange-racks",
            hits: checkExchangeRacks(
              exchangeSolver,
              job.racks,
              job.deadline - performance.timeOrigin,
            ),
          };
        case "exchange-replies":
          exchangeReplies ??= createExchangeReplyCheck(lexicon, job.position);
          return {
            kind: job.kind,
            hits: exchangeReplies(job.deals, job.swaps, job.deadline - performance.timeOrigin),
          };
        case "policy-turn": {
          const maxMs = Math.min(
            job.maxMs ?? POLICY_TURN_BUDGET_MS,
            job.deadline - performance.timeOrigin - started,
          );
          const policy =
            maxMs > 0
              ? analyzeOpponentPolicy(lexicon, job.input, { maxMs })
              : undefined;
          return { kind: "policy-turn", policy };
        }
      }
    } catch (error) {
      const elapsed = performance.now() - started;
      if (error instanceof ReplySearchLimitError)
        return {
          kind: "limit",
          message: error.message,
          elapsed,
          replyLimit: error.limit,
        };
      const message =
        error instanceof SearchLimitError
          ? "The reply search reached its time or complexity limit."
          : error instanceof Error
            ? error.message
            : "Candidate analysis stopped unexpectedly.";
      if (
        error instanceof SearchLimitError ||
        error instanceof EndgameSearchLimitError
      )
        return { kind: "limit", message, elapsed };
      return { kind: "error", message };
    }
  };
}
