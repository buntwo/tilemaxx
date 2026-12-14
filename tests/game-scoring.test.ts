import assert from "node:assert/strict";
import { test } from "node:test";
import { gameSchema } from "../server/validation";
import { resumeFinishedGame } from "../shared/archive-history";
import { BoardEditHistory } from "../shared/board-entry";
import { summarizeGame } from "../shared/game-index";
import {
  backfillGameResult,
  boardActionPlayer,
  boardWordsAt,
  correctTrackedMove,
  crossplayTurnsRemaining,
  displayedGameScoring,
  emptyScoring,
  endGameManually,
  gameScoreTotals,
  lastRecordedBoardPlay,
  nextPlayerToMove,
  pendingOpponentPlay,
  pendingOpponentTurns,
  playOpponentEndgameMove,
  playTrackedMove,
  recordBoardlessTurn,
  recordOpponentPlay,
  recordOpponentPlayForSearch,
  recordOpponentRackOut,
  reopenSearchRecordedOpponentPlay,
  scoreHistoryMoves,
  scoreTotalsAtPosition,
  setScoreTracking,
  summarizeGameScore,
  tracksScores,
  treatBoardEditAsCorrection,
  unplayedRackPoints,
} from "../shared/game-scoring";
import { Lexicon } from "../shared/lexicon";
import {
  archiveGame,
  emptyBoard,
  localDate,
  newGameFromSettings,
  redo,
  remember,
  restoreArchivedGame,
  trackedMoveHistory,
  tileScore,
  undo,
  type Game,
} from "../shared/model";
import {
  missingRackLabel,
  playOwnMoveWithRackCorrection,
  prepareOwnPlay,
  prepareOwnPlayRackCorrection,
} from "../shared/own-play";
import { PRESETS } from "../shared/presets";
import { importBoard } from "../shared/screenshot";
import { solve } from "../shared/solver";
import { TILE_SYMBOLS } from "../shared/tile-pool";
import { crossplayAfterFirstFinalTurn, opponentEndgameWords, playBeforeRefill } from "./opponent-endgame-fixture";

const rackOutTime = new Date(2026, 10, 16, 23, 50);

function fixture(): Game {
  return {
    id: "g",
    profileId: "p",
    name: "Test game",
    template: PRESETS[0],
    dictionaryId: "test",
    board: emptyBoard(15),
    rack: "",
    past: [],
    future: [],
    revision: 0,
    updatedAt: "",
    archived: false,
  };
}

test("an empty-bag solver play records the opponent rack-out and both replay racks", () => {
  const game = {
    ...playBeforeRefill(), rack: "DSD", requiredRackSlots: [2],
    scoring: { ...emptyScoring(), you: { points: 5, moves: 1, best: 5, bingos: 0 } },
  };
  const move = solve(new Lexicon(opponentEndgameWords), game.board, "AOT", game.template)
    .find(({ leave }) => leave === "")!;
  const result = playOpponentEndgameMove(game, move);
  assert.equal(result.scoring?.opponent.points, move.score);
  assert.equal(result.scoring?.opponent.bingos, 1);
  assert.equal(result.scoring?.end && "out" in result.scoring.end && result.scoring.end.out, "opponent");
  assert.deepEqual(gameScoreTotals(result.scoring), { you: 0, opponent: move.score + 5 });
  assert.equal(result.rack, game.rack);
  assert.deepEqual(result.requiredRackSlots, game.requiredRackSlots);
  assert.deepEqual(result.trackedMoves?.at(-1)?.review, {
    board: game.board, rack: "AOT", observerRack: "DSD", dictionaryId: game.dictionaryId,
    premiums: game.template.premiums, tiles: move.tiles, direction: move.direction,
  });
  assert.equal(gameSchema.safeParse(result).success, true);
  const undone = undo(result);
  assert.deepEqual(undone.scoring, game.scoring);
  assert.deepEqual(undone.board, game.board);
  assert.deepEqual(redo(undone).scoring, result.scoring);
  assert.throws(() => playOpponentEndgameMove({ ...game, rack: "DS" }, move), /rack changed/);
});

test("an opponent solver play completes Crossplay's final round", () => {
  const game = crossplayAfterFirstFinalTurn();
  const move = solve(new Lexicon(opponentEndgameWords), game.board, "AOT", game.template)[0];
  const next = playOpponentEndgameMove(game, move);
  assert.equal(crossplayTurnsRemaining(next), 0);
  assert.equal(next.scoring?.end && "finalRound" in next.scoring.end, true);
});

test("history scores the recorded main word first with historical premiums", () => {
  const game = fixture();
  const board = emptyBoard(15);
  board[111] = "A";
  board[113] = "T";
  board[97] = "C";
  board[127] = "Y";
  const position = {
    board, dictionaryId: game.dictionaryId, premiums: game.template.premiums,
    tiles: [{ index: 112, letter: "R" }],
  };
  const template = { ...game.template, premiums: game.template.premiums.map(() => "" as const) };
  const move = { player: "you" as const, word: "CRY", score: 22, at: "" };
  const [scored, edited, legacy] = scoreHistoryMoves([
    { move, position, index: 0 },
    { move: { ...move, score: 23 }, position, index: 1 },
    { move, index: 2 },
  ], { ...game, template });
  assert.deepEqual(scored.breakdown?.words.map(({ word, score }) => [word, score]), [
    ["CRY", 16], ["ART", 6],
  ]);
  assert.equal(edited.breakdown, undefined);
  assert.equal(legacy.breakdown, undefined);
});

test("passes and both kinds of exchange survive validation, undo, and redo", () => {
  const game = { ...fixture(), rack: "A.A?ECT", excludedRackSlots: [4], requiredRackSlots: [6] };
  const passed = recordBoardlessTurn(game, "opponent", { kind: "pass" });
  assert.equal(nextPlayerToMove(passed), "you");
  assert.equal(lastRecordedBoardPlay(passed)?.move.action?.kind, "pass");
  assert.deepEqual(gameScoreTotals(passed.scoring), { you: 0, opponent: 0 });
  assert.equal(undo(passed).scoring, undefined);

  const exchanged = recordBoardlessTurn(passed, "you", { kind: "exchange", slots: [0, 3] });
  assert.equal(exchanged.rack, "AECT");
  assert.deepEqual(exchanged.excludedRackSlots, [1]);
  assert.deepEqual(exchanged.requiredRackSlots, [3]);
  assert.equal(exchanged.board, game.board);
  assert.equal(nextPlayerToMove(exchanged), "opponent");

  const opponent = recordBoardlessTurn(exchanged, "opponent", { kind: "exchange", count: 4 });
  const filled = gameSchema.parse({ ...opponent, rack: "AECTUV" });
  assert.equal(summarizeGame(filled).fullMoveHistory, true);
  const undoOpponent = undo(filled);
  assert.equal(undoOpponent.rack, "AECT");
  assert.equal(nextPlayerToMove(undoOpponent), "opponent");
  const undoExchange = undo(undoOpponent);
  assert.equal(undoExchange.rack, game.rack);
  assert.deepEqual(undoExchange.excludedRackSlots, [4]);
  assert.deepEqual(undoExchange.requiredRackSlots, [6]);
  assert.deepEqual(trackedMoveHistory(undoExchange).map(({ action }) => action), [{ kind: "pass" }]);
  const redone = gameSchema.parse(redo(redo(undoExchange)));
  assert.deepEqual(redone.trackedMoves, filled.trackedMoves);
  assert.equal(redone.rack, filled.rack);
  assert.deepEqual(redone.scoring, filled.scoring);
  assert.equal(nextPlayerToMove(redone), "you");
  assert.throws(() => recordBoardlessTurn(undoExchange, "you", { kind: "exchange", slots: [1] }), /occupied rack/);
  assert.throws(() => recordBoardlessTurn(exchanged, "opponent", { kind: "exchange", count: 8 }), /valid exchange/);
});

test("a saved opening player applies before the first turn and after undoing it", () => {
  const game = gameSchema.parse({ ...fixture(), firstPlayer: "opponent" });
  assert.equal(nextPlayerToMove(game), "opponent");
  assert.equal(nextPlayerToMove({ ...game, firstPlayer: "you" }), "you");
  assert.equal(nextPlayerToMove({ ...game, firstPlayer: undefined }), undefined);
  assert.equal(nextPlayerToMove({ ...game, trackScores: false }), undefined);
  assert.equal(nextPlayerToMove({ ...game, solo: true }), undefined);
  assert.equal(nextPlayerToMove(archiveGame(game)), undefined);

  const board = [...game.board];
  board.splice(game.template.start, 3, ..."CAT");
  assert.equal(nextPlayerToMove({ ...game, board }), undefined);
  const pending = new BoardEditHistory().apply(game, board, "enter");
  assert.equal(nextPlayerToMove(pending), "opponent");
  assert.equal(boardActionPlayer(pending), "you");
  assert.equal(nextPlayerToMove(recordOpponentPlay(pending)), "you");

  const pass = recordBoardlessTurn(game, "opponent", { kind: "pass" });
  assert.equal(nextPlayerToMove(pass), "you");
  assert.equal(nextPlayerToMove({ ...pass, firstPlayer: "you" }), "you");
  assert.equal(nextPlayerToMove(undo(pass)), "opponent");
  assert.equal(nextPlayerToMove(redo(undo(pass))), "you");
  assert.equal(newGameFromSettings(pass, "2026-11-29").firstPlayer, "opponent");
});

test("a pass after a typed opponent word records two separately undoable turns", () => {
  const game = { ...fixture(), rack: "SATEINR" };
  const board = [...game.board];
  board.splice(game.template.start, 3, ..."CAT");
  const entered = new BoardEditHistory().apply(game, board, "enter");
  assert.equal(boardActionPlayer(entered), "you");
  const passed = recordBoardlessTurn(entered, "you", { kind: "pass" });
  assert.deepEqual(trackedMoveHistory(passed).map(({ word, player }) => [word, player]), [
    ["CAT", "opponent"],
    ["PASS", "you"],
  ]);
  const opponentPlayed = undo(passed);
  assert.equal(nextPlayerToMove(opponentPlayed), "you");
  assert.deepEqual(opponentPlayed.board, board);
  assert.deepEqual(undo(opponentPlayed).board, game.board);
});

test("direct play spends matching tiles first, honors designated blanks, and identifies excess letters", () => {
  const game = { ...fixture(), rack: "S?E" };
  const { start } = game.template;
  const draft = [...game.board];
  draft.splice(start, 4, ..."SSsE");
  const short = prepareOwnPlay(game, draft, "across");
  assert.deepEqual([...short.missing], [[start + 1, "S"]]);
  assert.equal(short.placement?.word, "SSSE");

  const ready = prepareOwnPlay({ ...game, rack: "S??E" }, draft, "across");
  assert.deepEqual(ready.tiles.map(({ letter }) => letter), ["S", "s", "s", "E"]);
  assert.equal(ready.placement?.word, "SSSE");
  assert.equal(ready.placement?.score, 4);
  assert.equal(ready.placement?.leave, "");
  assert.equal(ready.placement?.blanks, 2);

  const empty = prepareOwnPlay({ ...game, rack: "" }, draft, "across");
  assert.equal(missingRackLabel(empty.missing), "S ×2, blank, E");
});

