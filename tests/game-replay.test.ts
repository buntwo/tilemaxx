import assert from "node:assert/strict";
import { test } from "node:test";
import {
  archiveForReview,
  compactArchivedHistory,
  moveToActiveGames,
  resumeFinishedGame,
} from "../shared/archive-history";
import { summarizeGame } from "../shared/game-index";
import { createGameExport } from "../shared/game-export";
import { captureArchiveReplay, gameReplayTimeline, hasRecordedMoves, recordedMoveKey, replayGamePosition, replayRack, type ReplayFrame } from "../shared/game-replay";
import { insertMissedTurn } from "../shared/missed-turn";
import { checkChangedOpponentRacks, checkOpponentRack, checkSubmittedOpponentRack } from "../shared/replay-opponent-racks";
import {
  boardWordsAt,
  emptyScoring,
  playTrackedMove,
  recordBoardlessTurn,
  resetGameScoring,
  reviewTurns,
  scorePlacement,
  tracksScores,
} from "../shared/game-scoring";
import {
  archiveGame,
  emptyBoard,
  MAX_UNDO_HISTORY,
  redo,
  remember,
  restoreArchivedGame,
  trackedMoveHistory,
  undo,
  type Game,
  type TrackedMove,
} from "../shared/model";
import { PRESETS } from "../shared/presets";
import { splitRack } from "../shared/rack-entry";
import { getTileCounts, TILE_SYMBOLS } from "../shared/tile-pool";
import { gameSchema } from "../server/validation";
import { Lexicon } from "../shared/lexicon";
import { solvePosition } from "../shared/solver";
import { explainStyleExchange, explainStylePlay, styleCandidate, stylePlacement } from "../shared/style-explanation";
import { CLEARED_BOARD } from "../shared/score-recovery";
import { crossplayAfterFirstFinalTurn, crossplayAfterLastDraw } from "./opponent-endgame-fixture";

function gameWithMoves(trackedMoves: TrackedMove[]): Game {
  return {
    id: "game",
    profileId: "profile",
    name: "Replay",
    dictionaryId: "test",
    template: PRESETS[0],
    board: emptyBoard(15),
    rack: "ZYXWVUT",
    trackedMoves,
    past: [],
    future: [],
    revision: 0,
    updatedAt: "",
    archived: false,
  };
}

test("archived rack history requires both players' complete pre-turn racks", () => {
  const game = { ...gameWithMoves([]), rack: "EEGIMOU" };
  const pass = { kind: "pass" } as const;
  const own = recordBoardlessTurn(game, "you", pass);
  const both = recordBoardlessTurn(own, "opponent", pass);
  const opponentTurn = trackedMoveHistory(both)[1];
  const key = recordedMoveKey(opponentTurn);
  const annotate = (tiles: string, complete: boolean) => ({
    ...both,
    opponentRacks: { [key]: { tiles, complete } },
  });
  const covered = (source: Game) => summarizeGame(archiveGame(source)).archiveRackHistoryComplete;
  assert.equal(covered(own), false);
  assert.equal(covered(both), false);
  assert.equal(covered(annotate("ACT", false)), false);
  assert.equal(covered(annotate("ACT", true)), false);
  const complete = annotate("ACTENRS", true);
  assert.equal(covered(complete), true);
  assert.equal(covered({ ...complete, solo: true }), false);
  assert.equal(covered({
    ...complete,
    trackedMoves: trackedMoveHistory(both).map((move) => move.player === "you"
      ? { ...move, review: { ...move.review!, rack: "EEGIM" } }
      : move),
  }), false);
  assert.equal(summarizeGame(complete).archiveRackHistoryComplete, undefined);
  const archived = archiveGame(complete);
  assert.equal(summarizeGame({ ...archived, trackedMoves: [], rack: "" }).archiveRackHistoryComplete, true);
});

test("archived rack history uses the true short rack size after the final draw", () => {
  const base = gameWithMoves([]);
  const template = { ...base.template, tileCounts: { A: 7, B: 7, C: 2 } };
  const tiles = [{ index: 111, letter: "A" }, { index: 112, letter: "A" }, { index: 113, letter: "A" }];
  const after = base.board.slice();
  for (const { index, letter } of tiles) after[index] = letter;
  const dictionaryId = base.dictionaryId;
  const covered = (rack: string) => summarizeGame(archiveGame({
    ...base,
    template,
    board: after,
    rack,
    trackedMoves: [
      { player: "you", word: "AAA", score: 6, at: "1", review: { board: base.board, dictionaryId, rack: "AAAAAAA", tiles } },
      { player: "opponent", word: "PASS", score: 0, at: "2", action: { kind: "pass" },
        review: { board: after, dictionaryId, observerRack: "AAAACC", tiles: [] } },
      { player: "you", word: "PASS", score: 0, at: "3", action: { kind: "pass" },
        review: { board: after, dictionaryId, rack, tiles: [] } },
    ],
  })).archiveRackHistoryComplete;
  assert.equal(covered("AAAACC"), true);
  assert.equal(covered("AAAAC"), false);
});

function opponentRackFrames() {
  const source = gameWithMoves([]);
  const { template } = source;
  const stats = emptyScoring();
  const common = { template, stats, scores: { you: 0, opponent: 0 } };
  const placed = [{ index: 111, letter: "C" }, { index: 112, letter: "A" }, { index: 113, letter: "T" }];
  const after = [...source.board];
  for (const { index, letter } of placed) after[index] = letter;
  const position = { dictionaryId: source.dictionaryId };
  const first: ReplayFrame = {
    ...common, move: { player: "opponent", word: "CAT", score: 10, at: "1" },
    position: { ...position, board: source.board, tiles: placed },
    observerRack: "EEGIMOU", rack: "ACENRST", opponentPlayedTiles: "CAT",
    opponentRackEntry: { key: "first" }, bag: { count: 40, estimated: true, invalid: false },
  };
  const between: ReplayFrame = {
    ...common, move: { player: "you", word: "PASS", score: 0, at: "2", action: { kind: "pass" } },
    position: { ...position, board: after, tiles: [] }, rack: "EEGIMOU",
  };
  const last: ReplayFrame = {
    ...common, move: { player: "opponent", word: "AD", score: 3, at: "3" },
    position: { ...position, board: after, tiles: [{ index: 127, letter: "D" }] },
    observerRack: "EEGIMOU", opponentPlayedTiles: "D",
    opponentRackEntry: { key: "last" }, bag: { count: 40, estimated: true, invalid: false },
  };
  return [common, first, between, last] as const;
}

test("opponent rack entry checks kept tiles, available copies, and saved later racks", () => {
  const frames = opponentRackFrames();
  assert.deepEqual(checkOpponentRack(frames, 3, "DENRSLO"), {
    rack: { tiles: "DENRSLO", complete: true }, warning: undefined,
  });
  assert.match((checkOpponentRack(frames, 3, "DEORSLO") as { error: string }).error, /missing the N.*move 1/);
  assert.match((checkOpponentRack(frames, 3, "DZZ") as { error: string }).error, /1 more Z tile/);
  assert.match((checkOpponentRack(frames, 3, "DLOPBF") as { error: string }).error, /isn’t room/);
  assert.equal("rack" in checkOpponentRack(frames, 3, "D..E"), true);
  assert.match((checkOpponentRack(frames, 3, "ENRSL") as { error: string }).error, /recorded tiles/);

  const first = { ...frames[1], rack: undefined };
  const next = { ...frames[3], rack: "DENRSLO" };
  assert.match((checkOpponentRack([frames[0], first, frames[2], next], 1, "ACTEEPU") as { error: string }).error,
    /Move 3: This rack is missing/);
  const afterLast = frames[3].position!.board.slice();
  afterLast[127] = "D";
  const nextPosition = { ...frames[3].position!, board: afterLast, tiles: [] };
  const ownPass = { ...frames[2], position: nextPosition };
  const laterOpponent = { ...next, position: nextPosition, rack: "AJKLOPU" };
  assert.match((checkOpponentRack([...frames, ownPass, laterOpponent], 3, "D") as { error: string }).error,
    /required on this rack couldn’t carry through to move 5/);
  const gap = { ...frames[1], correctionAfter: true };
  assert.deepEqual(checkOpponentRack([frames[0], gap, frames[2], frames[3]], 3, "DEORSLO"), {
    rack: { tiles: "DEORSLO", complete: true }, warning: "Couldn’t verify the refill from move 1.",
  });
});

