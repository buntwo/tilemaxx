import { boardTile, rackTile } from "./alphabet";
import { gameReplayTimeline, type ReplayFrame } from "./game-replay";
import {
  restoreArchivedGame,
  type Board,
  type BoardTemplate,
  type Game,
} from "./model";
import { rackComposition } from "./rack-entry";
import { unseenTiles } from "./tile-pool";

export type ReviewDraw = {
  index: number;
  replyIndex?: number;
  template: BoardTemplate;
  board: Board;
  before?: Board;
  rack?: string;
  refill?: { keep: string; pool: string; size: number };
};

function sameCells<T>(left: readonly T[], right: readonly T[]) {
  return (
    left.length === right.length &&
    left.every((value, index) => value === right[index])
  );
}

function after(frame?: ReplayFrame) {
  if (!frame?.position) return;
  const board = frame.position.board.slice();
  for (const { index, letter } of frame.position.tiles) board[index] = letter;
  return board;
}

function subtract(tiles: string, remove: string) {
  let rest = tiles;
  for (const tile of remove) {
    const index = rest.indexOf(tile);
    if (index < 0) return;
    rest = rest.slice(0, index) + rest.slice(index + 1);
  }
  return rest;
}

function inventory(board: Board, rack: string, template: BoardTemplate) {
  const unseen = unseenTiles({ board, rack }, template);
  if (!unseen.excess.length)
    return rackComposition(
      unseen.tiles.map(({ symbol, count }) => symbol.repeat(count)).join(""),
    );
}

function knownRack(rack: string | undefined, template: BoardTemplate) {
  if (
    rack === undefined ||
    rack.length > template.rackSize ||
    [...rack].some((tile) => tile !== "." && !rackTile(tile, template.rules))
  )
    return;
  return rackComposition(rack);
}

function previousRefill(
  prior: ReplayFrame,
  board: Board,
  template: BoardTemplate,
  solo = false,
  reply?: ReplayFrame,
): ReviewDraw["refill"] {
  const { position, rack, move, playedSlots } = prior;
  const previousRack = knownRack(rack, template);
  const action = move?.action;
  const slots = action?.kind === "pass" ? [] : playedSlots;
  if (
    !position ||
    rack === undefined ||
    previousRack === undefined ||
    !slots ||
    new Set(slots).size !== slots.length ||
    slots.some((slot) => !rack[slot] || rack[slot] === ".") ||
    (!slots.length && action?.kind !== "pass")
  )
    return;
  const priorPool = inventory(position.board, previousRack, template);
  const opponentSize = solo ? 0 : template.rackSize;
  if (
    priorPool === undefined ||
    (previousRack.length !== template.rackSize &&
      priorPool.length > opponentSize)
  )
    return;

  const keep = rackComposition(
    [...rack].filter((_, slot) => !slots.includes(slot)).join(""),
  );
  const bag = Math.max(0, priorPool.length - opponentSize);
  const exchange = action?.kind === "exchange";
  const size = exchange
    ? slots.length
    : slots.length
      ? Math.min(bag, template.rackSize - keep.length)
      : 0;
  const pool = inventory(board, exchange ? previousRack : keep, template);
  // Both inventories must differ only by the newly placed physical tiles.
  if (
    pool === undefined ||
    pool.length < size ||
    (exchange && bag < size) ||
    subtract(priorPool, rackComposition(reply?.opponentPlayedTiles ?? "")) !==
      pool
  )
    return;
  return { keep, pool, size };
}

/** One opportunity per own turn, plus an entered live rack after the latest reply. */
export function reviewDraws(
  game: Game,
  englishVariant?: BoardTemplate["englishVariant"],
): ReviewDraw[] {
  const { frames, scoreStart } = gameReplayTimeline(game);
  const source = restoreArchivedGame(game);
  const draws: ReviewDraw[] = [];
  for (let index = scoreStart + 1; index <= frames.length; index++) {
    const current = frames[index];
    const reply =
      !game.solo && frames[index - 1]?.move?.player === "opponent"
        ? frames[index - 1]
        : undefined;
    const live =
      !current &&
      !game.archived &&
      !source.scoring?.pendingBase &&
      !source.scoring?.end &&
      reply &&
      !reply.correctionAfter;
    if (!(current?.move?.player === "you" || live)) continue;
    const board = current ? current.board : source.board;
    const layout = current?.template ?? source.template;
    const template = { ...layout, englishVariant };
    if (
      !board ||
      board.length !== template.size ** 2 ||
      board.some((tile) => !boardTile(tile, template.rules))
    )
      continue;

    const priorIndex = index - (reply ? 2 : 1);
    const prior = frames[priorIndex];
    const priorAfter = after(prior);
    const replyAfter = after(reply);
    const sameReplyLayout =
      reply && sameCells(reply.template.premiums, template.premiums);
    const replyBefore =
      reply?.position?.board ??
      (reply?.move?.action && !prior?.correctionAfter ? priorAfter : undefined);
    const before =
      reply &&
      !reply.correctionAfter &&
      sameReplyLayout &&
      replyBefore?.every((tile) => boardTile(tile, template.rules)) &&
      sameCells(replyAfter ?? replyBefore, board)
        ? replyBefore
        : undefined;

    const observedRack = knownRack(reply?.observerRack, template);
    const rawRack = knownRack(
      current ? (current.rack ?? reply?.observerRack) : source.rack,
      template,
    );
    const evidenceMatches =
      rawRack !== undefined &&
      inventory(board, rawRack, template) !== undefined &&
      (observedRack?.length !== rawRack.length || observedRack === rawRack);
    let rack =
      evidenceMatches && rawRack.length === template.rackSize
        ? rawRack
        : undefined;
    let refill: ReviewDraw["refill"];

    const opening =
      scoreStart === 0 &&
      priorIndex === 0 &&
      (reply ? before && !before.some(Boolean) : !board.some(Boolean));
    const continuous =
      priorIndex > scoreStart &&
      prior?.move?.player === "you" &&
      priorAfter &&
      !prior.correctionAfter &&
      sameCells(prior.template.premiums, template.premiums) &&
      (reply
        ? before && sameCells(priorAfter, before)
        : game.solo && sameCells(priorAfter, board));
    if (opening) {
      const pool = inventory(board, "", template);
      if (pool !== undefined && pool.length >= template.rackSize)
        refill = { keep: "", pool, size: template.rackSize };
    } else if (continuous) {
      refill = previousRefill(prior, board, template, game.solo, reply);
    }

    if (
      refill &&
      rawRack !== undefined &&
      rawRack.length >= refill.keep.length + refill.size
    ) {
      const actual = subtract(rawRack, refill.keep);
      if (
        evidenceMatches &&
        actual?.length === refill.size &&
        subtract(refill.pool, actual) !== undefined &&
        (!prior?.draw?.tiles ||
          prior.draw.tiles.length !== prior.draw.count ||
          rackComposition(prior.draw.tiles) === actual) &&
        (prior?.afterRack === undefined || prior.afterRack === rawRack)
      ) {
        rack = rawRack;
      } else {
        refill = undefined;
      }
    }

    if (
      (refill?.size && (rack !== undefined || !!before)) ||
      (before && (rack !== undefined || sameCells(before, board)))
    ) {
      draws.push({
        index: index - 1,
        replyIndex: before ? index - 2 : undefined,
        template,
        board,
        before,
        rack,
        refill,
      });
    }
  }
  return draws;
}