test("a confirmed leave reconstructs the rack for review and keeps the original rack for undo", () => {
  const game = { ...fixture(), rack: "CAER", excludedRackSlots: [0], requiredRackSlots: [3] };
  const draft = [...game.board];
  draft.splice(game.template.start, 3, ..."CAT");
  const { placement, missing } = prepareOwnPlay(game, draft, "across");
  assert.ok(placement);
  assert.equal(missingRackLabel(missing), "T");
  assert.equal(placement.leave, "ER");
  assert.equal(placement.score, 10);
  assert.deepEqual(prepareOwnPlayRackCorrection(game, placement, "123"),
    { error: "Enter letters or ? for a blank." });
  assert.deepEqual(prepareOwnPlayRackCorrection(game, placement, "ABCDE"),
    { error: "Enter at most 4 tiles." });
  assert.deepEqual(prepareOwnPlayRackCorrection(game, placement, "QQ"),
    { error: "Tile count exceeded for Q." });
  const correction = prepareOwnPlayRackCorrection(game, placement, "q ?");
  assert.ok("before" in correction);
  assert.equal(correction.before, "CATQ?");

  const next = gameSchema.parse(playOwnMoveWithRackCorrection(game, correction, 90).game);
  assert.equal(next.rack, "Q?");
  assert.equal(next.scoring?.you.points, 10);
  assert.equal(next.trackedMoves?.at(-1)?.review?.rack, "CATQ?");
  const previous = undo(next);
  assert.equal(previous.rack, "CAER");
  assert.deepEqual(previous.excludedRackSlots, [0]);
  assert.deepEqual(previous.requiredRackSlots, [3]);
  assert.deepEqual(previous.board, game.board);
  assert.equal(redo(previous).trackedMoves?.at(-1)?.review?.rack, "CATQ?");
});

test("the turn indicator follows the latest recorded word, including consecutive plays by one player", () => {
  const game = { ...fixture(), rack: "S" };
  const edits = new BoardEditHistory();
  const { start } = game.template;
  const opening = [...game.board];
  opening.splice(start, 3, ..."CAT");
  const entered = edits.apply(game, opening, "enter");
  assert.equal(nextPlayerToMove(entered), undefined);

  const recorded = recordOpponentPlayForSearch(entered);
  const extension = [...opening];
  extension[start + 3] = "S";
  const consecutive = recordOpponentPlayForSearch(edits.apply(recorded, extension, "enter"));
  const saved = gameSchema.parse(JSON.parse(JSON.stringify(consecutive)));
  assert.equal(nextPlayerToMove(recorded), "you");
  assert.equal(nextPlayerToMove(saved), "you");
  assert.equal(nextPlayerToMove({ ...saved, rack: "E" }), "you");
  assert.equal(nextPlayerToMove(archiveGame(saved)), undefined);
  assert.equal(nextPlayerToMove(endGameManually(saved, { manual: true })), undefined);
  assert.equal(nextPlayerToMove(setScoreTracking(saved, false)), undefined);
});

test("manual game results preserve the finish timestamp through saves, undo, redo, and archives", (t) => {
  const finishedAt = new Date(2026, 10, 16, 20);
  t.mock.timers.enable({ apis: ["Date"], now: finishedAt });
  const endedOn = "2026-11-16";
  const base = fixture();
  const game = {
    ...base,
    rack: "Q",
    template: {
      ...base.template,
      tileCounts: Object.fromEntries(
        TILE_SYMBOLS.map((tile) => [tile, Number("QS".includes(tile))]),
      ),
    },
    scoring: emptyScoring(),
  };
  game.scoring.you.points = 7;
  game.scoring.opponent.points = 15;
  assert.deepEqual(unplayedRackPoints(game), { you: 10, opponent: 1 });
  assert.equal(
    unplayedRackPoints({
      ...game,
      template: { ...game.template, rules: "crossplay" },
    }),
    undefined,
  );
  const scores = { you: -3, opponent: 14 };
  const ended = endGameManually(game, { manual: true, scores, outcome: "win" });
  const saved = gameSchema.parse(JSON.parse(JSON.stringify(ended)));
  assert.equal(saved.scoring?.end?.endedOn, endedOn);
  assert.equal(saved.scoring?.end?.endedAt, finishedAt.toISOString());
  assert.deepEqual(gameScoreTotals(saved.scoring), scores);
  const archive = summarizeGame(archiveGame(saved));
  assert.equal(archive.resigned, true);
  assert.equal(summarizeGame(saved).resigned, undefined);
  assert.equal(summarizeGame(archiveGame(game)).resigned, undefined);
  assert.equal(archive.endedOn, endedOn);
  assert.equal(archive.archiveSortTime, finishedAt.getTime());
  assert.deepEqual(archive.score, {
    ...scores,
    outcome: "win",
  });
  assert.deepEqual(saved.board, game.board);
  assert.equal(saved.rack, "Q");
  const resumed = undo(saved);
  assert.deepEqual(resumed.scoring, game.scoring);
  assert.equal(summarizeGame(resumed).endedOn, undefined);
  assert.equal(resumeFinishedGame(game), game);
  const explicitlyResumed = resumeFinishedGame(saved);
  assert.deepEqual(gameScoreTotals(explicitlyResumed.scoring), { you: 7, opponent: 15 });
  assert.deepEqual(undo(explicitlyResumed).scoring, saved.scoring);
  assert.equal(redo(undo(explicitlyResumed)).scoring?.end, undefined);
  const nextDay = new Date(2026, 10, 17, 8);
  t.mock.timers.setTime(nextDay.getTime());
  assert.deepEqual(redo(resumed).scoring?.end, ended.scoring?.end);
  assert.deepEqual(trackedMoveHistory(saved), trackedMoveHistory(game));
  const unscored = endGameManually(
    { ...base, trackScores: false },
    { manual: true },
  );
  assert.deepEqual(unscored.scoring?.end, {
    manual: true,
    endedOn: "2026-11-17",
    endedAt: nextDay.toISOString(),
  });
  const unscoredArchive = summarizeGame(archiveGame(unscored));
  assert.equal(unscoredArchive.resigned, true);
  assert.equal(unscoredArchive.score, null);
  assert.equal(unscoredArchive.endedOn, "2026-11-17");
});

test("archived manual finishes use the ruleset's pass or scoreless-turn limit", () => {
  const moves = (count: number, exchange = false) => Array.from({ length: count }, (_, index) => ({
    player: index % 2 ? "opponent" as const : "you" as const,
    word: "PASS",
    score: 0,
    bingo: false,
    at: "2026-11-16T12:00:00Z",
    action: index === 1 && exchange ? { kind: "exchange" as const } : { kind: "pass" as const },
  }));
  const archived = (rules: Game["template"]["rules"], history: Game["trackedMoves"], emptyBag = false) => {
    const game = fixture();
    return archiveGame(endGameManually({
      ...game,
      rack: emptyBag ? "A" : "",
      template: {
        ...game.template,
        rules,
        ...(emptyBag && {
          tileCounts: Object.fromEntries(TILE_SYMBOLS.map((tile) => [tile, Number("AC".includes(tile))])),
        }),
      },
      trackedMoves: history,
    }, { manual: true }));
  };
  assert.equal(summarizeGame(archived("lexulous", moves(2), true)).resigned, undefined);
  assert.equal(summarizeGame(archived("lexulous", moves(2, true), true)).resigned, true);
  assert.equal(summarizeGame(archived("lexulous", moves(2))).resigned, true);
  assert.equal(summarizeGame(archived("lexulous", moves(3, true))).resigned, undefined);
  assert.equal(summarizeGame(archived("wordfeud", moves(2))).resigned, true);
  assert.equal(summarizeGame(archived("wordfeud", moves(3))).resigned, undefined);
  assert.equal(summarizeGame(archived("wordfeud", moves(3, true))).resigned, true);
  assert.equal(summarizeGame(archived("scrabble", moves(6, true))).resigned, undefined);
  const frozen = archived("wordfeud", moves(2));
  assert.equal(summarizeGame({ ...frozen, scoring: emptyScoring(), trackedMoves: moves(3) }).resigned, true);
});

test("a Wordfeud finish can infer a missing final pass from both rack deductions", () => {
  const template = PRESETS.find(({ id }) => id === "wordfeud")!;
  const rules = template.rules;
  const a = tileScore("A", rules);
  const b = tileScore("B", rules);
  const x = tileScore("X", rules);
  function archived(rack: string, unseen: string, opponentDeduction: number, passCount = 2) {
    const scoring = emptyScoring();
    scoring.you.points = 150;
    scoring.opponent.points = 120;
    let game: Game = {
      ...fixture(),
      template: {
        ...template,
        tileCounts: Object.fromEntries(TILE_SYMBOLS.map((tile) =>
          [tile, [...rack, ...unseen].filter((letter) => letter === tile).length],
        )),
      },
      scoring,
      rack,
    };
    for (let index = 0; index < passCount; index++)
      game = recordBoardlessTurn(game, index % 2 ? "opponent" : "you", { kind: "pass" });
    return summarizeGame(archiveGame(endGameManually(game, {
      manual: true,
      scores: { you: 150 - a * rack.length, opponent: 120 - opponentDeduction },
    })));
  }
  assert.equal(archived("AA", "B", b).resigned, undefined);
  assert.equal(archived("AA", "B", 0).resigned, true);
  assert.equal(archived("AA", "B", b, 1).resigned, true);
  assert.equal(archived("AAAAAAA", "BBBBBBBBX", 6 * b + x).resigned, undefined);
  assert.equal(archived("AAAAAAA", "BBBBBBBBX", 6 * b + x - 1).resigned, true);
});

test("active move age uses the last retained turn's original timestamp", (t) => {
  const firstAt = "2026-11-16T14:00:00.000Z";
  const secondAt = "2026-11-17T19:00:00.000Z";
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse(firstAt) });
  const first = recordBoardlessTurn(fixture(), "you", { kind: "pass" });
  t.mock.timers.setTime(Date.parse(secondAt));
  const second = recordBoardlessTurn(first, "opponent", { kind: "exchange", count: 2 });
  t.mock.timers.setTime(Date.parse("2026-11-18T20:00:00.000Z"));
  const edited = { ...second, ...remember(second, "Edited rack"), rack: "ABC", updatedAt: new Date().toISOString() };

  assert.equal(summarizeGame(edited).lastMoveAt, secondAt);
  const undone = undo(undo(edited));
  assert.equal(summarizeGame(undone).lastMoveAt, firstAt);
  assert.equal(summarizeGame(redo(undone)).lastMoveAt, secondAt);
  assert.equal(summarizeGame(undo(undone)).lastMoveAt, null);

  assert.equal(summarizeGame(archiveGame(undone)).lastMoveAt, undefined);
  const dateOnly = { ...first, trackedMoves: first.trackedMoves?.map((move) => ({ ...move, at: "2026-11-16" })) };
  assert.equal(summarizeGame(dateOnly).lastMoveAt, null);
});