test("opponent rack checks short refills and detects impossible pass and exchange racks", () => {
  const frames = opponentRackFrames();
  const tileCounts = Object.fromEntries(TILE_SYMBOLS.map((tile) => [tile, [..."ACENRSTEEGIMOUDL"].filter((copy) => copy === tile).length]));
  const shortened = frames.map((frame) => ({ ...frame, template: { ...frame.template, tileCounts } }));
  assert.deepEqual(checkOpponentRack(shortened, 3, "DENRS.L"), {
    rack: { tiles: "DENRSL", complete: true }, warning: undefined,
  });
  assert.equal("rack" in checkOpponentRack(shortened, 3, "DENRS"), true);

  const [, first, own, last] = frames;
  const noPlay = { ...first.position!, tiles: [] };
  const after = [frames[0], first, { ...own, position: noPlay }, { ...last, position: { ...last.position!, board: noPlay.board } }];
  const pass = { ...first, position: noPlay, move: { ...first.move!, action: { kind: "pass" as const } } };
  assert.match((checkOpponentRack([after[0], pass, after[2], after[3]], 3, "DCENRST") as { error: string }).error,
    /missing the A/);
  const exchange = { ...pass, move: { ...pass.move, action: { kind: "exchange" as const, count: 1 } } };
  assert.match((checkOpponentRack([after[0], exchange, after[2], after[3]], 3, "DOENRST") as { error: string }).error,
    /more than the 1 tile exchanged/);
  assert.equal("rack" in checkOpponentRack([after[0], exchange, after[2], after[3]], 3, "DCENRST"), true);
});

test("an estimated empty bag only warns about the player's short rack when tiles are unaccounted for", () => {
  const [opening, opponentTurn] = opponentRackFrames();
  const frames = [opening, {
    ...opponentTurn,
    template: { ...opponentTurn.template, tileCounts: { A: 1, C: 1, E: 1, N: 1, T: 1 } },
    rack: undefined,
    observerRack: "E",
    bag: { count: 0, estimated: true, invalid: false },
  }];

  assert.deepEqual(checkSubmittedOpponentRack(frames, 1, "full", "CATN"), {
    rack: { tiles: "ACTN", complete: true },
    warning: undefined,
  });
  assert.deepEqual(checkSubmittedOpponentRack(frames, 1, "full", "CAT"), {
    rack: { tiles: "ACT", complete: true },
    warning: "Your rack wasn’t fully recorded, so the bag couldn’t be confirmed.",
  });
});

test("saved opponent racks survive serialization and turn insertion outside the archive snapshot", () => {
  const frames = opponentRackFrames();
  const move = { ...frames[1].move!, review: frames[1].position };
  const live = gameWithMoves([move]);
  const { opponentRackEntry } = gameReplayTimeline(live).frames[1];
  const opponentRacks = { [opponentRackEntry!.key]: { tiles: "ACTENRS", complete: true } };
  assert.equal(checkChangedOpponentRacks({ ...live, opponentRacks }, live), undefined);
  const archived = archiveForReview(live);
  const annotated = gameSchema.parse({ ...archived, opponentRacks });
  assert.deepEqual(annotated.archivedState, gameSchema.parse(archived).archivedState);
  assert.deepEqual(annotated.archivedBoard, archived.archivedBoard);
  assert.equal(replayRack(gameReplayTimeline(annotated).frames[1]).orderedRack.rack, "ENRSACT");
  const inserted = { ...live, opponentRacks, trackedMoves: [{ ...move, at: "0", player: "you" as const }, move] };
  assert.equal(replayRack(gameReplayTimeline(inserted).frames[2]).orderedRack.rack, "ENRSACT");
  assert.match(checkChangedOpponentRacks({ ...live, opponentRacks: { ["wrong-turn"]: { tiles: "ACTENRS", complete: true } } }, live)!, /recorded turn/);
});

test("opponent draws use matching consecutive trays and preserve the original archive recovery", () => {
  const [, first, between, last] = opponentRackFrames();
  const trackedMoves = [first, between, last].map(({ move, position, observerRack }) => ({ ...move!, review: { ...position!, observerRack } }));
  const opponentRacks = {
    [recordedMoveKey(first.move!)]: { tiles: "ACTENRS", complete: true },
    [recordedMoveKey(last.move!)]: { tiles: "D?EENRS", complete: true },
  };
  const game = { ...gameWithMoves(trackedMoves), opponentRacks };
  const archived = archiveForReview(game);
  assert.deepEqual(gameReplayTimeline(archived).frames[1].draw, { tiles: "?DE", count: 3 });
  assert.deepEqual(captureArchiveReplay(archived), captureArchiveReplay({ ...archived, opponentRacks: undefined }));
  assert.deepEqual(gameReplayTimeline({ ...game, opponentRacks: undefined }).frames[1].draw, { tiles: "", count: 3 });

  const brokenBoard = between.position!.board.slice();
  brokenBoard[0] = "Z";
  const gap = { ...trackedMoves[1], review: { ...between.position!, board: brokenBoard } };
  assert.deepEqual(gameReplayTimeline({ ...game, trackedMoves: [trackedMoves[0], gap, trackedMoves[2]] }).frames[1].draw, { tiles: "", count: 3 });
  const exchange = { ...first.move!, action: { kind: "exchange" as const, count: 2 } };
  const pass = { ...first.move!, action: { kind: "pass" as const } };
  const boardOnly = { ...first.position!, tiles: [] };
  assert.deepEqual(gameReplayTimeline({ ...game, trackedMoves: [{ ...exchange, review: boardOnly }] }).frames[1].draw, { tiles: "", count: 2 });
  assert.equal(gameReplayTimeline({ ...game, trackedMoves: [{ ...pass, review: boardOnly }] }).frames[1].draw, undefined);
  const tileCounts = (tiles: string) => Object.fromEntries(TILE_SYMBOLS.map((tile) => [tile, [...tiles].filter((copy) => copy === tile).length]));
  const short = { ...game, template: { ...game.template, tileCounts: tileCounts("ACENRSTEEGIMOUDL") } };
  assert.deepEqual(gameReplayTimeline(short).frames[1].draw, { tiles: "DL", count: 2 });
  const empty = { ...game, template: { ...game.template, tileCounts: tileCounts("ACENRSTEEGIMOU") } };
  assert.equal(gameReplayTimeline(empty).frames[1].draw, undefined);
  const noObserver = { ...trackedMoves[0], review: { ...first.position!, observerRack: undefined } };
  assert.deepEqual(gameReplayTimeline({ ...short, rack: "", trackedMoves: [noObserver] }).frames[1].draw, { tiles: "", count: undefined });
});

test("replay keeps pass boards and exchange tiles and draws after archiving", () => {
  const game = { ...gameWithMoves([]), rack: "IJNATRC" };
  const pass = recordBoardlessTurn(game, "opponent", { kind: "pass" });
  const exchange = recordBoardlessTurn(pass, "you", { kind: "exchange", slots: [1, 6] });
  const opponent = recordBoardlessTurn({ ...exchange, rack: "INATROU" }, "opponent", { kind: "exchange" });
  const archived = gameSchema.parse(archiveForReview(opponent));
  const { frames } = gameReplayTimeline(archived);
  assert.deepEqual(frames.map(({ board }) => board), Array(4).fill(game.board));
  assert.deepEqual(frames[1].move?.action, { kind: "pass" });
  assert.equal(frames[2].rack, game.rack);
  assert.deepEqual(frames[2].playedSlots, [1, 6]);
  assert.deepEqual(frames[2].draw, { tiles: "OU", count: 2 });
  assert.deepEqual(frames[3].move?.action, { kind: "exchange" });
  assert.equal(frames[3].move?.score, 0);
  assert.ok(summarizeGame(archived).fullMoveHistory);
});

