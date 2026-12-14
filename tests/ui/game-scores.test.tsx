import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { expect, test, vi } from "vitest";
import { gameReplayTimeline, recordedMoveKey } from "../../shared/game-replay";
import { emptyScoring, recordBoardlessTurn, recordOpponentPlay, summarizeGameScore } from "../../shared/game-scoring";
import { Lexicon } from "../../shared/lexicon";
import { archiveGame, emptyBoard, type Game } from "../../shared/model";
import { analyzeMoveStrength } from "../../shared/move-strength";
import { PRESETS } from "../../shared/presets";
import { rackComposition } from "../../shared/rack-entry";
import { solve } from "../../shared/solver";
import { ReplayScores } from "../../src/components/GameReplay";
import GameScores from "../../src/components/GameScores";
import { MoveDefinitions } from "../../src/components/MoveDefinitions";
import ScoreChart from "../../src/components/ScoreChart";
import type { PracticeRequest } from "../../src/practice.worker";

function gameWithScores(you: number, opponent: number): Game {
  const scoring = emptyScoring();
  scoring.you.points = you;
  scoring.opponent.points = opponent;
  return {
    id: "score-ui", name: "Score UI", profileId: "p", dictionaryId: "test",
    board: emptyBoard(15), rack: "", template: PRESETS[0],
    past: [], future: [], revision: 0, updatedAt: "", archived: false,
    trackScores: true, scoring,
  };
}

function show(game: Game) {
  return render(<GameScores game={game} onToggle={vi.fn()} onRecord={vi.fn()}
    onCorrection={vi.fn()} onChange={vi.fn()} />);
}

test.each([
  [340, 346, "−6 pts", "value-bad"],
  [346, 340, "+6 pts", "value-good"],
  [340, 340, "0 pts", undefined],
] as const)("Game scores shows the signed score difference for %s–%s", (you, opponent, text, tone) => {
  const { container } = show(gameWithScores(you, opponent));
  const margin = screen.getByText(text);
  expect(margin.classList.contains("score-margin")).toBe(true);
  if (tone) expect(margin.classList.contains(tone)).toBe(true);
  else expect(margin.className).not.toMatch(/value-good|value-bad/);
  expect([...container.querySelectorAll(".score-players dt")].map(el => el.textContent)).toEqual(["You", "Opponent"]);
  expect([...container.querySelectorAll(".score-total")].map(el => el.textContent)).toEqual([`${you} pts`, `${opponent} pts`]);
});

test("partial scores keep their explanation instead of claiming a complete score difference", () => {
  const game = gameWithScores(340, 346);
  game.scoring!.incomplete = true;
  const { container } = show(game);
  expect(screen.getByText(/Partial scores/)).toBeTruthy();
  expect(container.querySelector(".score-margin")).toBeNull();
});

test("selecting either score block rebases the chart and selecting it again restores totals", async () => {
  const game = gameWithScores(30, 35);
  game.scoring!.you.moves = 2;
  game.scoring!.opponent.moves = 2;
  game.trackedMoves = [
    { player: "you", word: "CAT", score: 20, at: "" },
    { player: "opponent", word: "ART", score: 10, at: "" },
    { player: "you", word: "AT", score: 10, at: "" },
    { player: "opponent", word: "RAT", score: 25, at: "" },
  ];
  const { container } = show(game);
  const user = userEvent.setup();
  const you = screen.getByRole("button", { name: "Show scores relative to you" });
  const opponent = screen.getByRole("button", { name: "Show scores relative to the opponent" });
  const slider = screen.getByRole("slider");
  await user.click(you);
  expect(you.getAttribute("aria-pressed")).toBe("true");
  expect(screen.getByRole("figure", { name: "Score by move · Relative to you" })).toBeTruthy();
  expect(slider.getAttribute("aria-valuetext")).toContain("You 0 points, AT for 10 points. Opponent +5 points");

  const zero = Number(container.querySelector(".score-chart-grid[data-baseline]")!.getAttribute("y1"));
  const line = (player: string) => container.querySelector(`.score-chart-line.score-chart-${player}`)!;
  const heights = (player: string) => line(player).getAttribute("points")!.split(" ")
    .map((point) => Number(point.split(",")[1]));
  expect(heights("you")).toEqual([zero, zero, zero]);
  expect(heights("opponent")[1]).toBeGreaterThan(zero);
  expect(heights("opponent")[2]).toBeLessThan(zero);

  await user.click(opponent);
  expect(you.getAttribute("aria-pressed")).toBe("false");
  expect(opponent.getAttribute("aria-pressed")).toBe("true");
  expect(slider.getAttribute("aria-valuetext")).toContain("You -5 points, AT for 10 points. Opponent 0 points");
  expect([...container.querySelectorAll(".score-total")].map((el) => el.textContent)).toEqual(["30 pts", "35 pts"]);

  await user.keyboard(" ");
  expect(opponent.getAttribute("aria-pressed")).toBe("false");
  expect(screen.getByRole("figure", { name: "Score by move" })).toBeTruthy();
  expect(slider.getAttribute("aria-valuetext")).toContain("You 30 points, AT for 10 points. Opponent 35 points");
});