test("recording a pending turn folds separate board edits into one scored move after saving", () => {
  const game = fixture();
  const { start } = game.template;
  const edits = new BoardEditHistory();
  const board = [...game.board];
  board.splice(start, 3, "C", "A", "Q");
  const typo = edits.apply(game, [...board], "enter");
  board[start + 2] = "";
  const erased = edits.apply(typo, [...board], "erase");
  board[start + 2] = "T";
  const entered = edits.apply(erased, board, "enter");
  const pending = gameSchema.parse(
    JSON.parse(JSON.stringify({ ...entered, rack: "S" })),
  );
  assert.equal(pending.past.length, 3);

  const recorded = recordOpponentPlay(pending);
  assert.deepEqual(
    recorded.past.map(({ label }) => label),
    ["CAT"],
  );
  assert.deepEqual(undo(recorded).board, game.board);
  assert.deepEqual(undo(recorded).scoring, game.scoring);

  const move = solve(
    new Lexicon(["CATS"]),
    pending.board,
    "S",
    game.template,
  ).find((move) => move.tiles[0].index === start + 3)!;
  assert.ok(move);
  const played = playTrackedMove(pending, move);
  assert.deepEqual(
    played.past.map(({ label }) => label),
    ["CAT", "CATS"],
  );
  const afterOpponent = undo(played);
  assert.deepEqual(afterOpponent.board, pending.board);
  assert.equal(afterOpponent.rack, "S");
  assert.deepEqual(gameScoreTotals(afterOpponent.scoring), {
    you: 0,
    opponent: 10,
  });
  const beforeOpponent = undo(afterOpponent);
  assert.deepEqual(beforeOpponent.board, game.board);
  assert.equal(beforeOpponent.rack, game.rack);
  assert.deepEqual(trackedMoveHistory(beforeOpponent), []);
  const restored = redo(redo(beforeOpponent));
  assert.deepEqual(restored.board, played.board);
  assert.deepEqual(restored.scoring, played.scoring);
  assert.deepEqual(trackedMoveHistory(restored), trackedMoveHistory(played));
});

test("legacy rack-outs can be recovered from a recorded final play and a matching position", () => {
  const game = rackOutFixture("S");
  const move = solve(
    new Lexicon(["CATS"]),
    game.board,
    game.rack,
    game.template,
  ).find((move) => move.tiles[0].index === game.template.start + 3)!;
  const completed = playTrackedMove(game, move);
  const old = {
    ...completed,
    scoring: { ...completed.scoring!, end: undefined },
  };
  const finished = backfillGameResult(old);
  assert.deepEqual(finished.scoring?.end, { out: "you", rackPoints: 10 });
  assert.deepEqual(gameScoreTotals(finished.scoring), { you: 36, opponent: 0 });
  assert.deepEqual(trackedMoveHistory(finished), trackedMoveHistory(old));
  assert.equal(backfillGameResult(finished), finished);
  assert.equal(undo(finished).scoring?.end, undefined);
  assert.deepEqual(redo(undo(finished)).scoring?.end, finished.scoring?.end);
  const resumed = resumeFinishedGame(finished);
  assert.equal(resumed.scoring?.end, undefined);
  assert.deepEqual(gameScoreTotals(resumed.scoring), { you: 26, opponent: 10 });
  assert.deepEqual(resumed.board, finished.board);
  assert.deepEqual(trackedMoveHistory(resumed), trackedMoveHistory(finished));

  const archived = archiveGame(old);
  const edited = { ...archived, board: [...archived.board] };
  edited.board[0] = "Q";
  const recoveredArchive = backfillGameResult(edited);
  assert.equal(recoveredArchive.board, edited.board);
  assert.equal(recoveredArchive.scoring, edited.scoring);
  assert.deepEqual(gameScoreTotals(displayedGameScoring(recoveredArchive)), {
    you: 36,
    opponent: 0,
  });
  assert.deepEqual(
    restoreArchivedGame(recoveredArchive).scoring?.end,
    finished.scoring?.end,
  );

  // Clearing a rack after a move does not establish that the play used it up.
  const incomplete = playTrackedMove(
    { ...game, rack: "SQ" },
    { ...move, leave: "Q" },
  );
  const cleared = { ...incomplete, rack: "" };
  assert.equal(backfillGameResult(cleared), cleared);
  assert.equal(
    backfillGameResult({ ...old, board: edited.board }).scoring?.end,
    undefined,
  );
});

test("correcting a finished rack-out transfers the corrected opponent rack value", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: rackOutTime });
  const game = fixture();
  game.rack = "AT";
  game.template = {
    ...game.template,
    tileCounts: Object.fromEntries(
      TILE_SYMBOLS.map((tile) => [tile, Number("AT?".includes(tile))]),
    ),
  };
  const opening = solve(new Lexicon(["AT"]), game.board, game.rack, game.template)[0];
  const finished = playTrackedMove(game, opening, 0);
  const end = { out: "you", rackPoints: 0, endedOn: localDate(rackOutTime), endedAt: rackOutTime.toISOString() };
  assert.deepEqual(finished.scoring?.end, end);
  const board = [...finished.board];
  const square = opening.tiles.find(({ letter }) => letter === "A")!.index;
  board[square] = "a";
  const corrected = new BoardEditHistory().apply(finished, board, "blank");
  assert.deepEqual(corrected.scoring?.end, { ...end, rackPoints: 1 });
  assert.deepEqual(gameScoreTotals(corrected.scoring), {
    you: opening.score - 1,
    opponent: -1,
  });
  assert.deepEqual(undo(corrected).scoring, finished.scoring);
  assert.deepEqual(redo(undo(corrected)).scoring, corrected.scoring);

  const withoutTile = [...finished.board];
  withoutTile[square] = "";
  const edits = new BoardEditHistory();
  const reentered = edits.apply(edits.apply(finished, withoutTile, "erase"), board, "enter");
  assert.deepEqual(reentered.scoring, corrected.scoring);
  assert.deepEqual(reentered.trackedMoves, corrected.trackedMoves);

  const archived = archiveGame(finished);
  const sandbox = new BoardEditHistory().apply(archived, board, "blank");
  assert.deepEqual(displayedGameScoring(sandbox), archived.archivedState?.scoring);
});

function rackOutFixture(rack: string): Game {
  const game = fixture();
  const { start } = game.template;
  game.board.splice(start, 3, "C", "A", "T");
  game.rack = rack;
  game.scoring = emptyScoring();
  game.scoring.you.points = 20;
  game.scoring.opponent.points = 10;
  game.template = {
    ...game.template,
    tileCounts: Object.fromEntries(
      TILE_SYMBOLS.map((tile) => [tile, Number("ACQST".includes(tile))]),
    ),
  };
  return game;
}

test("solo play finishes only after every tile is played and keeps a single score", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: rackOutTime });
  const game: Game = { ...rackOutFixture("S"), solo: true, scoring: emptyScoring() };
  game.scoring!.you.points = 20;
  const move = solve(new Lexicon(["CATS"]), game.board, game.rack, game.template)
    .find((move) => move.tiles[0].index === game.template.start + 3)!;
  const withTileInBag = playTrackedMove(game, move);
  assert.equal(withTileInBag.scoring?.end, undefined);
  assert.equal(backfillGameResult(withTileInBag), withTileInBag);
  assert.equal(nextPlayerToMove(withTileInBag), undefined);

  game.template = { ...game.template, tileCounts: { ...game.template.tileCounts, Q: 0 } };
  const finished = playTrackedMove(game, move, 0);
  assert.deepEqual(finished.scoring?.end, { out: "you", rackPoints: 0, endedOn: localDate(rackOutTime), endedAt: rackOutTime.toISOString() });
  assert.deepEqual(summarizeGameScore(finished), {
    you: 26, opponent: 0, solo: true, outcome: "finished",
  });
  assert.equal(undo(finished).rack, "S");
  assert.deepEqual(redo(undo(finished)).scoring, finished.scoring);

  const archived = gameSchema.parse(archiveGame(finished));
  assert.equal(summarizeGame(archiveGame({ ...finished, scoring: { ...finished.scoring!, end: { manual: true } } })).resigned, undefined);
  assert.equal(summarizeGame(archived).solo, true);
  const fresh = newGameFromSettings(archived, "2026-11-21");
  assert.equal(fresh.solo, true);
  assert.equal(fresh.startedOn, "2026-11-21");
  assert.equal(fresh.scoring, undefined);
  assert.deepEqual(fresh.board, emptyBoard(game.template.size));
});

test("solo board edits cannot turn into opponent moves during search or score recovery", () => {
  const game: Game = { ...fixture(), solo: true, rack: "CATS" };
  const draft = [...game.board];
  draft.splice(game.template.start, 3, ..."CAT");
  const edited = new BoardEditHistory().apply(game, draft, "enter");
  assert.equal(recordOpponentPlayForSearch(edited), edited);
  const { placement } = prepareOwnPlay(game, draft, "across");
  const untracked = playTrackedMove({ ...game, trackScores: false }, placement!, undefined, false);
  const restored = setScoreTracking(untracked, true);
  assert.deepEqual(trackedMoveHistory(restored).map(({ player, word, score }) => ({
    player, word, score,
  })), [{ player: "you", word: "CAT", score: 10 }]);
  assert.equal(restored.scoring?.you.points, 10);
  assert.equal(restored.scoring?.opponent.moves, 0);
});

test("entering an opponent rack-out records their play and finish in one undo step", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: rackOutTime });
  const game = rackOutFixture("Q");
  const { start } = game.template;
  game.board[start + 2] = "";
  const history = new BoardEditHistory();
  const partial = [...game.board];
  partial[start + 2] = "T";
  const entered = history.apply(game, partial, "enter");
  assert.equal(entered.scoring?.end, undefined);
  const board = [...partial];
  board[start + 3] = "S";
  const finished = history.apply(entered, board, "enter");
  assert.deepEqual(finished.scoring?.end, {
    out: "opponent",
    rackPoints: 10,
    endedOn: localDate(rackOutTime),
    endedAt: rackOutTime.toISOString(),
  });
  assert.deepEqual(gameScoreTotals(finished.scoring), {
    you: 10,
    opponent: 26,
  });
  assert.equal(finished.scoring?.pendingBase, undefined);
  assert.deepEqual(
    trackedMoveHistory(finished).map(({ word, player, score }) => [
      word,
      player,
      score,
    ]),
    [["CATS", "opponent", 6]],
  );
  assert.equal(finished.past.length, 1);

  const restored = undo(finished);
  assert.deepEqual(restored.board, game.board);
  assert.deepEqual(restored.scoring, game.scoring);
  assert.deepEqual(trackedMoveHistory(restored), []);
  const redone = redo(restored);
  assert.deepEqual(redone.scoring, finished.scoring);
  assert.deepEqual(trackedMoveHistory(redone), trackedMoveHistory(finished));
  const stored = gameSchema.parse(
    JSON.parse(JSON.stringify(archiveGame(finished))),
  );
  assert.deepEqual(stored.scoring?.end, finished.scoring?.end);
  assert.deepEqual(stored.archivedState?.scoring?.end, finished.scoring?.end);
});

function crossplayFinalRoundFixture(rack: string): Game {
  const game = fixture();
  const template = PRESETS.find(({ id }) => id === "crossplay")!;
  const tiles = [..."CATSSEEEEEEERRRRRR"];
  game.template = {
    ...template,
    tileCounts: Object.fromEntries(
      TILE_SYMBOLS.map((tile) => [tile, tiles.filter((letter) => letter === tile).length]),
    ),
  };
  game.rack = rack;
  game.board.splice(template.start - 1, 3, ..."CAT");
  return { ...game, scoring: emptyScoring() };
}