test("inserting my missed exchange uses M's existing rack as the refill and rebases Undo and replay", () => {
  const game = { ...gameWithMoves([]), rack: "CAT?EIN" };
  const opening = recordBoardlessTurn(game, "opponent", { kind: "pass" });
  const exchange = recordBoardlessTurn(opening, "you", { kind: "exchange", slots: [0, 3] });
  const later = recordBoardlessTurn({ ...exchange, rack: "ATEINOR" }, "opponent", { kind: "exchange", count: 2 });
  const [first, , following] = trackedMoveHistory(later);
  const recovery = captureArchiveReplay(later)!;
  const followingKey = gameReplayTimeline(later).frames[3].opponentRackEntry!.key;
  const annotations = { [followingKey]: { tiles: "DBMSTUY", complete: true } };
  const missing: Game = {
    ...later,
    trackedMoves: [first, following],
    past: [later.past[0], { ...later.past[2], scoring: opening.scoring }],
    scoring: { ...later.scoring!, you: opening.scoring!.you },
    replayRecovery: [recovery[0], recovery[2]],
    opponentRacks: annotations,
  };
  const change = { player: "you" as const, action: { kind: "exchange" as const, slots: [0, 3] }, beforeRack: "CAT?EIN" };
  const repaired = gameSchema.parse(JSON.parse(JSON.stringify(insertMissedTurn(missing, 1, change))));
  const frames = gameReplayTimeline(repaired).frames;
  const expected = gameReplayTimeline(later).frames;
  for (const frame of [0, 1, 2, 3]) {
    assert.deepEqual(frames[frame].board, expected[frame].board);
    assert.deepEqual(frames[frame].rack, expected[frame].rack);
    assert.deepEqual(frames[frame].scores, expected[frame].scores);
    assert.deepEqual(frames[frame].draw, expected[frame].draw);
  }
  assert.equal(frames[2].rack, "CAT?EIN");
  assert.deepEqual(frames[2].playedSlots, [0, 3]);
  assert.deepEqual(frames[2].draw, { tiles: "OR", count: 2 });
  assert.equal(frames[3].observerRack, "ATEINOR");
  assert.equal(frames[3].opponentRackEntry?.saved?.tiles, "DBMSTUY");
  assert.deepEqual(repaired.scoring, JSON.parse(JSON.stringify(later.scoring)));
  assert.equal(summarizeGame(repaired).moveNumber, 4);
  assert.equal(repaired.replayRecovery?.[3], undefined);
  assert.equal(repaired.replayRecovery?.[2]?.move, recovery[2]?.move);
  const atExchange = undo(repaired);
  assert.equal(atExchange.rack, "ATEINOR");
  assert.equal(atExchange.scoring?.you.moves, 1);
  const beforeExchange = undo(atExchange);
  assert.equal(beforeExchange.rack, "CAT?EIN");
  assert.deepEqual(trackedMoveHistory(beforeExchange), [first]);
  assert.deepEqual(trackedMoveHistory(redo(redo(beforeExchange))), trackedMoveHistory(repaired));
  const restored = moveToActiveGames(archiveForReview(repaired));
  assert.deepEqual(gameReplayTimeline(restored).frames[2].draw, { tiles: "OR", count: 2 });
  assert.equal(gameReplayTimeline(restored).frames[3].opponentRackEntry?.saved?.tiles, "DBMSTUY");
  assert.throws(() => insertMissedTurn(missing, 1, { ...change, beforeRack: "CAT?EIL" }), /rack after exchange disagrees/);
});

test("a missed exchange accepts a known draw with a partial later rack and checks the inventory", () => {
  const game = { ...gameWithMoves([]), solo: true as const, rack: "ATEIN" };
  const nextMove = recordBoardlessTurn(game, "you", { kind: "pass" });
  const input = { player: "you" as const, action: { kind: "exchange" as const, slots: [0, 3] }, beforeRack: "CAT?EIN" };
  const repaired = insertMissedTurn(nextMove, 0, { ...input, drawnTiles: "OR" });
  const { frames } = gameReplayTimeline(repaired);
  assert.deepEqual(frames[1].draw, { tiles: "OR", count: 2 });
  assert.equal(frames[2].rack, "ATEIN");
  assert.equal(repaired.rack, "ATEIN");
  assert.throws(() => insertMissedTurn(nextMove, 0, { ...input, drawnTiles: "??" }), /available tiles/);
  assert.throws(() => insertMissedTurn(nextMove, 0, { ...input, action: { kind: "exchange", slots: [0, 0] } }), /occupied rack tiles/);
});

test("appending a missed turn handles both an unfilled exchange and a rack already refilled", () => {
  const game = { ...gameWithMoves([]), rack: "CAT?EIN", excludedRackSlots: [5], requiredRackSlots: [3] };
  const input = { player: "you" as const, action: { kind: "exchange" as const, slots: [0, 3] }, beforeRack: game.rack };
  const live = recordBoardlessTurn(game, "you", input.action);
  const repaired = insertMissedTurn(game, 0, input);
  assert.equal(repaired.rack, live.rack);
  assert.deepEqual(repaired.excludedRackSlots, live.excludedRackSlots);
  assert.deepEqual(repaired.requiredRackSlots, live.requiredRackSlots);
  assert.deepEqual({ ...repaired.scoring, pendingBase: undefined }, live.scoring);
  assert.equal(undo(repaired).rack, game.rack);
  const alreadyRefilled = insertMissedTurn({ ...game, rack: "ATEINOR" }, 0, { ...input, currentRackIncludesDraw: true });
  assert.equal(alreadyRefilled.rack, "ATEINOR");
  assert.deepEqual(gameReplayTimeline(alreadyRefilled).frames[1].draw, { tiles: "OR", count: 2 });
  const partialRefill = insertMissedTurn({ ...game, rack: "ATEINO" }, 0, {
    ...input, currentRackIncludesDraw: true, drawnTiles: "R",
  });
  assert.equal(partialRefill.rack, "ATEINOR");
  const passed = insertMissedTurn(repaired, 1, { player: "opponent", action: { kind: "pass" } });
  assert.equal(passed.scoring?.opponent.moves, 1);
  assert.equal(passed.trackedMoves?.[1].word, "PASS");
  assert.deepEqual(gameReplayTimeline(passed).frames[2].board, game.board);
});

test("repairing a turn before a score reset shifts the reset through save, Undo and Redo", () => {
  const initial = { ...gameWithMoves([]), solo: true as const, rack: "CATEINS" };
  const [move] = solvePosition(new Lexicon(["CAT"]), initial, initial.template);
  const played = playTrackedMove(initial, move);
  const reset = {
    ...played, ...remember(played, CLEARED_BOARD),
    board: initial.board, rack: "", scoring: resetGameScoring(played),
  };
  const later = recordBoardlessTurn({ ...reset, rack: "ATEINOR" }, "you", { kind: "pass" });
  const repaired = insertMissedTurn(later, 0, { player: "you", action: { kind: "pass" } });
  assert.equal(repaired.scoring?.historyStart, 2);
  assert.equal(repaired.scoring?.you.moves, 1);
  assert.equal(undo(repaired).scoring?.historyStart, 2);
  const beforeReset = undo(undo(repaired));
  assert.equal(beforeReset.scoring?.you.moves, 2);
  assert.equal(beforeReset.scoring?.you.points, move.score);
  assert.equal(undo(beforeReset).scoring?.you.moves, 1);
  assert.equal(redo(redo(beforeReset)).scoring?.historyStart, 2);
});

test("a missed pass older than the Undo window is retained in the reachable checkpoints", () => {
  let game = { ...gameWithMoves([]), solo: true as const, rack: "CATEINS" } as Game;
  for (let i = 0; i < MAX_UNDO_HISTORY + 2; i++) {
    game = recordBoardlessTurn(game, "you", { kind: "pass" });
    const at = new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString();
    game.trackedMoves!.at(-1)!.at = at;
    game.past.at(-1)!.at = at;
  }
  const repaired = insertMissedTurn(game, 0, { player: "you", action: { kind: "pass" } });
  assert.equal(repaired.past.length, MAX_UNDO_HISTORY);
  let oldest = repaired;
  while (oldest.past.length) oldest = undo(oldest);
  assert.equal(oldest.scoring?.you.moves, 3);
  assert.equal(trackedMoveHistory(oldest).length, 3);
  assert.equal(trackedMoveHistory(oldest)[0].at, repaired.trackedMoves?.[0].at);
});

test("a missed Crossplay pass can complete the final round at its historical turn", () => {
  const pending = crossplayAfterFirstFinalTurn();
  const repaired = insertMissedTurn(pending, 2, { player: "opponent", action: { kind: "pass" } });
  assert.ok(repaired.scoring?.end && "finalRound" in repaired.scoring.end);
  assert.equal(undo(repaired).scoring?.end, undefined);
  const opening = crossplayAfterLastDraw();
  const later = recordBoardlessTurn(opening, "you", { kind: "pass" });
  const latest = recordBoardlessTurn(later, "opponent", { kind: "pass" });
  const noKnownResult = { ...latest, scoring: { ...latest.scoring!, end: undefined } };
  assert.throws(() => insertMissedTurn(noKnownResult, 2, { player: "opponent", action: { kind: "pass" } }), /end the game before/);
});