test("the replay chart has room for the score difference between plays in a pair", async () => {
  const game = gameWithScores(30, 30);
  game.archived = true;
  game.trackedMoves = [
    { player: "you", word: "CAT", score: 30, at: "" },
    { player: "opponent", word: "ART", score: 30, at: "" },
  ];
  const { container } = render(
    <ReplayScores {...gameReplayTimeline(game)} sourceGame={game} index={1} onReview={vi.fn()} seek={vi.fn()} />,
  );
  await userEvent.click(screen.getByRole("button", { name: "Show scores relative to the opponent" }));
  expect(screen.getByRole("slider").getAttribute("aria-valuetext")).toContain("You +30 points, CAT for 30 points. Opponent 0 points");
  expect(screen.getByText("Yet to play")).toBeTruthy();
  const cursor = container.querySelector(".score-chart-cursor")!;
  const marker = container.querySelector(".score-chart-active circle")!;
  expect(Number(marker.getAttribute("cy"))).toBeGreaterThanOrEqual(Number(cursor.getAttribute("y1")));
});

test.each(["you", "opponent"] as const)("Game scores shows a single chevron for %s's turn", (turn) => {
  const game = gameWithScores(340, 346);
  game.scoring!.you.moves = 12;
  game.scoring!.opponent.moves = 12;
  game.trackedMoves = [{ player: turn === "you" ? "opponent" : "you", word: "CAT", score: 3, at: "2026-11-17" }];
  const { container } = show(game);
  const active = screen.getByRole("img", { name: turn === "you" ? "Your turn" : "Opponent’s turn" });
  expect(active.classList.contains("score-turn-chevron")).toBe(true);
  expect(active.getAttribute("data-status")).toBe("turn");
  expect(active.closest("[data-player]")?.getAttribute("data-player")).toBe(turn);
  expect(container.querySelectorAll(".score-player-marker")).toHaveLength(1);
  expect(container.querySelector(".score-winner")).toBeNull();
});

test.each(["new", "partial", "archived"])("%s scores do not guess a turn or winner", (state) => {
  const game = gameWithScores(340, 346);
  if (state !== "new") {
    game.scoring!.you.moves = 1;
    game.trackedMoves = [{ player: "you", word: "CAT", score: 3, at: "2026-11-17" }];
  }
  if (state === "partial") game.scoring!.incomplete = true;
  if (state === "archived") game.archived = true;
  const { container } = show(game);
  expect(container.querySelector(".score-player-marker")).toBeNull();
  expect(container.querySelector(".score-winner")).toBeNull();
});

test.each([
  [340, 346, 5, "you", "You won"],
  [340, 360, 5, "opponent", "Opponent won"],
  [340, 346, 3, undefined, undefined],
] as const)("finished score %s–%s uses adjusted totals to choose the trophy", (you, opponent, rackPoints, winner, name) => {
  const game = gameWithScores(you, opponent);
  game.scoring!.end = { out: "you", rackPoints };
  const { container } = show(game);
  expect(container.querySelector(".score-turn-chevron")).toBeNull();
  expect(container.querySelectorAll(".score-winner")).toHaveLength(winner ? 1 : 0);
  if (name) {
    const marker = screen.getByRole("img", { name });
    expect(marker.closest("[data-player]")?.getAttribute("data-player")).toBe(winner);
    expect(marker.querySelector(".bingo-badge .lucide-trophy")).toBeTruthy();
  }
});

test("archived score markers follow the saved final result while the board is being edited", () => {
  const game = gameWithScores(400, 100);
  const final = gameWithScores(340, 346);
  final.scoring!.end = { manual: true, scores: { you: 340, opponent: 346 }, outcome: "loss" };
  game.archived = true;
  game.archivedState = { ...final, scoring: final.scoring };
  show(game);
  expect(screen.getByRole("img", { name: "Opponent won" })).toBeTruthy();
  expect(screen.queryByRole("img", { name: "You won" })).toBeNull();
});

test("an archive's final stats use the saved finish and replay stats use recorded plays", () => {
  const game = gameWithScores(100, 85);
  const scoring = game.scoring!;
  scoring.you = { points: 100, moves: 2, best: 76, bingos: 1 };
  scoring.opponent = { points: 85, moves: 2, best: 70, bingos: 1 };
  scoring.end = { out: "you", rackPoints: 6 };
  game.archived = true;
  game.trackedMoves = [
    { player: "you", word: "AT", score: 24, at: "" },
    { player: "opponent", word: "ART", score: 15, at: "" },
  ];
  const timeline = gameReplayTimeline(game);
  const seek = vi.fn();
  const { rerender } = render(
    <ReplayScores {...timeline} sourceGame={game} index={3} finalScoring={scoring} finalOutcome={summarizeGameScore(game)?.outcome} onReview={vi.fn()} seek={seek} />,
  );
  const panel = within(screen.getByRole("region", { name: "Game scores" }));
  expect(panel.getByText("106")).toBeTruthy();
  expect(panel.getByText("79")).toBeTruthy();
  expect(panel.getByText("2 moves · Avg 50.0")).toBeTruthy();
  expect(panel.getByText("Best 76 · 1 bingo")).toBeTruthy();
  expect(panel.getByText("Best 70 · 1 bingo")).toBeTruthy();
  expect(panel.getByRole("img", { name: "You won" })).toBeTruthy();

  rerender(<ReplayScores {...timeline} sourceGame={game} index={1} onReview={vi.fn()} seek={seek} />);
  expect(panel.getByText("1 move · Avg 24.0")).toBeTruthy();
  expect(panel.getByText("Best 24 · 0 bingos")).toBeTruthy();
  expect(panel.getByText("0 moves · Avg —")).toBeTruthy();
  expect(panel.queryByRole("img", { name: "You won" })).toBeNull();
  expect(panel.getByRole("img", { name: "Your turn" })).toBeTruthy();
});

