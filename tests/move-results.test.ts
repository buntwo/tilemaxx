import assert from "node:assert/strict";
import { test } from "node:test";
import { Lexicon } from "../shared/lexicon";
import { emptyBoard, type Move } from "../shared/model";
import { coversRequiredSquares, MoveResultIndex, MOVE_PAGE_SIZE } from "../shared/move-results";
import { PRESETS } from "../shared/presets";
import { solve } from "../shared/solver";
import { compileMoveWordFilter } from "../shared/move-word-filter";

test("word searches support anchored and delimited regex while keeping plain substring matching", () => {
  const moves = solve(new Lexicon(["AT", "CAT", "CATS", "CAST", "ACT", "SAT"]), emptyBoard(15), "CATS", PRESETS[0]);
  const index = new MoveResultIndex(moves, PRESETS[0]);
  const page = (filter: string) => index.page({ filter, sort: "score", offset: 0 });
  assert.deepEqual(new Set(page("^c[a-z]t$").rows.map(({ word }) => word)), new Set(["CAT"]));
  assert.deepEqual(new Set(page("/^(AT|SAT)$/").rows.map(({ word }) => word)), new Set(["AT", "SAT"]));
  assert.ok(page("at").rows.some(({ word }) => word === "CATS"));
  assert.equal(page("[").total, 0);
  assert.ok(compileMoveWordFilter("[").error);
  assert.ok(compileMoveWordFilter("(A)\\1").error);
});

test("the worker index keeps all placements while sending bounded windows", () => {
  const lexicon = new Lexicon(["AT", "CAT", "CATS", "CAST", "ACT", "SAT"]);
  const moves = solve(lexicon, emptyBoard(15), "CATS??", PRESETS[0]);
  assert.ok(moves.length > MOVE_PAGE_SIZE);
  const index = new MoveResultIndex(moves, PRESETS[0]);
  const result = index.summary(1);
  assert.equal(result.total, moves.length);
  assert.equal(result.bingoCount, 0);
  assert.deepEqual(result.head, moves.slice(0, 30));
  const end = index.page({ filter: "", sort: "score", offset: moves.length });
  assert.equal(end.total, moves.length);
  assert.equal(end.offset, moves.length - MOVE_PAGE_SIZE);
  assert.deepEqual(end.rows, moves.slice(-MOVE_PAGE_SIZE));

  const expected = moves
    .filter((move) => move.word.includes("AT"))
    .sort((a, b) => a.word.localeCompare(b.word) || b.score - a.score);
  const query = { filter: " at ", sort: "word" as const, offset: 0 };
  const first = index.page(query);
  assert.equal(first.total, expected.length);
  assert.deepEqual(first.head, expected.slice(0, 30));
  assert.deepEqual(first.rows, expected.slice(0, MOVE_PAGE_SIZE));
  assert.deepEqual(
    first.scoreRanks,
    Object.fromEntries(first.rows.map((move) => [move.id, moves.indexOf(move) + 1])),
  );
  const later = index.page({ ...query, offset: 70 });
  assert.deepEqual(later.head, first.head);
  assert.deepEqual(
    later.rows,
    expected.slice(later.offset, later.offset + MOVE_PAGE_SIZE),
  );
  assert.equal(index.page({ ...query, filter: "ZZZ" }).total, 0);
  assert.deepEqual(index.shortlist({})[0]?.move, moves[0]);
});

