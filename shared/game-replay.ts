import {
  addMoveToPlayerScore,
  crossplayTurnsRemaining,
  currentScoreStart,
  emptyScoring,
  gameScoreTotals,
  reviewTurns,
  scorePlacement,
  summarizeRecordedBoardPlay,
} from "./game-scoring";
import {
  emptyBoard,
  isBingo,
  MAX_UNDO_HISTORY,
  restoreArchivedGame,
  trackedMoveHistory,
  type Board,
  type BoardTemplate,
  type Game,
  type HistoryEntry,
  type Move,
  type OpponentRack,
  type Player,
  type PlayerScore,
  type RecoveredReplayTurn,
  type ReplayDraw,
  type TrackedMove,
  type TurnPosition,
} from "./model";
import { rackComposition, rackLetters, rackSlotsForLetters, rackSlotsForMove, reorderRack, sortedRackSlots } from "./rack-entry";
import { endgameOpponentRack, unseenTiles } from "./tile-pool";

export type ReplayFrame = {
  board?: Board;
  template: BoardTemplate;
  move?: TrackedMove;
  position?: TurnPosition;
  rack?: string;
  observerRack?: string;
  playedSlots?: number[];
  afterRack?: string;
  draw?: ReplayDraw;
  opponentPlayedTiles?: string;
  opponentRackEntry?: { key: string; saved?: OpponentRack };
  correctionAfter?: boolean;
  unseen?: ReturnType<typeof unseenTiles>;
  unseenRackUnknown?: boolean;
  bag?: { count: number; estimated: boolean; invalid: boolean };
  remaining?: { count: number; estimated: boolean; pool?: ReturnType<typeof unseenTiles> };
  scores: Record<Player, number>;
  stats: Record<Player, PlayerScore>;
};

function replaySource(game: Game) {
  return game.archivedState ? restoreArchivedGame(game) : game;
}

export function hasRecordedMoves(game: Game) {
  return trackedMoveHistory(replaySource(game)).length > 0;
}

function replayBag(
  pool: ReturnType<typeof unseenTiles>,
  ownRack: string | undefined,
  template: BoardTemplate,
  solo: boolean,
): NonNullable<ReplayFrame["bag"]> {
  const assumedRackTiles =
    (solo ? 0 : template.rackSize) + (ownRack === undefined ? template.rackSize : 0);
  return {
    count: Math.max(0, pool.total - assumedRackTiles),
    estimated: !solo || ownRack === undefined,
    invalid: pool.excess.length > 0,
  };
}

function exactOpponentRack(
  board: Board,
  tiles: TurnPosition["tiles"],
  template: BoardTemplate,
  pool: ReturnType<typeof unseenTiles>,
) {
  const rack = endgameOpponentRack(pool, template.rackSize);
  if (rack === undefined) return;
  const playedSlots = rackSlotsForMove({ board, rack }, tiles);
  if (playedSlots) return { rack, playedSlots };
}

export function boardAfter(position: TurnPosition) {
  const board = position.board.slice();
  for (const { index, letter } of position.tiles) board[index] = letter;
  return board;
}

function matchesBoardAfter(position: TurnPosition, after: Board) {
  const board = boardAfter(position);
  return board.length === after.length && board.every((tile, index) => tile === after[index]);
}

export function opponentTurnsConnect(frames: readonly ReplayFrame[], from: number, to: number) {
  if (to - from !== 2 || frames[from + 1].move?.player !== "you") return false;
  for (let index = from; index < to; index++) {
    const before = frames[index];
    const after = frames[index + 1];
    if (before.correctionAfter || !before.position || !after.position ||
      !matchesBoardAfter(before.position, after.position.board) ||
      before.template.premiums.some((premium, i) => premium !== after.template.premiums[i])) return false;
  }
  return true;
}

export function recordedMoveKey({ player, word, score, at, action }: TrackedMove) {
  return JSON.stringify(action ? [player, word, score, at, action] : [player, word, score, at]);
}