test("Crossplay waits for two final turns after your draw empties the bag", () => {
  const game = crossplayFinalRoundFixture("SS");
  const board = [...game.board];
  board[game.template.start + 2] = "S";
  const { placement } = prepareOwnPlay(game, board, "across");
  const started = playTrackedMove(game, placement!, 1);
  assert.equal(started.scoring?.end, undefined);
  assert.equal(crossplayTurnsRemaining(started), 2);

  const passed = recordBoardlessTurn(started, "opponent", { kind: "pass" });
  assert.equal(passed.scoring?.end, undefined);
  assert.equal(crossplayTurnsRemaining(passed), 1);
  const finished = recordBoardlessTurn(passed, "you", { kind: "pass" });
  assert.ok(finished.scoring?.end && "finalRound" in finished.scoring.end);
  assert.equal(crossplayTurnsRemaining(finished), 0);
  assert.equal(crossplayTurnsRemaining(undo(finished)), 1);
  assert.deepEqual(gameScoreTotals(finished.scoring), { you: placement!.score, opponent: 0 });
  assert.equal(summarizeGameScore(finished)?.outcome, "win");
  assert.equal(nextPlayerToMove(finished), undefined);

  const saved = gameSchema.parse(archiveGame(finished));
  assert.deepEqual(displayedGameScoring(saved)?.end, finished.scoring?.end);
  assert.equal(summarizeGame(saved).resigned, undefined);
  const manual = (game: Game) => archiveGame({ ...game, scoring: { ...game.scoring!, end: { manual: true } } });
  assert.equal(summarizeGame(manual(finished)).resigned, undefined);
  assert.equal(summarizeGame(manual(passed)).resigned, true);
  assert.equal(undo(finished).scoring?.end, undefined);
  assert.deepEqual(redo(undo(finished)).scoring?.end, finished.scoring?.end);
  const resumed = resumeFinishedGame(finished);
  assert.equal(recordBoardlessTurn(resumed, "opponent", { kind: "pass" }).scoring?.end, undefined);
});

test("Crossplay can finish when the opponent records the final placement", () => {
  const game = crossplayFinalRoundFixture("E");
  const edits = new BoardEditHistory();
  const board = [...game.board];
  board[game.template.start + 2] = "S";
  const exhausted = recordOpponentPlay(edits.apply(game, board, "enter"));
  assert.equal(exhausted.scoring?.end, undefined);
  assert.equal(crossplayTurnsRemaining(exhausted), 2);
  const passed = recordBoardlessTurn(exhausted, "you", { kind: "pass" });
  assert.equal(passed.scoring?.end, undefined);

  const finalBoard = [...board];
  finalBoard[game.template.start - 2] = "S";
  const pending = edits.apply(passed, finalBoard, "enter");
  assert.equal(pending.scoring?.end, undefined);
  assert.equal(crossplayTurnsRemaining(pending), undefined);
  const finished = recordOpponentPlayForSearch(pending);
  assert.ok(finished.scoring?.end && "finalRound" in finished.scoring.end);
  assert.equal(summarizeGameScore(finished)?.outcome, "loss");
  assert.equal(finished.scoring?.opponent.moves, 2);
  assert.equal(finished.scoring?.opponent.points, trackedMoveHistory(finished)
    .reduce((total, move) => total + move.score, 0));
  assert.equal(recordOpponentPlay(finished), finished);
  assert.equal(undo(finished).scoring?.end, undefined);

  const partialHistory = { ...passed, past: [], trackedMoves: trackedMoveHistory(passed).slice(1) };
  assert.equal(crossplayTurnsRemaining(partialHistory), undefined);
  const partial = recordOpponentPlay(edits.apply(partialHistory, finalBoard, "enter"));
  assert.equal(partial.scoring?.end, undefined);
});

test("opponent rack-out waits for complete valid counts and a scoreable play", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: rackOutTime });
  const game = rackOutFixture("");
  const board = [...game.board];
  board[game.template.start + 3] = "S";
  const entered = new BoardEditHistory().apply(game, board, "enter");
  assert.equal(entered.scoring?.end, undefined);
  assert.equal(pendingOpponentPlay(entered)?.word, "CATS");
  for (const position of [
    { ...entered, rack: "QQ" },
    { ...entered, rack: "Q", archived: true },
    { ...entered, rack: "Q", trackScores: false },
    {
      ...entered,
      rack: "Q",
      template: { ...entered.template, rules: "crossplay" as const },
    },
  ]) {
    assert.equal(recordOpponentRackOut(position), position);
  }
  const disconnected = [...game.board];
  disconnected[0] = "S";
  const invalid = new BoardEditHistory().apply(
    { ...game, rack: "Q" },
    disconnected,
    "enter",
  );
  assert.equal(invalid.scoring?.end, undefined);
  assert.equal(pendingOpponentPlay(invalid), null);
  const finished = recordOpponentRackOut({ ...entered, rack: "Q" });
  assert.deepEqual(finished.scoring?.end, {
    out: "opponent",
    rackPoints: 10,
    endedOn: localDate(rackOutTime),
    endedAt: rackOutTime.toISOString(),
  });
  assert.equal(recordOpponentRackOut(finished), finished);
  assert.equal(finished.past.length, 1);
  const restored = undo(finished);
  assert.deepEqual(restored.board, game.board);
  assert.deepEqual(restored.scoring, game.scoring);
  assert.deepEqual(redo(restored).scoring, finished.scoring);
});

test("corrections to an opponent play recorded on search rescore it immediately after saving or redoing it", () => {
  const game = { ...fixture(), rack: "S" };
  const { start } = game.template;
  const edits = new BoardEditHistory();
  const opening = [...game.board];
  opening.splice(start, 3, ..."CAT");
  const recorded = recordOpponentPlayForSearch(edits.apply(game, opening, "enter"));
  const saved = gameSchema.parse(JSON.parse(JSON.stringify(recorded)));
  assert.equal(saved.past.at(-1)?.recordedOnSearch, true);
  assert.equal(saved.scoring?.opponent.points, 10);
  assert.equal(recordOpponentPlayForSearch(saved), saved);

  const redone = redo(undo(saved));
  const correctedBoard = [...redone.board];
  correctedBoard[start] = "c";
  const corrected = edits.apply(redone, correctedBoard, "blank");
  assert.equal(corrected.scoring?.opponent.points, 4);
  assert.equal(corrected.scoring?.pendingBase, undefined);
  assert.equal(nextPlayerToMove(corrected), "you");
  const [move] = trackedMoveHistory(corrected);
  assert.equal(move.at, trackedMoveHistory(redone)[0].at);
  assert.equal(move.review?.tiles[0].letter, "c");
  const last = lastRecordedBoardPlay(corrected);
  assert.equal(last?.move, move);
  assert.equal(last?.breakdown?.score, 4);
  assert.equal(last?.main?.tiles[0].blank, true);
  assert.equal(boardWordsAt(corrected, start)[0].score, 4);
  assert.equal(recordOpponentPlayForSearch(corrected), corrected);
  assert.deepEqual(undo(corrected).board, opening);
  assert.deepEqual(undo(corrected).scoring, redone.scoring);
  assert.deepEqual(redo(undo(corrected)).scoring, corrected.scoring);

  const reopened = reopenSearchRecordedOpponentPlay(corrected);
  assert.equal(reopened.scoring?.opponent.points, 0);
  assert.equal(pendingOpponentPlay(reopened)?.score, 4);
  assert.deepEqual(trackedMoveHistory(undo(reopened)), [move]);
  const extended = [...corrected.board];
  extended[start + 3] = "S";
  const revised = recordOpponentPlayForSearch(edits.apply(reopened, extended, "enter"));
  assert.deepEqual(trackedMoveHistory(revised).map(({ word, score }) => [word, score]), [
    ["CATS", 6],
  ]);

  const erasedBoard = [...corrected.board];
  erasedBoard[start + 2] = "";
  const erased = edits.apply(corrected, erasedBoard, "erase");
  assert.equal(pendingOpponentPlay(erased)?.word, "CA");
  assert.deepEqual(trackedMoveHistory(erased), []);
  assert.deepEqual(trackedMoveHistory(undo(erased)), [move]);
});

test("replacing the only tile of a search-recorded turn matches toggling or overwriting it", () => {
  const played = crossedCat();
  const { start, size } = played.template;
  const square = start + size;
  const edits = new BoardEditHistory();
  const board = [...played.board];
  board[square] = "T";
  const recorded = recordOpponentPlayForSearch(edits.apply(played, board, "enter"));
  assert.equal(lastRecordedBoardPlay(recorded)?.move.word, "RAT");
  const withoutTile = [...board];
  withoutTile[square] = "";
  const erased = edits.apply(recorded, withoutTile, "erase");
  assert.equal(erased.scoring?.pendingBase, undefined);
  assert.equal(trackedMoveHistory(erased).length, 2);

  // Re-entering still finds the original turn after a remount or reload.
  const saved = gameSchema.parse(JSON.parse(JSON.stringify(erased)));
  for (const [letter, kind] of [
    ["T", "enter"],
    ["t", "blank"],
    ["S", "enter"],
  ] as const) {
    const replacement = [...board];
    replacement[square] = letter;
    const direct = new BoardEditHistory().apply(recorded, replacement, kind);
    const reentered = new BoardEditHistory().apply(saved, replacement, "enter");
    assert.deepEqual(reentered.scoring, direct.scoring);
    assert.deepEqual(trackedMoveHistory(reentered), trackedMoveHistory(direct));
    assert.equal(
      lastRecordedBoardPlay(reentered)?.breakdown?.score,
      lastRecordedBoardPlay(direct)?.breakdown?.score,
    );
    assert.equal(nextPlayerToMove(reentered), "you");
    assert.equal(recordOpponentPlayForSearch(reentered), reentered);
    assert.deepEqual(undo(reentered).board, withoutTile);
    assert.deepEqual(undo(undo(reentered)).board, board);
    assert.deepEqual(redo(undo(reentered)).trackedMoves, reentered.trackedMoves);
  }

  const differentPlay = [...withoutTile];
  differentPlay[start + 2] = "S";
  const revised = edits.apply(erased, differentPlay, "enter");
  assert.equal(pendingOpponentPlay(revised)?.word, "CATS");
  assert.equal(trackedMoveHistory(revised).length, 2);
});

test("finished games rescore tiles erased in separate edits in either refill order", () => {
  const game = fixture();
  const { start } = game.template;
  const cat = [...game.board];
  cat.splice(start, 3, ..."CAT");
  const edits = new BoardEditHistory();
  const finished = endGameManually(
    recordOpponentPlayForSearch(edits.apply(game, cat, "enter")),
    { manual: true },
  );
  function change(game: Game, offset: number, letter: string, kind: "erase" | "enter") {
    const board = [...game.board];
    board[start + offset] = letter;
    return new BoardEditHistory().apply(game, board, kind);
  }
  const erased = change(change(finished, 0, "", "erase"), 1, "", "erase");
  for (const [first, second] of [[0, 1], [1, 0]]) {
    const letters = ["c", "a"];
    const partial = change(erased, first, letters[first], "enter");
    const loaded = gameSchema.parse(JSON.parse(JSON.stringify(partial)));
    const corrected = change(loaded, second, letters[second], "enter");
    assert.equal(corrected.scoring?.opponent.points, 2);
    assert.equal(lastRecordedBoardPlay(corrected)?.breakdown?.score, 2);
    assert.deepEqual(trackedMoveHistory(corrected)[0].review?.tiles.map(({ letter }) => letter), ["c", "a", "T"]);
    assert.deepEqual(undo(corrected).scoring, loaded.scoring);
    assert.deepEqual(redo(undo(corrected)).trackedMoves, corrected.trackedMoves);
  }
});