test("move coverage matches the square filter across every placement, including reused tiles", () => {
  const template = PRESETS[0];
  const { size, start } = template;
  const board = emptyBoard(size);
  board[start] = "A";
  const lexicon = new Lexicon(["AT", "CAT", "CATS", "CAST", "ACT", "SAT"]);
  const moves = solve(lexicon, board, "CATS??", template);
  assert.ok(moves.length > MOVE_PAGE_SIZE);
  assert.ok(moves.some(({ direction }) => direction === "across"));
  assert.ok(moves.some(({ direction }) => direction === "down"));
  const result = new MoveResultIndex(moves, template);
  const { counts, bingoEnds } = result.coverage(board, size);
  assert.deepEqual([...counts], board.map((_, index) =>
    moves.filter((move) => coversRequiredSquares(move, { size, indices: [index] })).length,
  ));
  assert.ok(counts[start] > 0);
  assert.equal(counts[0], 0);
  assert.ok(!bingoEnds.some(Boolean));
  assert.ok(moves.every((move) => move.tiles.every(({ index }) => index !== start)));

  const required = { size, indices: [start, start + 1] };
  const matching = moves.filter((move) => coversRequiredSquares(move, required));
  const filtered = result.coverage(board, size, required);
  assert.ok(matching.length > 0 && matching.length < counts[start]);
  assert.deepEqual(filtered, new MoveResultIndex(matching, template).coverage(board, size));
  assert.equal(filtered.counts[start], matching.length);
  assert.equal(filtered.counts[start + size], 0);
  assert.deepEqual(result.coverage(board, size, { size, indices: [0, start] }).counts, new Uint32Array(size * size));
});

test("bingo trophies mark the farther word end and follow the rules and required squares", () => {
  const template = PRESETS.find(({ id }) => id === "lexulous")!;
  const { size, start } = template;
  const board = emptyBoard(size);
  board[start] = "S";
  const moves = solve(new Lexicon(["TRAINERS", "TRAINS"]), board, "TRAINER", template);
  const result = new MoveResultIndex(moves, template);
  const required = { size, indices: [start - 1, start - 7] };
  const { counts, bingoEnds } = result.coverage(board, size, required);
  assert.equal(counts[start], 1);
  assert.deepEqual(Array.from(bingoEnds.keys()).filter((index) => bingoEnds[index]), [start - 7]);
  assert.ok(result.coverage(board, size, { size, indices: [start - size, start - 7 * size] }).bingoEnds[start - 7 * size]);
  assert.ok(!result.coverage(board, size, { size, indices: [0, start] }).bingoEnds.some(Boolean));
  const fullRackOnly = new MoveResultIndex(moves, { ...template, additionalBonuses: {} });
  assert.ok(!fullRackOnly.coverage(board, size).bingoEnds.some(Boolean));
});

test("equally distant bingo ends use the last square of the word", () => {
  const template = PRESETS[0];
  const { size, start } = template;
  const board = emptyBoard(size);
  const first = start - 4;
  const last = start + 4;
  board[first] = board[last] = "S";
  const moves = solve(new Lexicon(["STRAINERS"]), board, "TRAINER", template);
  const { bingoEnds } = new MoveResultIndex(moves, template).coverage(board, size, { size, indices: [first, last] });
  assert.deepEqual(Array.from(bingoEnds.keys()).filter((index) => bingoEnds[index]), [last]);
});

test("reply-adjusted sorting keeps moves without a checked reply below ranked moves", () => {
  const lexicon = new Lexicon(["AT", "CAT", "CATS", "CAST", "ACT", "SAT"]);
  const moves = solve(lexicon, emptyBoard(15), "CATS", PRESETS[0]);
  const [first, unchecked] = moves;
  const bestAdjusted = moves.at(-1)!;
  const index = new MoveResultIndex(moves, PRESETS[0]);
  const query = {
    filter: "",
    sort: "reply-adjusted" as const,
    offset: 0,
    replyDeltas: { [first.id]: 0, [bestAdjusted.id]: bestAdjusted.score - first.score - 1 },
  };
  assert.deepEqual(index.page(query).head.slice(0, 3), [bestAdjusted, first, unchecked]);
  assert.deepEqual(index.page({ ...query, reversed: true }).head.slice(0, 3), [first, bestAdjusted, unchecked]);
});