test("moving an archive to Active games rebuilds turn undo and preserves the archive on repeated round trips", () => {
  const initial = {
    ...gameWithMoves([]), rack: "CAT.EIN", excludedRackSlots: [4], requiredRackSlots: [0],
  };
  const [cat] = solvePosition(new Lexicon(["CAT"]), initial, initial.template);
  const opening = playTrackedMove(initial, cat);
  const withRefill = { ...opening, rack: "EINROUS" };
  const pass = recordBoardlessTurn(withRefill, "opponent", { kind: "pass" });
  const exchange = recordBoardlessTurn(pass, "you", { kind: "exchange", slots: [1, 5] });
  const final = { ...exchange, rack: "ENROSAE" };
  const persisted = (game: Game) => gameSchema.parse(JSON.parse(JSON.stringify(game)));
  const archived = persisted(archiveForReview(final));
  const active = persisted(moveToActiveGames(archived));
  assert.deepEqual(active.board, final.board);
  assert.equal(active.rack, final.rack);
  assert.deepEqual(active.past.map(({ label }) => label), ["CAT", "PASS", "EXCHANGE"]);
  assert.deepEqual(active.future, []);
  assert.deepEqual(trackedMoveHistory(active), persisted(final).trackedMoves);

  const beforeExchange = persisted(undo(active));
  assert.equal(beforeExchange.rack, withRefill.rack);
  assert.deepEqual(beforeExchange.scoring?.opponent, pass.scoring?.opponent);
  const beforePass = undo(beforeExchange);
  assert.deepEqual(beforePass.board, opening.board);
  assert.equal(beforePass.rack, withRefill.rack);
  assert.equal(beforePass.scoring?.opponent.moves, 0);
  const beforePlay = undo(beforePass);
  assert.deepEqual(beforePlay.board, initial.board);
  assert.equal(beforePlay.rack, initial.rack);
  assert.deepEqual(beforePlay.excludedRackSlots, [4]);
  assert.deepEqual(beforePlay.requiredRackSlots, [0]);
  assert.deepEqual(trackedMoveHistory(beforePlay), []);
  const redone = redo(redo(redo(beforePlay)));
  assert.deepEqual(persisted(redone), active);

  let roundTrip = redone;
  for (let i = 0; i < 3; i++) {
    const rearchived = persisted(archiveForReview(roundTrip));
    assert.deepEqual(rearchived, archived);
    roundTrip = persisted(moveToActiveGames(rearchived));
    assert.deepEqual(roundTrip, active);
  }
});

test("old archives restore only the latest known checkpoints within the undo history limit", () => {
  const game = gameWithMoves([]);
  const recorded = recordBoardlessTurn(game, "opponent", { kind: "pass" }).trackedMoves![0];
  const missing: TrackedMove = { player: "you", word: "CAT", score: 10, at: "old" };
  function reopen(count: number) {
    const moves = [recorded, missing, ...Array.from({ length: count }, (_, i) => ({ ...recorded, at: `turn ${i}` }))];
    return moveToActiveGames({ ...game, archived: true, trackedMoves: moves });
  }
  const active = reopen(2);
  assert.deepEqual(active.past.map(({ at }) => at), ["turn 0", "turn 1"]);
  assert.deepEqual(trackedMoveHistory(undo(undo(active))).map(({ at }) => at), [recorded.at, missing.at]);
  const capped = reopen(MAX_UNDO_HISTORY + 5);
  assert.equal(capped.past.length, MAX_UNDO_HISTORY);
  assert.equal(capped.past[0].at, "turn 5");
  assert.equal(gameSchema.safeParse(capped).success, true);
});

test("style decisions are replayable for a play with scoring paused and a suggested exchange", () => {
  const game = { ...gameWithMoves([]), rack: "CATS" };
  const [played, alternative] = solvePosition(new Lexicon(["CAT", "CATS"]), game, game.template);
  const style = styleCandidate(played, {
    rank: 1, total: 8, points: 8, premium: 0, leave: 0, goingOut: 0, visibility: 1, appeal: 1,
  });
  const decision = explainStylePlay("strong", style, []);
  const untracked = playTrackedMove({ ...game, trackScores: false }, played, undefined, true, decision);
  assert.equal(untracked.scoring, undefined);
  assert.deepEqual(gameReplayTimeline(gameSchema.parse(untracked)).frames[1].move?.styleExplanation, decision);

  const slots = [0, 1];
  const exchange = explainStyleExchange({
    profile: "learner", slots, problem: "balance",
    comparedWith: { word: alternative.word, score: alternative.score },
    comparedPlacement: stylePlacement(alternative),
  }, game.rack, slots)!;
  const recorded = recordBoardlessTurn(game, "you", { kind: "exchange", slots }, exchange);
  const archived = gameSchema.parse(archiveForReview(recorded));
  assert.deepEqual(gameReplayTimeline(archived).frames[1].move?.styleExplanation, exchange);
});

test("replay accumulates each player's recorded stats through the selected move and honors a scoring reset", () => {
  const review = {
    board: emptyBoard(15),
    dictionaryId: "test",
    tiles: Array.from("PLAYERS", (letter, i) => ({ index: 109 + i, letter })),
  };
  const game = gameWithMoves([
    { player: "opponent", word: "TRAINED", score: 75, bingo: true, at: "" },
    { player: "opponent", word: "AX", score: 0, at: "" },
    { player: "you", word: "PLAYERS", score: 71, at: "", review },
    { player: "you", word: "PLAYERS", score: 65, bingo: false, at: "", review },
  ]);
  game.scoring = { ...emptyScoring(), historyStart: 2 };
  const { frames, scoreStart } = gameReplayTimeline(archiveGame(game));
  const zero = { points: 0, moves: 0, best: 0, bingos: 0 };
  assert.equal(scoreStart, 2);
  assert.deepEqual(frames.map(({ stats }) => stats), [
    { you: zero, opponent: zero },
    { you: zero, opponent: { points: 75, moves: 1, best: 75, bingos: 1 } },
    { you: zero, opponent: { points: 75, moves: 2, best: 75, bingos: 1 } },
    { you: { points: 71, moves: 1, best: 71, bingos: 1 }, opponent: zero },
    { you: { points: 136, moves: 2, best: 71, bingos: 1 }, opponent: zero },
  ]);
  assert.deepEqual(frames.map(({ move }) => move?.bingo), [undefined, true, false, true, false]);
  assert.equal(game.trackedMoves?.[2].bingo, undefined);
});

test("replay keeps the archived rack order and highlights the slots played", () => {
  const board = emptyBoard(15);
  const premiums = [...PRESETS[0].premiums];
  premiums[111] = "DL";
  const move: TrackedMove = {
    player: "you",
    word: "CAT",
    score: 14,
    at: "",
    review: {
      board,
      premiums,
      dictionaryId: "test",
      rack: "C.A?AE",
      requiredRackSlots: [4],
      tiles: [
        { index: 111, letter: "C" },
        { index: 112, letter: "A" },
        { index: 113, letter: "t" },
      ],
    },
  };
  const game = archiveGame(gameWithMoves([move]));
  game.board = game.board.map((tile, i) => (i === 0 ? "X" : tile));
  game.trackedMoves = [];

  assert.equal(hasRecordedMoves(game), true);
  const [before, after] = gameReplayTimeline(game).frames;
  assert.equal(before.board, board);
  assert.equal(before.rack, "C.A?AE");
  assert.equal(before.playedSlots, undefined);
  assert.equal(after.template.premiums, premiums);
  assert.equal(after.position?.tiles[2].letter, "t");
  assert.equal(after.rack, "C.A?AE");
  assert.deepEqual(after.bag, { count: 88, estimated: true, invalid: false });
  assert.deepEqual(before.bag, after.bag);
  assert.equal(after.unseen?.total, 95);
  assert.equal(after.unseen?.tiles.find(({ symbol }) => symbol === "?")?.count, 1);
  const solo = gameReplayTimeline({ ...restoreArchivedGame(game), solo: true });
  assert.deepEqual(solo.frames[1].bag, { count: 95, estimated: false, invalid: false });
  assert.deepEqual(after.playedSlots, [0, 4, 3]);
  assert.deepEqual(after.scores, { you: 14, opponent: 0 });
  assert.equal(game.board[0], "X");
});