function recoverPlacement(
  move: TrackedMove,
  before: Board,
  after: Board,
  template: BoardTemplate,
  dictionaryId: string,
): TurnPosition | undefined {
  if (before.length !== after.length ||
      before.some((tile, index) => tile !== "" && tile !== after[index]))
    return;
  const tiles = after.flatMap((letter, index) =>
    letter && !before[index] ? [{ index, letter }] : [],
  );
  if (!tiles.length || tiles.length > template.rackSize) return;
  const directions = new Set<NonNullable<TurnPosition["direction"]>>();
  for (const direction of ["across", "down"] as const) {
    if (direction === "across" && tiles.some(({ index }) =>
      Math.floor(index / template.size) !== Math.floor(tiles[0].index / template.size)))
      continue;
    const result = scorePlacement(before, after, template, direction);
    if (result?.word === move.word && result.score === move.score &&
        (move.bingo === undefined || result.bingo === move.bingo))
      directions.add(result.words[0].direction);
  }
  if (!directions.size) return;
  return {
    board: before,
    tiles,
    dictionaryId,
    premiums: template.premiums,
    direction: directions.size === 1 ? directions.values().next().value : undefined,
  };
}

function rackAfterDraw(after: string, leave: string) {
  const kept = rackSlotsForLetters({ rack: after }, leave);
  return kept && rackComposition([...after].filter((_, slot) => !kept.includes(slot)).join(""));
}

function replayRefill(
  { position, rack, playedSlots, template, bag, unseen, move }: ReplayFrame,
  next: Pick<ReplayFrame, "board" | "rack">,
  saved?: RecoveredReplayTurn | null,
): Pick<ReplayFrame, "afterRack" | "draw"> {
  if (!position || rack === undefined || !playedSlots?.length) return {};
  const afterBoard = boardAfter(position);
  const matching = next.rack !== undefined && next.board && matchesBoardAfter(position, next.board)
    ? rackLetters(next.rack)
    : undefined;
  const leave = rackComposition([...rack].filter((_, slot) => !playedSlots.includes(slot)).join(""));
  const exchange = move?.action?.kind === "exchange";
  if (bag?.count === 0 && !exchange) {
    return !bag.invalid && (unseen?.total === 0 || !bag.estimated || (matching !== undefined && rackComposition(matching) === leave))
      ? { afterRack: leave }
      : {};
  }

  const count = exchange
    ? playedSlots.length
    : bag && !bag.invalid ? Math.min(playedSlots.length, bag.count) : undefined;
  const unknown = { draw: { tiles: "", count } };
  // Recheck saved refill evidence against the original placement and bag.
  let best: { tiles: string; after: string } | undefined;
  // A later rack can be partial even when the draw was recorded independently.
  const candidates = matching !== undefined && !exchange ? [matching]
    : [matching, saved?.afterRack, saved?.draw?.tiles && leave + saved.draw.tiles];
  for (const after of candidates) {
    if (after === undefined || bag?.invalid || after.length > template.rackSize ||
        unseenTiles({ board: afterBoard, rack: after }, template).excess.length) continue;
    const tiles = rackAfterDraw(after, leave);
    if (tiles === null) continue;
    if (tiles.length > (count ?? playedSlots.length) || (best && tiles.length <= best.tiles.length)) continue;
    if (best?.tiles && !rackSlotsForLetters({ rack: tiles }, best.tiles)) continue;
    best = { tiles, after };
  }
  if (!best) return unknown;
  const { tiles, after } = best;
  if (!tiles && count === undefined) return {};
  return {
    draw: { tiles, count: count ?? tiles.length },
    ...(tiles.length === count && { afterRack: rackComposition(after) }),
  };
}