test("an explicitly reopened play can take more tiles, while a fresh placement can be a second opponent turn", () => {
  const game = fixture();
  const { start } = game.template;
  const history = new BoardEditHistory();
  const opening = [...game.board];
  opening.splice(start, 3, ..."CAT");
  const recorded = recordOpponentPlayForSearch(history.apply(game, opening, "enter"));
  const extended = [...opening];
  extended[start + 3] = "S";

  const anotherTurn = recordOpponentPlayForSearch(history.apply(recorded, extended, "enter"));
  assert.deepEqual(trackedMoveHistory(anotherTurn).map(({ word, score }) => [word, score]), [
    ["CAT", 10], ["CATS", 6],
  ]);
  assert.deepEqual(undo(anotherTurn).board, opening);

  const reopened = reopenSearchRecordedOpponentPlay(recorded);
  const revised = recordOpponentPlayForSearch(history.apply(reopened, extended, "enter"));
  assert.deepEqual(trackedMoveHistory(revised).map(({ word, score }) => [word, score]), [
    ["CATS", 12],
  ]);
  assert.deepEqual(undo(revised).board, game.board);
});

test("a continuous deletion of the full auto-recorded word can be undone in one step", () => {
  const game = fixture();
  const { start } = game.template;
  const edits = new BoardEditHistory();
  const opening = [...game.board];
  opening.splice(start, 3, ..."CAT");
  const recorded = recordOpponentPlayForSearch(edits.apply(game, opening, "enter"));
  let erased = recorded;
  for (let i = start + 2; i >= start; i--) {
    const board = [...erased.board];
    board[i] = "";
    erased = edits.apply(erased, board, "erase");
  }
  assert.deepEqual(erased.board, game.board);
  assert.equal(erased.scoring?.opponent.moves, 0);
  assert.deepEqual(trackedMoveHistory(erased), []);
  const restored = undo(erased);
  assert.deepEqual(restored.board, opening);
  assert.deepEqual(restored.scoring, recorded.scoring);
  assert.deepEqual(trackedMoveHistory(restored), trackedMoveHistory(recorded));
  assert.deepEqual(trackedMoveHistory(redo(restored)), []);
});

test("search leaves ambiguous, untracked, archived, and undone board entries alone", () => {
  const game = fixture();
  const { start } = game.template;
  const edits = new BoardEditHistory();
  const board = [...game.board];
  board[start] = "C";
  const partial = edits.apply(game, [...board], "enter");
  assert.equal(recordOpponentPlayForSearch(partial), partial);
  board[start + 1] = "A";
  const entered = edits.apply(partial, [...board], "enter");
  for (const position of [
    { ...entered, trackScores: false },
    archiveGame(entered),
    insertThenUndo(entered),
  ]) {
    assert.equal(recordOpponentPlayForSearch(position), position);
  }
  function insertThenUndo(position: Game) {
    const next = [...position.board];
    next[start + 2] = "T";
    edits.reset();
    return undo(edits.apply(position, next, "enter"));
  }
});

test("a rack refill after searching can establish opponent rack-out without a second score entry", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: rackOutTime });
  const game = rackOutFixture("");
  const board = [...game.board];
  board[game.template.start + 3] = "S";
  const entered = new BoardEditHistory().apply(game, board, "enter");
  const recorded = recordOpponentPlayForSearch(entered);
  assert.equal(recorded.scoring?.opponent.points, 16);
  assert.equal(recorded.scoring?.end, undefined);

  const finished = recordOpponentRackOut({ ...recorded, rack: "Q" });
  assert.deepEqual(finished.scoring?.end, {
    out: "opponent",
    rackPoints: 10,
    endedOn: localDate(rackOutTime),
    endedAt: rackOutTime.toISOString(),
  });
  assert.equal(trackedMoveHistory(finished).length, 1);
  assert.equal(finished.past.length, 1);
  assert.deepEqual(undo(finished).board, game.board);
});

test("playing out uses the actual remaining rack and respects a known nonempty bag", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: rackOutTime });
  const game = rackOutFixture("S");
  const move = solve(
    new Lexicon(["CATS"]),
    game.board,
    game.rack,
    game.template,
  ).find((move) => move.tiles[0].index === game.template.start + 3)!;
  assert.ok(move);
  const finished = playTrackedMove(game, move, 0);
  assert.deepEqual(finished.scoring?.end, {
    out: "you",
    rackPoints: 10,
    endedOn: localDate(rackOutTime),
    endedAt: rackOutTime.toISOString(),
  });
  assert.deepEqual(gameScoreTotals(finished.scoring), { you: 36, opponent: 0 });
  assert.equal(undo(finished).scoring?.end, undefined);
  assert.throws(() => playTrackedMove(finished, move), /game has ended/);
  assert.equal(playTrackedMove(game, move, 1).scoring?.end, undefined);
  const held = playTrackedMove(
    { ...game, rack: "S..Q", excludedRackSlots: [3] },
    move,
  );
  assert.equal(held.scoring?.end, undefined);
});

test("the full history badge requires tracked plays from an empty board to the saved position", () => {
  const game = { ...fixture(), rack: "CAT" };
  const lexicon = new Lexicon(["CAT", "CATS"]);
  const opening = solve(lexicon, game.board, game.rack, game.template)[0];
  const first = { ...playTrackedMove(game, opening), rack: "S" };
  const nextMove = solve(lexicon, first.board, first.rack, first.template)[0];
  const complete = playTrackedMove(first, nextMove);
  assert.equal(summarizeGame(game).fullMoveHistory, true);
  assert.equal(
    summarizeGame({ ...game, trackScores: false }).fullMoveHistory,
    false,
  );
  assert.equal(
    summarizeGame({ ...game, scoring: emptyScoring(true) }).fullMoveHistory,
    false,
  );
  assert.equal(
    summarizeGame({ ...game, scoring: { ...emptyScoring(), incomplete: true } })
      .fullMoveHistory,
    false,
  );
  assert.equal(summarizeGame(complete).fullMoveHistory, true);
  assert.equal(summarizeGame({ ...complete, past: [] }).fullMoveHistory, true);
  const archived = archiveGame(complete);
  assert.equal(
    summarizeGame({ ...archived, board: game.board }).fullMoveHistory,
    true,
  );
  const partial = {
    ...setScoreTracking(importBoard(game, first.board), true),
    rack: "S",
  };
  assert.equal(
    summarizeGame(playTrackedMove(partial, nextMove)).fullMoveHistory,
    false,
  );
  const pending = [...first.board];
  for (const { index, letter } of nextMove.tiles) pending[index] = letter;
  const editing = new BoardEditHistory();
  const entering = editing.apply(first, pending, "enter");
  assert.equal(summarizeGame(entering).fullMoveHistory, true);
  assert.equal(summarizeGame(recordOpponentPlay(entering)).fullMoveHistory, true);
  assert.equal(
    summarizeGame(treatBoardEditAsCorrection(entering)).fullMoveHistory,
    false,
  );
  assert.equal(
    summarizeGame(new BoardEditHistory().apply(partial, pending, "enter"))
      .fullMoveHistory,
    false,
  );
});

test("board hover scores each crossing word with its original premiums when available", () => {
  const game = fixture();
  const history = new BoardEditHistory();
  const opening = [...game.board];
  opening[111] = "C";
  opening[112] = "A";
  opening[113] = "T";
  const first = recordOpponentPlay(history.apply(game, opening, "enter"));
  const crossing = [...first.board];
  crossing[83] = "a";
  crossing[98] = "R";
  const pending = history.apply(first, crossing, "enter");
  for (const position of [pending, recordOpponentPlay(pending)]) {
    assert.deepEqual(boardWordsAt(position, 113), [
      {
        word: "CAT",
        direction: "across",
        cells: [111, 112, 113],
        score: 10,
        fromPlay: true,
        player: "opponent",
      },
      {
        word: "ART",
        direction: "down",
        cells: [83, 98, 113],
        score: 3,
        fromPlay: true,
        player: "opponent",
      },
    ]);
  }
  const imported = importBoard(first, crossing);
  assert.deepEqual(
    boardWordsAt(imported, 113).map(({ score, fromPlay, player }) => [score, fromPlay, player]),
    [
      [5, false, undefined],
      [2, false, undefined],
    ],
  );
});

test("board hover does not join the end of one row to the start of another", () => {
  const game = fixture();
  game.board[14] = "A";
  game.board[15] = "T";
  assert.deepEqual(boardWordsAt(game, 14), []);
});

test("board hover adds the bingo bonus only to the main word, using retained tracked moves", () => {
  for (const template of PRESETS.slice(0, 2)) {
    const game = { ...fixture(), template, rack: "RETAINS" };
    // An existing T above the S forms TS in the same turn.
    game.board[104] = "T";
    const move = solve(
      new Lexicon(["RETAINS", "TS"]),
      game.board,
      game.rack,
      template,
    ).find(
      (move) => move.direction === "across" && move.tiles.at(-1)?.index === 119,
    )!;
    assert.ok(move);
    const played = playTrackedMove(game, move);
    const [main, cross] = boardWordsAt(played, 119);
    assert.equal(main.word, "RETAINS");
    assert.equal(main.player, "you");
    assert.equal(main.bingo, true);
    assert.equal(cross.word, "TS");
    assert.equal(cross.player, "you");
    assert.equal(cross.bingo, undefined);
    assert.equal(main.score + cross.score, move.score);
    const wordValue = boardWordsAt(
      { ...played, template: { ...template, bingo: 0 } },
      119,
    )[0].score;
    assert.equal(main.score - wordValue, template.bingo);
    assert.deepEqual(boardWordsAt({ ...played, past: [] }, 119), [main, cross]);
    assert.deepEqual(boardWordsAt(redo(undo(played)), 119), [main, cross]);
    const imported = importBoard({ ...played, past: [] }, played.board);
    const faceValue = [...move.word].reduce(
      (sum, letter) => sum + tileScore(letter, template.rules),
      0,
    );
    assert.equal(boardWordsAt(imported, 119)[0].score, faceValue);
    assert.equal(
      boardWordsAt({ ...imported, past: [] }, 119)[0].score,
      faceValue,
    );
  }
});

test("inferred plays match solver scoring for crosses, premiums, blanks and a bingo", () => {
  const game = fixture();
  game.board[112] = "A";
  const lexicon = new Lexicon(["AT", "TA", "CAT", "CATS", "ABCDEFG"]);
  const history = new BoardEditHistory();
  for (const [position, rack] of [
    [game, "CT?"],
    [{ ...game, board: emptyBoard(15) }, "ABCDEFG"],
  ] as const) {
    const moves = solve(lexicon, position.board, rack, position.template);
    assert.ok(moves.length);
    for (const move of moves) {
      const board = [...position.board];
      for (const { index, letter } of move.tiles) board[index] = letter;
      const edited = history.apply(position, board, "enter");
      const inferred = pendingOpponentPlay(edited);
      assert.equal(inferred?.score, move.score, move.id);
      assert.equal(inferred?.bingo, move.tiles.length === 7, move.id);
    }
  }
});