test("clicking a played move number opens the score editor", () => {
  const game = gameWithScores(10, 0);
  game.trackedMoves = [
    { player: "you", word: "CAT", score: 10, at: "" },
    { player: "opponent", word: "PASS", score: 0, at: "", action: { kind: "pass" } },
  ];
  const onChange = vi.fn();
  render(<GameScores game={game} onToggle={vi.fn()} onRecord={vi.fn()}
    onCorrection={vi.fn()} onChange={onChange} />);

  const history = within(screen.getByRole("table", { name: "Tracked moves" }));
  const edit = history.getByRole("button", { name: "Edit move 1: CAT" });
  expect(edit.textContent).toBe("1");
  expect(edit.children).toHaveLength(0);
  expect(history.queryByRole("button", { name: /^Edit move 2/ })).toBeNull();
  fireEvent.click(edit);
  const dialog = within(screen.getByRole("dialog", { name: "Edit move 1" }));
  expect(dialog.getByRole("textbox", { name: "Word" })).toHaveProperty("value", "CAT");
  fireEvent.change(dialog.getByRole("spinbutton", { name: "Points" }), { target: { value: "12" } });
  fireEvent.click(dialog.getByRole("button", { name: "Save correction" }));
  expect(onChange).toHaveBeenCalledOnce();
  expect(onChange.mock.calls[0][0].trackedMoves).toEqual([
    expect.objectContaining({ word: "CAT", score: 12 }),
    game.trackedMoves[1],
  ]);
});

test.each(["live", "replay"])("%s history keeps the opening player first across unpaired turns", (view) => {
  const game = gameWithScores(15, 10);
  game.trackedMoves = [
    { player: "opponent", word: "CAT", score: 10, at: "" },
    { player: "you", word: "ART", score: 5, at: "" },
    { player: "you", word: "RAT", score: 10, at: "" },
    { player: "opponent", word: "PASS", score: 0, at: "", action: { kind: "pass" } },
    { player: "you", word: "PASS", score: 0, at: "", action: { kind: "pass" } },
  ];
  const seek = vi.fn();
  if (view === "replay") {
    render(<ReplayScores {...gameReplayTimeline(game)} sourceGame={game} index={3} onReview={vi.fn()} seek={seek} />);
  } else show(game);

  const history = within(screen.getByRole("table", { name: "Tracked moves" }));
  expect(history.getAllByRole("columnheader").map((header) => header.getAttribute("aria-label")))
    .toEqual(["Opponent", "You"]);
  const rows = history.getAllByRole("row").slice(1);
  expect(rows.map((row) =>
    within(row).getAllByRole("cell").map((cell) =>
      cell.querySelector(".score-move-index, .score-edit-move")?.textContent ?? "—",
    ),
  )).toEqual([["1", "2"], ["—", "3"], ["4", "5"]]);
  expect(rows.map((row) => [
    row.dataset.scoreLeader,
    row.dataset.scoreLeadSide,
    row.style.getPropertyValue("--score-history-lead-width"),
  ])).toEqual([
    ["opponent", "first", "6.25%"],
    ["you", "second", "6.25%"],
    ["you", "second", "6.25%"],
  ]);
  if (view === "replay") {
    const current = history.getByRole("button", { name: "Replay move 3: RAT" });
    expect(current.getAttribute("aria-current")).toBe("step");
    expect(rows.filter((row) => row.hasAttribute("data-score-highlighted"))).toEqual([rows[1]]);
    fireEvent.click(history.getByRole("button", { name: "Replay move 1: CAT" }));
    expect(seek).toHaveBeenCalledWith(1);
  }
});

test.each(["active", "archive"])("hovering %s chart points highlights their history rows without seeking", (view) => {
  const game = gameWithScores(35, 45);
  game.archived = view === "archive";
  game.scoring!.you.moves = 2;
  game.scoring!.opponent.moves = 2;
  game.trackedMoves = [
    { player: "opponent", word: "CAT", score: 40, at: "" },
    { player: "you", word: "ART", score: 25, at: "" },
    { player: "opponent", word: "RAT", score: 5, at: "" },
    { player: "you", word: "AT", score: 10, at: "" },
  ];
  const timeline = gameReplayTimeline(game);
  const seek = vi.fn();
  const { container } = game.archived ? render(
    <ReplayScores {...timeline} sourceGame={game} index={timeline.frames.length} onReview={vi.fn()} seek={seek} />,
  ) : show(game);
  const rows = within(screen.getByRole("table", { name: "Tracked moves" })).getAllByRole("row").slice(1);
  const highlighted = () => rows.filter((row) => row.hasAttribute("data-score-highlighted"));
  const graph = screen.getByRole("img", { name: /Running scores/ });
  vi.spyOn(graph, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 500, 206));
  const hover = (clientX: number) => fireEvent(graph, new MouseEvent("pointermove", { bubbles: true, clientX }));

  expect(highlighted()).toEqual([]);
  hover(260);
  expect(highlighted()).toEqual([rows[0]]);
  expect(rows[0].dataset.scoreLeadSide).toBe("first");
  hover(485);
  expect(highlighted()).toEqual([rows[1]]);
  hover(31);
  expect(highlighted()).toEqual([]);
  hover(260);
  fireEvent.pointerLeave(graph);
  expect(highlighted()).toEqual([]);
  if (!game.archived) {
    const slider = screen.getByRole("slider", { name: "Inspect scores by move pair" });
    fireEvent.focus(slider);
    expect(highlighted()).toEqual([rows[1]]);
    fireEvent.change(slider, { target: { value: "1" } });
    expect(highlighted()).toEqual([rows[0]]);
    fireEvent.blur(slider);
    expect(highlighted()).toEqual([]);
    fireEvent.click(graph, { clientX: 260 });
    expect(highlighted()).toEqual([rows[0]]);
    fireEvent.click(graph, { clientX: 260 });
    expect(highlighted()).toEqual([]);
  }
  expect(container.querySelector('[aria-current="step"]')).toBeNull();
  expect(seek).not.toHaveBeenCalled();
});

