import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { expect, test, vi } from "vitest";
import { archiveForReview } from "../../shared/archive-history";
import { gameReplayTimeline } from "../../shared/game-replay";
import { emptyBoard, type Game } from "../../shared/model";
import { PRESETS } from "../../shared/presets";
import type { ReviewMetrics } from "../../shared/review-luck";
import { ComputeWorkerLimit } from "../../src/components/ComputeWorkerLimit";
import { ReplayScores } from "../../src/components/GameReplay";
import GameScores from "../../src/components/GameScores";
import TurnReview from "../../src/components/TurnReview";
import type { PracticeRequest } from "../../src/practice.worker";
import type {
  ReviewDrawBatchRequest,
  ReviewDrawUpdate,
} from "../../src/review-draw-batch";

class ReviewWorker {
  static instances: ReviewWorker[] = [];
  onmessage?: (message: { data: unknown }) => void;
  postMessage = vi.fn<(job: PracticeRequest) => void>();
  terminate = vi.fn();
  constructor() {
    ReviewWorker.instances.push(this);
  }
  publish(
    job: ReviewDrawBatchRequest,
    index: number,
    completed: number,
    metrics?: ReviewMetrics,
  ) {
    const update: ReviewDrawUpdate = {
      key: job.turns[index].key,
      metrics: metrics ?? {
        luckRating: 30,
        luckEquity: 2.5,
        actualDenied: 0,
        expectedDenied: 0,
      },
      gameLuck: { rating: 30, equity: 2.5 * completed, draws: completed },
    };
    act(() =>
      this.onmessage?.({
        data: { update, progress: { completed, total: job.turns.length } },
      }),
    );
  }
}

function sample(): Game {
  const template = PRESETS[0];
  const opening = emptyBoard(template.size);
  const board = [...opening];
  board[112] = "A";
  board[113] = "T";
  return {
    id: "test",
    profileId: "profile",
    name: "Review test",
    dictionaryId: "test",
    template,
    board,
    rack: "ACEEIRT",
    past: [],
    future: [],
    revision: 0,
    updatedAt: "",
    archived: false,
    trackedMoves: [
      {
        word: "AT",
        player: "you",
        score: 4,
        at: "2026-01-02T00:01:00Z",
        review: {
          board: opening,
          rack: "ATCEIRT",
          dictionaryId: "test",
          tiles: [
            { index: 112, letter: "A" },
            { index: 113, letter: "T" },
          ],
        },
      },
      {
        word: "Pass",
        player: "opponent",
        score: 0,
        at: "2026-01-02T00:02:00Z",
        action: { kind: "pass" },
        review: {
          board,
          dictionaryId: "test",
          tiles: [],
        },
      },
      {
        word: "Pass",
        player: "you",
        score: 0,
        at: "2026-01-02T00:03:00Z",
        action: { kind: "pass" },
        review: {
          board,
          rack: "ACEEIRT",
          dictionaryId: "test",
          tiles: [],
        },
      },
    ],
  };
}

function Review({
  game,
  initial = 2,
}: {
  game: Game;
  initial?: number | null;
}) {
  const [selected, choose] = useState(initial);
  return (
    <ComputeWorkerLimit.Provider value={2}>
      <TurnReview
        game={game}
        index={selected}
        onSelect={choose}
        onClose={() => {}}
      />
    </ComputeWorkerLimit.Provider>
  );
}

function start() {
  fireEvent.click(
    screen.getByRole("button", { name: "Calculate luck and defense" }),
  );
  const worker = ReviewWorker.instances.at(-1)!;
  const job = worker.postMessage.mock.calls[0][0];
  if (job.kind !== "review-draw-batch")
    throw new Error("Expected a luck and defense batch.");
  return { worker, job };
}

function historyBatches() {
  return ReviewWorker.instances.flatMap((worker) => {
    const job = worker.postMessage.mock.calls[0]?.[0];
    return job?.kind === "review-draw-batch" ? [{ worker, job }] : [];
  });
}

test("luck and defense starts on demand, prioritizes the selected turn, and streams across navigation", () => {
  ReviewWorker.instances = [];
  vi.stubGlobal("Worker", ReviewWorker);
  render(<Review game={sample()} />);
  expect(ReviewWorker.instances).toHaveLength(0);
  const { worker, job } = start();
  expect(job.kind).toBe("review-draw-batch");
  expect(job.workerLimit).toBe(2);
  expect(job.priority).toBe(job.turns[1].key);
  worker.publish(job, 1, 1);
  expect(screen.getByText("Actual points denied")).toBeTruthy();
  expect(screen.getByText("+2.5")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Back to game review" }));
  expect(worker.terminate).not.toHaveBeenCalled();
  const section = within(
    screen.getByRole("region", { name: "Luck and defense" }),
  );
  expect(section.getByText("1 of 2 eligible draws rated")).toBeTruthy();
  fireEvent.click(section.getByRole("button", { name: "Move 3" }));
  expect(section.getByText("Expected points denied")).toBeTruthy();
  expect(worker.terminate).not.toHaveBeenCalled();
  worker.publish(job, 0, 2);
  act(() => worker.onmessage?.({ data: { result: true } }));
  expect(worker.terminate).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole("button", { name: "Back to game review" }));
  expect(section.getByText("2 of 2 eligible draws rated")).toBeTruthy();
  expect(section.getByText("+5.0")).toBeTruthy();
});