function replayPlacement(
  player: Player,
  position: TurnPosition,
  template: BoardTemplate,
  solo: boolean,
  inferredObserverRack: string | undefined,
): Pick<ReplayFrame, "rack" | "playedSlots" | "opponentPlayedTiles" | "bag" | "unseen" | "unseenRackUnknown"> {
  const { board, tiles } = position;
  const ownRack = player === "you" ? position.rack : position.observerRack ?? inferredObserverRack;
  const pool = unseenTiles({ board, rack: ownRack ?? "" }, template);
  // The bag estimate is from before the play. The breakdown also checks the
  // visible placements, so an overdraw on this move is shown immediately.
  const unseenRackUnknown = ownRack === undefined;
  const unseen = player === "opponent" || unseenRackUnknown
    ? unseenTiles({ board: boardAfter(position), rack: ownRack ?? "" }, template)
    : pool;
  const bag = {
    ...replayBag(pool, ownRack, template, solo),
    invalid: unseen.excess.length > 0,
  };
  const details = { bag, unseen, unseenRackUnknown };
  if (player === "you") {
    return {
      ...details,
      rack: ownRack,
      playedSlots: ownRack === undefined
        ? undefined
        : rackSlotsForMove({ ...position, rack: ownRack }, tiles) ?? undefined,
    };
  }
  const opponentPlayedTiles = tiles.length <= template.rackSize
    ? tiles.map(({ letter }) => letter === letter.toUpperCase() ? letter : "?").join("")
    : undefined;
  const exact = solo || unseenRackUnknown
    ? undefined
    : exactOpponentRack(board, tiles, template, pool);
  return { ...details, opponentPlayedTiles, ...exact };
}

function remainingAfterTurn(frame: ReplayFrame, solo: boolean): ReplayFrame["remaining"] {
  const { afterRack, position, template, move, bag, unseen, draw } = frame;
  if (!position || !move || !bag || !unseen) return;
  const pool = move.player === "opponent" || move.action?.kind === "pass"
    ? unseen
    : unseenTiles({ board: boardAfter(position), rack: afterRack ?? "" }, template);
  const remaining = replayBag(pool, afterRack, template, solo);
  if (afterRack !== undefined || remaining.invalid) return { ...remaining, pool };

  // The number of tiles drawn can be known even when their letters are missing.
  const count = move.player !== "you" ? remaining.count
    : move.action?.kind === "exchange" ? bag.count
    : draw?.count !== undefined ? Math.max(0, bag.count - draw.count) : remaining.count;
  return { count, estimated: true };
}

