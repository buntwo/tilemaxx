import { rackTile } from "./alphabet";
import { gameReplayTimeline, replayRack, type ReplayFrame } from "./game-replay";
import type { Board, Game, OpponentRack } from "./model";
import { rackComposition, rackLetters, rackSlotsForLetters, rackSlotsForMove, trimRack } from "./rack-entry";
import { unseenTiles } from "./tile-pool";

type Pool = ReturnType<typeof unseenTiles>;
type Check = { error: string } | { rack: OpponentRack; warning?: string };

function counts(rack: string) {
  const result = new Map<string, number>();
  for (const tile of rackLetters(rack)) result.set(tile, (result.get(tile) ?? 0) + 1);
  return result;
}

function tileName(tile: string) {
  return tile === "?" ? "blank" : tile;
}

function remainingPool(frame: ReplayFrame, opponent = "") {
  return unseenTiles({ board: frame.position!.board, rack: (frame.observerRack ?? "") + opponent }, frame.template);
}

function recordedRack(frame: ReplayFrame): OpponentRack | undefined {
  const { rackLayout, orderedRack } = replayRack(frame);
  return rackLayout.opponentEntry?.saved ??
    (!rackLayout.incomplete ? { tiles: orderedRack.rack, complete: true } : undefined);
}

function sameBoard(left: Board, right: Board) {
  return left.length === right.length && left.every((tile, index) => tile === right[index]);
}

function continuous(frames: readonly ReplayFrame[], from: number, to: number) {
  if (to - from !== 2 || frames[from + 1].move?.player !== "you") return false;
  for (let index = from; index < to; index++) {
    const before = frames[index];
    const after = frames[index + 1];
    if (before.correctionAfter || !before.position || !after.position ||
      before.template.premiums.some((premium, i) => premium !== after.template.premiums[i])) return false;
    const board = before.position.board.slice();
    for (const { index, letter } of before.position.tiles) board[index] = letter;
    if (!sameBoard(board, after.position.board)) return false;
  }
  return true;
}

type Refill = {
  kept: string;
  bag?: Pool;
  size?: number;
  max?: number;
  exchange?: number;
  pass?: true;
};

function refill(frame: ReplayFrame, previous: OpponentRack): Refill | undefined {
  const { position, move, template } = frame;
  if (!position || !move) return;
  const rack = rackLetters(previous.tiles);
  const pool = previous.complete ? remainingPool(frame, rack) : undefined;
  if (pool?.excess.length) return;
  // The exact pool is known with both racks accounted for. A partial owner
  // rack gives an upper bound on the tiles that could have been in the bag.
  const missingOwner = template.rackSize - rackLetters(frame.observerRack ?? "").length;
  if (move.action?.kind === "pass") {
    return { kept: rack, ...(previous.complete && { size: rack.length, pass: true }) };
  }
  if (move.action?.kind === "exchange") {
    const count = "count" in move.action ? move.action.count : undefined;
    return previous.complete && count !== undefined ? { kept: rack, bag: pool, size: rack.length, exchange: count } : undefined;
  }
  const played = rackSlotsForMove({ board: position.board, rack }, position.tiles);
  if (!played) return;
  const kept = [...rack].filter((_, slot) => !played.includes(slot)).join("");
  if (!pool) return { kept };
  const refillSize = template.rackSize - kept.length;
  const smallest = Math.min(refillSize, Math.max(0, pool.total - missingOwner));
  const largest = Math.min(refillSize, pool.total);
  return { kept, bag: pool, max: kept.length + largest, ...(smallest === largest && { size: kept.length + largest }) };
}

