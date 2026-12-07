import {
  BOARD_EDIT_LABELS,
  remember,
  trackedMoveHistory,
  type Board,
  type BoardTemplate,
  type Game,
  type Move,
  type Placement,
} from "./model";
import {
  boardWordsThrough,
  recordOpponentRackOut,
  reopenSearchRecordedOpponentPlay,
  scorePlacement,
  trackBoardEdit,
  trackReenteredTiles,
} from "./game-scoring";

type EditKind = Exclude<keyof typeof BOARD_EDIT_LABELS, "correctAndEnter">;

export function projectOpponentEntry(
  base: Board,
  template: BoardTemplate,
  anchor: number,
  input: readonly string[],
  direction: Move["direction"],
  skipPlayedTiles: boolean,
  allowOverwrites = false,
) {
  const { size, rackSize } = template;
  const step = direction === "across" ? 1 : size;
  const end = direction === "across"
    ? anchor - anchor % size + size
    : base.length;
  const board = base.slice();
  const tiles: Placement[] = [];
  const overwrites: Placement[] = [];
  let index = anchor;
  let skippedEmpty = false;
  let skippedTo: number | undefined;
  let issue: string | undefined;
  if (skipPlayedTiles)
    while (index < end && base[index]) index += step;
  for (const letter of input) {
    const skipping = letter === ".";
    if (skipping) {
      const chevron = skippedTo ?? Math.max(tiles.at(-1)?.index ?? anchor, overwrites.at(-1)?.index ?? anchor);
      skippedTo = chevron + step < end ? chevron + step : chevron;
    }
    if (index >= end) {
      issue ??= "Board edge";
      continue;
    }
    if (skipping) {
      skippedEmpty ||= !base[index];
    } else if (base[index]) {
      const differentLetter = base[index].toUpperCase() !== letter.toUpperCase();
      if (allowOverwrites && (differentLetter || (base[index] !== letter && letter === letter.toLowerCase()))) {
        board[index] = letter;
        overwrites.push({ index, letter });
      } else if (differentLetter) {
        issue ??= "Letter conflicts with a played tile";
      }
    } else {
      if (skippedEmpty) issue ??= "Gap between tiles";
      board[index] = letter;
      tiles.push({ index, letter });
    }
    if (!skipping) skippedTo = undefined;
    index += step;
    if (skipPlayedTiles)
      while (index < end && base[index]) index += step;
  }
  if (tiles.length > rackSize) issue ??= `Use at most ${rackSize} tiles`;
  const crossings = tiles.flatMap(({ index }) =>
    boardWordsThrough(board, size, index)
      .filter((word) => word.direction !== direction)
      .map(({ word }) => ({ index, word })),
  );
  const correctedBase = overwrites.length
    ? base.map((tile, i) => tile ? board[i] : "")
    : base;
  const placement = issue || !tiles.length ? null : scorePlacement(correctedBase, board, template, direction);
  const mainWord = tiles.length
    ? boardWordsThrough(board, size, tiles[0].index).find((word) => word.direction === direction)
    : undefined;
  const extension = mainWord?.cells.some((cell) => base[cell]) ? mainWord : undefined;
  const lastEntered = tiles.at(-1)?.index ?? anchor;
  const nextIndex = index < end ? index : null;
  return {
    direction, board, tiles, overwrites, crossings, mainWord, extension, issue, placement, nextIndex, skippedTo,
    hasPlayedSuffix: mainWord?.cells.some((cell) => cell > lastEntered && base[cell]) ?? false,
    canExtend: nextIndex !== null && tiles.length < rackSize,
  };
}

// Local save acknowledgments retain the position and history references.
function sameEditPosition(a: Game, b: Game) {
  return (
    a.id === b.id &&
    a.board === b.board &&
    a.rack === b.rack &&
    a.excludedRackSlots === b.excludedRackSlots &&
    a.requiredRackSlots === b.requiredRackSlots &&
    a.past === b.past &&
    a.future === b.future &&
    a.scoring === b.scoring &&
    a.trackScores === b.trackScores &&
    a.trackedMoves === b.trackedMoves
  );
}

export class BoardEditHistory {
  private group: { kind: EditKind; game: Game } | null = null;

  reset() {
    this.group = null;
  }

  apply(game: Game, board: Board, kind: EditKind, overwrites: readonly Placement[] = []): Game {
    if (board.every((letter, i) => letter === game.board[i])) return game;
    const editable =
      kind === "erase" ? reopenSearchRecordedOpponentPlay(game, board) : game;
    const continuing = !overwrites.length &&
      this.group?.kind === kind && sameEditPosition(this.group.game, editable);
    const combined = overwrites.length > 0 && board.some((tile, i) => tile && !game.board[i]);
    const restored = kind === "enter" && !overwrites.length ? trackReenteredTiles(game, board) : undefined;
    const { scoring, trackedMoves } = restored ?? trackBoardEdit(editable, board, overwrites);
    const next = {
      ...editable,
      ...(continuing || editable !== game
        ? {}
        : remember(editable, BOARD_EDIT_LABELS[combined ? "correctAndEnter" : kind])),
      board,
      scoring,
    };
    if (trackedMoves || combined) {
      if (trackedMoves) next.trackedMoves = trackedMoves;
      const last = next.past.at(-1)!;
      if (!last.trackedMoves) {
        next.past = [
          ...next.past.slice(0, -1),
          { ...last, trackedMoves: trackedMoveHistory(editable) },
        ];
      }
    }
    const recorded = recordOpponentRackOut(next);
    this.group = recorded === next && !overwrites.length ? { kind, game: next } : null;
    return recorded;
  }
}