function recoverReplay(
  source: Game,
  useFinal: boolean,
  saved: readonly (RecoveredReplayTurn | null)[] = [],
): { frames: ReplayFrame[]; scoreStart: number; recovery: (RecoveredReplayTurn | null)[] } {
  const turns = reviewTurns(source);
  if (!turns.length) return { frames: [], scoreStart: 0, recovery: [] };
  const { template } = source;
  const size = template.size ** 2;
  function savedPosition(position: TurnPosition | undefined, boardless = false) {
    return position?.board.length === size &&
      (boardless ? position.tiles.length === 0 : position.tiles.length > 0) &&
      new Set(position.tiles.map(({ index }) => index)).size ===
        position.tiles.length &&
      position.tiles.every(
        ({ index, letter }) =>
          Number.isInteger(index) &&
          index >= 0 &&
          index < size &&
          !position.board[index] &&
          !!letter,
      )
      ? position
      : undefined;
  }
  function boardTemplate(position: TurnPosition | undefined) {
    return position?.premiums?.length === size
      ? { ...template, premiums: position.premiums }
      : template;
  }
  const savedTurns = turns.map(({ move, index }) =>
    saved[index]?.move === recordedMoveKey(move) ? saved[index] : undefined,
  );
  const corrections = source.past.filter(({ label }) =>
    label === "Confirmed board correction" || label === "Imported screenshot",
  );
  const correctionAfter = turns.map(({ move, index }) => {
    const nextAt = turns[index + 1]?.move.at;
    return !!savedTurns[index]?.correctionAfter || corrections.some(({ at }) =>
      at > move.at && (nextAt === undefined || at < nextAt),
    );
  });
  const anchors = turns.map(({ move, position, index }) =>
    savedPosition(position, !!move.action) ?? savedPosition(savedTurns[index]?.position, !!move.action),
  );
  const positions = anchors.map((position, index) => {
    if (position || index === 0 || turns[index].move.action) return position;
    if (correctionAfter[index - 1] || correctionAfter[index]) return;
    const previous = anchors[index - 1];
    const next = anchors[index + 1];
    const after = next?.board ??
      (useFinal && index === anchors.length - 1 && !source.scoring?.pendingBase ? source.board : undefined);
    if (!previous || !after) return;
    const beforeTemplate = boardTemplate(previous);
    const afterTemplate = boardTemplate(next);
    if (beforeTemplate.premiums.some((premium, cell) => premium !== afterTemplate.premiums[cell]))
      return;
    return recoverPlacement(
      turns[index].move, boardAfter(previous), after, beforeTemplate, source.dictionaryId,
    );
  });
  const solo = !!source.solo;
  const ownRacks: (string | undefined)[] = [];
  let laterBoard = source.board;
  let laterPremiums = template.premiums;
  let laterRack = useFinal && !source.scoring?.pendingBase ? source.rack : undefined;
  const end = source.scoring?.end;
  for (let i = turns.length - 1; i >= 0; i--) {
    const position = positions[i];
    const opponent = turns[i].move.player === "opponent";
    const atTurn = boardTemplate(position);
    let own = opponent ? position?.observerRack : position?.rack;
    if (!solo && opponent && position && own === undefined && !correctionAfter[i]) {
      // Our rack carries across an opponent's turn when the saved boards join up.
      let candidate = savedTurns[i]?.observerRack;
      if (matchesBoardAfter(position, laterBoard) &&
          atTurn.premiums.every((premium, index) => premium === laterPremiums[index])) {
        if (useFinal && i === turns.length - 1 && !source.scoring?.pendingBase &&
            end && "out" in end && end.out === "opponent") {
          // A confirmed rack-out leaves every off-board tile on our rack.
          candidate ??= endgameOpponentRack(unseenTiles({ board: laterBoard, rack: "" }, atTurn), template.rackSize);
        }
        candidate ??= laterRack;
      }
      if (candidate !== undefined && candidate.length <= template.rackSize) {
        if (rackLetters(candidate).length === template.rackSize) {
          if (!unseenTiles({ board: boardAfter(position), rack: candidate }, atTurn).excess.length)
            own = candidate;
        } else if (exactOpponentRack(position.board, position.tiles, atTurn,
          unseenTiles({ board: position.board, rack: candidate }, atTurn))) {
          own = candidate;
        }
      }
    }
    ownRacks[i] = own;
    laterBoard = position?.board ?? [];
    laterPremiums = atTurn.premiums;
    laterRack = own;
  }
  const first = positions[0];
  const firstTemplate = boardTemplate(first);
  const firstRack = ownRacks[0];
  const firstPool = first && unseenTiles(
    { board: first.board, rack: firstRack ?? "" },
    firstTemplate,
  );
  const { you, opponent } = emptyScoring();
  const zero = { you, opponent };
  const frames: ReplayFrame[] = [
    {
      board: first?.board,
      template: firstTemplate,
      rack: firstRack,
      bag: firstPool && replayBag(firstPool, firstRack, firstTemplate, solo),
      unseen: firstPool,
      unseenRackUnknown: firstRack === undefined,
      remaining: firstPool && {
        ...replayBag(firstPool, firstRack, firstTemplate, solo),
        pool: firstRack !== undefined || firstPool.excess.length ? firstPool : undefined,
      },
      scores: gameScoreTotals(zero),
      stats: zero,
    },
  ];
  const scoreStart = Math.min(
    turns.length,
    currentScoreStart(
      source,
      turns.map(({ move }) => move),
    ),
  );
  let stats = zero;
  const recovery: (RecoveredReplayTurn | null)[] = [];
  for (const turn of turns) {
    const { move, index } = turn;
    const position = positions[index];
    const frameTemplate = boardTemplate(position);
    if (index === scoreStart) stats = zero;
    const bingo = move.bingo ?? (!!position && isBingo(frameTemplate, position.tiles.length));
    stats = {
      ...stats,
      [move.player]: addMoveToPlayerScore(stats[move.player], move.score, bingo),
    };
    const frame: ReplayFrame = {
      board: position?.board,
      template: frameTemplate,
      move: { ...move, bingo },
      position,
      ...(correctionAfter[index] && { correctionAfter: true }),
      ...(move.player === "opponent" && { observerRack: ownRacks[index] }),
      ...(position && replayPlacement(move.player, position, frameTemplate, solo, ownRacks[index])),
      scores: gameScoreTotals(stats),
      stats,
    };
    const action = move.action;
    if (action?.kind === "exchange" && "slots" in action)
      frame.playedSlots = action.slots;
    const savedTurn = savedTurns[index];
    if (move.player === "you" && action?.kind !== "pass") {
      const next = correctionAfter[index] ? {} :
        index + 1 < turns.length
          ? { board: positions[index + 1]?.board, rack: ownRacks[index + 1] }
          : useFinal ? source : {};
      Object.assign(frame, replayRefill(frame, next, correctionAfter[index] ? undefined : savedTurn));
    } else if (ownRacks[index] !== undefined) {
      frame.afterRack = rackComposition(ownRacks[index]!);
    }
    frame.remaining = remainingAfterTurn(frame, solo);
    // Compaction can also copy a recovered position onto the move. Retain its
    // recovery record when the same move is archived again.
    const recoveredPosition = position &&
      (!savedPosition(move.review, !!action) || savedPosition(savedTurn?.position, !!action))
      ? position : undefined;
    const observerRack = move.player === "opponent" && position?.observerRack === undefined
      ? ownRacks[index] : undefined;
    const draw = frame.draw?.tiles ? frame.draw : undefined;
    recovery.push(correctionAfter[index] || recoveredPosition || observerRack !== undefined || frame.afterRack !== undefined || draw
      ? {
          move: recordedMoveKey(move),
          correctionAfter: correctionAfter[index] ? true : undefined,
          position: recoveredPosition,
          observerRack,
          afterRack: frame.afterRack,
          draw,
        }
      : null);
    frames.push(frame);
  }
  return { frames, scoreStart, recovery };
}

