import { test } from "node:test";
import assert from "node:assert/strict";
import { BoardEditHistory, projectOpponentEntry } from "../shared/board-entry";
import { emptyBoard, undo, redo, type Game } from "../shared/model";
import { PRESETS } from "../shared/presets";

function fixture(): Game {
  return {
    id: "entry",
    profileId: "p",
    template: PRESETS[0],
    name: "Entry",
    dictionaryId: "test",
    board: emptyBoard(15),
    rack: "DOG",
    past: [],
    future: [],
    revision: 0,
    updatedAt: "",
    archived: false,
  };
}
function write(
  history: BoardEditHistory,
  game: Game,
  index: number,
  letter: string,
) {
  const board = [...game.board];
  board[index] = letter;
  return history.apply(game, board, letter ? "enter" : "erase");
}

test("opponent projections keep later letters and identify each fixed crossing", () => {
  const { board, template } = fixture();
  board.splice(112, 4, ..."TEAM");
  const across = projectOpponentEntry(board, template, 96, [..."CXQ"], "across", true);
  assert.deepEqual(across.crossings, [{ index: 97, word: "XT" }, { index: 98, word: "QE" }]);
  const down = projectOpponentEntry(board, template, 96, [..."CXQ"], "down", true);
  assert.deepEqual(down.crossings, [{ index: 111, word: "XTEAM" }]);
  assert.equal(down.board[126], "Q");
  assert.equal(board[126], "");
});

test("opponent projections skip played tiles without changing them and respect board edges", () => {
  const { board, template } = fixture();
  board[112] = "A";
  const automatic = projectOpponentEntry(board, template, 111, ["c", "T"], "across", true);
  const manual = projectOpponentEntry(board, template, 111, ["c", ".", "T"], "across", false);
  assert.deepEqual(automatic.board, manual.board);
  assert.deepEqual(automatic.tiles, [{ index: 111, letter: "c" }, { index: 113, letter: "T" }]);
  assert.equal(automatic.placement?.word, "CAT");
  assert.equal(automatic.extension?.word, "CAT");
  assert.deepEqual(automatic.extension?.cells, [111, 112, 113]);
  assert.equal(automatic.hasPlayedSuffix, false);
  const before = projectOpponentEntry(board, template, 111, ["C"], "across", true);
  assert.equal(before.mainWord?.word, "CA");
  assert.equal(before.hasPlayedSuffix, true);
  const after = projectOpponentEntry(board, template, 113, ["T"], "across", true);
  assert.equal(after.mainWord?.word, "AT");
  assert.equal(after.hasPlayedSuffix, false);
  const mismatch = projectOpponentEntry(board, template, 111, [..."CXT"], "across", false);
  assert.equal(mismatch.board[112], "A");
  assert.equal(mismatch.placement, null);
  const edge = projectOpponentEntry(board, template, 119, [..."CAT"], "across", true);
  assert.deepEqual(edge.tiles, [{ index: 119, letter: "C" }]);
  assert.equal(edge.issue, "Board edge");
});

test("Auto projects from an occupied square and scores new tiles against buffered corrections", () => {
  const { board, template } = fixture();
  board.splice(112, 3, ..."CAT");
  const across = projectOpponentEntry(board, template, 112, ["S"], "across", true, true);
  const down = projectOpponentEntry(board, template, 112, ["S"], "down", true, true);
  assert.deepEqual(across.tiles, [{ index: 115, letter: "S" }]);
  assert.deepEqual(down.tiles, [{ index: 127, letter: "S" }]);
  assert.equal(across.nextIndex, 116);
  assert.equal(projectOpponentEntry(board, template, 112, [], "across", true).nextIndex, 115);
  assert.deepEqual(across.overwrites, []);
  assert.equal(across.placement?.word, "CATS");
  const input = [..."RA.S"];
  const corrected = projectOpponentEntry(board, template, 112, input, "across", false, true);
  assert.deepEqual(corrected.overwrites, [{ index: 112, letter: "R" }]);
  assert.deepEqual(corrected.tiles, [{ index: 115, letter: "S" }]);
  assert.equal(corrected.placement?.word, "RATS");
  assert.equal(corrected.placement?.score, 4);
  assert.equal(board[112], "C");
  const protectedPath = projectOpponentEntry(board, template, 112, input, "across", false);
  assert.equal(protectedPath.issue, "Letter conflicts with a played tile");
  assert.equal(protectedPath.board[112], "C");
  board[212] = "A";
  const edge = projectOpponentEntry(board, template, 212, ["S"], "down", true, true);
  assert.equal(edge.issue, "Board edge");
  assert.deepEqual(edge.tiles, []);
  assert.equal(edge.nextIndex, null);
});

test("the Auto skip chevron advances one square while input follows played runs", () => {
  const { board, template } = fixture();
  board[112] = "A";
  board[113] = "T";
  const project = (anchor: number, text: string, skip: boolean) =>
    projectOpponentEntry(board, template, anchor, [...text], "across", skip);
  assert.equal(project(111, ".", true).skippedTo, 112);
  assert.equal(project(111, ".", true).nextIndex, 114);
  assert.equal(project(111, ".", false).skippedTo, 112);
  assert.equal(project(111, "C.", true).skippedTo, 112);
  assert.equal(project(111, "C.", true).nextIndex, 115);
  assert.equal(project(111, "C.", false).skippedTo, 112);
  assert.equal(project(111, "C..", true).skippedTo, 113);
  assert.equal(project(111, "..T", true).skippedTo, undefined);
  assert.equal(project(118, "..", true).skippedTo, 119);
  assert.equal(project(118, "..T", true).skippedTo, 119);
  board[118] = "A";
  board[119] = "T";
  assert.equal(project(118, ".", true).skippedTo, 119);
  assert.equal(project(118, ".", true).nextIndex, null);
});

test("typing and deletion form separate whole-word undo/redo steps across save acknowledgments", () => {
  const history = new BoardEditHistory();
  let game = fixture();
  for (const [offset, letter] of [..."CAT"].entries()) {
    game = write(history, game, 112 + offset, letter);
    game = { ...game, revision: game.revision + 1 };
  }
  assert.equal(game.past.length, 1);
  assert.equal(undo(game).board.filter(Boolean).length, 0);
  assert.deepEqual(redo(undo(game)).board, game.board);
  for (const i of [114, 113, 112]) game = write(history, game, i, "");
  assert.equal(game.past.length, 2);
  assert.equal(undo(game).board.slice(112, 115).join(""), "CAT");
  assert.equal(redo(undo(game)).board.filter(Boolean).length, 0);
  assert.equal(game.rack, "DOG");
});
test("explicit boundary, undo and outside edits cannot merge unrelated history", () => {
  const history = new BoardEditHistory();
  let game = write(history, fixture(), 112, "A");
  history.reset();
  game = write(history, game, 113, "T");
  assert.equal(game.past.length, 2);
  game = write(history, undo(game), 113, "S");
  assert.equal(game.future.length, 0);
  assert.equal(undo(game).board[112], "A");
  assert.equal(undo(game).board[113], "");
  game = write(history, { ...game, rack: "CAT" }, 114, "H");
  assert.equal(game.past.length, 3);
  assert.equal(undo(game).rack, "CAT");
});
