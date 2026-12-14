import { rackTile } from "./alphabet";
import { boardAfter, gameReplayTimeline, recordedMoveKey } from "./game-replay";
import {
  boardlessTurnRack,
  crossplayTurnsRemaining,
  currentScoreStart,
  nextPlayerToMove,
  scoringAfterTurnInsertion,
  tracksScores,
} from "./game-scoring";
import {
  localDate,
  MAX_UNDO_HISTORY,
  trackedMoveHistory,
  undo,
  type BoardlessTurn,
  type Game,
  type HistoryEntry,
  type Player,
  type TrackedMove,
  type TurnPosition,
} from "./model";
import {
  enterRack,
  rackComposition,
  rackLetters,
  rackSlotsForLetters,
  trimRack,
} from "./rack-entry";
import { unseenTiles } from "./tile-pool";

const otherPlayer = (player: Player): Player =>
  player === "you" ? "opponent" : "you";

export function missedTurnPlayer(
  game: Game,
  moves: readonly TrackedMove[],
  index: number,
) {
  if (game.solo) return "you";
  if (index === moves.length) return nextPlayerToMove(game);
  const following = otherPlayer(moves[index].player);
  const preceding = moves[index - 1];
  const expected = preceding ? otherPlayer(preceding.player) : game.firstPlayer;
  if (!expected || following === expected) return following;
}

export function missedTurnPosition(
  game: Game,
  index: number,
  timeline = gameReplayTimeline(game),
) {
  const previous = timeline.frames[index];
  const following = timeline.frames[index + 1];
  const board = following
    ? following.position?.board
    : (game.scoring?.pendingBase ?? game.board);
  const premiums = following?.template.premiums ?? game.template.premiums;
  const afterRack = following
    ? following.move?.player === "you"
      ? following.position?.rack
      : following.observerRack
    : game.rack;
  const preceding = previous?.position;
  const joinsPrevious =
    preceding &&
    board &&
    !previous.correctionAfter &&
    boardAfter(preceding).every((tile, i) => tile === board[i]) &&
    previous.template.premiums.every((premium, i) => premium === premiums[i]);
  // Later racks can explain the draw, but cannot tell us which tiles were returned.
  const beforeRack = joinsPrevious
    ? previous.move?.player === "opponent"
      ? preceding.observerRack
      : previous.move?.action?.kind === "pass"
        ? preceding.rack
        : undefined
    : undefined;
  return { board, premiums, beforeRack, afterRack };
}

type MissedTurn = {
  player: Player;
  action: BoardlessTurn;
  beforeRack?: string;
  drawnTiles?: string;
  currentRackIncludesDraw?: boolean;
};

function rackText(game: Game, value: string, field: string, gaps = true) {
  if (
    value.length > game.template.rackSize ||
    [...value].some(
      (tile) => !(gaps && tile === ".") && !rackTile(tile, game.template.rules),
    )
  )
    throw new Error(`Enter valid tiles for ${field}. Use ? for a blank.`);
  return trimRack(value);
}

function extraTiles(rack: string, kept: string) {
  const unmatched = [...kept];
  return [...rackLetters(rack)]
    .filter((tile) => {
      const index = unmatched.indexOf(tile);
      if (index === -1) return true;
      unmatched.splice(index, 1);
      return false;
    })
    .join("");
}

function historicalTime(
  moves: readonly TrackedMove[],
  past: readonly HistoryEntry[],
  index: number,
  checkpoint: number,
) {
  const upper = Date.parse(moves[index]?.at ?? "");
  const used = new Set([...moves, ...past].map(({ at }) => at));
  if (!Number.isFinite(upper)) {
    let time = Date.now();
    while (used.has(new Date(time).toISOString())) time++;
    return new Date(time).toISOString();
  }
  const lower = Math.max(
    ...[moves[index - 1], past[checkpoint - 1]]
      .map((entry) => Date.parse(entry?.at ?? ""))
      .filter(Number.isFinite),
  );
  const time = new Date(upper - (upper - lower > 1 ? 1 : 0)).toISOString();
  if (!used.has(time)) return time;
  // Retain a distinct time key when adjacent older entries share a millisecond.
  for (let digit = 1; ; digit++) {
    const candidate = `${time.slice(0, -1)}${String(digit).padStart(4, "0")}Z`;
    if (!used.has(candidate)) return candidate;
  }
}