export function captureArchiveReplay(game: Game, useFinal = true) {
  const { recovery } = recoverReplay(game, useFinal, game.replayRecovery);
  if (recovery.some((turn) => turn !== null)) return recovery;
}

function replayTimeline(game: Game) {
  const source = replaySource(game);
  const snapshot = game.archivedBoard && game.archivedState;
  return recoverReplay(
    source,
    !source.archived || !!snapshot,
    snapshot?.replayRecovery ?? source.replayRecovery,
  );
}

export function gameReplayTimeline(game: Game): { frames: ReplayFrame[]; scoreStart: number } {
  const { frames, scoreStart } = replayTimeline(game);
  if (game.solo) return { frames, scoreStart };
  // A rack can only be associated with an unambiguous recorded turn.
  const keys = frames.map(({ move }) => move?.player === "opponent" ? recordedMoveKey(move) : undefined);
  const unique = new Set<string>();
  const repeated = new Set<string>();
  for (const key of keys) {
    if (!key) continue;
    if (unique.has(key)) repeated.add(key);
    unique.add(key);
  }
  for (let i = 1; i < frames.length; i++) {
    const key = keys[i];
    if (!key || repeated.has(key) || !frames[i].position) continue;
    frames[i].opponentRackEntry = { key, saved: game.opponentRacks?.[key] };
  }
  for (let i = 1; i < frames.length; i++) {
    if (frames[i].move?.player !== "opponent") continue;
    const next = frames[i + 2];
    const following = next?.move?.player === "opponent" && opponentTurnsConnect(frames, i, i + 2) ? next : undefined;
    frames[i].draw = replayOpponentDraw(frames[i], following);
  }
  return { frames, scoreStart };
}