test("restoring an archived game restores its rack, scores and history while keeping metadata", () => {
  const game = fixture();
  game.rack = "CAT";
  const lexicon = new Lexicon(["CAT", "CATS"]);
  const opening = solve(lexicon, game.board, game.rack, game.template)[0];
  const archived = archiveGame({
    ...playTrackedMove(game, opening),
    rack: "S",
  });
  const reply = solve(
    lexicon,
    archived.board,
    archived.rack,
    archived.template,
  )[0];
  const edited = { ...playTrackedMove(archived, reply), notes: "New notes" };
  assert.notDeepEqual(edited.board, archived.board);
  const restored = restoreArchivedGame(JSON.parse(JSON.stringify(edited)));
  assert.deepEqual(
    JSON.parse(JSON.stringify(restored)),
    JSON.parse(JSON.stringify({ ...archived, notes: "New notes" })),
  );
});

test("deletion and replacement of recorded tiles remain corrections", () => {
  const history = new BoardEditHistory();
  const game = fixture();
  game.board[112] = "A";
  game.board[113] = "T";
  const changed = [...game.board];
  changed[113] = "";
  let edited = history.apply(game, changed, "erase");
  changed[113] = "S";
  edited = history.apply(edited, [...changed], "enter");
  assert.equal(pendingOpponentPlay(edited), null);
  assert.equal(recordOpponentPlay(edited), edited);
  assert.equal(
    treatBoardEditAsCorrection(edited).scoring?.pendingBase,
    undefined,
  );
  assert.equal(edited.scoring?.opponent.moves, 0);
});

function crossedCat() {
  // CAT spans G8–I8 through the opening double word. RA and AT cross the A
  // and T when RA is played next. The T and A score on both turns.
  const game = { ...fixture(), rack: "CATQ", excludedRackSlots: [3] };
  const lexicon = new Lexicon(["CAT", "ART", "RAT", "AR"]);
  const opening = solve(lexicon, game.board, "CAT", game.template).find(
    ({ direction, tiles }) => direction === "across" && tiles[0].index === 111,
  )!;
  const first = playTrackedMove(game, { ...opening, leave: "Q" });
  const next = [...first.board];
  next[98] = "A";
  next[97] = "R";
  return recordOpponentPlay(new BoardEditHistory().apply(first, next, "enter"));
}

test("blank corrections rescore both players using original premiums and survive save, undo and redo", () => {
  const played = crossedCat();
  const originalScores = trackedMoveHistory(played).map(({ score }) => score);
  assert.deepEqual(originalScores, [10, 8]);
  const edits = new BoardEditHistory();
  const board = [...played.board];
  board[112] = "a";
  const corrected = edits.apply(played, board, "blank");
  assert.equal(corrected.scoring?.pendingBase, undefined);
  assert.deepEqual(
    trackedMoveHistory(corrected).map(({ score }) => score),
    [8, 7],
  );
  assert.deepEqual(corrected.scoring?.you, {
    points: 8,
    moves: 1,
    best: 8,
    bingos: 0,
  });
  assert.deepEqual(corrected.scoring?.opponent, {
    points: 7,
    moves: 1,
    best: 7,
    bingos: 0,
  });
  assert.equal(corrected.rack, played.rack);
  const [opening, reply] = trackedMoveHistory(corrected);
  assert.equal(
    opening.review?.tiles.find(({ index }) => index === 112)?.letter,
    "a",
  );
  assert.equal(opening.review?.rack, "C?TQ");
  assert.deepEqual(opening.review?.excludedRackSlots, [3]);
  assert.equal(reply.review?.board[112], "a");
  assert.ok(summarizeGame(corrected).fullMoveHistory);
  assert.equal(boardWordsAt(corrected, 112)[0].score, 8);
  assert.equal(boardWordsAt(corrected, 112)[0].fromPlay, true);

  const original = gameSchema.parse(JSON.parse(JSON.stringify(played)));
  const saved = gameSchema.parse(JSON.parse(JSON.stringify(corrected)));
  const reverted = undo(saved);
  assert.deepEqual(reverted.board, played.board);
  assert.deepEqual(reverted.scoring, original.scoring);
  assert.deepEqual(reverted.trackedMoves, original.trackedMoves);
  assert.deepEqual(redo(reverted).trackedMoves, saved.trackedMoves);
  assert.deepEqual(redo(reverted).scoring, saved.scoring);
  assert.deepEqual(redo(reverted).board, saved.board);

  const switchedBack = new BoardEditHistory().apply(
    saved,
    played.board,
    "blank",
  );
  assert.deepEqual(
    gameSchema.parse(JSON.parse(JSON.stringify(switchedBack))).scoring,
    original.scoring,
  );
  assert.deepEqual(switchedBack.trackedMoves, played.trackedMoves);
});

test("a grouped letter replacement and a pending opponent play are tracked separately", () => {
  const played = crossedCat();
  const edits = new BoardEditHistory();
  const board = [...played.board];
  board[111] = "B";
  const replacement = edits.apply(played, [...board], "enter");
  board[113] = "t";
  const corrected = edits.apply(replacement, [...board], "enter");
  assert.equal(corrected.past.length, played.past.length + 1);
  assert.deepEqual(
    trackedMoveHistory(corrected).map(({ word, score }) => [word, score]),
    [
      ["BAT", 8],
      ["RA", 7],
    ],
  );
  assert.deepEqual(undo(corrected).trackedMoves, played.trackedMoves);
  assert.equal(corrected.scoring?.pendingBase, undefined);

  board[114] = "S";
  const pending = edits.apply(corrected, [...board], "enter");
  board[111] = "b";
  const edited = edits.apply(pending, [...board], "blank");
  assert.equal(pendingOpponentPlay(edited)?.word, "BATS");
  assert.equal(pendingOpponentPlay(edited)?.score, 2);
  assert.equal(edited.scoring?.opponent.moves, 1);
  const recorded = recordOpponentPlay(edited);
  assert.equal(recorded.scoring?.opponent.moves, 2);
  const reverted = undo(recorded);
  assert.deepEqual(reverted.board, edited.board);
  assert.deepEqual(reverted.trackedMoves, edited.trackedMoves);
  assert.deepEqual(undo(reverted).board, pending.board);
  assert.deepEqual(
    scoreTotalsAtPosition(edited),
    gameScoreTotals(recorded.scoring),
  );
  assert.equal(
    scoreTotalsAtPosition({ ...edited, trackScores: false }),
    undefined,
  );
});

test("a confirmed Auto correction and placement share one undo and redo step", () => {
  const played = gameSchema.parse(JSON.parse(JSON.stringify(crossedCat())));
  const board = [...played.board];
  board[111] = "R";
  board[114] = "S";
  const draft = new BoardEditHistory().apply(played, board, "enter", [{ index: 111, letter: "R" }]);
  const recorded = recordOpponentPlayForSearch(draft);
  const saved = gameSchema.parse(JSON.parse(JSON.stringify(recorded)));
  assert.equal(saved.past.length, played.past.length + 1);
  const moves = trackedMoveHistory(saved);
  assert.deepEqual(moves.map(({ word, score }) => [word, score]), [["RAT", 6], ["RA", 8], ["RATS", 4]]);
  assert.deepEqual(moves.at(-1)?.review?.tiles, [{ index: 114, letter: "S" }]);
  assert.equal(moves.at(-1)?.review?.board[111], "R");
  const restored = undo(saved);
  assert.deepEqual(restored.board, played.board);
  assert.deepEqual(restored.scoring, played.scoring);
  assert.deepEqual(trackedMoveHistory(restored), trackedMoveHistory(played));
  assert.deepEqual(trackedMoveHistory(redo(restored)), moves);
  assert.deepEqual(redo(restored).board, board);
  const pending = reopenSearchRecordedOpponentPlay(saved);
  assert.equal(pendingOpponentPlay(pending)?.word, "RATS");
  assert.deepEqual(trackedMoveHistory(pending).map(({ word }) => word), ["RAT", "RA"]);
  const erased = [...saved.board];
  erased[114] = "";
  const reopened = new BoardEditHistory().apply(saved, erased, "erase");
  assert.equal(reopened.board[111], "R");
  assert.deepEqual(trackedMoveHistory(reopened).map(({ word }) => word), ["RAT", "RA"]);
});

test("explicit Auto corrections apply to played tiles without a recoverable turn", () => {
  const game = fixture();
  game.board.splice(112, 3, ..."CAT");
  const history = new BoardEditHistory();
  const corrected = [...game.board];
  corrected[112] = "R";
  const correctionOnly = history.apply(game, corrected, "enter", [{ index: 112, letter: "R" }]);
  assert.equal(correctionOnly.scoring?.pendingBase, undefined);
  assert.equal(recordOpponentPlay(correctionOnly), correctionOnly);

  const board = [...corrected];
  board[115] = "S";
  const entered = history.apply(game, board, "enter", [{ index: 112, letter: "R" }]);
  assert.deepEqual(entered.scoring?.pendingBase, corrected);
  const recorded = recordOpponentPlay(entered);
  assert.deepEqual(trackedMoveHistory(recorded).map(({ word, score }) => [word, score]), [["RATS", 4]]);
  assert.deepEqual(undo(recorded).board, game.board);

  const untracked = history.apply({ ...game, trackScores: false }, board, "enter", [{ index: 112, letter: "R" }]);
  const recovered = setScoreTracking(untracked, true);
  assert.deepEqual(trackedMoveHistory(recovered).map(({ word, score }) => [word, score]), [["RATS", 4]]);
});

test("bingo corrections use retained snapshots and leave previous scoring sessions alone", () => {
  const game = { ...fixture(), rack: "RETAINS" };
  const lexicon = new Lexicon(["RETAINS"]);
  const opening = solve(lexicon, game.board, game.rack, game.template)[0];
  const played = playTrackedMove(game, opening);
  const board = [...played.board];
  const tile = opening.tiles[0];
  board[tile.index] = tile.letter.toLowerCase();
  const corrected = new BoardEditHistory().apply(
    { ...played, past: [] },
    board,
    "blank",
  );
  assert.ok(corrected.scoring!.you.points < opening.score);
  assert.equal(corrected.scoring?.you.bingos, 1);
  assert.equal(corrected.scoring?.you.moves, 1);
  assert.equal(corrected.trackedMoves?.[0].bingo, true);
  assert.deepEqual(undo(corrected).trackedMoves, played.trackedMoves);

  const replacement = [...played.board];
  const replaced = opening.tiles[1].index;
  replacement[replaced] = "X";
  for (const position of [
    importBoard(played, played.board),
    setScoreTracking(importBoard(played, replacement), true),
  ]) {
    const tiles = [...position.board];
    tiles[tile.index] = board[tile.index];
    const edited = new BoardEditHistory().apply(position, tiles, "blank");
    assert.deepEqual(edited.scoring, position.scoring);
    assert.deepEqual(edited.trackedMoves, position.trackedMoves);
  }
});