test("replay only shows an opponent rack established by the historical tile pool", () => {
  const board = emptyBoard(15);
  board[112] = "e";
  const tileCounts = {
    ...Object.fromEntries(TILE_SYMBOLS.map((tile) => [tile, 0])),
    A: 2, N: 1, T: 2, "?": 2,
  };
  const review = {
    board,
    dictionaryId: "test",
    observerRack: "AT",
    tiles: [{ index: 111, letter: "A" }, { index: 113, letter: "t" }],
  };
  const move: TrackedMove = {
    player: "opponent", word: "AET", score: 2, at: "", review,
  };
  const game = {
    ...gameWithMoves([move]),
    template: { ...PRESETS[0], tileCounts },
  };
  const [, known] = gameReplayTimeline(game).frames;
  assert.equal(known.rack, "ANT?");
  assert.deepEqual(known.playedSlots, [0, 3]);
  assert.equal(known.opponentPlayedTiles, "A?");
  assert.deepEqual(known.bag, { count: 0, estimated: true, invalid: false });

  const [, midgame] = gameReplayTimeline({ ...game, template: PRESETS[0] }).frames;
  assert.equal(midgame.rack, undefined);
  assert.equal(midgame.opponentPlayedTiles, "A?");
  assert.equal(midgame.bag?.count, 90);

  const cases = [
    { ...game, template: PRESETS[0] },
    { ...game, trackedMoves: [{ ...move, review: { ...review, observerRack: undefined } }] },
    { ...game, trackedMoves: [{ ...move, review: { ...review, observerRack: "AAT" } }] },
    { ...game, trackedMoves: [{ ...move, review: { ...review, observerRack: "AX" } }] },
  ];
  for (const invalid of cases) {
    const [, frame] = gameReplayTimeline(invalid).frames;
    assert.equal(frame.rack, undefined);
    assert.equal(frame.playedSlots, undefined);
  }
});

test("replay infers a refill from the next matching rack, preserving duplicates and blanks", () => {
  const board = emptyBoard(15);
  const tiles = [{ index: 111, letter: "C" }, { index: 112, letter: "A" }, { index: 113, letter: "T" }];
  const after = board.slice();
  for (const { index, letter } of tiles) after[index] = letter;
  const played: TrackedMove = {
    player: "you", word: "CAT", score: 10, at: "",
    review: { board, tiles, rack: "CATEEIN", dictionaryId: "test" },
  };
  const next: TrackedMove = {
    player: "opponent", word: "CATS", score: 6, at: "",
    review: { board: after, tiles: [{ index: 114, letter: "S" }], observerRack: "INE?OEE", dictionaryId: "test" },
  };
  const game = gameWithMoves([played, next]);
  const [opening, own, opponent] = gameReplayTimeline(game).frames;
  assert.equal(opening.draw, undefined);
  assert.deepEqual(own.draw, { tiles: "?EO", count: 3 });
  assert.deepEqual(opponent.draw, { tiles: "", count: 1 });

  for (const review of [
    { ...next.review!, observerRack: undefined },
    { ...next.review!, observerRack: "IAE?OUV" },
    { ...next.review!, observerRack: "INE?ZEE", board: after.map((tile, i) => i === 0 ? "Z" : tile) },
    { ...next.review!, observerRack: "INEZZEE" },
  ]) {
    const [, frame] = gameReplayTimeline({ ...game, trackedMoves: [played, { ...next, review }] }).frames;
    assert.deepEqual(frame.draw, { tiles: "", count: 3 });
  }

  const refillInProgress = { ...game, trackedMoves: [played], board: after, rack: "EEIO.N" };
  assert.deepEqual(gameReplayTimeline(refillInProgress).frames[1].draw, { tiles: "O", count: 3 });
  const archived = archiveForReview({ ...refillInProgress, rack: next.review!.observerRack! });
  assert.deepEqual(gameReplayTimeline({ ...archived, rack: "O" }).frames[1].draw, { tiles: "?EO", count: 3 });
});

test("replay recovers a draw across an opponent turn without a saved rack", () => {
  const board = emptyBoard(15);
  const afterCat = board.slice();
  afterCat.splice(111, 3, "C", "A", "T");
  const afterCats = afterCat.slice();
  afterCats[114] = "S";
  const moves: TrackedMove[] = [
    { player: "you", word: "CAT", score: 10, at: "1", review: {
      board, rack: "CATEEIN", dictionaryId: "test",
      tiles: [{ index: 111, letter: "C" }, { index: 112, letter: "A" }, { index: 113, letter: "T" }],
    } },
    { player: "opponent", word: "CATS", score: 6, at: "2", review: {
      board: afterCat, dictionaryId: "test", tiles: [{ index: 114, letter: "S" }],
    } },
    { player: "you", word: "SCAT", score: 6, at: "3", review: {
      board: afterCats, rack: "INE?OEE", dictionaryId: "test", tiles: [{ index: 110, letter: "s" }],
    } },
  ];
  const game = gameWithMoves(moves);
  const { frames } = gameReplayTimeline(archiveGame(game));
  assert.deepEqual(frames[1].draw, { tiles: "?EO", count: 3 });
  assert.equal(frames[2].observerRack, "INE?OEE");
  assert.deepEqual(archiveForReview(game).archivedState?.replayRecovery?.[0]?.draw, frames[1].draw);

  const correction = { label: "Confirmed board correction", at: "2.5", board: afterCats, rack: "INE?OEE" };
  assert.deepEqual(gameReplayTimeline(archiveForReview({ ...game, past: [correction] })).frames[1].draw,
    { tiles: "", count: 3 });

  moves[2].review!.rack = "INA?OUV";
  assert.deepEqual(gameReplayTimeline(archiveGame(game)).frames[1].draw, { tiles: "", count: 3 });
  moves[1].review!.observerRack = "INE?OEE";
  assert.deepEqual(gameReplayTimeline(archiveGame(game)).frames[1].draw, { tiles: "?EO", count: 3 });
});

test("a confirmed opponent rack-out recovers a final draw from the board", () => {
  const board = emptyBoard(15);
  board[112] = "O";
  const afterZoo = board.slice();
  afterZoo[111] = "Z";
  afterZoo[113] = "O";
  const theirs = "PLEATED";
  const opponentTiles = [...theirs].map((letter, offset) => ({ index: 97 + offset, letter }));
  const final = afterZoo.slice();
  for (const { index, letter } of opponentTiles) final[index] = letter;
  const rack = "ZONAAEE";
  const game = {
    ...gameWithMoves([
      { player: "you", word: "ZOO", score: 12, at: "1", review: {
        board, rack, dictionaryId: "test", tiles: [{ index: 111, letter: "Z" }, { index: 113, letter: "O" }],
      } },
      { player: "opponent", word: theirs, score: 75, at: "2", review: {
        board: afterZoo, dictionaryId: "test", tiles: opponentTiles,
      } },
    ]),
    board: final,
    rack: "AAEEN",
    scoring: { ...emptyScoring(), end: { out: "opponent" as const, rackPoints: 5 } },
    template: {
      ...PRESETS[0],
      tileCounts: Object.fromEntries(TILE_SYMBOLS.map((tile) =>
        [tile, [...rack, ...theirs, "O", "O"].filter((letter) => letter === tile).length])),
    },
  };
  const [, own, opponent] = gameReplayTimeline(archiveGame(game)).frames;
  assert.deepEqual(own.draw, { tiles: "O", count: 1 });
  assert.equal(own.afterRack, "AAEENO");
  assert.equal(opponent.observerRack, "AAEENO");
});

test("replay shows a short solo refill and skips the shelf when the bag is empty", () => {
  const board = emptyBoard(15);
  const move: TrackedMove = {
    player: "you", word: "AT", score: 4, at: "",
    review: {
      board, rack: "ATE", dictionaryId: "test",
      tiles: [{ index: 112, letter: "A" }, { index: 113, letter: "T" }],
    },
  };
  const after = board.slice();
  after[112] = "A";
  after[113] = "T";
  for (const tiles of ["AET", "AETS"]) {
    const game: Game = {
      ...gameWithMoves([move]),
      solo: true,
      board: after,
      rack: "E" + (tiles.includes("S") ? "S" : ""),
      template: {
        ...PRESETS[0],
        tileCounts: Object.fromEntries(TILE_SYMBOLS.map((tile) => [tile, Number(tiles.includes(tile))])),
      },
    };
    assert.deepEqual(gameReplayTimeline(game).frames[1].draw, tiles.includes("S") ? { tiles: "S", count: 1 } : undefined);
  }
});