test("history tint scales with the running lead and leaves a tied score unshaded", () => {
  const game = gameWithScores(130, 130);
  game.trackedMoves = [
    { player: "you", word: "CAT", score: 110, at: "" },
    { player: "opponent", word: "ART", score: 10, at: "" },
    { player: "you", word: "RAT", score: 20, at: "" },
    { player: "opponent", word: "STARE", score: 70, at: "" },
    { player: "you", word: "PASS", score: 0, at: "", action: { kind: "pass" } },
    { player: "opponent", word: "AT", score: 50, at: "" },
  ];
  show(game);

  const history = within(screen.getByRole("table", { name: "Tracked moves" }));
  const rows = history.getAllByRole("row").slice(1);
  expect(rows.map((row) => [
    row.getAttribute("aria-description"),
    row.dataset.scoreLeadSide,
    row.style.getPropertyValue("--score-history-lead-width"),
  ])).toEqual([
    ["You lead by 100 points", "first", "100%"],
    ["You lead by 50 points", "first", "50%"],
    [null, undefined, ""],
  ]);
});

test("solo move history uses one column with one move per row", () => {
  const game = gameWithScores(15, 0);
  game.solo = true;
  game.trackedMoves = [
    { player: "you", word: "CAT", score: 10, at: "" },
    { player: "you", word: "ART", score: 5, at: "" },
  ];
  show(game);
  const history = within(screen.getByRole("table", { name: "Tracked moves" }));
  expect(history.getAllByRole("columnheader")).toEqual([history.getByRole("columnheader", { name: "You" })]);
  const rows = history.getAllByRole("row").slice(1);
  expect(rows.some((row) => row.hasAttribute("data-score-leader"))).toBe(false);
  expect(rows.map((row) =>
    within(row).getAllByRole("button", { name: /^Review move/ }).map((move) => move.getAttribute("aria-label")),
  )).toEqual([["Review move 1: CAT"], ["Review move 2: ART"]]);
});

test.each(["live", "archive"])("%s history shows crosses and opens the points breakdown", async (view) => {
  const game = gameWithScores(0, 0);
  const before = [...game.board];
  before.splice(112, 3, ..."CAT");
  game.board = [...before];
  [..."STEALER"].forEach((letter, row) => {
    game.board[115 + row * 15] = letter;
  });
  game.scoring!.pendingBase = before;
  const live = recordOpponentPlay(game, null);
  if (view === "archive") {
    const archive = archiveGame(live);
    render(<ReplayScores {...gameReplayTimeline(archive)} sourceGame={archive} index={2} onReview={vi.fn()} seek={vi.fn()} />);
  } else show(live);
  const history = within(screen.getByRole("table", { name: "Tracked moves" }));
  expect(history.getByRole("columnheader", { name: "Opponent" })).toBeTruthy();
  const points = history.getByRole("button", { name: "Score breakdown for move 1: 70 points, 14 from the main word" });
  expect(points.textContent).toBe("(14)70");
  expect(within(points.closest("td")!).getByRole("button", { name: "Xs 1 for move 1" })).toBeTruthy();

  const user = userEvent.setup();
  if (view === "live") await user.hover(points);
  else fireEvent.click(points);
  const tooltip = within(await screen.findByRole("tooltip"));
  expect(tooltip.getByText("STEALER")).toBeTruthy();
  expect(tooltip.getByText("CATS")).toBeTruthy();
  expect(tooltip.getByText("7 × 2 = 14")).toBeTruthy();
  expect(tooltip.getByText("Bingo bonus")).toBeTruthy();
  expect(tooltip.getByText("70 pts")).toBeTruthy();
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("tooltip")).toBeNull();

  const crosses = history.getByRole("button", { name: "Xs 1 for move 1" });
  if (view === "live") await user.hover(crosses);
  else fireEvent.click(crosses);
  expect((await screen.findByRole("tooltip")).textContent).toBe("Number of additional words formed by the play.");
});

