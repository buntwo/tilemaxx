import assert from "node:assert/strict";
import { test } from "node:test";
import { archiveForReview } from "../shared/archive-history";
import { Lexicon } from "../shared/lexicon";
import { emptyBoard, type Game, type TrackedMove } from "../shared/model";
import { PRESETS } from "../shared/presets";
import { rackComposition } from "../shared/rack-entry";
import { reviewDraws } from "../shared/review-draws";
import {
  analyzeReviewDraw,
  createGameLuck,
  needsReviewSearch,
  refillKey,
  reviewMetrics,
  reviewRefillRacks,
  REVIEW_REFILL_SAMPLES,
} from "../shared/review-luck";
import { getTileCounts } from "../shared/tile-pool";

function example() {
  const template = { ...PRESETS[0], rackSize: 3 };
  const opening = emptyBoard(template.size);
  const before = opening.slice();
  before[112] = "A";
  before[113] = "T";
  const after = before.slice();
  after[128] = "a";
  after[129] = "B";
  const trackedMoves: TrackedMove[] = [
    {
      player: "you",
      word: "AT",
      score: 4,
      at: "2026-01-01T00:01:00Z",
      review: {
        board: opening,
        rack: "ATC",
        dictionaryId: "list",
        tiles: [
          { index: 112, letter: "A" },
          { index: 113, letter: "T" },
        ],
      },
    },
    {
      player: "opponent",
      word: "AB",
      score: 3,
      at: "2026-01-01T00:02:00Z",
      review: {
        board: before,
        dictionaryId: "list",
        tiles: [
          { index: 128, letter: "a" },
          { index: 129, letter: "B" },
        ],
      },
    },
    {
      player: "you",
      word: "DE",
      score: 3,
      at: "2026-01-01T00:03:00Z",
      action: { kind: "pass" },
      review: {
        board: after,
        rack: "CDE",
        dictionaryId: "list",
        tiles: [],
      },
    },
  ];
  const game: Game = {
    id: "game",
    profileId: "profile",
    name: "Test",
    dictionaryId: "list",
    board: after,
    rack: "CDE",
    past: [],
    future: [],
    trackedMoves,
    template,
    archived: false,
    revision: 0,
    updatedAt: "",
  };
  return { game, opening, before, after, trackedMoves };
}

test("draw reconstruction excludes the reply's physical tiles, including assigned blanks, from both boards", () => {
  const { game, before, after } = example();
  const [opening, reply] = reviewDraws(game, "en-GB");
  assert.equal(opening.index, 0);
  assert.equal(opening.replyIndex, undefined);
  assert.equal(opening.refill?.size, 3);
  assert.equal(reply.index, 2);
  assert.equal(reply.replyIndex, 1);
  assert.equal(reply.template.englishVariant, "en-GB");
  assert.deepEqual(reply.before, before);
  assert.deepEqual(reply.board, after);
  assert.equal(reply.refill?.keep, "C");
  assert.equal(reply.refill?.size, 2);
  const pool = reply.refill!.pool;
  const counts = getTileCounts(game.template);
  for (const [tile, removed] of [
    ["?", 1],
    ["A", 1],
    ["T", 1],
    ["B", 1],
    ["C", 1],
  ] as const)
    assert.equal(
      [...pool].filter((value) => value === tile).length,
      counts[tile] - removed,
      tile,
    );
  assert.ok(reviewRefillRacks(reply.refill!, 0).has("CDE"));
  assert.deepEqual(reviewDraws(archiveForReview(game), "en-GB"), [
    opening,
    reply,
  ]);
});