test("replay omits the draw when the two-player bag shows zero and the next rack is missing", () => {
  const board = emptyBoard(15);
  const tiles = [{ index: 112, letter: "A" }, { index: 113, letter: "T" }];
  const after = board.slice();
  for (const { index, letter } of tiles) after[index] = letter;
  const game: Game = {
    ...gameWithMoves([
      { player: "you", word: "AT", score: 4, at: "", review: { board, tiles, rack: "ATE", dictionaryId: "test" } },
      { player: "opponent", word: "ATS", score: 3, at: "", review: {
        board: after, tiles: [{ index: 114, letter: "S" }], dictionaryId: "test",
      } },
    ]),
    template: {
      ...PRESETS[0],
      tileCounts: Object.fromEntries(TILE_SYMBOLS.map((tile) => [tile, Number("AENTS".includes(tile))])),
    },
  };
  const [, frame] = gameReplayTimeline(game).frames;
  assert.equal(frame.unseen?.total, 2);
  assert.deepEqual(frame.bag, { count: 0, estimated: true, invalid: false });
  assert.equal(frame.draw, undefined);
});

test("a short final refill uses the recovered observer rack in old and new archives", () => {
  const opening = emptyBoard(15);
  opening[112] = "O";
  const played = opening.slice();
  played[111] = "Z";
  played[113] = "O";
  const opponentPlayed = played.slice();
  opponentPlayed[97] = "D";
  const ownRack = "ZONAAEE";
  const nextRack = "AE.AENO";
  const physical = [...opening, ...ownRack, ..."DALEPST", "O"];
  const moves: TrackedMove[] = [
    {
      player: "you", word: "ZOO", score: 12, at: "1",
      review: { board: opening, rack: ownRack, dictionaryId: "test",
        tiles: [{ index: 111, letter: "Z" }, { index: 113, letter: "O" }] },
    },
    {
      player: "opponent", word: "DO", score: 3, at: "2",
      review: { board: played, dictionaryId: "test", tiles: [{ index: 97, letter: "D" }] },
    },
    {
      player: "you", word: "DON", score: 4, at: "3",
      review: { board: opponentPlayed, rack: nextRack, dictionaryId: "test",
        tiles: [{ index: 127, letter: "N" }] },
    },
  ];
  const game = {
    ...gameWithMoves(moves),
    board: opponentPlayed.map((tile, index) => index === 127 ? "N" : tile),
    rack: "AAEEO",
    template: {
      ...PRESETS[0],
      tileCounts: Object.fromEntries(TILE_SYMBOLS.map((tile) => [
        tile, physical.filter((symbol) => symbol === tile).length,
      ])),
    },
  };
  const archived = archiveForReview(game);
  const serialized = gameSchema.parse(JSON.parse(JSON.stringify(archived)));
  for (const candidate of [game, archiveGame(game), serialized]) {
    const [, own, opponent] = gameReplayTimeline(candidate).frames;
    assert.equal(own.rack, ownRack);
    assert.equal(own.bag?.count, 1);
    assert.deepEqual(own.draw, { tiles: "O", count: 1 });
    assert.equal(own.afterRack, "AAEENO");
    assert.equal(opponent.rack, "ADELPST");
    assert.equal(opponent.position?.observerRack, undefined);
  }
  assert.deepEqual(serialized.archivedState?.trackedMoves, moves);
  const recovery = serialized.archivedState?.replayRecovery;
  assert.deepEqual(recovery?.[0]?.draw, { tiles: "O", count: 1 });
  assert.equal(recovery?.[0]?.afterRack, "AAEENO");
  assert.equal(recovery?.[1]?.observerRack, nextRack);
  const active = moveToActiveGames(serialized);
  assert.equal(undo(undo(active)).rack, nextRack);
  assert.deepEqual(JSON.parse(JSON.stringify(archiveForReview(active))), serialized);
  assert.equal(compactArchivedHistory(archived), archived);

  const savedOnly = structuredClone(serialized);
  delete savedOnly.archivedState!.trackedMoves![2].review!.rack;
  savedOnly.archivedState!.replayRecovery![1] = null;
  assert.deepEqual(gameReplayTimeline(savedOnly).frames[1].draw, { tiles: "O", count: 1 });
  savedOnly.archivedState!.scoring = { ...emptyScoring(), end: { manual: true } };
  const resumed = gameSchema.parse(JSON.parse(JSON.stringify(resumeFinishedGame(savedOnly))));
  assert.equal(resumed.archived, false);
  assert.equal(resumed.archivedState, undefined);
  assert.equal(resumed.scoring?.end, undefined);
  assert.deepEqual(gameReplayTimeline(resumed).frames[1].draw, { tiles: "O", count: 1 });
  const rearchived = archiveForReview(resumed);
  assert.equal(rearchived.replayRecovery, undefined);
  assert.deepEqual(rearchived.archivedState?.replayRecovery?.[0]?.draw, { tiles: "O", count: 1 });
  savedOnly.archivedState!.replayRecovery![0]!.move = "stale";
  assert.deepEqual(gameReplayTimeline(savedOnly).frames[1].draw, { tiles: "", count: 1 });

  const mismatch = structuredClone(game);
  mismatch.trackedMoves![2].review!.board[0] = "T";
  assert.deepEqual(gameReplayTimeline(archiveGame(mismatch)).frames[1].draw, { tiles: "", count: 1 });
  const corrected = archiveForReview({
    ...game,
    past: [{ board: played, rack: nextRack, label: "Confirmed board correction", at: "1.5" }],
  });
  assert.deepEqual(gameReplayTimeline(corrected).frames[1].draw, { tiles: "", count: 1 });
});

test("archive recovery retains a uniquely scored placement alongside score-only history", () => {
  const opening = emptyBoard(15);
  const afterCat = opening.slice();
  afterCat.splice(111, 3, "C", "A", "T");
  const afterCats = afterCat.slice();
  afterCats[114] = "S";
  const scored = scorePlacement(afterCat, afterCats, PRESETS[0])!;
  const first: TrackedMove = {
    player: "you", word: "CAT", score: 10, at: "1",
    review: { board: opening, rack: "CATEIRS", dictionaryId: "test",
      tiles: [{ index: 111, letter: "C" }, { index: 112, letter: "A" }, { index: 113, letter: "T" }] },
  };
  const missing: TrackedMove = { player: "opponent", word: "CATS", score: scored.score, at: "2" };
  const third: TrackedMove = {
    player: "you", word: "AT", score: 2, at: "3",
    review: { board: afterCats, rack: "EIRNOPT", dictionaryId: "test", tiles: [{ index: 127, letter: "T" }] },
  };
  const game = gameWithMoves([first, missing, third]);
  const archived = archiveForReview(game);
  const recovered = archived.archivedState?.replayRecovery?.[1]?.position;
  assert.deepEqual(recovered?.board, afterCat);
  assert.deepEqual(recovered?.tiles, [{ index: 114, letter: "S" }]);
  assert.equal(recovered?.direction, "across");
  assert.equal(archived.archivedState?.trackedMoves?.[1].review, undefined);
  recovered!.dictionaryId = "recovered-list";
  const listed = { id: "recovered-list", name: "Recovered list", builtin: false, count: 1, description: "Test list" };
  assert.deepEqual(createGameExport(archived, [listed]).wordLists, [
    { id: listed.id, name: listed.name, builtin: listed.builtin },
  ]);
  recovered!.dictionaryId = game.dictionaryId;
  for (const candidate of [archiveGame(game), gameSchema.parse(archived)]) {
    const frame = gameReplayTimeline(candidate).frames[2];
    assert.deepEqual(frame.position, recovered);
    assert.equal(frame.scores.opponent, scored.score);
  }

  const correction: Game = { ...game, past: [
    { board: afterCat, rack: "", label: "Confirmed board correction", at: "1.5" },
  ] };
  const compacted = gameSchema.parse(archiveForReview(correction));
  assert.deepEqual(compacted.archivedState?.past, []);
  assert.equal(compacted.archivedState?.replayRecovery?.[0]?.correctionAfter, true);
  assert.equal(gameReplayTimeline(compacted).frames[2].position, undefined);
  assert.deepEqual(gameReplayTimeline(compacted).frames[3].board, afterCats);

  const changedLayout = structuredClone(third);
  changedLayout.review!.premiums = [...PRESETS[0].premiums];
  changedLayout.review!.premiums[114] = "TW";
  const blankCorrection = structuredClone(third);
  blankCorrection.review!.board[111] = "c";
  for (const invalid of [
    [first, { ...missing, score: missing.score + 1 }, third],
    [first, missing, { ...missing, at: "2.5" }, third],
    [first, missing, changedLayout],
    [first, missing, blankCorrection],
  ]) {
    const frames = gameReplayTimeline(archiveForReview(gameWithMoves(invalid))).frames;
    assert.equal(frames[2].position, undefined);
  }

  const stale = structuredClone(archived);
  stale.archivedState!.trackedMoves![1].score += 1;
  assert.equal(gameReplayTimeline(stale).frames[2].position, undefined);
  const malformed = structuredClone(archived);
  malformed.archivedState!.replayRecovery![1]!.position!.tiles.push({ index: 114, letter: "S" });
  assert.equal(gameSchema.safeParse(malformed).success, false);
});