test("visible move history calculates strength and discards results for a changed word list", async () => {
  const workers: StrengthWorker[] = [];
  class StrengthWorker {
    onmessage?: (event: { data: unknown }) => void;
    postMessage = vi.fn();
    terminate = vi.fn();
    constructor() {
      workers.push(this);
    }
  }
  vi.stubGlobal("Worker", StrengthWorker);
  const game = gameWithScores(104, 12);
  const review = {
    board: game.board, rack: "CATSINE", dictionaryId: "test",
    tiles: [{ index: 111, letter: "C" }, { index: 112, letter: "A" }, { index: 113, letter: "T" }],
  };
  game.trackedMoves = [{
    player: "you", word: "CAT", score: 76, at: "", review,
  }, { player: "opponent", word: "DOG", score: 12, at: "" },
  { player: "you", word: "AT", score: 12, at: "", review },
  { player: "you", word: "ACT", score: 16, at: "", review }];
  const { rerender } = show(game);
  await waitFor(() => expect(workers).toHaveLength(1));
  expect(workers[0].postMessage).toHaveBeenCalledWith(expect.objectContaining({
    kind: "move-strength", dictionaryId: "test", turns: [
      expect.objectContaining({ number: 4, word: "ACT" }),
      expect.objectContaining({ number: 3, word: "AT" }),
      expect.objectContaining({ number: 1, word: "CAT" }),
    ],
  }));
  const result = { data: { result: {
    1: { best: 82, percent: 92.7 },
    3: { best: 20, percent: 60 },
    4: { best: 20, percent: 80 },
  } } };
  act(() => workers[0].onmessage?.(result));
  const table = within(screen.getByRole("table", { name: "Tracked moves" }));
  for (const [word, percent, band, fills, tooltip] of [
    ["CAT", 93, "red", [100, 100, 100, 100, 65], "93% · 76/82 pts"],
    ["AT", 60, "green", [100, 100, 100, 0, 0], "60% · 12/20 pts"],
    ["ACT", 80, "yellow", [100, 100, 100, 100, 0], "80% · 16/20 pts"],
  ] as const) {
    const meter = table.getByRole("button", { name: `Move strength ${percent}%` });
    const playedWord = table.getByRole("button", { name: new RegExp(`^Review move \\d+: ${word}$`) });
    expect(playedWord.nextElementSibling).toBe(meter);
    expect(meter.querySelector(".score-strength-track")?.getAttribute("data-band")).toBe(band);
    expect(Array.from(meter.querySelectorAll<HTMLElement>(".score-strength-segment"), (segment) =>
      segment.style.getPropertyValue("--strength-fill"),
    )).toEqual(fills.map((fill) => `${fill}%`));
    expect(meter.textContent).toBe("");
    fireEvent.click(meter);
    expect(screen.getByRole("tooltip").textContent).toBe(tooltip);
    fireEvent.keyDown(document, { key: "Escape" });
  }
  const missingStrength = table.getByRole("button", { name: "Review move 2: DOG" }).closest("td")!;
  expect(within(missingStrength).queryByRole("button", { name: /^Move strength/ })).toBeNull();
  expect(missingStrength.querySelector(".score-history-details")?.textContent).toBe("Xs —");
  rerender(<GameScores game={{ ...game, dictionaryId: "other" }} onToggle={vi.fn()} onRecord={vi.fn()}
    onCorrection={vi.fn()} onChange={vi.fn()} />);
  await waitFor(() => expect(workers).toHaveLength(2));
  act(() => workers[0].onmessage?.(result));
  expect(table.queryByRole("button", { name: "Move strength 93%" })).toBeNull();
  act(() => workers[1].onmessage?.({
    data: { result: { 1: { best: 76, percent: 100, assumedEmptyBag: true } } },
  }));
  const endgameMeter = table.getByRole("button", { name: "Move strength 100%" });
  fireEvent.click(endgameMeter);
  expect(screen.getByRole("tooltip").textContent).toBe("100% · 76/76 pts");
});

test.each([
  ["live", "CAT", "ACTEINS"],
  ["live replay", "CAT", "ACTEINS"],
  ["archived replay", "CAT", "ACTEINS"],
  ["archived replay", "NASTIER", "AEINRST"],
])("%s move strength updates with a complete saved opponent rack for %s", async (view, word, rack) => {
  type StrengthRequest = Extract<PracticeRequest, { kind: "move-strength" }>;
  const workers: StrengthWorker[] = [];
  class StrengthWorker {
    onmessage?: (event: { data: unknown }) => void;
    postMessage = vi.fn<(request: StrengthRequest) => void>();
    terminate = vi.fn();
    constructor() {
      workers.push(this);
    }
  }
  vi.stubGlobal("Worker", StrengthWorker);
  const game = gameWithScores(0, 0);
  const lexicon = new Lexicon(["CAT", "CATS", "NASTIER"]);
  const legal = solve(lexicon, game.board, rack, game.template);
  const played = legal.filter((move) => move.word === word).at(-1)!;
  const move = {
    player: "opponent" as const, word: played.word, score: played.score, at: "2026-01-01T00:00:00Z",
    review: { board: game.board, dictionaryId: game.dictionaryId, tiles: played.tiles, direction: played.direction },
  };
  const board = game.board.slice();
  for (const { index, letter } of played.tiles) board[index] = letter;
  game.board = board;
  game.trackedMoves = [move];
  game.scoring!.opponent = { points: played.score, best: played.score, moves: 1, bingos: 0 };
  const source = view === "archived replay" ? archiveGame(game) : game;
  const key = recordedMoveKey(move);
  const scores = (current: Game) => view === "live"
    ? <GameScores game={current} onToggle={vi.fn()} onRecord={vi.fn()} onCorrection={vi.fn()} onChange={vi.fn()} />
    : <ReplayScores {...gameReplayTimeline(current)} sourceGame={current} index={1} onReview={vi.fn()} seek={vi.fn()} />;
  const { rerender } = render(scores(source));
  const meter = () => screen.queryByRole("button", { name: /^Move strength/ });
  expect(workers).toHaveLength(0);

  if (word === "CAT") {
    rerender(scores({ ...source, opponentRacks: { [key]: { tiles: "ACTEI..", complete: false } } }));
    expect(workers).toHaveLength(0);
    expect(meter()).toBeNull();
  }

  rerender(scores({ ...source, opponentRacks: { [key]: { tiles: rack, complete: true } } }));
  await waitFor(() => expect(workers).toHaveLength(1));
  const [request] = workers[0].postMessage.mock.calls[0];
  expect(request.turns).toEqual([expect.objectContaining({ number: 1, player: "opponent" })]);
  expect(rackComposition(request.turns[0].position.rack!)).toBe(rackComposition(rack));
  const result = analyzeMoveStrength(lexicon, request.turns, request.template);
  expect(result[1]?.best).toBe(legal[0].score);
  act(() => workers[0].onmessage?.({ data: { result } }));
  expect(meter()?.getAttribute("aria-label")).toBe(`Move strength ${Math.round(100 * played.score / legal[0].score)}%`);

  rerender(scores(source));
  expect(meter()).toBeNull();
  expect(workers).toHaveLength(1);
});