test("score corrections recover turns from both undo formats when review positions are missing", () => {
  const legacy = crossedCat();
  delete legacy.trackedMoves;
  for (const entry of legacy.past) delete entry.review;
  const board = [...legacy.board];
  board[113] = "t";
  const opponent = legacy.past.at(-1)!;
  const { label, player, score, bingo, ...before } = opponent;
  const split = {
    ...legacy,
    past: [
      ...legacy.past.slice(0, -1),
      { ...before, label: "Entered board letters" },
      {
        ...before,
        label,
        player,
        score,
        bingo,
        board: legacy.board,
        scoring: { ...before.scoring!, pendingBase: before.board },
      },
    ],
  };
  for (const position of [legacy, split]) {
    const corrected = new BoardEditHistory().apply(position, board, "blank");
    assert.deepEqual(
      trackedMoveHistory(corrected).map(({ score }) => score),
      [8, 7],
    );
    assert.deepEqual(
      trackedMoveHistory(undo(corrected)).map(({ score }) => score),
      [10, 8],
    );
  }
  const { past, ...withoutUndoHistory } = legacy;
  const unknown = new BoardEditHistory().apply(
    { ...withoutUndoHistory, past: [] },
    board,
    "blank",
  );
  assert.deepEqual(unknown.scoring, legacy.scoring);
});

test("erasing then re-entering an existing tile as a blank rescored the original turn", () => {
  const played = crossedCat();
  const edits = new BoardEditHistory();
  const board = [...played.board];
  board[113] = "";
  const erased = edits.apply(played, [...board], "erase");
  assert.equal(erased.scoring?.pendingBase?.[113], "T");
  board[113] = "t";
  const corrected = edits.apply(erased, board, "enter");
  assert.equal(corrected.scoring?.pendingBase, undefined);
  assert.deepEqual(
    trackedMoveHistory(corrected).map(({ score }) => score),
    [8, 7],
  );
  assert.deepEqual(undo(corrected).scoring, erased.scoring);
});

test("import starts an untracked position and undo restores scores and the tracking preference", () => {
  const game = fixture();
  game.rack = "CAT";
  const move = solve(
    new Lexicon(["CAT"]),
    game.board,
    game.rack,
    game.template,
  )[0];
  const played = playTrackedMove(game, move);
  const imported = importBoard(played, emptyBoard(15));
  assert.equal(tracksScores(imported), false);
  assert.equal(imported.scoring?.you.points, 0);
  assert.deepEqual(trackedMoveHistory(imported), trackedMoveHistory(played));
  assert.equal(tracksScores(undo(imported)), true);
  assert.equal(undo(imported).scoring?.you.points, move.score);
  assert.equal(tracksScores(redo(undo(imported))), false);
  assert.equal(tracksScores(setScoreTracking(imported, true)), true);
  assert.equal(
    tracksScores(
      undo(importBoard(setScoreTracking(played, false), game.board)),
    ),
    false,
  );
});

test("reenabling tracking replays typed turns and solver plays from legacy saves", () => {
  const game = { ...fixture(), trackScores: false };
  const edits = new BoardEditHistory();
  const opening = [...game.board];
  opening.splice(game.template.start, 3, "C", "A", "Q");
  const typo = edits.apply(game, [...opening], "enter");
  opening[game.template.start + 2] = "";
  const erased = edits.apply(typo, [...opening], "erase");
  opening[game.template.start + 2] = "t";
  const entered = { ...edits.apply(erased, opening, "enter"), rack: "S" };
  const move = solve(
    new Lexicon(["CATS"]),
    entered.board,
    entered.rack,
    entered.template,
  ).find((move) => move.word === "CATS")!;
  const played = playTrackedMove(entered, move);
  const next = [...played.board];
  const hook = move.tiles[0].index;
  next[hook - game.template.size] = "I";
  const legacy = gameSchema.parse(
    JSON.parse(JSON.stringify(edits.apply(played, next, "enter"))),
  );

  const restored = setScoreTracking(legacy, true);
  assert.deepEqual(
    trackedMoveHistory(restored).map(({ player, word, score }) => [
      player,
      word,
      score,
    ]),
    [
      ["opponent", "CAT", 8],
      ["you", "CATS", move.score],
      ["opponent", "IS", 2],
    ],
  );
  assert.deepEqual(gameScoreTotals(restored.scoring), {
    you: move.score,
    opponent: 10,
  });
  assert.equal(restored.scoring?.pendingBase, undefined);
  assert.equal(restored.scoring?.incomplete, undefined);
  assert.equal(restored.board, legacy.board);
  assert.equal(restored.rack, legacy.rack);
  assert.equal(trackedMoveHistory(restored)[1].review?.rack, "S");

  const saved = gameSchema.parse(JSON.parse(JSON.stringify(restored)));
  const reverted = undo(saved);
  assert.equal(tracksScores(reverted), false);
  assert.deepEqual(reverted.trackedMoves, []);
  const reenabled = redo(reverted);
  assert.equal(tracksScores(reenabled), true);
  assert.deepEqual(reenabled.scoring, saved.scoring);
  assert.deepEqual(reenabled.trackedMoves, saved.trackedMoves);
  const twice = setScoreTracking(setScoreTracking(saved, false), true);
  assert.deepEqual(twice.trackedMoves, saved.trackedMoves);
  assert.deepEqual(
    gameSchema.parse(twice).scoring,
    gameSchema.parse(restored).scoring,
  );
});

test("a screenshot of a known board restores corrected scores and keeps recovering new moves", () => {
  const played = crossedCat();
  const corrected = correctTrackedMove(
    played,
    0,
    { player: "you", word: "CAT", score: 11 },
    false,
  );
  const imported = importBoard(corrected, corrected.board);
  assert.equal(tracksScores(imported), false);
  assert.equal(imported.scoring?.you.points, 0);
  const board = [...imported.board];
  board[114] = "S";
  const edited = new BoardEditHistory().apply(imported, board, "enter");
  const restored = setScoreTracking(edited, true);

  assert.deepEqual(
    trackedMoveHistory(restored).slice(0, 2),
    trackedMoveHistory(corrected),
  );
  assert.equal(trackedMoveHistory(restored)[2].word, "CATS");
  assert.equal(restored.scoring?.you.points, 11);
  assert.equal(
    restored.scoring?.opponent.points,
    corrected.scoring!.opponent.points + 6,
  );
  assert.equal(restored.scoring?.incomplete, undefined);
});

test("scores can be recovered after ending and archiving a game with tracking off", () => {
  const game = { ...fixture(), trackScores: false, rack: "CAT" };
  const opening = solve(
    new Lexicon(["CAT"]),
    game.board,
    game.rack,
    game.template,
  )[0];
  const ended = endGameManually(playTrackedMove(game, opening), {
    manual: true,
  });
  const archived = archiveGame(ended);
  const restored = setScoreTracking(archived, true);
  assert.equal(tracksScores(restored), true);
  assert.deepEqual(restored.scoring?.end, ended.scoring?.end);
  assert.deepEqual(gameScoreTotals(displayedGameScoring(restored)), {
    you: opening.score,
    opponent: 0,
  });
  assert.equal(summarizeGameScore(restored), null);
});

test("a screenshot adding unknown tiles restores known moves and labels the totals partial", () => {
  const played = crossedCat();
  const board = [...played.board];
  board[114] = "S";
  const imported = importBoard(played, board);
  const restored = setScoreTracking(imported, true);

  assert.deepEqual(trackedMoveHistory(restored), trackedMoveHistory(played));
  assert.deepEqual(
    gameScoreTotals(restored.scoring),
    gameScoreTotals(played.scoring),
  );
  assert.equal(restored.scoring?.incomplete, true);
  assert.equal(summarizeGameScore(restored), null);
  assert.equal(scoreTotalsAtPosition(restored), undefined);
  assert.equal(tracksScores(undo(restored)), false);
  assert.deepEqual(undo(restored).scoring, imported.scoring);
});

test("importing a layout with Clear board starts fresh tracking and keeps the rack", () => {
  const game = setScoreTracking(
    { ...crossedCat(), rack: "Q?", excludedRackSlots: [0] },
    false,
  );
  const premiums = [...game.template.premiums];
  premiums[game.template.start] = "TW";
  const imported = importBoard(game, game.board, premiums, true);

  assert.equal(tracksScores(imported), true);
  assert.deepEqual(gameScoreTotals(imported.scoring), { you: 0, opponent: 0 });
  assert.deepEqual(imported.board, emptyBoard(game.template.size));
  assert.deepEqual(imported.template.premiums, premiums);
  assert.equal(imported.rack, "Q?");
  assert.deepEqual(imported.excludedRackSlots, [0]);
  assert.deepEqual(trackedMoveHistory(imported), trackedMoveHistory(game));

  const saved = gameSchema.parse(JSON.parse(JSON.stringify(imported)));
  assert.equal(tracksScores(undo(saved)), false);
  assert.deepEqual(undo(saved).board, game.board);
  assert.deepEqual(undo(saved).template.premiums, game.template.premiums);
  assert.equal(tracksScores(redo(undo(saved))), true);
  assert.deepEqual(redo(undo(saved)).board, imported.board);

  const kept = importBoard(game, game.board, premiums, false);
  assert.equal(tracksScores(kept), false);
  assert.deepEqual(kept.board, game.board);
  assert.deepEqual(kept.template.premiums, premiums);

  const enabledAgain = setScoreTracking(
    setScoreTracking(imported, false),
    true,
  );
  assert.deepEqual(gameScoreTotals(enabledAgain.scoring), {
    you: 0,
    opponent: 0,
  });
});

test("a screenshot-only board starts with partial scores and no invented moves", () => {
  const game = fixture();
  const board = [...game.board];
  board.splice(game.template.start, 3, "C", "A", "T");
  const restored = setScoreTracking(importBoard(game, board), true);
  assert.equal(restored.scoring?.incomplete, true);
  assert.deepEqual(trackedMoveHistory(restored), []);
  assert.deepEqual(gameScoreTotals(restored.scoring), { you: 0, opponent: 0 });

  const replacement = [...game.board];
  replacement[game.template.start] = "S";
  const restarted = setScoreTracking(
    importBoard(crossedCat(), replacement),
    true,
  );
  assert.equal(restarted.scoring?.incomplete, true);
  assert.deepEqual(gameScoreTotals(restarted.scoring), { you: 0, opponent: 0 });
});

test("ambiguous edits are skipped and a manually added score takes precedence", () => {
  const game = { ...fixture(), trackScores: false };
  const edits = new BoardEditHistory();
  const opening = [...game.board];
  opening.splice(game.template.start, 3, "C", "A", "T");
  const entered = edits.apply(game, opening, "enter");
  const added = correctTrackedMove(
    entered,
    0,
    { player: "opponent", word: "CAT", score: 12 },
    true,
  );
  const restored = setScoreTracking(added, true);
  assert.equal(trackedMoveHistory(restored).length, 1);
  assert.equal(restored.scoring?.opponent.points, 12);
  assert.equal(trackedMoveHistory(restored)[0].review?.tiles.length, 3);

  const ambiguous = [...opening];
  ambiguous[0] = "Z";
  const partial = setScoreTracking(
    edits.apply(added, ambiguous, "enter"),
    true,
  );
  assert.deepEqual(trackedMoveHistory(partial), trackedMoveHistory(added));
  assert.equal(partial.scoring?.opponent.points, 12);
  assert.equal(partial.scoring?.incomplete, true);
});