test("replay exposes a board-based tile pool and flags overdrawn placements without a saved rack", () => {
  const board = emptyBoard(15);
  board[112] = "A";
  const move: TrackedMove = {
    player: "opponent", word: "AAT", score: 3, at: "",
    review: {
      board, dictionaryId: "test",
      tiles: [{ index: 111, letter: "A" }, { index: 113, letter: "T" }],
    },
  };
  const game = {
    ...gameWithMoves([move]),
    template: { ...PRESETS[0], tileCounts: { ...getTileCounts(PRESETS[0]), A: 1 } },
  };
  const [before, after] = gameReplayTimeline(game).frames;
  assert.ok(before.unseenRackUnknown);
  assert.ok(after.unseenRackUnknown);
  assert.equal(before.bag?.count, after.bag?.count);
  assert.equal(before.bag?.invalid, false);
  assert.equal(after.bag?.invalid, true);
  assert.deepEqual(after.unseen?.excess.map(({ symbol, excess }) => [symbol, excess]), [["A", 1]]);
});

test("replay recovers an exact endgame rack across contiguous older opponent turns", () => {
  const opening = emptyBoard(15);
  opening[112] = "E";
  const afterFirst = opening.slice();
  afterFirst[111] = "T";
  afterFirst[113] = "A";
  const final = afterFirst.slice();
  final[114] = "M";

  const moves: TrackedMove[] = [
    {
      player: "opponent", word: "TEA", score: 3, at: "",
      review: {
        board: opening, dictionaryId: "test",
        tiles: [{ index: 111, letter: "T" }, { index: 113, letter: "A" }],
      },
    },
    {
      player: "opponent", word: "TEAM", score: 6, at: "",
      review: {
        board: afterFirst, dictionaryId: "test",
        tiles: [{ index: 114, letter: "M" }],
      },
    },
  ];
  const game = {
    ...gameWithMoves(moves),
    board: final,
    rack: "SN",
    template: {
      ...PRESETS[0],
      tileCounts: Object.fromEntries(TILE_SYMBOLS.map((symbol) => [
        symbol, Number("AEMNSTZ".includes(symbol)),
      ])),
    },
  };
  const archived = archiveForReview(game);
  const [start, first, second] = gameReplayTimeline({ ...archived, rack: "ZZ" }).frames;
  assert.equal(start.rack, "SN");
  assert.equal(first.rack, "AMTZ");
  assert.equal(second.rack, "MZ");
  assert.equal(first.bag?.count, 0);
  assert.deepEqual(first.playedSlots, [2, 0]);

  const mismatched = final.slice();
  mismatched[0] = "Z";
  const [, unknown] = gameReplayTimeline({ ...game, board: mismatched }).frames;
  assert.equal(unknown.rack, undefined);
  assert.equal(unknown.opponentPlayedTiles, "TA");
});

test("score-only moves keep their points and do not invent a board or rack", () => {
  const game = gameWithMoves([
    { player: "opponent", word: "CAT", score: 10, at: "" },
  ]);
  const [opening, scoreOnly] = gameReplayTimeline(game).frames;
  assert.equal(opening.board, undefined);
  assert.equal(scoreOnly.board, undefined);
  assert.equal(scoreOnly.rack, undefined);
  assert.equal(scoreOnly.bag, undefined);
  assert.equal(scoreOnly.unseen, undefined);
  assert.equal(scoreOnly.opponentPlayedTiles, undefined);
  assert.deepEqual(scoreOnly.scores, { you: 0, opponent: 10 });
  assert.equal(hasRecordedMoves(gameWithMoves([])), false);
});

test("archiving keeps legacy moves, the original rack, blanks, and historical premiums", () => {
  const before = emptyBoard(15);
  before[110] = "S";
  const board = [...before];
  board.splice(111, 3, "C", "A", "t");
  const premiums = [...PRESETS[0].premiums];
  premiums[111] = "DL";
  const played = scorePlacement(before, board, { ...PRESETS[0], premiums })!;
  const scoring = {
    ...emptyScoring(),
    you: { points: played.score, moves: 1, best: played.score, bingos: 0 },
  };
  const game: Game = {
    ...gameWithMoves([]),
    board,
    rack: "EE",
    trackedMoves: undefined,
    scoring,
    past: [
      {
        board: before,
        rack: "CA?ERS",
        excludedRackSlots: [5],
        requiredRackSlots: [0],
        premiums,
        player: "you",
        label: played.word,
        score: played.score,
        at: "1",
      },
      { board, rack: "ERS", scoring, label: "Edited rack", at: "2" },
    ],
    future: [{ board, rack: "QQ", label: "Edited rack", at: "3" }],
  };
  const archived = archiveForReview(game);
  const frozen = restoreArchivedGame(archived);
  assert.deepEqual(
    [archived.past, archived.future, frozen.past, frozen.future],
    [[], [], [], []],
  );
  assert.deepEqual(archived.board, board);
  assert.equal(archived.rack, "EE");
  assert.deepEqual(frozen.scoring, scoring);
  const [turn] = reviewTurns(frozen);
  assert.equal(turn.move.bingo, false);
  assert.equal(turn.position?.rack, "CA?ERS");
  assert.deepEqual(turn.position?.excludedRackSlots, [5]);
  assert.deepEqual(turn.position?.requiredRackSlots, [0]);
  assert.deepEqual(turn.position?.board, before);
  assert.deepEqual(turn.position?.premiums, premiums);
  assert.equal(turn.position?.tiles.at(-1)?.letter, "t");
  assert.equal(gameReplayTimeline(archived).frames[0].rack, "CA?ERS");
  assert.equal(summarizeGame(archived).fullMoveHistory, false);
  assert.equal(compactArchivedHistory(archived), archived);
  assert.equal(compactArchivedHistory(game), game);
  assert.equal(game.past.length, 2);
  const active = moveToActiveGames(archived);
  const undone = undo(active);
  assert.deepEqual(undone.template.premiums, premiums);
  assert.equal(undone.rack, "CA?ERS");
  assert.deepEqual(redo(undone).template.premiums, game.template.premiums);
  assert.deepEqual(JSON.parse(JSON.stringify(archiveForReview(active))), JSON.parse(JSON.stringify(archived)));
});