test("the score chart pairs adjacent plays and carries forward the score for a missing reply", () => {
  const game = gameWithScores(107, 67);
  game.scoring!.you.moves = 2;
  game.scoring!.opponent.moves = 1;
  game.trackedMoves = [
    { player: "opponent", word: "RATION", score: 67, at: "2026-11-17" },
    { player: "you", word: "PLANTED", score: 80, bingo: true, at: "2026-11-17" },
    { player: "you", word: "OX", score: 27, at: "2026-11-17" },
  ];
  show(game);
  const panel = screen.getByRole("region", { name: "Game scores" });
  const header = within(panel).getByRole("heading", { name: "Game scores" }).parentElement!;
  expect(within(header).getByRole("button", { name: "Review game" })).toBeTruthy();
  const chart = screen.getByRole("figure", { name: "Score by move" });
  const graph = within(chart).getByRole("img", { name: /Running scores/ });
  fireEvent.pointerMove(graph);
  const hoverTooltip = chart.querySelector(".score-chart-tooltip")!;
  expect([...hoverTooltip.querySelectorAll("dt")].map((label) => label.textContent))
    .toEqual(["You", "Opp"]);
  fireEvent.pointerLeave(graph);

  const slider = within(chart).getByRole("slider");
  expect(slider).toHaveProperty("max", "2");
  fireEvent.focus(slider);
  expect(slider.getAttribute("aria-valuetext")).toBe(
    "Move 3. You 107 points, OX for 27 points. Opponent 67 points",
  );

  const tooltip = chart.querySelector(".score-chart-tooltip")!;
  expect(tooltip.closest("figcaption")).toBe(chart.querySelector("figcaption"));
  expect(tooltip.closest(".score-chart-plot")).toBeNull();
  const plays = () => [...tooltip.querySelectorAll(".score-chart-play")]
    .map((play) => play.textContent);
  expect(plays()).toEqual(["OX+27 pts", "No recorded play"]);
  expect(tooltip.querySelector("[data-unplayed] .score-chart-total")?.textContent).toBe("67");
  const line = (player: string) =>
    chart.querySelector(`.score-chart-line.score-chart-${player}`)
      ?.getAttribute("points")
      ?.split(" ")
      .map((point) => point.split(","));
  const you = line("you")!;
  const opponent = line("opponent")!;
  expect(you.map(([x]) => x)).toEqual(opponent.map(([x]) => x));
  expect(opponent[2][1]).toBe(opponent[1][1]);
  const cursorX = () => chart.querySelector(".score-chart-cursor")!.getAttribute("x1");
  expect(cursorX()).toBe(you[2][0]);

  fireEvent.change(slider, { target: { value: "1" } });
  expect(cursorX()).toBe(you[1][0]);
  expect(slider.getAttribute("aria-valuetext")).toBe(
    "Moves 1–2. Opponent 67 points, RATION for 67 points. You 80 points, PLANTED for 80 points, bingo",
  );
  expect([...tooltip.querySelectorAll("dt")].map((label) => label.textContent)).toEqual(["Opp", "You"]);
  expect(plays()).toEqual(["RATION+67 pts", "PLANTED+80 pts"]);
  expect(tooltip.querySelectorAll('.score-chart-play [aria-label="Bingo"]')).toHaveLength(1);
});

test("Game scores labels passes and exchanges and carries forward both totals", () => {
  const game = gameWithScores(24, 18);
  game.rack = "JINATRC";
  game.scoring!.you.moves = 1;
  game.scoring!.opponent.moves = 1;
  game.trackedMoves = [
    { player: "you", word: "FEEN", score: 24, bingo: false, at: "" },
    { player: "opponent", word: "ONYX", score: 18, bingo: false, at: "" },
  ];
  const ownExchange = recordBoardlessTurn(game, "you", { kind: "exchange", slots: [0, 6] });
  const countedExchange = recordBoardlessTurn(ownExchange, "opponent", { kind: "exchange", count: 3 });
  const pass = recordBoardlessTurn(countedExchange, "you", { kind: "pass" });
  const unknownExchange = recordBoardlessTurn(pass, "opponent", { kind: "exchange" });
  show(unknownExchange);

  const table = within(screen.getByRole("table", { name: "Tracked moves" }));
  for (const [move, player, total] of [
    ["3: Exchange JC", "you", "24"],
    ["4: Exchange · 3 tiles", "opponent", "18"],
    ["5: Pass", "you", "24"],
    ["6: Exchange · count unknown", "opponent", "18"],
  ]) {
    const cell = table.getByRole("button", { name: `Review move ${move}` }).closest("td")!;
    expect(cell.dataset.player).toBe(player);
    expect(cell.querySelector(".score-history-points")?.textContent).toBe("0");
    expect(cell.querySelector(".score-move-total")?.textContent).toBe(total);
    expect(cell.querySelector(".score-strength-trigger")).toBeNull();
  }
  expect(table.getByText("Exch JC")).toBeTruthy();
  expect(table.getByText("Exch 3")).toBeTruthy();
  expect(table.getByText("Exch")).toBeTruthy();
  expect(table.getAllByRole("button", { name: "Crosses unavailable" })).toHaveLength(2);
  fireEvent.click(table.getByRole("button", { name: "Score breakdown for move 1: 24 points" }));
  expect(within(screen.getByRole("tooltip")).getByText("Placement details unavailable")).toBeTruthy();

  const chart = within(screen.getByRole("figure", { name: "Score by move" }));
  const cursor = chart.getByRole("slider");
  fireEvent.focus(cursor);
  expect(cursor.getAttribute("aria-valuetext")).toBe(
    "Moves 5–6. You 24 points, Pass for 0 points. Opponent 18 points, Exchange · count unknown for 0 points",
  );
  expect(chart.getByText("Pass").className).toBe("score-chart-action");
  expect(chart.getByText("Exch").className).toBe("score-chart-action");
  fireEvent.change(cursor, { target: { value: "2" } });
  expect(cursor.getAttribute("aria-valuetext")).toBe(
    "Moves 3–4. You 24 points, Exchange JC for 0 points. Opponent 18 points, Exchange · 3 tiles for 0 points",
  );
  expect(chart.getByText("Exch JC").className).toBe("score-chart-action");
  expect(chart.getByText("Exch 3").className).toBe("score-chart-action");
});