function historyGap(
  game: Game,
  anchor: TrackedMove | undefined,
  target: number,
) {
  if (!anchor) return { cursor: game, checkpoint: game.past.length, later: [] };
  const key = recordedMoveKey(anchor);
  let cursor = game;
  const later: {
    checkpoint: number;
    before: Game;
    moves: TrackedMove[];
    index: number;
  }[] = [];
  while (cursor.past.length) {
    const before = undo(cursor);
    const checkpoint = before.past.length;
    const moves = trackedMoveHistory(before);
    const sameTurn = (move: TrackedMove) =>
      recordedMoveKey(move) === key ||
      (move.at === anchor.at &&
        move.player === anchor.player &&
        move.word === anchor.word);
    const index =
      moves[target] && sameTurn(moves[target])
        ? target
        : moves.length <= target
          ? -1
          : moves.findIndex(sameTurn);
    if (index < 0) return { cursor: before, checkpoint, later };
    later.push({ checkpoint, before, moves, index });
    // Each cursor only needs its latest Undo checkpoint.
    cursor = { ...before, future: [] };
  }
  return { cursor: undefined, checkpoint: 0, later };
}

export function insertMissedTurn(
  game: Game,
  index: number,
  input: MissedTurn,
): Game {
  const moves = trackedMoveHistory(game);
  if (
    game.archived ||
    !Number.isInteger(index) ||
    index < 0 ||
    index > moves.length
  )
    throw new Error(
      "That move position is no longer available in the active game.",
    );
  if (game.solo && input.player !== "you")
    throw new Error("Solo move history only records your plays.");
  const anchor = moves[index];
  if (!anchor) {
    if (game.scoring?.end)
      throw new Error("Choose a gap before the game ended.");
    if (!tracksScores(game))
      throw new Error(
        "Turn on score tracking to add a turn after the latest move.",
      );
    if (game.scoring?.pendingBase)
      throw new Error(
        "Finish the pending board entry first, then choose the gap for the missed turn.",
      );
  }
  const expected = missedTurnPlayer(game, moves, index);
  if (!anchor && expected && expected !== input.player)
    throw new Error(
      `It was ${expected === "you" ? "your" : "the opponent’s"} turn at that position.`,
    );

  const timeline = gameReplayTimeline(game);
  const { board, premiums, afterRack } = missedTurnPosition(
    game,
    index,
    timeline,
  );
  if (!board)
    throw new Error(
      "The board at this position could not be recovered from the saved turns.",
    );
  const { cursor, checkpoint, later } = historyGap(game, anchor, index);
  if (
    anchor &&
    cursor &&
    (trackedMoveHistory(cursor).length !== index ||
      game.past[checkpoint].at !== anchor.at)
  )
    throw new Error(
      "An earlier history edit obscures this turn’s Undo position.",
    );

  const { player, action } = input;
  const own = player === "you";
  const exchanging = own && action.kind === "exchange" && "slots" in action;
  const preRack = exchanging
    ? rackText(game, input.beforeRack ?? "", "the rack before exchange")
    : (afterRack ?? cursor?.rack);
  const fromCurrentRack = !anchor && !input.currentRackIncludesDraw;
  if (
    exchanging &&
    fromCurrentRack &&
    !rackSlotsForLetters({ rack: preRack ?? "" }, rackLetters(game.rack))
  )
    throw new Error(
      "The current rack differs from the rack before exchange. If it already includes the draw, select that option.",
    );
  if (
    preRack !== undefined &&
    unseenTiles({ board, rack: preRack }, game.template).excess.length
  )
    throw new Error(
      "The rack before this turn conflicts with the board’s tile counts.",
    );
  const rackPosition =
    cursor && cursor.rack === preRack && (!exchanging || fromCurrentRack)
      ? cursor
      : undefined;
  const marks = {
    excludedRackSlots: rackPosition?.excludedRackSlots,
    requiredRackSlots: rackPosition?.requiredRackSlots,
  };
  const leave = boardlessTurnRack(
    { rack: preRack ?? "", ...marks },
    game.template.rackSize,
    player,
    action,
  );
  let draw: string | undefined;
  if (exchanging && leave) {
    const observed =
      anchor || input.currentRackIncludesDraw ? afterRack : undefined;
    const known =
      observed === undefined ? "" : extraTiles(observed, leave.rack);
    const entered = rackText(
      game,
      input.drawnTiles ?? "",
      "the replacement tiles",
      false,
    );
    draw = known + extraTiles(entered, known);
    if (
      (observed &&
        rackLetters(observed).length === game.template.rackSize &&
        !rackSlotsForLetters({ rack: observed }, leave.rack)) ||
      known.length > action.slots.length
    )
      throw new Error(
        "The rack after exchange disagrees with the tiles kept or the exchange count.",
      );
    if (
      draw.length > action.slots.length ||
      unseenTiles({ board, rack: (preRack ?? "") + draw }, game.template).excess
        .length
    )
      throw new Error(
        "The replacement tiles disagree with the exchange or the available tiles.",
      );
  }

  const word = action.kind === "pass" ? "PASS" : "EXCHANGE";
  const review: TurnPosition = {
    board,
    dictionaryId: game.dictionaryId,
    premiums,
    tiles: [],
    ...(own ? { rack: preRack, ...marks } : { observerRack: preRack }),
  };
  const at = historicalTime(moves, game.past, index, checkpoint);
  const move: TrackedMove = {
    player,
    word,
    score: 0,
    bingo: false,
    action,
    review,
    at,
  };
  const trackedMoves = [...moves];
  trackedMoves.splice(index, 0, move);
  const past = [...game.past];
  for (const entry of later) {
    const withTurn = [...entry.moves];
    withTurn.splice(entry.index, 0, move);
    const saved = past[entry.checkpoint];
    past[entry.checkpoint] = {
      ...saved,
      scoring: scoringAfterTurnInsertion(
        entry.before,
        entry.moves,
        withTurn,
        entry.index,
      ),
      trackedMoves: saved.trackedMoves ? withTurn : undefined,
    };
  }
  if (cursor) {
    const scoring = cursor.scoring?.pendingBase
      ? { ...cursor.scoring, pendingBase: undefined }
      : cursor.scoring;
    if (anchor) {
      const saved = past[checkpoint];
      const preceding = trackedMoveHistory(cursor);
      const withTurn = [...preceding, move];
      past[checkpoint] = {
        ...saved,
        scoring: scoringAfterTurnInsertion(cursor, preceding, withTurn, index),
        trackedMoves: saved.trackedMoves ? withTurn : undefined,
      };
    }
    const entry: HistoryEntry = {
      board,
      rack: preRack ?? "",
      ...marks,
      scoring,
      label: word,
      score: 0,
      player,
      action,
      review,
      at,
      bingo: false,
    };
    past.splice(checkpoint, 0, entry);
  }

  const recovery = game.replayRecovery?.map((entry, i) =>
    moves[i] && entry?.move === recordedMoveKey(moves[i]) ? entry : null,
  );
  if (recovery || draw) {
    // Refill evidence is keyed by turn and aligned to its zero-based move index.
    const saved = Array.from(
      { length: moves.length },
      (_, i) => recovery?.[i] ?? null,
    );
    saved.splice(
      index,
      0,
      draw && exchanging
        ? {
            move: recordedMoveKey(move),
            draw: { tiles: rackComposition(draw), count: action.slots.length },
          }
        : null,
    );
    game = { ...game, replayRecovery: saved };
  }

  let rack = game.rack;
  if (!anchor && leave) {
    const refilled = leave.rack + (draw ?? "");
    if (fromCurrentRack) rack = refilled;
    else if (input.drawnTiles) {
      for (const tile of extraTiles(refilled, rack)) {
        const empty = rack.indexOf(".");
        rack = enterRack(
          rack,
          empty === -1 ? rack.length : empty,
          tile,
          game.template.rackSize,
          game.template.rules,
        ).rack;
      }
    }
  }
  const scoring = scoringAfterTurnInsertion(game, moves, trackedMoves, index);
  const next: Game = {
    ...game,
    ...(!anchor && fromCurrentRack ? leave : undefined),
    rack,
    trackedMoves,
    scoring,
    past: past.slice(-MAX_UNDO_HISTORY),
    future: [],
  };
  if (
    game.template.rules === "crossplay" &&
    index >= currentScoreStart(game, moves)
  ) {
    for (let i = index; i < trackedMoves.length - 1; i++) {
      const position = i === index ? review : timeline.frames[i]?.position;
      if (
        position &&
        crossplayTurnsRemaining({
          ...next,
          board: boardAfter(position),
          trackedMoves: trackedMoves.slice(0, i + 1),
        }) === 0
      )
        throw new Error(
          "This turn would end the game before a later recorded turn.",
        );
    }
    const remaining = crossplayTurnsRemaining(next);
    if (
      scoring.end &&
      "finalRound" in scoring.end &&
      remaining !== 0 &&
      crossplayTurnsRemaining(game) === 0
    )
      throw new Error(
        "This turn conflicts with the recorded Crossplay final round.",
      );
    if (!scoring.end && remaining === 0) {
      const endedAt = new Date(trackedMoves.at(-1)!.at);
      scoring.end = Number.isFinite(endedAt.getTime())
        ? {
            finalRound: true,
            endedOn: localDate(endedAt),
            endedAt: endedAt.toISOString(),
          }
        : { finalRound: true };
    }
  }
  return next;
}