test("an edited archive keeps both move logs and their separate rack contexts", () => {
  const board = emptyBoard(15);
  const move: TrackedMove = {
    player: "you",
    word: "AT",
    score: 4,
    at: "1",
    bingo: false,
    review: {
      board,
      rack: "ATX",
      dictionaryId: "previous",
      tiles: [
        { index: 112, letter: "A" },
        { index: 113, letter: "T" },
      ],
    },
  };
  const played = [...board];
  played.splice(112, 2, "A", "T");
  const original = archiveGame({
    ...gameWithMoves([move]),
    board: played,
    past: [
      {
        board,
        rack: "ATX",
        excludedRackSlots: [2],
        label: "AT",
        player: "you",
        score: 4,
        at: "1",
      },
    ],
  });
  const edited: Game = {
    ...original,
    trackedMoves: [
      ...trackedMoveHistory(original),
      {
        player: "opponent",
        word: "TO",
        score: 3,
        at: "2",
        review: {
          board: played,
          observerRack: "XYZABCD",
          dictionaryId: "test",
          tiles: [{ index: 128, letter: "O" }],
        },
      },
    ],
    rack: "XYZABCD",
  };
  const result = compactArchivedHistory(edited);
  const frozen = restoreArchivedGame(result);
  assert.deepEqual(result.trackedMoves?.[0].review?.excludedRackSlots, [2]);
  assert.deepEqual(frozen.trackedMoves?.[0].review?.excludedRackSlots, [2]);
  assert.equal(frozen.trackedMoves?.[0].review?.dictionaryId, "previous");
  assert.equal(result.trackedMoves?.[1].review?.observerRack, "XYZABCD");
  assert.equal(result.trackedMoves?.[1].review?.rack, undefined);
  assert.equal(gameReplayTimeline(result).frames.length, 2);
  assert.equal(frozen.trackedMoves?.length, 1);
});

test("old snapshot imports and score-only turns retain their meaning after archiving", () => {
  const game = {
    ...gameWithMoves([{ player: "opponent", word: "CAT", score: 10, at: "1" }]),
    past: [
      {
        board: emptyBoard(15),
        rack: "",
        label: "Imported screenshot",
        at: "2",
      },
    ],
  };
  const archived = archiveForReview(game);
  assert.equal(tracksScores(archived), false);
  assert.equal(restoreArchivedGame(archived).scoring?.imported, true);
  const [, frame] = gameReplayTimeline(archived).frames;
  assert.equal(frame.position, undefined);
  assert.equal(frame.rack, undefined);
  assert.equal(frame.scores.opponent, 10);
});

test("legacy hover scores keep their attribution on the original archived board", () => {
  const game = gameWithMoves([]);
  const initial = game.board;
  const board = [...initial];
  board.splice(111, 3, "C", "A", "T");
  const legacy: Game = {
    ...game,
    board,
    past: [{ board: initial, rack: "", label: "CAT", score: 10, at: "1" }],
  };
  const original = boardWordsAt(legacy, 112);
  assert.equal(original[0].fromPlay, true);
  const archived = gameSchema.parse(archiveForReview(legacy));
  assert.deepEqual(boardWordsAt(archived, 112), original);
  assert.equal(archived.trackedMoves?.length, 0);
  assert.deepEqual(archived.past, []);
  const edited = { ...archived, board: [...board] };
  edited.board[114] = "S";
  assert.equal(boardWordsAt(edited, 112)[0].fromPlay, false);
  assert.deepEqual(boardWordsAt(restoreArchivedGame(edited), 112), original);
});

test("pruning edits does not credit a removed and replaced word to an old move", () => {
  const game = gameWithMoves([]);
  const initial = game.board;
  const board = [...initial];
  board.splice(111, 3, "C", "A", "T");
  const scoring = {
    ...emptyScoring(),
    you: { points: 10, moves: 1, best: 10, bingos: 0 },
  };
  const replaced: Game = {
    ...game,
    board,
    scoring,
    trackedMoves: [
      {
        player: "you",
        word: "CAT",
        score: 10,
        at: "1",
        bingo: false,
        review: {
          board: initial,
          rack: "CAT",
          dictionaryId: "test",
          tiles: [
            { index: 111, letter: "C" },
            { index: 112, letter: "A" },
            { index: 113, letter: "T" },
          ],
        },
      },
    ],
    past: [
      { board, rack: "", scoring, label: "Erased board letters", at: "2" },
      {
        board: initial,
        rack: "",
        scoring,
        label: "Entered board letters",
        at: "3",
      },
    ],
  };
  const original = boardWordsAt(replaced, 112);
  assert.equal(original[0].fromPlay, false);
  const archived = gameSchema.parse(archiveForReview(replaced));
  assert.deepEqual(boardWordsAt(archived, 112), original);
  assert.equal(gameReplayTimeline(archived).frames[1].position?.rack, "CAT");
});

test("a replay trial starts with the historical layout, physical rack and scores", () => {
  const board = emptyBoard(15);
  board[112] = "A";
  const source = archiveGame(gameWithMoves([]));
  const move: TrackedMove = { player: "opponent", word: "CAT", score: 5, at: "" };
  const frame = {
    board,
    template: { ...source.template, bingo: 40 },
    move,
    position: {
      board, dictionaryId: "historical", tiles: [{ index: 111, letter: "c" }, { index: 113, letter: "T" }],
    },
    opponentPlayedTiles: "?T",
    scores: { you: 21, opponent: 15 },
    stats: emptyScoring(),
  };
  const { game: trial } = replayGamePosition(source, frame, { you: 21, opponent: 10 }, 3);
  assert.equal(trial.rack, "?T");
  assert.equal(trial.scoring?.you.points, 10);
  assert.equal(trial.scoring?.opponent.points, 21);
  assert.equal(trial.dictionaryId, "historical");
  assert.equal(trial.template.bingo, 40);
  assert.deepEqual(trial.board, board);
  assert.deepEqual(trial.past, []);
  assert.deepEqual(trial.future, []);
  assert.equal(trial.archivedState, undefined);
  assert.equal(source.archived, true);
  assert.equal(source.rack, "ZYXWVUT");

  const { game: own } = replayGamePosition(source, {
    ...frame, move: { ...move, player: "you" }, rack: "ZC.AT", playedSlots: [1, 3, 4],
    position: { ...frame.position, requiredRackSlots: [3], excludedRackSlots: [0] },
  }, { you: 21, opponent: 10 }, 3);
  assert.equal(own.rack, "ZACT");
  assert.deepEqual(own.requiredRackSlots, [1]);
  assert.deepEqual(own.excludedRackSlots, [0]);
});

test("replay preserves the used copies of duplicate letters and blanks after sorting", () => {
  const board = emptyBoard(15);
  const move: TrackedMove = {
    player: "you", word: "AT", score: 2, at: "",
    review: {
      board, rack: "AA??RST", dictionaryId: "test",
      tiles: [{ index: 111, letter: "A" }, { index: 112, letter: "t" }],
    },
  };
  const source = gameWithMoves([move]);
  const frame = gameReplayTimeline(source).frames[1];
  const { game, rackLayout } = replayGamePosition(source, frame, { you: 0, opponent: 0 }, 1);
  assert.equal(game.rack, "?ARST?A");
  assert.deepEqual(frame.playedSlots, [0, 2]);
  assert.deepEqual(rackLayout.playedSlots, [5, 6]);
  assert.deepEqual(rackLayout.unknownSlots, []);
});

test("replay reserves unknown leave slots without supplying blanks to the solver", () => {
  const board = emptyBoard(15);
  const move: TrackedMove = {
    player: "you", word: "CAT", score: 10, at: "",
    review: {
      board, rack: "STCA", dictionaryId: "test", requiredRackSlots: [0],
      tiles: [{ index: 111, letter: "C" }, { index: 112, letter: "A" }, { index: 113, letter: "T" }],
    },
  };
  const source = gameWithMoves([move]);
  const frame = gameReplayTimeline(source).frames[1];
  const scores = { you: 0, opponent: 0 };
  const { game, rackLayout } = replayGamePosition(source, frame, scores, 1);
  assert.equal(game.rack, "SACT");
  assert.deepEqual(splitRack(game), { available: "SACT", held: "" });
  assert.deepEqual(game.requiredRackSlots, [0]);
  assert.deepEqual(rackLayout.unknownSlots, [4, 5, 6]);
  assert.deepEqual(rackLayout.playedSlots, [1, 2, 3]);
  assert.equal(rackLayout.incomplete, true);

  const zero = replayGamePosition(source, { ...frame, bag: { count: 0, estimated: true, invalid: false } }, scores, 1);
  assert.equal(zero.game.rack, "SACT");
  assert.deepEqual(zero.rackLayout.unknownSlots, []);
  assert.deepEqual(zero.rackLayout.playedSlots, [1, 2, 3]);

  const mismatched = replayGamePosition(source, { ...frame, rack: "ZST" }, scores, 1);
  assert.equal(mismatched.game.rack, "ACT");
  assert.deepEqual(mismatched.rackLayout.playedSlots, [0, 1, 2]);
  assert.deepEqual(mismatched.rackLayout.unknownSlots, [3, 4, 5, 6]);
});