test("editing the actual rack stops stale work and keeps the unchanged turn available", () => {
  ReviewWorker.instances = [];
  vi.stubGlobal("Worker", ReviewWorker);
  const game = sample();
  const { rerender, unmount } = render(<Review game={game} initial={null} />);
  const { worker, job } = start();
  worker.publish(job, 0, 1);
  const moves = [...game.trackedMoves!];
  moves[2] = { ...moves[2], review: { ...moves[2].review!, rack: "ADEEIRT" } };
  rerender(<Review game={{ ...game, trackedMoves: moves }} initial={null} />);
  expect(worker.terminate).toHaveBeenCalledOnce();
  worker.publish(job, 1, 2);
  const section = within(
    screen.getByRole("region", { name: "Luck and defense" }),
  );
  expect(section.getByRole("button", { name: "Move 1" })).toBeTruthy();
  expect(section.queryByRole("button", { name: "Move 3" })).toBeNull();
  const retry = start();
  expect(retry.job.turns[0].key).toBe(job.turns[0].key);
  expect(retry.job.turns[1].key).not.toBe(job.turns[1].key);
  unmount();
  expect(retry.worker.terminate).toHaveBeenCalledOnce();
});

test("live history switches from scores to luck and attaches signed impact to the reply", () => {
  ReviewWorker.instances = [];
  vi.stubGlobal("Worker", ReviewWorker);
  const game = sample();
  render(
    <GameScores
      game={game}
      onToggle={vi.fn()}
      onRecord={vi.fn()}
      onCorrection={vi.fn()}
      onChange={vi.fn()}
    />,
  );
  const table = screen.getByRole("table", { name: "Tracked moves" });
  const toggle = screen.getByRole<HTMLInputElement>("checkbox", {
    name: "Show luck/defense",
  });
  expect(toggle.checked).toBe(false);
  expect(within(table).getAllByText("Pts / total")).toHaveLength(2);
  expect(table.querySelector("[data-score-leader]")).toBeTruthy();
  expect(historyBatches()).toHaveLength(0);

  fireEvent.click(toggle);
  const [{ worker, job }] = historyBatches();
  expect(table.getAttribute("aria-busy")).toBe("true");
  expect(within(table).getByText("Pts / reply impact")).toBeTruthy();
  expect(table.querySelector("[data-score-leader]")).toBeNull();
  expect(within(table).queryByText("Xs 0")).toBeNull();

  worker.publish(job, 0, 1, { luckRating: 80, luckEquity: 14.5 });
  worker.publish(job, 1, 2, {
    luckRating: -60,
    luckEquity: -8.5,
    expectedDenied: 12.5,
    actualDenied: -6,
  });
  const [first, reply, next] = Array.from(
    table.querySelectorAll("td.score-history-entry"),
  );
  expect(within(first as HTMLElement).getByText("+80")).toBeTruthy();
  expect(
    first.querySelector(".score-history-bar")?.getAttribute("data-direction"),
  ).toBe("positive");
  expect(within(next as HTMLElement).getByText("−8.5")).toBeTruthy();
  expect(
    next.querySelector(".score-history-bar")?.getAttribute("data-direction"),
  ).toBe("negative");
  expect(within(reply as HTMLElement).getByText("−12.5")).toBeTruthy();
  expect(within(reply as HTMLElement).getByText("+6")).toBeTruthy();
  expect(
    reply
      .querySelector('[data-band="expected"]')
      ?.getAttribute("data-direction"),
  ).toBe("negative");
  expect(
    reply.querySelector('[data-band="actual"]')?.getAttribute("data-direction"),
  ).toBe("positive");

  fireEvent.click(toggle);
  expect(worker.terminate).toHaveBeenCalledOnce();
  expect(within(table).queryByText("−12.5")).toBeNull();
  expect(within(table).getAllByText("Pts / total")).toHaveLength(2);
  expect(table.querySelector("[data-score-leader]")).toBeTruthy();
});

test("archived history analyzes the selected turn first and keeps working while seeking", () => {
  ReviewWorker.instances = [];
  vi.stubGlobal("Worker", ReviewWorker);
  const game = archiveForReview(sample());
  const timeline = gameReplayTimeline(game);
  const seek = vi.fn();
  const replay = (index: number) => (
    <ReplayScores
      {...timeline}
      sourceGame={game}
      index={index}
      onReview={vi.fn()}
      seek={seek}
    />
  );
  const { rerender } = render(replay(2));
  const toggle = screen.getByRole<HTMLInputElement>("checkbox", {
    name: "Show luck/defense",
  });
  expect(toggle.checked).toBe(false);
  fireEvent.click(toggle);
  const [{ worker, job }] = historyBatches();
  expect(job.priority).toBe(
    job.turns.find((turn) => turn.input.replyIndex === 1)?.key,
  );
  rerender(replay(3));
  expect(toggle.checked).toBe(true);
  expect(historyBatches()).toHaveLength(1);
  expect(worker.terminate).not.toHaveBeenCalled();
  worker.publish(job, 1, 1, { actualDenied: 0, expectedDenied: 0 });
  const reply = screen
    .getByRole("button", { name: "Replay move 2: Pass" })
    .closest("td")!;
  expect(within(reply).getAllByText("0")).toHaveLength(3);
  expect(reply.querySelector(".score-history-bar")).toBeNull();
});