export function replayUndoHistory(game: Game): HistoryEntry[] {
  const source = replaySource(game);
  const { frames, scoreStart, recovery } = replayTimeline(game);
  const moves = trackedMoveHistory(source);
  const past: HistoryEntry[] = [];
  const scoring = source.scoring;
  for (let i = moves.length - 1; i >= 0 && past.length < MAX_UNDO_HISTORY; i--) {
    const { position, template } = frames[i + 1];
    // Undo removes the last logged turn. A score-only entry with no board
    // checkpoint cannot safely be skipped or undone as a boardless turn.
    if (!position) break;
    const move = moves[i];
    const rack = move.player === "you"
      ? position.rack
      : position.observerRack ?? recovery[i]?.observerRack;
    const previous = frames[i];
    const previousRack = previous.position && !recovery[i - 1]?.correctionAfter &&
      matchesBoardAfter(previous.position, position.board) ? previous.afterRack : undefined;
    past.push({
      board: position.board,
      premiums: template.premiums,
      rack: rack ?? previousRack ?? "",
      excludedRackSlots: position.excludedRackSlots,
      requiredRackSlots: position.requiredRackSlots,
      label: move.word,
      player: move.player,
      score: move.score,
      bingo: move.bingo,
      action: move.action,
      review: move.review,
      styleExplanation: move.styleExplanation,
      at: move.at,
      serverVersion: move.serverVersion,
      restoredFromReplay: true,
      scoring: scoring && {
        ...scoring,
        ...(i === scoreStart ? emptyScoring(scoring.imported) : previous.stats),
        historyStart: i >= scoreStart ? scoreStart : 0,
        pendingBase: undefined,
        end: undefined,
      },
    });
  }
  return past.reverse();
}

export type ReplayRackLayout = {
  playedSlots: number[];
  unknownSlots: number[];
  incomplete: boolean;
  opponentEntry?: { key: string; locked: string; slots: number[]; saved?: OpponentRack };
};

/** Resolve only the recorded opening, without enumerating other legal moves. */
export function recordedReplayOpening(frame: ReplayFrame, rack: string): { move: Move | null } | undefined {
  const { move, position, template } = frame;
  if (!move || !position || (frame.rack === undefined && !frame.opponentRackEntry?.saved?.complete)) return;
  if (move.action) return move.action.kind === "pass" ? { move: null } : undefined;
  const { breakdown } = summarizeRecordedBoardPlay(move, position, template);
  const played = rackSlotsForMove({ board: position.board, rack }, position.tiles);
  if (!breakdown || !played) return;
  const [main, ...crosses] = breakdown.words;
  const start = main.cells[0];
  const tiles = position.tiles;
  return { move: {
    id: tiles.map(({ index, letter }) => `${index}:${letter}`).sort().join(","),
    word: main.word,
    row: Math.floor(start / template.size),
    col: start % template.size,
    direction: main.direction,
    score: breakdown.score,
    tiles,
    leave: rackComposition([...rack].filter((_, slot) => !played.includes(slot)).join("")),
    blanks: tiles.filter(({ letter }) => letter === letter.toLowerCase()).length,
    crosses: crosses.map(({ word }) => word),
  } };
}

function groupReplayRack(slots: readonly number[], used: ReadonlySet<number>) {
  const kept = slots.filter((slot) => !used.has(slot));
  const played = slots.filter((slot) => used.has(slot));
  return { order: [...kept, ...played], playedSlots: played.map((_, index) => kept.length + index) };
}