test("tracked moves from legacy saves survive the undo limit and new moves follow undo and redo", () => {
  const game = fixture();
  game.rack = "CAT";
  const move = solve(
    new Lexicon(["CAT"]),
    game.board,
    game.rack,
    game.template,
  )[0];
  let edited = playTrackedMove(game, move);
  delete edited.trackedMoves; // Older saves recorded the player only in board history.
  const opening = trackedMoveHistory(edited);
  assert.equal(opening.length, 1);
  for (let i = 0; i < 100; i++)
    edited = { ...edited, ...remember(edited, "Board edit") };
  assert.equal(
    edited.past.some((entry) => entry.player),
    false,
  );
  assert.deepEqual(trackedMoveHistory(edited), opening);
  const reply = solve(
    new Lexicon(["CATS"]),
    edited.board,
    "S",
    edited.template,
  )[0];
  const played = playTrackedMove({ ...edited, rack: "S" }, reply);
  assert.deepEqual(
    trackedMoveHistory(played).map((entry) => entry.word),
    ["CAT", "CATS"],
  );
  assert.deepEqual(trackedMoveHistory(undo(played)), opening);
  assert.deepEqual(
    trackedMoveHistory(redo(undo(played))),
    trackedMoveHistory(played),
  );
});

test("bingo markers persist for both players and can be recovered from legacy scoring snapshots", () => {
  const game = { ...fixture(), rack: "ABCDEFG" };
  const lexicon = new Lexicon(["ABCDEFG"]);
  const move = solve(lexicon, game.board, game.rack, game.template)[0];
  const yours = playTrackedMove(game, move);
  const edited = new BoardEditHistory().apply(game, yours.board, "enter");
  const theirs = recordOpponentPlay(edited);
  for (const [position, player] of [
    [yours, "you"],
    [theirs, "opponent"],
  ] as const) {
    assert.equal(trackedMoveHistory(position).at(-1)?.player, player);
    assert.equal(trackedMoveHistory(position).at(-1)?.bingo, true);
    const old = JSON.parse(JSON.stringify(position)) as Game;
    for (const entry of [...old.past, ...(old.trackedMoves ?? [])])
      delete entry.bingo;
    assert.equal(trackedMoveHistory(old).at(-1)?.bingo, true);
    assert.equal(trackedMoveHistory(redo(undo(old))).at(-1)?.bingo, true);
    assert.equal(trackedMoveHistory(redo(undo(position))).at(-1)?.bingo, true);
  }
});

test("blank corrections after a bingo do not hide the next opponent move", () => {
  const game = fixture();
  game.board[9] = "S"; // J1 is already on the board.
  game.board[game.template.start] = "o";
  game.board[game.template.start + 1] = "O";
  game.rack = "TOXI";
  const history = new BoardEditHistory();
  const corrected = [...game.board];
  corrected[game.template.start] = "O";
  corrected[game.template.start + 1] = "o";
  const afterCorrection = history.apply(game, corrected, "blank");
  const afterSad = [...corrected];
  afterSad[24] = "A";
  afterSad[39] = "D";
  const entered = history.apply(afterCorrection, afterSad, "enter");
  assert.equal(pendingOpponentPlay(entered)?.word, "SAD");

  const next = solve(
    new Lexicon(["TOXIC", "TAXI", "OX", "TO"]),
    afterSad,
    game.rack,
    game.template,
  );
  const move = next.find((candidate) => candidate.word === "TO");
  assert.ok(move);
  const played = playTrackedMove(entered, move);
  assert.deepEqual(
    trackedMoveHistory(played).map(({ word, player }) => [word, player]),
    [
      ["SAD", "opponent"],
      ["TO", "you"],
    ],
  );
});

test("playing a suggestion requires resolving ambiguous new tiles but permits consecutive plays", () => {
  const game = fixture();
  game.rack = "CAT";
  const editedBoard = [...game.board];
  editedBoard[0] = "X"; // Disconnected and the opening square is empty.
  const edited = new BoardEditHistory().apply(game, editedBoard, "enter");
  const move = solve(
    new Lexicon(["CAT"]),
    game.board,
    game.rack,
    game.template,
  )[0];
  assert.throws(() => playTrackedMove(edited, move), /Keep as correction/);
  const played = playTrackedMove(treatBoardEditAsCorrection(edited), move);
  const extension = solve(
    new Lexicon(["CATS"]),
    played.board,
    "S",
    played.template,
  )[0];
  const next = playTrackedMove({ ...played, rack: "S" }, extension);
  assert.deepEqual(
    trackedMoveHistory(next).map(({ player }) => player),
    ["you", "you"],
  );
});

test("two typed opponent turns across an exchange are scored and undone individually", () => {
  const game = fixture();
  const { start, size } = game.template;
  const edits = new BoardEditHistory();
  const opening = [...game.board];
  opening.splice(start, 3, ..."CAT");
  const first = edits.apply(game, opening, "enter");
  edits.reset();
  const crossing = [...opening];
  crossing[start + size + 1] = "T";
  const second = edits.apply({ ...first, rack: "A" }, crossing, "enter");
  const pending = gameSchema.parse(
    JSON.parse(JSON.stringify({ ...second, rack: "S" })),
  );
  assert.deepEqual(scoreTotalsAtPosition(pending), { you: 0, opponent: 13 });
  assert.deepEqual(
    boardWordsAt(pending, start + 1).map(({ word, score }) => [word, score]),
    [
      ["CAT", 10],
      ["AT", 3],
    ],
  );

  const reply = solve(new Lexicon(["CATS"]), crossing, "S", game.template)[0];
  const played = playTrackedMove(pending, reply);
  assert.deepEqual(
    trackedMoveHistory(played).map(({ player, word, score }) => [
      player,
      word,
      score,
    ]),
    [
      ["opponent", "CAT", 10],
      ["opponent", "AT", 3],
      ["you", "CATS", 6],
    ],
  );
  const beforeReply = undo(played);
  assert.deepEqual(beforeReply.board, crossing);
  assert.equal(beforeReply.rack, "S");
  assert.equal(beforeReply.scoring?.pendingBase, undefined);
  const beforeSecond = undo(beforeReply);
  assert.deepEqual(beforeSecond.board, opening);
  assert.equal(beforeSecond.rack, "A");
  assert.deepEqual(gameScoreTotals(beforeSecond.scoring), {
    you: 0,
    opponent: 10,
  });
  const beforeFirst = undo(beforeSecond);
  assert.deepEqual(beforeFirst.board, game.board);
  assert.deepEqual(trackedMoveHistory(beforeFirst), []);
  const restored = redo(redo(redo(beforeFirst)));
  assert.deepEqual(restored.board, played.board);
  assert.deepEqual(restored.scoring, played.scoring);
  assert.deepEqual(trackedMoveHistory(restored), trackedMoveHistory(played));
});

test("multiple possible opponent turn boundaries leave the board edits unscored", () => {
  const game = fixture();
  const { start, size } = game.template;
  const edits = new BoardEditHistory();
  const board = [...game.board];
  board.splice(start, 2, ..."CA");
  const partial = edits.apply(game, [...board], "enter");
  edits.reset();
  board[start + 2] = "T";
  const opening = edits.apply(partial, [...board], "enter");
  edits.reset();
  board[start + 2 + size] = "O";
  const pending = edits.apply(opening, board, "enter");
  assert.deepEqual(pendingOpponentTurns(pending), []);
  assert.equal(recordOpponentPlay(pending), pending);
  assert.equal(scoreTotalsAtPosition(pending), undefined);
});

test("inserting and correcting tracked moves updates scores and can be undone independently", () => {
  const game = { ...fixture(), rack: "CAT" };
  const opening = solve(
    new Lexicon(["CAT"]),
    game.board,
    game.rack,
    game.template,
  )[0];
  const played = playTrackedMove(game, opening);
  const reply = solve(
    new Lexicon(["CATS"]),
    played.board,
    "S",
    played.template,
  )[0];
  const later = playTrackedMove({ ...played, rack: "S" }, reply);
  const inserted = correctTrackedMove(
    later,
    1,
    { word: "SAD", player: "opponent", score: 6, bingo: false },
    true,
  );
  const corrected = correctTrackedMove(
    inserted,
    0,
    { word: "CAT", player: "you", score: 8, bingo: false },
    false,
  );
  assert.deepEqual(
    trackedMoveHistory(corrected).map((move) => [move.word, move.score]),
    [
      ["CAT", 8],
      ["SAD", 6],
      ["CATS", reply.score],
    ],
  );
  assert.equal(corrected.board, later.board);
  assert.equal(corrected.rack, later.rack);
  assert.equal(corrected.scoring?.opponent.points, 6);
  assert.equal(corrected.scoring?.you.points, 8 + reply.score);
  assert.equal(corrected.scoring?.you.best, Math.max(8, reply.score));
  const saved = gameSchema.parse(JSON.parse(JSON.stringify(corrected)));
  const reverted = undo(saved);
  assert.deepEqual(reverted.trackedMoves, inserted.trackedMoves);
  assert.deepEqual(redo(reverted).trackedMoves, corrected.trackedMoves);
  assert.deepEqual(undo(undo(reverted)).trackedMoves, played.trackedMoves);
});

test("correcting a move from before a score reset keeps current totals and pending edits", () => {
  const game = { ...fixture(), rack: "CAT" };
  const opening = solve(
    new Lexicon(["CAT"]),
    game.board,
    game.rack,
    game.template,
  )[0];
  const imported = importBoard(playTrackedMove(game, opening), emptyBoard(15));
  const tracked = setScoreTracking(imported, true);
  const board = [...tracked.board];
  board[tracked.template.start] = "S";
  const pending = new BoardEditHistory().apply(tracked, board, "enter");
  const corrected = correctTrackedMove(
    pending,
    0,
    { word: "CAT", player: "you", score: 12 },
    false,
  );
  assert.deepEqual(corrected.scoring, pending.scoring);
  assert.equal(trackedMoveHistory(corrected)[0].score, 12);
});

test("opponent review saves a stable short rack when it establishes an empty bag", () => {
  const base = fixture();
  const tileCounts = Object.fromEntries(
    TILE_SYMBOLS.map((symbol) => [
      symbol, [..."ATCATZ"].filter((tile) => tile === symbol).length,
    ]),
  );
  const game = { ...base, rack: "AT", template: { ...base.template, tileCounts } };
  const board = game.board.slice();
  board.splice(game.template.start, 3, "C", "A", "T");
  const entered = new BoardEditHistory().apply(game, board, "enter");
  const recorded = recordOpponentPlay(entered);
  assert.equal(recorded.trackedMoves?.[0].review?.observerRack, "AT");
  const normalBag = recordOpponentPlay({ ...entered, template: base.template });
  assert.equal(normalBag.trackedMoves?.[0].review?.observerRack, undefined);
});

test("opponent review saves a full observer rack from before entry, with older or changed racks left unknown", () => {
  const game = { ...fixture(), rack: "ZSEI?MR" };
  const board = [...game.board];
  board.splice(game.template.start, 3, "C", "A", "T");
  const entered = new BoardEditHistory().apply(game, board, "enter");
  const unchanged = recordOpponentPlay(entered);
  const saved = gameSchema.parse(JSON.parse(JSON.stringify(unchanged)));
  assert.equal(saved.trackedMoves?.[0].review?.observerRack, "?EIMRSZ");

  const changed = recordOpponentPlay({
    ...entered,
    ...remember(entered, "Entered rack letters"),
    rack: "ZSEILMR",
  });
  assert.equal(changed.trackedMoves?.[0].review?.observerRack, undefined);
  const older = JSON.parse(JSON.stringify(unchanged));
  delete older.trackedMoves[0].review.observerRack;
  assert.equal(
    gameSchema.parse(older).trackedMoves?.[0].review?.observerRack,
    undefined,
  );
});