test("seeking on the replay chart keeps it in view when the layout above it changes", () => {
  const scrollBy = vi.spyOn(window, "scrollBy").mockImplementation(() => {});
  let graphTop = 280;
  function ReplayChart() {
    const [index, setIndex] = useState(2);
    return <ScoreChart
      moves={[
        { player: "you", word: "CAT", score: 10, number: 1 },
        { player: "opponent", word: "DOG", score: 12, number: 2 },
      ]}
      replay={{
        index,
        scores: index ? { you: 10, opponent: 12 } : { you: 0, opponent: 0 },
        seek(next) {
          if (next === 0) graphTop -= 110;
          setIndex(next);
        },
      }}
    />;
  }

  try {
    render(<ReplayChart />);
    const graph = screen.getByRole("img", { name: /Running scores/ });
    vi.spyOn(graph, "getBoundingClientRect").mockImplementation(() => new DOMRect(0, graphTop, 500, 206));
    const slider = screen.getByRole("slider", { name: "Replay from move pair" });
    fireEvent.click(graph, { clientX: 31 });
    expect(slider).toHaveProperty("value", "0");
    expect(scrollBy).toHaveBeenCalledExactlyOnceWith({ top: -110, behavior: "instant" });

    fireEvent.change(slider, { target: { value: "1" } });
    expect(slider).toHaveProperty("value", "1");
    expect(scrollBy).toHaveBeenCalledTimes(1);
  } finally {
    scrollBy.mockRestore();
  }
});

test("archives mark every plotted pair and show the cursor when inspecting or replaying a move", () => {
  const moves = Array.from({ length: 120 }, (_, index) => ({
    player: index % 2 === 0 ? "you" as const : "opponent" as const,
    word: "CAT", score: 10, number: index + 1,
  }));
  const seek = vi.fn();
  const atEnd = <ScoreChart moves={moves} replay={{
    index: 120, scores: { you: 600, opponent: 600 }, finalBoard: true, seek,
  }} />;
  const { rerender } = render(atEnd);
  const plot = screen.getByRole("img", { name: /Running scores/ });
  const tooltip = () => document.querySelector(".score-chart-tooltip");
  const cursor = () => plot.querySelector(".score-chart-cursor");
  const regularMarkers = () => plot.querySelectorAll("g:not(.score-chart-active) > :is(circle, rect)");
  expect(regularMarkers()).toHaveLength(120);
  expect(cursor()).toBeNull();
  expect(tooltip()?.textContent).toContain("Moves 119–120");

  const slider = screen.getByRole("slider", { name: "Replay from move pair" });
  fireEvent.focus(slider);
  expect(cursor()).toBeTruthy();
  expect(regularMarkers()).toHaveLength(120);
  fireEvent.blur(slider);
  expect(cursor()).toBeNull();

  rerender(<ScoreChart moves={moves} replay={{ index: 1, scores: { you: 10, opponent: 0 }, seek }} />);
  expect(cursor()).toBeTruthy();
  expect(regularMarkers()).toHaveLength(120);
  expect(plot.querySelectorAll(":is(circle, rect)[data-future]")).toHaveLength(119);
  expect(plot.querySelectorAll(".score-chart-active :is(circle, rect)")).toHaveLength(1);
  expect(screen.getByText("Yet to play")).toBeTruthy();

  rerender(atEnd);
  expect(cursor()).toBeNull();
  expect(plot.querySelectorAll("[data-future]")).toHaveLength(0);
});

test.each(["live", "replay"] as const)("the %s score tooltip defines its words on hover", async (view) => {
  const seek = vi.fn();
  const lookup = vi.fn(async () => new Response(JSON.stringify({
    available: true,
    entries: [[{ spelling: "cat", glosses: ["A small domesticated feline."] }]],
  })));
  vi.stubGlobal("fetch", lookup);
  vi.useFakeTimers();
  try {
    const { container } = render(
      <MoveDefinitions rules={PRESETS[0].rules} position="score chart" phoneLayout={false}>
        <ScoreChart
          moves={[
            { player: "you", word: "CAT", score: 10, number: 1 },
            { player: "opponent", word: "DOG", score: 12, number: 2 },
          ]}
          replay={view === "replay" ? { index: 2, scores: { you: 10, opponent: 12 }, seek } : undefined}
        />
      </MoveDefinitions>,
    );
    const graph = screen.getByRole("img", { name: /Running scores/ });
    if (view === "live") fireEvent.pointerMove(graph);
    const word = screen.getByText("CAT");
    expect(word.closest("button")).toBeNull();
    fireEvent.click(word);
    expect(seek).not.toHaveBeenCalled();
    const moveToWord = new Event("pointerout", { bubbles: true });
    Object.assign(moveToWord, { pointerType: "mouse", buttons: 0, relatedTarget: word });
    fireEvent(graph, moveToWord);
    await act(() => vi.advanceTimersByTimeAsync(500));
    const definition = screen.getByRole("tooltip");
    expect(within(definition).getByText("A small domesticated feline.")).toBeTruthy();
    expect(word.getAttribute("aria-describedby")).toBe(definition.id);
    expect(lookup).toHaveBeenCalledWith(
      "/api/definitions?language=en&word=CAT",
      expect.objectContaining({ method: "GET" }),
    );
    fireEvent.pointerOut(word, { relatedTarget: definition });
    expect(container.querySelector(".score-chart-tooltip")?.contains(word)).toBe(true);
    expect(screen.queryByRole("button", { name: /Jump to move/ })).toBeNull();
  } finally {
    vi.useRealTimers();
  }
});