export function replayRack(frame: ReplayFrame) {
  const recordedRack = frame.rack;
  const placement = frame.position;
  const recordedSlots = frame.playedSlots ?? (
    recordedRack !== undefined && placement
      ? rackSlotsForMove({ board: placement.board, rack: recordedRack }, placement.tiles)
      : undefined
  );
  // A recorded placement establishes the played letters even when a rack
  // snapshot is missing or does not contain all of those letters.
  const useSnapshot = recordedRack !== undefined &&
    (!placement?.tiles.length || !!recordedSlots);
  const rack = useSnapshot ? recordedRack : frame.opponentPlayedTiles ??
    placement?.tiles.map(({ letter }) => letter === letter.toUpperCase() ? letter : "?").join("") ?? "";
  const opponent = frame.move?.player === "opponent";
  const slots = sortedRackSlots(rack);
  const original = groupReplayRack(slots, new Set(useSnapshot ? recordedSlots : slots));
  const unknownRoom = Math.max(0, frame.template.rackSize - slots.length);
  const unknownCount = frame.opponentRackEntry && !useSnapshot && frame.unseen && !frame.unseen.excess.length
    ? Math.min(unknownRoom, frame.unseen.total)
    : frame.bag && frame.bag.count > 0 ? unknownRoom : 0;
  const originalRack = reorderRack({
    rack,
    excludedRackSlots: useSnapshot && !opponent ? placement?.excludedRackSlots : undefined,
    requiredRackSlots: useSnapshot && !opponent ? placement?.requiredRackSlots : undefined,
  }, original.order);
  const locked = originalRack.rack;
  const start = locked.length;
  const entry = frame.opponentRackEntry;
  const saved = entry?.saved;
  const compatible = saved && saved.tiles.startsWith(locked) && saved.tiles.length <= start + unknownCount
    ? saved : undefined;
  const grouped = compatible ? groupReplayRack(sortedRackSlots(compatible.tiles), new Set(original.playedSlots)) : original;
  const orderedRack = compatible ? reorderRack({ rack: compatible.tiles }, grouped.order) : originalRack;
  const entered = compatible ? grouped.order.flatMap((slot, index) => slot >= start ? [index] : []) : [];
  const unfilled = Array.from({ length: unknownCount - entered.length }, (_, i) => grouped.order.length + i);
  const rackLayout: ReplayRackLayout = {
    unknownSlots: compatible?.complete ? [] : unfilled,
    playedSlots: grouped.playedSlots,
    incomplete: !compatible?.complete && (!useSnapshot || unknownCount > 0),
    ...(entry && unknownCount > 0 && { opponentEntry: { key: entry.key, locked, slots: [...entered, ...unfilled], saved: compatible } }),
  };
  return { orderedRack, rackLayout };
}

/** Check both players' pre-turn racks in a game with a complete move log. */
export function hasCompleteReplayRacks(game: Game): boolean {
  if (game.solo) return false;
  const { frames, scoreStart } = gameReplayTimeline(game);
  const [opening, first, second] = frames;
  if (scoreStart !== 0 || !opening?.board || !opening.unseen || !first?.move || !second?.move ||
      first.move.player === second.move.player) return false;

  const { rackSize } = opening.template;
  const totalTiles = opening.unseen.tiles.reduce((total, tile) => total + tile.startingCount, 0);
  let bag = totalTiles - 2 * rackSize;
  const sizes: Record<Player, number> = { you: rackSize, opponent: rackSize };
  if (bag < 0) {
    // A custom bag can run out during the opening deal. Both initial racks
    // must account for the entire supply, since neither player can draw.
    const firstRack = replayRack(first).orderedRack.rack;
    const secondRack = replayRack(second).orderedRack.rack;
    const pool = unseenTiles({ board: opening.board, rack: firstRack + secondRack }, opening.template);
    if (pool.total || pool.excess.length) return false;
    sizes[first.move.player] = firstRack.length;
    sizes[second.move.player] = secondRack.length;
    bag = 0;
  }

  let previousPlayer: Player | undefined;
  for (const frame of frames.slice(1)) {
    const { move, position, template, observerRack } = frame;
    if (!move || !position || move.player === previousPlayer) return false;
    const { player } = move;
    const rack = replayRack(frame).orderedRack.rack;
    const knownRacks = rack + (observerRack ?? "");
    if (rack.length !== sizes[player] ||
        !rackSlotsForMove({ board: position.board, rack }, position.tiles) ||
        unseenTiles({ board: position.board, rack: knownRacks }, template).excess.length) return false;

    // Track sizes from the move log, independent of the replay bag estimate.
    // The played tiles alone can establish an entire rack on a bingo or rack-out.
    const drawn = Math.min(bag, position.tiles.length);
    sizes[player] += drawn - position.tiles.length;
    bag -= drawn;
    previousPlayer = player;
  }
  return true;
}