test("opening as second player and the latest observed live refill use the same post-reply board rule", () => {
  const { game, trackedMoves, opening, before } = example();
  const first = {
    ...trackedMoves[0],
    player: "opponent" as const,
    review: {
      ...trackedMoves[0].review!,
      rack: undefined,
    },
  };
  const pass = {
    ...trackedMoves[2],
    review: { ...trackedMoves[2].review!, board: before },
  };
  const [second] = reviewDraws({
    ...game,
    trackedMoves: [first, pass],
    board: before,
  });
  assert.deepEqual(second.before, opening);
  assert.equal(second.refill?.size, 3);
  assert.equal(
    second.refill?.pool.split("T").length,
    getTileCounts(game.template).T,
  );

  const active = reviewDraws({
    ...game,
    trackedMoves: trackedMoves.slice(0, 2),
  });
  assert.deepEqual(active[1], reviewDraws(game)[1]);
});

test("actual defense survives missing draw evidence. Partial racks and corrected boards do not fabricate refills", () => {
  const { game, trackedMoves } = example();
  const old = {
    ...game,
    trackedMoves: [
      { ...trackedMoves[0], review: undefined },
      ...trackedMoves.slice(1),
    ],
  };
  const [reply] = reviewDraws(old);
  assert.equal(reply.rack, "CDE");
  assert.equal(reply.refill, undefined);
  assert.ok(reply.before);
  const actualOnly = analyzeReviewDraw(
    new Lexicon(["AT", "AB", "BE", "ED", "CAT", "BAT"]),
    reply,
  );
  assert.equal(typeof reviewMetrics(reply, actualOnly).actualDenied, "number");
  assert.equal(reviewMetrics(reply, actualOnly).expectedDenied, undefined);

  const partial = {
    ...game,
    trackedMoves: [
      ...trackedMoves.slice(0, 2),
      {
        ...trackedMoves[2],
        review: { ...trackedMoves[2].review!, rack: "CD." },
      },
    ],
  };
  const [, partialDraw] = reviewDraws(partial);
  assert.equal(partialDraw.rack, undefined);
  assert.equal(partialDraw.refill?.size, 2);
  const partialResult = analyzeReviewDraw(
    new Lexicon(["AT", "AB", "BE", "ED", "CAT", "BAT"]),
    partialDraw,
  );
  const partialMetrics = reviewMetrics(partialDraw, partialResult);
  assert.equal(typeof partialMetrics.expectedDenied, "number");
  assert.equal(partialMetrics.luckRating, undefined);
  assert.equal(partialMetrics.actualDenied, undefined);
  const corrected = {
    ...game,
    past: [
      {
        label: "Confirmed board correction",
        board: game.board,
        rack: game.rack,
        at: "2026-01-01T00:02:30Z",
      },
    ],
  };
  assert.deepEqual(
    reviewDraws(corrected).map(({ index }) => index),
    [0],
  );
});

test("exchange excludes the discarded tile. An identical reply board has zero defense", () => {
  const { game, opening, trackedMoves } = example();
  const sequence: TrackedMove[] = [
    {
      ...trackedMoves[0],
      word: "Exchange",
      score: 0,
      action: { kind: "exchange", slots: [1] },
      review: {
        ...trackedMoves[0].review!,
        tiles: [],
      },
    },
    { ...trackedMoves[1], word: "Pass", score: 0, action: { kind: "pass" } },
    {
      ...trackedMoves[2],
      review: { ...trackedMoves[2].review!, board: opening, rack: "ACE" },
    },
  ];
  sequence[1].review = { ...sequence[1].review!, board: opening, tiles: [] };
  const [, reply] = reviewDraws({
    ...game,
    board: opening,
    rack: "ACE",
    trackedMoves: sequence,
  });
  assert.equal(reply.refill?.keep, "AC");
  assert.equal(reply.refill?.size, 1);
  assert.equal(
    reply.refill?.pool.split("T").length,
    getTileCounts(game.template).T,
  );
  assert.deepEqual(reviewMetrics(reply, {}), {
    actualDenied: 0,
    expectedDenied: 0,
    error: undefined,
  });
});