test("endgame ranking includes lower-scoring moves outside the initial page and returns only visible estimates", () => {
  const lexicon = new Lexicon(["AT", "CAT", "CATS", "CAST", "ACT", "SAT"]);
  const moves = solve(lexicon, emptyBoard(15), "CATS??", PRESETS[0]);
  const first = moves[0];
  const last = moves.at(-1)!;
  const index = new MoveResultIndex(moves, PRESETS[0]);
  const ranked = index.setEndgame(
    2,
    new Map([
      [first.id, { spread: 50, exact: false }],
      [last.id, { spread: 15, exact: true }],
    ]),
  );
  assert.equal(ranked.checked, 2);
  assert.deepEqual(ranked.head.slice(0, 2), [first, last]);
  assert.deepEqual(index.summary(1).head, moves.slice(0, 30));

  const query = {
    filter: "",
    sort: "endgame" as const,
    offset: 0,
    endgameId: 2,
  };
  assert.deepEqual(index.page(query).head.slice(0, 2), [last, first]);
  assert.equal(index.page(query).solvedEndgameCount, 0);
  assert.equal(index.page({ ...query, reversed: true }).rows[0], last);
  const raw = index.page({ ...query, sort: "score" });
  assert.equal(raw.rows[0], first);
  assert.deepEqual(raw.endgame, { [first.id]: { spread: 50, exact: false } });
  assert.equal(raw.solvedEndgameCount, undefined);
  assert.equal(index.page({ ...query, endgameId: 1 }).endgame, undefined);

  // A complete continuation belongs above an exact swing with no line,
  // even when the swing-only result is higher.
  const oneSolved = { ...query, exactEndgameSpreads: { [first.id]: 0 } };
  assert.deepEqual(index.page(oneSolved).head.slice(0, 2), [first, last]);
  assert.equal(index.page(oneSolved).solvedEndgameCount, 1);
  assert.deepEqual(index.page({ ...oneSolved, reversed: true }).head.slice(0, 2), [first, last]);

  const exactEndgameSpreads = { [first.id]: 20, [last.id]: 0 };
  const corrected = { ...query, exactEndgameSpreads };
  assert.deepEqual(index.page(corrected).head.slice(0, 2), [first, last]);
  assert.equal(index.page(corrected).solvedEndgameCount, 2);
  assert.equal(
    index.page({ ...corrected, offset: moves.length }).solvedEndgameCount,
    2,
  );
  assert.deepEqual(
    index.page({ ...corrected, reversed: true }).head.slice(0, 2),
    [last, first],
  );
  assert.deepEqual(
    index.page({ ...corrected, sort: "score" }).head,
    raw.head,
  );
  assert.equal(index.page(query).head[0], last);
});

test("square filtering finds every required square in the main word before paginating", () => {
  const lexicon = new Lexicon([
    "AT",
    "CAT",
    "CATS",
    "CAST",
    "ACT",
    "SAT",
    "ST",
  ]);
  const board = emptyBoard(15);
  board[112] = "A";
  const template = { ...PRESETS[0], rackSize: 3 };
  const moves = solve(lexicon, board, "CTS", template);
  const playedAt = (move: Move, index: number) =>
    move.tiles.some((tile) => tile.index === index);
  const expected = moves.filter(
    (move) =>
      playedAt(move, 113) &&
      move.word.includes("AT") &&
      move.direction === "across" &&
      move.row === 7,
  );
  assert.ok(expected.length > 1);
  assert.ok(expected.every((move) => !playedAt(move, 112)));
  assert.ok(
    moves.some(
      (move) =>
        move.direction === "down" && playedAt(move, 113) && move.crosses.length,
    ),
  );
  const index = new MoveResultIndex(moves, template);
  const query = { filter: " at ", sort: "score" as const, offset: 0 };
  const squares = { size: 15, indices: [112, 113] };
  assert.ok(
    index
      .page({ ...query, filter: "", requiredSquares: squares })
      .rows.every((move) => move.direction === "across"),
  );
  const page = index.page({ ...query, requiredSquares: squares });
  assert.deepEqual(page.rows, expected);
  assert.equal(page.total, expected.length);
  assert.equal(
    page.bingoCount,
    expected.filter((move) => move.tiles.length === 3).length,
  );
  const down = index.page({
    ...query,
    requiredSquares: { size: 15, indices: [112, 127] },
  });
  assert.ok(down.rows.length);
  assert.ok(
    down.rows.every(
      (move) =>
        move.direction === "down" && move.col === 7 && playedAt(move, 127),
    ),
  );
  assert.equal(
    index.page({
      ...query,
      requiredSquares: { size: 15, indices: [112, 113, 127] },
    }).total,
    0,
  );
  assert.ok(index.page(query).total > page.total);
});