function replayOpponentDraw(frame: ReplayFrame, following?: ReplayFrame): ReplayDraw | undefined {
  const { move, position, template, observerRack, bag } = frame;
  if (move?.action?.kind === "pass") return;
  if (move?.action?.kind === "exchange") return {
    tiles: "", count: "count" in move.action ? move.action.count : undefined,
  };
  if (!position?.tiles.length) return;
  const { orderedRack, rackLayout } = replayRack(frame);
  const rack = rackLetters(orderedRack.rack);
  const observer = rackLetters(observerRack ?? "");
  const pool = unseenTiles({ board: position.board, rack: observer + rack }, template);
  if (bag?.invalid || pool.excess.length) return { tiles: "" };
  // Unrecorded rack tiles may account for part of the unseen pool. Use bounds
  // on the refill size, rather than the displayed estimate of the bag count.
  const missing = template.rackSize - observer.length + (rackLayout.incomplete ? template.rackSize - rack.length : 0);
  const spent = position.tiles.length;
  const min = Math.min(spent, Math.max(0, pool.total - missing));
  const max = Math.min(spent, pool.total);
  if (!max) return;
  if (following?.position && !rackLayout.incomplete) {
    const next = replayRack(following);
    const after = next.orderedRack.rack;
    const nextPool = unseenTiles({ board: following.position.board, rack: after + (following.observerRack ?? "") }, following.template);
    const leave = [...rack].filter((_, slot) => !rackLayout.playedSlots.includes(slot)).join("");
    const tiles = rackAfterDraw(after, leave);
    if (!next.rackLayout.incomplete && !nextPool.excess.length && tiles !== null && tiles.length >= min && tiles.length <= max &&
      !unseenTiles({ board: position.board, rack: observer + rack + tiles }, template).excess.length) {
      return tiles.length ? { tiles, count: tiles.length } : undefined;
    }
  }
  return { tiles: "", count: min === max ? max : undefined };
}

/** A disposable game and rack layout at the start of the selected turn. */
export function replayGamePosition(
  source: Game,
  frame: ReplayFrame,
  scores: Record<Player, number>,
  index: number,
  previousTurns: ReplayFrame[] = [],
) {
  const { orderedRack, rackLayout } = replayRack(frame);
  const opponent = frame.move?.player === "opponent";
  const score = (points: number) => ({ points, best: 0, moves: 0, bingos: 0 });
  const game: Game = {
    ...source,
    ...orderedRack,
    id: `${source.id}:replay:${index}`,
    archived: false,
    archivedBoard: undefined,
    archivedState: undefined,
    opponentRacks: undefined,
    savedBoardWordScores: undefined,
    originalPremiums: undefined,
    board: frame.board ?? emptyBoard(frame.template.size),
    template: frame.template,
    dictionaryId: frame.position?.dictionaryId ?? source.dictionaryId,
    past: [],
    future: [],
    trackedMoves: [],
    trackScores: true,
    scoring: {
      you: score(scores[opponent ? "opponent" : "you"]),
      opponent: score(scores[opponent ? "you" : "opponent"]),
    },
  };
  if (game.template.rules === "crossplay" && !game.solo) {
    const recent = previousTurns.flatMap<TrackedMove>(({ move, position }) =>
      move ? [{
        ...move,
        review: position,
        player: opponent ? (move.player === "you" ? "opponent" : "you") : move.player,
      }] : [],
    );
    const withHistory = { ...game, trackedMoves: recent };
    if (crossplayTurnsRemaining(withHistory)) return { game: withHistory, rackLayout };
  }
  return { game, rackLayout };
}