function checkRefill(
  rack: OpponentRack, pool: Pool, transition: Refill, move: number, capacity: number,
  later?: { move: number; limits: Map<string, number> },
) {
  const { kept, bag, size, exchange, pass } = transition;
  const held = counts(kept);
  const entered = counts(rack.tiles);
  const length = rackLetters(rack.tiles).length;
  const max = size ?? transition.max ?? capacity;
  if (length > max || (rack.complete && size !== undefined && length !== size))
    return size === undefined ? `There could only be ${max} tiles on the rack after move ${move}.`
      : `The rack after move ${move} should have ${max} tiles.`;

  let required = 0;
  let available = 0;
  let minimumSwapped = 0;
  let retainable = 0;
  for (const { symbol, count } of pool.tiles) {
    const previous = held.get(symbol) ?? 0;
    const actual = entered.get(symbol) ?? 0;
    const minimum = exchange === undefined ? Math.max(previous, actual) : actual;
    const draw = bag?.tiles.find((tile) => tile.symbol === symbol)?.count;
    const maximum = Math.min(count, pass ? previous : draw === undefined ? count : previous + draw);
    if (exchange === undefined && rack.complete && actual < previous)
      return `This rack is missing the ${tileName(symbol)} they kept on move ${move}.`;
    if (minimum > maximum) return `There weren’t enough ${tileName(symbol)} tiles available after move ${move}.`;
    const possible = later ? Math.min(maximum, later.limits.get(symbol) ?? 0) : maximum;
    if (later && minimum > possible) return `A ${tileName(symbol)} required on this rack couldn’t carry through to move ${later.move}.`;
    minimumSwapped += Math.max(0, actual - previous);
    retainable += Math.min(possible, previous);
    required += minimum;
    available += possible;
  }
  if (exchange !== undefined && (minimumSwapped > exchange || max - retainable > exchange))
    return `This rack needs more than the ${exchange} ${exchange === 1 ? "tile" : "tiles"} exchanged on move ${move}.`;
  if (required > max) return `There isn’t room for all the tiles they kept on move ${move}.`;
  if (size !== undefined && available < size) return later
    ? `There aren’t enough tiles to fill this rack and still match move ${later.move}.`
    : `The available tiles can’t supply the rack after move ${move}.`;
}

export function checkOpponentRack(frames: readonly ReplayFrame[], index: number, input: string, exact = false): Check {
  const frame = frames[index];
  const tiles = trimRack(input);
  const maxSlots = exact ? frame?.template.rackSize : frame && replayRack(frame).rackLayout.opponentEntry?.end;
  if (!frame?.position || !frame.opponentRackEntry || maxSlots === undefined || tiles.length > maxSlots ||
    [...tiles].some((tile) => tile !== "." && !rackTile(tile, frame.template.rules)))
    return { error: "This opponent rack no longer matches the recorded turn." };
  if (exact && input.includes(".")) return { error: "A complete rack can’t contain unknown slots." };
  const original = replayRack({ ...frame, opponentRackEntry: undefined });
  const locked = original.orderedRack.rack;
  if (!tiles.startsWith(locked) || !rackSlotsForMove({ board: frame.position.board, rack: tiles }, frame.position.tiles))
    return { error: "Keep the recorded tiles on this opponent’s rack." };
  if (!original.rackLayout.incomplete && tiles.length !== locked.length)
    return { error: "This rack conflicts with the rack established from the recorded position." };
  const length = rackLetters(tiles).length;
  const capacity = frame.template.rackSize;
  const pool = remainingPool(frame);
  const available = remainingPool(frame, tiles);
  if (available.excess.length) {
    const [{ symbol, excess }] = available.excess;
    return { error: `The board and racks use ${excess} more ${tileName(symbol)} ${excess === 1 ? "tile" : "tiles"} than the game supplies.` };
  }

  let previous = index - 1;
  while (previous >= 0 && frames[previous].move?.player !== "opponent") previous--;
  const next = frames.findIndex(({ move }, i) => i > index && move?.player === "opponent");
  const priorRack = previous >= 0 ? recordedRack(frames[previous]) : undefined;
  const prior = priorRack && continuous(frames, previous, index) ? refill(frames[previous], priorRack) : undefined;
  const nextRack = next >= 0 ? recordedRack(frames[next]) : undefined;
  const joinsNext = nextRack && continuous(frames, index, next);
  // A tile carried forward from the previous rack must also fit the later
  // one unless it was played or might have been exchanged on this turn.
  const later = joinsNext && nextRack.complete && frame.move?.action?.kind !== "exchange"
    ? {
        move: next,
        limits: counts(nextRack.tiles + (frame.opponentPlayedTiles ?? "")),
      }
    : undefined;
  const bagEmpty = frame.bag?.count === 0 && !frame.bag.estimated && frame.observerRack !== undefined;
  const expected = bagEmpty ? pool.total : prior?.size;
  const complete = exact || length === (expected ?? Math.min(capacity, pool.total, prior?.max ?? capacity));
  const rack = { tiles: complete ? rackLetters(tiles) : tiles, complete };
  if (prior) {
    const error = checkRefill(rack, pool, prior, previous, capacity, later);
    if (error) return { error };
  }
  if (complete && length < capacity && available.total > capacity - rackLetters(frame.observerRack ?? "").length)
    return { error: `The rack should have ${capacity} tiles because tiles remained in the bag.` };
  const nextRefill = joinsNext ? refill(frame, rack) : undefined;
  if (nextRack && nextRefill) {
    const error = checkRefill(nextRack, remainingPool(frames[next]), nextRefill, index, capacity);
    if (error) return { error: `Move ${next}: ${error}` };
  }
  const warning = previous >= 0 && !prior ? `Couldn’t verify the refill from move ${previous}.`
    : prior && prior.size === undefined ? `The bag count at move ${previous} couldn’t be confirmed.`
    : nextRack && !nextRefill ? `Couldn’t compare with the saved rack at move ${next}.`
    : frame.bag?.estimated && rackLetters(frame.observerRack ?? "").length < capacity
      ? "Your rack wasn’t fully recorded, so the bag couldn’t be confirmed."
    : undefined;
  return { rack, warning };
}