test("consecutive plays by one player stay distinct in an older archived history", () => {
  const game = gameWithScores(54, 32);
  game.scoring!.you.moves = 1;
  game.scoring!.opponent.moves = 2;
  game.archived = true;
  game.past = ([
    { player: "opponent", label: "RAT", score: 12 },
    { player: "opponent", label: "STAIN", score: 20 },
    { player: "you", label: "RAISED", score: 54 },
  ] as const).map((move) => ({
    ...move,
    at: "2026-11-17",
    board: game.board,
    rack: "",
  }));
  show(game);
  const chart = screen.getByRole("figure", { name: "Score by move" });
  const slider = within(chart).getByRole("slider");
  expect(slider.getAttribute("aria-valuetext")).toBe(
    "Moves 2–3. Opponent 32 points, STAIN for 20 points. You 54 points, RAISED for 54 points",
  );
  fireEvent.change(slider, { target: { value: "1" } });
  expect(slider.getAttribute("aria-valuetext")).toBe(
    "Move 1. Opponent 12 points, RAT for 12 points. You 0 points",
  );
});

test.each(["you", "opponent"] as const)(
  "replay carries the other score forward when %s has back-to-back recorded plays",
  (player) => {
    const other = player === "you" ? "opponent" : "you";
    const moves = [
      { player, word: "CAT", score: 10, number: 1 },
      { player, word: "DOG", score: 12, number: 2 },
      { player: other, word: "OX", score: 20, number: 3 },
    ] as const;
    const seek = vi.fn();
    const showChart = (index: number, scored: number, otherScore: number) =>
      <ScoreChart moves={moves} replay={{
        index,
        scores: player === "you"
          ? { you: scored, opponent: otherScore }
          : { you: otherScore, opponent: scored },
        seek,
      }} />;
    const { container, rerender } = render(showChart(1, 10, 0));
    const cursor = () => container.querySelector(".score-chart-cursor")!.getAttribute("x1");
    const first = cursor();
    expect(screen.getByText("No recorded play").closest("[data-unplayed]")?.querySelector(".score-chart-total")?.textContent).toBe("0");
    expect(screen.getByText("CAT")).toBeTruthy();
    expect(screen.queryByText("OX")).toBeNull();
    rerender(showChart(2, 22, 0));
    const pair = cursor();
    expect(pair).not.toBe(first);
    expect(screen.getByText("Moves 2–3")).toBeTruthy();
    expect(screen.getByText("Yet to play")).toBeTruthy();
    expect([...container.querySelectorAll(".score-chart-tooltip dt")].map((label) => label.textContent))
      .toEqual(player === "you" ? ["You", "Opp"] : ["Opp", "You"]);
    expect(screen.queryByRole("button", { name: /Jump to move/ })).toBeNull();
    rerender(showChart(3, 22, 20));
    expect(cursor()).toBe(pair);
    expect(screen.queryByText("Yet to play")).toBeNull();
    expect(screen.getByText("OX")).toBeTruthy();
    fireEvent.change(screen.getByRole("slider"), { target: { value: "1" } });
    expect(seek).toHaveBeenCalledWith(1);
  },
);


test("the score chart starts over after a scoring reset and keeps the saved move log", async () => {
  const game = gameWithScores(0, 70);
  game.scoring!.historyStart = 1;
  game.scoring!.opponent.moves = 1;
  game.trackedMoves = [
    { player: "opponent", word: "OLD", score: 30, at: "2026-11-17" },
    { player: "opponent", word: "STEALER", score: 70, bingo: true, at: "2026-11-18" },
  ];
  const { rerender } = show(game);
  expect(screen.getByRole("slider").getAttribute("aria-valuetext")).toBe(
    "Move 2. Opponent 70 points, STEALER for 70 points, bingo. You 0 points",
  );
  expect(screen.getByText("Move history").parentElement?.textContent).toContain("(2)");
  fireEvent.focus(screen.getByRole("slider"));
  expect(screen.getByRole("table", { name: "Tracked moves" }).querySelector("[data-score-highlighted]")).toBeTruthy();
  const scoring = { ...emptyScoring(), historyStart: 2 };
  rerender(<GameScores game={{ ...game, scoring }} onToggle={vi.fn()} onRecord={vi.fn()}
    onCorrection={vi.fn()} onChange={vi.fn()} />);
  expect(screen.queryByRole("figure", { name: "Score by move" })).toBeNull();
  expect(screen.getByRole("table", { name: "Tracked moves" }).querySelector("[data-score-highlighted]")).toBeNull();

  rerender(<ReplayScores {...gameReplayTimeline(game)} sourceGame={game} index={2} onReview={vi.fn()} seek={vi.fn()} />);
  const table = within(await screen.findByRole("table", { name: "Tracked moves" }));
  const bingo = table.getByRole("button", { name: "Replay move 2: STEALER" });
  const row = within(bingo.closest("td")!);
  expect(row.getByText("100")).toBeTruthy();
  expect(row.getByLabelText("Bingo")).toBeTruthy();
  expect(table.getByRole("button", { name: "Replay move 1: OLD" })).toBeTruthy();
});