test("at an empty bag, a known short rack yields actual and expected defense without a luck rating", () => {
  const { game, trackedMoves } = example();
  const template = {
    ...game.template,
    tileCounts: { A: 1, T: 1, C: 1, B: 1, "?": 1, E: 1 },
  };
  const [opening, reply] = reviewDraws({
    ...game,
    template,
    rack: "C",
    trackedMoves: [
      ...trackedMoves.slice(0, 2),
      {
        ...trackedMoves[2],
        review: { ...trackedMoves[2].review!, rack: "C" },
      },
    ],
  });
  assert.ok(opening.refill?.size);
  assert.equal(reply.rack, "C");
  assert.equal(reply.refill?.size, 0);
  const result = analyzeReviewDraw(
    new Lexicon(["AT", "AB", "ACT", "CAT", "CA", "CAB"]),
    reply,
  );
  const metrics = reviewMetrics(reply, result);
  assert.equal(typeof metrics.actualDenied, "number");
  assert.equal(metrics.actualDenied, metrics.expectedDenied);
  assert.equal(metrics.luckRating, undefined);
});

test("custom premiums remain historical and a changed layout breaks the reply comparison", () => {
  const { game, trackedMoves } = example();
  const premiums = [...game.template.premiums];
  premiums[130] = "QW";
  const moves = trackedMoves.map((move) => ({
    ...move,
    review: { ...move.review!, premiums },
  }));
  const [, reply] = reviewDraws({ ...game, trackedMoves: moves });
  assert.equal(reply.template.premiums[130], "QW");
  moves[1] = trackedMoves[1] as (typeof moves)[1];
  assert.equal(reviewDraws({ ...game, trackedMoves: moves }).length, 1);
});

test("physical multiplicity, midranks and cached baseline reuse are independent of the actual rack", () => {
  const [, turn] = reviewDraws(example().game);
  assert.deepEqual(
    [...reviewRefillRacks({ keep: "T", pool: "AAAB", size: 2 }, 2)],
    [
      ["AAT", 3],
      ["ABT", 3],
    ],
  );
  const sample = { keep: "", pool: "AAABCDEEF", size: 4 };
  const sampled = reviewRefillRacks(sample, 7);
  assert.deepEqual(sampled, reviewRefillRacks(sample, 7));
  assert.equal(
    [...sampled.values()].reduce((sum, count) => sum + count, 0),
    REVIEW_REFILL_SAMPLES,
  );
  const result = {
    baseline: {
      equity: [
        [0, 1],
        [10, 2],
        [20, 1],
      ] as [number, number][],
      expectedDenied: 3,
    },
    actual: { equity: 10, denied: -5 },
  };
  const metrics = reviewMetrics(turn, result);
  assert.equal(metrics.luckRating, 0);
  assert.equal(metrics.luckEquity, 0);
  assert.equal(metrics.expectedDenied, 3);
  assert.equal(metrics.actualDenied, -5);
  const add = createGameLuck();
  assert.deepEqual(add(turn.index, result, metrics), {
    equity: 0,
    rating: 0,
    draws: 1,
  });
  const high = { ...result, actual: { equity: 20, denied: 0 } };
  const highMetrics = reviewMetrics(turn, high);
  assert.equal(highMetrics.luckRating, 75);
  const total = add(turn.index + 2, high, highMetrics)!;
  assert.equal(total.draws, 2);
  assert.equal(total.equity, 10);
  assert.ok(total.rating > 50 && total.rating < 65);
  const changed = { ...turn, rack: rackComposition("CEE") };
  assert.equal(refillKey(turn), refillKey(changed));
  assert.notEqual(
    refillKey(turn),
    refillKey({ ...turn, refill: { ...turn.refill!, pool: "AAB" } }),
  );
  assert.equal(needsReviewSearch(turn, result), false);
  const rescored = analyzeReviewDraw(
    new Lexicon(["AT", "AB", "AC", "CE", "ET"]),
    changed,
    { baseline: result.baseline },
  );
  assert.equal(rescored.baseline, result.baseline);
  assert.equal(typeof rescored.actual?.equity, "number");
});