export function checkSubmittedOpponentRack(
  frames: readonly ReplayFrame[], index: number, mode: "full" | "unseen", tiles: string,
): Check {
  const frame = frames[index];
  if (!frame?.position || !frame.opponentRackEntry)
    return { error: "The opponent’s position before this move is unavailable or ambiguous." };
  if ([...tiles].some((tile) => !rackTile(tile, frame.template.rules)))
    return { error: "Use the game’s uppercase tile letters and ? for a blank." };
  const rack = mode === "unseen" ? (frame.opponentPlayedTiles ?? "") + tiles : tiles;
  if (rack.length > frame.template.rackSize)
    return { error: `This ruleset allows at most ${frame.template.rackSize} tiles on the rack.` };
  if (!rackSlotsForMove({ board: frame.position.board, rack }, frame.position.tiles))
    return { error: "The rack is missing tiles the opponent placed on this move." };
  const locked = replayRack({ ...frame, opponentRackEntry: undefined }).orderedRack.rack;
  const slots = rackSlotsForLetters({ rack }, locked);
  if (!slots) return { error: "This rack conflicts with the rack established from the recorded position." };
  const used = new Set(slots);
  const rest = rackComposition([...rack].filter((_, index) => !used.has(index)).join(""));
  return checkOpponentRack(frames, index, locked + rest, true);
}

export function checkChangedOpponentRacks(game: Game, previous?: Game) {
  const changed = Object.entries(game.opponentRacks ?? {}).filter(([key, rack]) => {
    const old = previous?.opponentRacks?.[key];
    return old?.tiles !== rack.tiles || old?.complete !== rack.complete;
  });
  if (!changed.length) return;
  const { frames } = gameReplayTimeline(game);
  for (const [key, rack] of changed) {
    const index = frames.findIndex(({ opponentRackEntry }) => opponentRackEntry?.key === key);
    const check = checkOpponentRack(frames, index, rack.tiles, rack.complete);
    if ("error" in check) return check.error;
  }
}
