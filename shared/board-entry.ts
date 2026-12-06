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

type EditKind = keyof typeof BOARD_EDIT_LABELS;

export function projectOpponentEntry(
  base: Board,
  template: BoardTemplate,
  anchor: number,
  input: readonly string[],
  direction: Move["direction"],
  skipPlayedTiles: boolean,
) {
  const { size, rackSize } = template;
  const step = direction === "across" ? 1 : size;
  const end = direction === "across"
    ? anchor - anchor % size + size
    : base.length;
  const board = base.slice();
  const tiles: Placement[] = [];
  let index = anchor;
  let skippedEmpty = false;
  let issue: string | undefined;
  for (const letter of input) {
    if (index >= end) {
      issue ??= "Board edge";
      break;
    }
    if (letter === ".") {
      skippedEmpty ||= !base[index];
    } else if (base[index]) {
      if (base[index].toUpperCase() !== letter.toUpperCase())
        issue ??= "Letter conflicts with a played tile";
    } else {
      if (skippedEmpty) issue ??= "Gap between tiles";
      board[index] = letter;
      tiles.push({ index, letter });
    }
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
  const placement = issue ? null : scorePlacement(base, board, template, direction);
  const mainWord = tiles.length
    ? boardWordsThrough(board, size, tiles[0].index).find((word) => word.direction === direction)
    : undefined;
  const extension = mainWord?.cells.some((cell) => base[cell]) ? mainWord : undefined;
  const lastEntered = tiles.at(-1)?.index ?? anchor;
  return {
    direction, board, tiles, crossings, mainWord, extension, issue, placement,
    hasPlayedSuffix: mainWord?.cells.some((cell) => cell > lastEntered && base[cell]) ?? false,
    canExtend: index < end && tiles.length < rackSize,
  };
}

export function inferBoardEntryDirection(
  board: readonly string[],
  index: number,
  { size, start }: Pick<BoardTemplate, "size" | "start">,
  rackTiles: number,
): "across" | "down" {
  const column = index % size;
  if (column === size - 1) return "down";
  if (rackTiles === 0) return "across";
  const row = Math.floor(index / size);
  const opening = !board.some(Boolean);

  function canPlay(across: boolean) {
    const coordinate = across ? column : row;
    const stride = across ? 1 : size;
    const crossStride = across ? size : 1;
    const crossCoordinate = across ? row : column;
    let length = 0;
    let remaining = rackTiles;
    let connected = false;

    // A contiguous played prefix is part of the word. New tiles can only
    // be entered from the selected square onward.
    while (length < coordinate && board[index - (length + 1) * stride]) {
      length++;
      connected = true;
    }

    for (let offset = 0; offset < size - coordinate; offset++) {
      const square = index + offset * stride;
      if (board[square]) {
        connected = true;
      } else {
        if (remaining === 0) break;
        remaining--;
        connected ||= opening
          ? square === start
          : !!(
              (crossCoordinate > 0 && board[square - crossStride]) ||
              (crossCoordinate + 1 < size && board[square + crossStride])
            );
      }
      length++;
      if (length >= 2 && remaining < rackTiles && connected) return true;
    }
    return false;
  }

  return !canPlay(true) && canPlay(false) ? "down" : "across";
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

  apply(game: Game, board: Board, kind: EditKind): Game {
    if (board.every((letter, i) => letter === game.board[i])) return game;
    const editable =
      kind === "erase" ? reopenSearchRecordedOpponentPlay(game, board) : game;
    const continuing =
      this.group?.kind === kind && sameEditPosition(this.group.game, editable);
    const restored = kind === "enter" ? trackReenteredTiles(game, board) : undefined;
    const { scoring, trackedMoves } = restored ?? trackBoardEdit(editable, board);
    const next = {
      ...editable,
      ...(continuing || editable !== game
        ? {}
        : remember(editable, BOARD_EDIT_LABELS[kind])),
      board,
      scoring,
    };
    if (trackedMoves) {
      next.trackedMoves = trackedMoves;
      const last = next.past.at(-1)!;
      if (!last.trackedMoves) {
        next.past = [
          ...next.past.slice(0, -1),
          { ...last, trackedMoves: trackedMoveHistory(editable) },
        ];
      }
    }
    const recorded = recordOpponentRackOut(next);
    this.group = recorded === next ? { kind, game: next } : null;
    return recorded;
  }
}
