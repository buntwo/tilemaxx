import assert from "node:assert/strict";
import { test } from "node:test";
import { Lexicon } from "../shared/lexicon";
import { emptyBoard, type BoardTemplate, type Premium } from "../shared/model";
import { createPremiumSetupScorer } from "../shared/premium-lookahead-lanes";
import { createPremiumLookaheadSearch, PREMIUM_LOOKAHEAD } from "../shared/premium-lookahead";
import { PRESETS } from "../shared/presets";
import { createSolverFactory, solvePosition } from "../shared/solver";
import { TILE_SYMBOLS } from "../shared/tile-pool";

function fixture(opponent = "") {
  const preset = PRESETS[0];
  const template: BoardTemplate = {
    ...preset, rackSize: 2, bingo: 0,
    premiums: preset.premiums.map<Premium>(() => ""),
    tileCounts: Object.fromEntries(TILE_SYMBOLS.map((tile) =>
      [tile, [..."ABCDE" + opponent].filter((letter) => letter === tile).length])),
  };
  template.premiums[template.start + 2] = "TL";
  template.premiums[template.start + 3] = "TW";
  const board = emptyBoard(template.size);
  board[template.start] = "A";
  return { board, rack: "BC", template, scorelessTurns: 0, bagSize: 2, solo: !opponent };
}

function finish(search: ReturnType<typeof createPremiumLookaheadSearch>) {
  for (const _ of search.steps) { /* finish the search */ }
  const result = search.result();
  assert.equal(result.limited, false);
  return result.ranked;
}

test("Premium Lookahead compares legal scores when a play preserves custom letter and word premiums", () => {
  const position = fixture();
  const { template } = position;
  template.premiums[template.start + template.size] = "TL";
  template.premiums[template.start + 2 * template.size] = "TW";
  const lexicon = new Lexicon(["AB", "ABC", "ABCD", "ABCDE"]);
  const moves = solvePosition(lexicon, position, position.template);
  const setup = moves.find((move) => move.word === "AB" && move.direction === "across")!;
  const [cash] = moves;
  const setupValue = createPremiumSetupScorer(position.board, position.template);
  assert.ok(setupValue(setup) > setupValue(cash));

  const ranked = finish(createPremiumLookaheadSearch(lexicon, position, moves));
  assert.equal(ranked[0].move.id, setup.id);
  assert.ok(ranked[0].move.score < cash.score);
  assert.equal(ranked[0].utility.exact, true);
  assert.equal(ranked[0].utility.samples, 2);
  const { total, highest, future } = ranked[0].utility;
  assert.deepEqual(future, [29, 20]);
  assert.equal(highest, 45);
  assert.deepEqual(ranked[0].utility.bestLine?.map(({ move, rack, draw }) => [move?.word, rack, draw]), [
    ["AB", "BC", "D"],
    ["ABCD", "CD", ""],
  ]);
  assert.equal(total, (45 + 30) / 2);
  assert.ok(cash.score > total);
  assert.equal(ranked.find(({ move }) => move.id === cash.id)?.utility.total, 10);
  assert.equal(ranked[0].utility.opponentPoints, undefined);
});

test("Premium Lookahead models opponent points and keeps one entry for each placement", () => {
  const position = fixture("XY");
  const lexicon = new Lexicon(["AB", "ABC", "ABCD", "ABCDE", "AX", "BY", "BCX"]);
  const moves = solvePosition(lexicon, position, position.template);
  const search = createPremiumLookaheadSearch(lexicon, position, moves, { ...PREMIUM_LOOKAHEAD, turns: 4 });
  const ranked = finish(search);
  assert.ok(ranked.length > 1);
  assert.equal(ranked[0].utility.future.length, 3);
  assert.ok(ranked.some(({ utility }) => utility.opponentPoints! > 0));
  assert.equal(new Set(ranked.map(({ move }) => move.id)).size, ranked.length);
  assert.ok(ranked.every(({ utility }) => utility.exact && utility.samples === ranked[0].utility.samples));
});

test("Premium Lookahead averages the future peak over the top five first replies", () => {
  const position = { ...fixture("XY"), bagSize: 0 };
  position.template.tileCounts!.D = 0;
  position.template.tileCounts!.E = 0;
  const lexicon = new Lexicon(["AB", "ABC", "AC", "AX", "AXY", "AY", "BX", "BY", "XY"]);
  const moves = solvePosition(lexicon, position, position.template);
  const setup = moves.find((move) => move.word === "AB" && move.direction === "across")!;
  const factory = createSolverFactory(lexicon, position.template);
  assert.ok(factory(factory.place(position.board, setup)).solve("XY").length > 5);
  const [row] = finish(createPremiumLookaheadSearch(lexicon, position, [setup]));
  // Four replies go out immediately. The fifth leaves a 13-point ABC for us.
  assert.equal(row.utility.total, 13 / 5);
  assert.equal(row.utility.highest, 13);
  assert.deepEqual(row.utility.bestLine?.map(({ player, move }) => [player, move?.word]), [
    ["you", "AB"], ["opponent", "BX"], ["you", "ABC"],
  ]);
  assert.deepEqual(row.utility.future, [13 / 5, 0]);
  assert.equal(row.utility.samples, 1);
});

test("Premium Lookahead keeps both draws when the peak is two turns after the setup", () => {
  const position = fixture();
  position.template.premiums[position.template.start + 4] = "QW";
  const lexicon = new Lexicon(["AB", "ABC", "ABCD", "ABCDE"]);
  const moves = solvePosition(lexicon, position, position.template);
  const setup = moves.find((move) => move.word === "AB" && move.direction === "across")!;
  const [row] = finish(createPremiumLookaheadSearch(lexicon, position, [setup]));
  assert.equal(row.utility.highest, 120);
  assert.deepEqual(row.utility.bestLine?.map(({ move, rack, draw }) => [move?.word, rack, draw]), [
    ["AB", "BC", "E"],
    ["ABC", "CE", "D"],
    ["ABCDE", "DE", ""],
  ]);
});
