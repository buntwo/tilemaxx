import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { expect, test, vi } from "vitest";
import { emptyBoard, type Game } from "../../shared/model";
import { PRESETS } from "../../shared/presets";
import { ComputeWorkerLimit } from "../../src/components/ComputeWorkerLimit";
import TurnReview from "../../src/components/TurnReview";
import type {
  ReviewDrawBatchRequest,
  ReviewDrawUpdate,
} from "../../src/review-draw-batch";

class ReviewWorker {
  static instances: ReviewWorker[] = [];
  onmessage?: (message: { data: unknown }) => void;
  postMessage = vi.fn<(job: ReviewDrawBatchRequest) => void>();
  terminate = vi.fn();
  constructor() {
    ReviewWorker.instances.push(this);
  }
  publish(job: ReviewDrawBatchRequest, index: number, completed: number) {
    const update: ReviewDrawUpdate = {
      key: job.turns[index].key,
      metrics: {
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
  return { worker, job: worker.postMessage.mock.calls[0][0] };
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
