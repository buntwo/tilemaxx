import { alphabetFor, rackTile } from "./alphabet";
import { type Lexicon, edgeOffset } from "./lexicon";
import {
  type Board,
  type BoardTemplate,
  type Move,
  type Placement,
  type Position,
  bingoPoints,
  isBingo,
  minimumBingoTiles,
  tileScore,
  SCORES,
  letterBonuses,
  wordBonuses,
} from "./model";
import { splitRack } from "./rack-entry";
import { learnedLeave } from "./leave-table";
import { leaveTileValue, leaveValue } from "./rack-leave";
import { searchBingoDrawLanes, type BingoTarget } from "./bingo-draw-lanes";

// Paired bingo searches start consistently benefiting around this density.
const MIN_BINGO_LANE_DENSITY = 0.04;

export const SEARCH_LIMITS = {
  maxNodes: 2_000_000,
  maxMoves: 150_000,
  maxMs: 2_000,
};
type Limits = Partial<typeof SEARCH_LIMITS>;
type Options = {
  bingoOnly?: boolean;
  unsorted?: boolean;
  requiredTiles?: string;
  rankLeave?: boolean;
  replyCount?: number;
};
type SearchMode = "moves" | "score" | "score-and-bingo" | "reply" | "score-and-equity";
export const BIG_REPLY_SCORE = 40;

export interface PremiumReply {
  word: string;
  score: number;
  tiles: Placement[];
}

interface PremiumSearch {
  counts: readonly number[];
  targets: ReadonlySet<number>;
  replies: Map<number, PremiumReply>;
}

export class SearchLimitError extends Error {
  constructor(readonly reason?: "time" | "nodes" | "moves") {
    super(
      "This search is too large to finish safely. Replace one or more blanks with known letters, or use a smaller word list, then try again. No partial results were shown.",
    );
    this.name = "SearchLimitError";
  }
}

interface Start {
  line: number;
  position: number;
  cell: number;
}

interface RankedStarts {
  starts: Start[];
  ceilings: number[];
}

interface Direction {
  direction: Move["direction"];
  step: number;
  starts: Start[];
  anchorSquares: Start[];
  toAnchor: Uint8Array;
  space: Uint8Array;
  mask: Int32Array;
  crossScore: Uint8Array;
  prefix: string[];
  suffix: string[];
}

function prepareDirection(
  crossMask: (prefix: string, suffix: string) => number,
  letters: string[],
  points: Uint8Array,
  anchors: Uint8Array,
  size: number,
  rackSize: number,
  across: boolean,
  allLetters: number,
  prior?: Direction,
  dirty?: Set<number>,
): Direction {
  const step = across ? 1 : size;
  const crossStep = across ? size : 1;
  const cellCount = size ** 2;
  const starts: Start[] = [];
  const anchorSquares: Start[] = [];
  const toAnchor = prior ? prior.toAnchor.slice() : new Uint8Array(cellCount);
  const space = prior ? prior.space.slice() : new Uint8Array(cellCount);
  const mask = prior ? prior.mask.slice() : new Int32Array(cellCount).fill(allLetters);
  const crossScore = prior
    ? prior.crossScore.slice()
    : new Uint8Array(cellCount);
  const prefix = prior
    ? prior.prefix.slice()
    : Array<string>(cellCount).fill("");
  const suffix = prior
    ? prior.suffix.slice()
    : Array<string>(cellCount).fill("");
  const previousStarts = Array.from({ length: size }, () => [] as Start[]);
  const previousAnchors = Array.from({ length: size }, () => [] as Start[]);
  if (prior) {
    for (const start of prior.starts) previousStarts[start.line].push(start);
    for (const anchor of prior.anchorSquares)
      previousAnchors[anchor.line].push(anchor);
  }
  for (let line = 0; line < size; line++) {
    if (prior && dirty && !dirty.has(line)) {
      starts.push(...previousStarts[line]);
      anchorSquares.push(...previousAnchors[line]);
      continue;
    }

    const first = line * crossStep;
    let distance = size + 1;
    let remaining = 0;
    for (let position = size - 1; position >= 0; position--) {
      const cell = first + position * step;
      if (!letters[cell]) {
        remaining++;
        distance = anchors[cell] ? 1 : distance + 1;
      }
      toAnchor[cell] = distance;
      space[cell] = remaining;
    }
    for (let position = 0; position < size; position++) {
      const cell = first + position * step;
      if (
        toAnchor[cell] <= rackSize &&
        (position === 0 || !letters[cell - step])
      ) {
        starts.push({ line, position, cell });
      }
      if (anchors[cell]) anchorSquares.push({ line, position, cell });
      mask[cell] = allLetters;
      crossScore[cell] = 0;
      prefix[cell] = "";
      suffix[cell] = "";
      // Only an anchor can touch existing tiles perpendicular to the move.
      if (!anchors[cell] || letters[cell]) continue;
      for (
        let row = line - 1, i = cell - crossStep;
        row >= 0 && letters[i];
        row--, i -= crossStep
      ) {
        prefix[cell] = letters[i] + prefix[cell];
        crossScore[cell] += points[i];
      }
      for (
        let row = line + 1, i = cell + crossStep;
        row < size && letters[i];
        row++, i += crossStep
      ) {
        suffix[cell] += letters[i];
        crossScore[cell] += points[i];
      }
      if (prefix[cell] || suffix[cell]) {
        mask[cell] = crossMask(prefix[cell], suffix[cell]);
      }
    }
  }
  return {
    direction: across ? "across" : "down",
    step,
    starts,
    anchorSquares,
    toAnchor,
    space,
    mask,
    crossScore,
    prefix,
    suffix,
  };
}

// A bingo cannot jump an empty square with no legal perpendicular letter.
function bingoLaneSpace(
  { step, mask }: Direction,
  letters: string[],
  size: number,
) {
  const space = new Uint8Array(letters.length);
  const crossStep = step === 1 ? size : 1;
  for (let line = 0; line < size; line++) {
    let empty = 0;
    for (let position = size - 1; position >= 0; position--) {
      const cell = line * crossStep + position * step;
      if (!letters[cell]) empty = mask[cell] ? empty + 1 : 0;
      space[cell] = empty;
    }
  }
  return space;
}

/** Optimistic suffix scores for each square and remaining tile count. */
function prepareScoreBounds(
  { step, mask, crossScore, prefix, suffix }: Direction,
  size: number,
  rackSize: number,
  points: Uint8Array,
  codes: Int16Array,
  lm: Uint8Array,
  wm: Uint8Array,
) {
  const stride = rackSize + 1;
  const length = size ** 2 * stride;
  const reachable = new Uint8Array(size ** 2);
  const boardPoints = new Uint16Array(length);
  const wordFactor = new Uint32Array(length).fill(1);
  const crossPoints = new Uint16Array(length);
  const letterFactor = new Uint8Array(length);
  const crossFactor = new Uint8Array(length);
  const crossStep = step === 1 ? size : 1;
  for (let line = 0; line < size; line++) {
    for (let position = size - 1; position >= 0; position--) {
      const cell = line * crossStep + position * step;
      const occupied = codes[cell] !== -1;
      if (!occupied && !mask[cell]) continue;
      const hasCross = !!(prefix[cell] || suffix[cell]);
      const next = cell + step;
      const edge = position === size - 1;
      reachable[cell] = (occupied ? 0 : 1) + (edge ? 0 : reachable[next]);
      const letter = occupied ? 0 : lm[cell];
      const word = occupied ? 1 : wm[cell];
      for (let tiles = occupied ? 0 : 1; tiles <= rackSize; tiles++) {
        const index = cell * stride + tiles;
        const tail = next * stride + tiles - (occupied ? 0 : 1);
        boardPoints[index] = points[cell] + (edge ? 0 : boardPoints[tail]);
        wordFactor[index] = word * (edge ? 1 : wordFactor[tail]);
        crossPoints[index] =
          (hasCross ? crossScore[cell] * word : 0) +
          (edge ? 0 : crossPoints[tail]);
        letterFactor[index] = Math.max(letter, edge ? 0 : letterFactor[tail]);
        crossFactor[index] = Math.max(
          hasCross ? letter * word : 0,
          edge ? 0 : crossFactor[tail],
        );
      }
    }
  }
  return {
    reachable,
    boardPoints,
    wordFactor,
    crossPoints,
    letterFactor,
    crossFactor,
  };
}

function prepareLayout(template: BoardTemplate) {
  const { size, rackSize, rules, start } = template;
  if (
    !Number.isInteger(size) ||
    size < 5 ||
    size > 25 ||
    template.premiums.length !== size ** 2
  ) {
    throw new Error("The board size does not match its layout.");
  }
  const alphabet = alphabetFor(rules);
  return {
    alphabet,
    template,
    size,
    rackSize,
    rules,
    start,
    bingoTiles: minimumBingoTiles(template),
    bingoCounts: Array.from({ length: rackSize + 1 }, (_, played) =>
      isBingo(template, played),
    ),
    bonuses: Array.from({ length: rackSize + 1 }, (_, played) =>
      bingoPoints(template, played),
    ),
    lm: Uint8Array.from(template.premiums, (p) => letterBonuses[p] ?? 1),
    wm: Uint8Array.from(template.premiums, (p) => wordBonuses[p] ?? 1),
    letterPoints: Uint8Array.from(
      alphabet.letters,
      (letter) => SCORES[rules][letter],
    ),
    indexPrefixes: Array.from({ length: size ** 2 }, (_, i) => `${i}:`),
  };
}

/** Compile a board snapshot once so it can be searched with many different racks. */
export function prepareSolver(
  lexicon: Lexicon,
  board: Board,
  template: BoardTemplate,
) {
  return prepareBoardSolver(
    lexicon,
    board,
    prepareLayout(template),
    (prefix, suffix) => lexicon.crossMask(prefix, suffix),
  );
}

/** Reuse layout data and cross-checks across an analysis's many board snapshots.
 * The layout is captured now; the lexicon must remain immutable for the session.
 * Keep the cache local and bounded so finished analyses release their memory.
 */
export function createSolverFactory(
  lexicon: Lexicon,
  template: BoardTemplate,
  incremental = false,
) {
  const layout = prepareLayout(template);
  const masks = new Map<string, number>();
  const crossMask = (prefix: string, suffix: string) => {
    const key = `${prefix}.${suffix}`;
    const cached = masks.get(key);
    if (cached !== undefined) return cached;
    const mask = lexicon.crossMask(prefix, suffix);
    if (masks.size >= 4_096) masks.delete(masks.keys().next().value!);
    masks.set(key, mask);
    return mask;
  };
  const geometry = new WeakMap<Board, Geometry>();
  const parents = new WeakMap<Board, { board: Board; changed: number[] }>();
  function prepareGeometry(board: Board): Geometry {
    let data = geometry.get(board);
    if (!data) {
      const parent = parents.get(board);
      data = buildGeometry(
        board,
        layout,
        crossMask,
        parent && prepareGeometry(parent.board),
        parent?.changed,
      );
      geometry.set(board, data);
    }
    return data;
  }
  const prepare = (board: Board) =>
    prepareBoardSolver(
      lexicon,
      board,
      layout,
      crossMask,
      incremental ? prepareGeometry(board) : undefined,
    );
  return Object.assign(prepare, {
    place(board: Board, move: Move): Board {
      const next = [...board];
      for (const { index, letter } of move.tiles) next[index] = letter;
      if (incremental)
        parents.set(next, {
          board,
          changed: move.tiles.map(({ index }) => index),
        });
      return next;
    },
    singleMoves(board: Board, rack: string): Move[] {
      if (rack.length !== 1)
        throw new Error("Single-tile search needs one tile.");
      return singleTileMoves(board, rack, layout, prepareGeometry(board));
    },
  });
}

function prepareBoardSolver(
  lexicon: Lexicon,
  board: Board,
  layout: ReturnType<typeof prepareLayout>,
  crossMask: (prefix: string, suffix: string) => number,
  geometry?: ReturnType<typeof buildGeometry>,
) {
  const {
    size,
    rackSize,
    rules,
    start,
    bingoTiles,
    bingoCounts,
    bonuses,
    lm,
    wm,
    letterPoints,
    indexPrefixes,
    alphabet,
    template,
  } = layout;
  const { count: letterCount, code, all: allLetters, placementLetters } = alphabet;
  if (lexicon.alphabet.letters !== alphabet.letters)
    throw new Error("The word list index does not match the game alphabet.");
  if (board.length !== size ** 2)
    throw new Error("The board size does not match its layout.");
  const { letters, codes, points, anchors, directions } =
    geometry ?? buildGeometry(board, layout, crossMask);
  const { first, mask: children, terminal, maxTail } = lexicon;
  const table = learnedLeave(template);
  const boundStride = rackSize + 1;
  const scoreBounds: ReturnType<typeof prepareScoreBounds>[] = [];
  let bonusBounds: Uint16Array | undefined;
  let bingoLanes: { space: Uint8Array; possible: boolean }[] | null | undefined;
  function prepareBingoLanes() {
    let needed = Math.ceil(letters.length * MIN_BINGO_LANE_DENSITY);
    for (const letter of letters) {
      if (letter && --needed === 0) break;
    }
    if (needed > 0) return null;
    return directions.map((direction) => {
      const space = direction.mask.includes(0)
        ? bingoLaneSpace(direction, letters, size)
        : direction.space;
      return {
        space,
        possible: direction.starts.some(({ cell }) => space[cell] >= bingoTiles),
      };
    });
  }
  let startOrders:
    | {
        rackLength: number;
        byDirection: Map<number, RankedStarts>[];
      }
    | undefined;

  function run(
    rack: string,
    limits: Limits,
    options: Options,
    mode: SearchMode,
    premiumSearch?: PremiumSearch,
    bigReplies?: PremiumReply[],
    captureBingo?: (placement: BingoTarget) => void,
  ) {
    const replyOnly = mode === "reply";
    const trackEquity = mode === "score-and-equity";
    const summaryOnly = mode === "score" || mode === "score-and-bingo" || trackEquity;
    const trackBingo = mode === "score-and-bingo";
    const budget = { ...SEARCH_LIMITS, ...limits };
    for (const key of Object.keys(
      SEARCH_LIMITS,
    ) as (keyof typeof SEARCH_LIMITS)[]) {
      if (
        !Number.isFinite(budget[key]) ||
        budget[key] < 0 ||
        budget[key] > SEARCH_LIMITS[key]
      ) {
        throw new Error("Invalid search budget.");
      }
    }
    const deadline = performance.now() + budget.maxMs;
    if (
      [...rack].some((tile) => tile !== "." && !rackTile(tile.toUpperCase(), rules)) ||
      rack.length > rackSize ||
      rack.length > 10
    ) {
      throw new Error("The rack contains invalid tiles or too many letters.");
    }
    rack = rack.replaceAll(".", "").toUpperCase();
    const rackLength = premiumSearch
      ? Math.min(
          3,
          rackSize,
          premiumSearch.counts.reduce((a, b) => a + b, 0),
        )
      : rack.length;
    const moves: Move[] = [];
    const replyCount = options.replyCount ?? 1;
    const replyValues = replyCount > 1 ? [] as number[] : undefined;
    let bestScore = 0,
      scoreToBeat = replyOnly || trackEquity ? -Infinity : 0,
      hasBingo = false;
    if (!rackLength || (options.bingoOnly && rackLength < bingoTiles))
      return { moves, bestScore, hasBingo, bestEquity: scoreToBeat };
    if (performance.now() >= deadline) throw new SearchLimitError("time");

    const counts = premiumSearch ? new Uint16Array(letterCount) : new Uint8Array(letterCount);
    let rackMask = 0,
      blankCount = 0;
    for (const letter of rack) {
      if (letter === "?") blankCount++;
      else {
        const index = code(letter);
        counts[index]++;
        rackMask |= 1 << index;
      }
    }
    const bingoOnly = options.bingoOnly === true;
    if (bingoOnly && bingoLanes === undefined) bingoLanes = prepareBingoLanes();
    if (bingoOnly && bingoLanes && !bingoLanes.some(({ possible }) => possible))
      return { moves, bestScore, hasBingo, bestEquity: scoreToBeat };
    const pruneScore = (mode === "score" || replyOnly || trackEquity) && blankCount > 0;
    // Keep the traversal order for tied example plays in a heatmap.
    const prioritizeStarts = pruneScore && !bigReplies && !replyOnly && !trackEquity;
    if (prioritizeStarts && startOrders?.rackLength !== rackLength) {
      startOrders = {
        rackLength,
        byDirection: directions.map(() => new Map()),
      };
    }
    let remainingPoints = 0;
    if (pruneScore) {
      for (let code = 0; code < counts.length; code++)
        remainingPoints += counts[code] * letterPoints[code];
      if (!bonusBounds) {
        bonusBounds = new Uint16Array(boundStride ** 2);
        for (let used = 0; used <= rackSize; used++) {
          let most = bonuses[used];
          for (let more = 0; more <= rackSize - used; more++) {
            most = Math.max(most, bonuses[used + more]);
            bonusBounds[used * boundStride + more] = most;
          }
        }
      }
    }
    if (premiumSearch) {
      counts.set(premiumSearch.counts.slice(0, letterCount));
      for (let code = 0; code < counts.length; code++) {
        if (counts[code]) rackMask |= 1 << code;
      }
      blankCount = premiumSearch.counts[letterCount];
    }

    // Each remaining subrack has one key, including repeated natural tiles.
    // The product of the radices is at most 2 to the power of the rack size.
    const weights = options.rankLeave && (replyOnly || trackEquity)
      ? new Uint16Array(letterCount) : undefined;
    const leaveCeilings =
      weights && pruneScore && !table ? new Uint8Array(letterCount) : undefined;
    let radix = 1;
    let leaveKey = 0;
    let leaveCeiling = 0;
    if (weights) {
      for (let bits = rackMask; bits; bits &= bits - 1) {
        const code = 31 - Math.clz32(bits & -bits);
        weights[code] = radix;
        leaveKey += counts[code] * radix;
        radix *= counts[code] + 1;
        if (leaveCeilings) {
          leaveCeilings[code] = Math.max(0, leaveTileValue(placementLetters[code]));
          leaveCeiling += counts[code] * leaveCeilings[code];
        }
      }
      leaveKey += blankCount * radix;
      if (!table) leaveCeiling += blankCount * leaveTileValue("?");
    }
    const blankLeave = table ? 0 : leaveTileValue("?");
    const leaveCache = table && mode === "moves" ? new Map<string, number>() : undefined;
    function evaluateLeave(leave: string) {
      let value = leaveCache?.get(leave);
      if (value === undefined) {
        value = leaveValue(leave, template);
        leaveCache?.set(leave, value);
      }
      return value;
    }
    function remainingLeave(available: number, blanks: number) {
      let leave = "";
      for (let bits = available; bits; bits &= bits - 1) {
        const code = 31 - Math.clz32(bits & -bits);
        leave += placementLetters[code].repeat(counts[code]);
      }
      return leave + "?".repeat(blanks);
    }
    const replyLeaveCache = weights && new Float64Array(radix * (blankCount + 1)).fill(NaN);
    function replyLeave(available: number, blanks: number) {
      if (!replyLeaveCache) return 0;
      const cached = replyLeaveCache[leaveKey];
      return Number.isNaN(cached)
        ? (replyLeaveCache[leaveKey] = evaluateLeave(remainingLeave(available, blanks)))
        : cached;
    }
    // A learned leave can have positive interactions, so per-tile sums no
    // longer bound its value. Bound each remaining rack by its best subrack.
    const learnedCeilings = table && weights && pruneScore && replyLeaveCache
      ? new Float64Array(replyLeaveCache.length) : undefined;
    if (learnedCeilings && weights && replyLeaveCache) {
      const rackLetters: { letter: string; step: number; copies: number }[] = [];
      for (let bits = rackMask; bits; bits &= bits - 1) {
        const code = 31 - Math.clz32(bits & -bits);
        rackLetters.push({ letter: placementLetters[code], step: weights[code], copies: counts[code] });
      }
      rackLetters.push({ letter: "?", step: radix, copies: blankCount });
      function fill(index: number, key: number, leave: string) {
        if (index === rackLetters.length) {
          learnedCeilings![key] = replyLeaveCache![key] = evaluateLeave(leave);
          return;
        }
        const { letter, step, copies } = rackLetters[index];
        for (let n = 0; n <= copies; n++) fill(index + 1, key + n * step, leave + letter.repeat(n));
      }
      fill(0, 0, "");
      for (const { step, copies } of rackLetters)
        for (let key = step; key < learnedCeilings.length; key++)
          if (Math.floor(key / step) % (copies + 1))
            learnedCeilings[key] = Math.max(learnedCeilings[key], learnedCeilings[key - step]);
    }


    // Required tiles describe physical rack copies. Compare what remains so
    // a board letter or a blank assigned to the same letter cannot satisfy it.
    const required = options.requiredTiles?.toUpperCase();
    const maxRemaining = required ? new Map<number, number>() : undefined;
    let maxBlanks = blankCount;
    if (required && maxRemaining) {
      for (const letter of required) {
        if (letter === "?") maxBlanks--;
        else {
          const index = code(letter);
          maxRemaining.set(index, (maxRemaining.get(index) ?? counts[index]) - 1);
        }
      }
      if (maxBlanks < 0 || [...maxRemaining.values()].some((n) => !(n >= 0)))
        return { moves, bestScore, hasBingo, bestEquity: scoreToBeat };
    }

    let nodes = 0,
      moveCount = 0;
    function visitNode() {
      if (++nodes > budget.maxNodes) throw new SearchLimitError("nodes");
      if ((nodes & 255) === 0 && performance.now() >= deadline)
        throw new SearchLimitError("time");
    }
    const seenSingles = new Set<number>();
    const tileCells = new Uint16Array(rackLength);
    const tileCodes = new Uint8Array(rackLength);
    const wordCodes = new Uint8Array(size);

    for (const [axis, geometry] of directions.entries()) {
      const {
        direction,
        step,
        starts,
        anchorSquares,
        mask,
        toAnchor,
        space,
        crossScore,
        prefix,
        suffix,
      } = geometry;
      let startLine = 0,
        startPosition = 0;
      const bingoLane = bingoOnly ? bingoLanes?.[axis] : undefined;
      if (bingoLane && !bingoLane.possible) continue;
      const lane = bingoLane?.space;
      const bingoSpace = lane ?? space;
      const bounds = pruneScore
        ? (scoreBounds[axis] ??= prepareScoreBounds(
            geometry, size, rackSize, points, codes, lm, wm,
          ))
        : undefined;
      const bonusCeiling = bonusBounds;
      const upperBound =
        bounds && bonusCeiling
          ? (
              cell: number,
              position: number,
              node: number,
              used: number,
              sum: number,
              multiplier: number,
              crossTotal: number,
            ) => {
              const squares = size - position;
              if (!squares)
                return sum * multiplier + crossTotal + bonuses[used];
              const tail = maxTail[node];
              const empty =
                tail >= squares
                  ? space[cell]
                  : space[cell] - space[cell + tail * step];
              const tiles = Math.min(
                rackLength - used,
                empty,
                bounds.reachable[cell],
              );
              const index = cell * boundStride + tiles;
              const word = multiplier * bounds.wordFactor[index];
              // Relax the word constraint and give every remaining face point
              // the largest applicable premium in each scoring component.
              return (
                (sum + bounds.boardPoints[index]) * word +
                crossTotal +
                bounds.crossPoints[index] +
                remainingPoints *
                  (word * bounds.letterFactor[index] +
                    bounds.crossFactor[index]) +
                bonusCeiling[used * boundStride + tiles]
              );
            }
          : undefined;
      // Number of new tiles needed to reach the next target in this direction.
      const toPremium = premiumSearch && new Uint8Array(board.length);
      if (toPremium && premiumSearch) {
        const crossStep = step === 1 ? size : 1;
        for (let line = 0; line < size; line++) {
          let distance = size + 1;
          for (let p = size - 1; p >= 0; p--) {
            const cell = line * crossStep + p * step;
            if (!letters[cell])
              distance = premiumSearch.targets.has(cell) ? 1 : distance + 1;
            toPremium[cell] = distance;
          }
        }
      }
      function emit(
        length: number,
        used: number,
        score: number,
        available: number,
        blanks: number,
      ) {
        if (maxRemaining) {
          if (blanks > maxBlanks) return;
          for (const [code, max] of maxRemaining)
            if (counts[code] > max) return;
        }
        // Multiple new squares determine the word's axis. A one-tile play
        // making two words can be found from both axes.
        if (used === 1) {
          const key = tileCells[0] * 52 + tileCodes[0];
          if (seenSingles.has(key)) return;
          seenSingles.add(key);
        }
        if (premiumSearch) {
          for (let k = 0; k < used; k++) {
            const square = tileCells[k];
            if (
              !premiumSearch.targets.has(square) ||
              (premiumSearch.replies.get(square)?.score ?? -1) >= score
            )
              continue;
            let word = "";
            for (let i = 0; i < length; i++) word += placementLetters[wordCodes[i]];
            premiumSearch.replies.set(square, {
              word,
              score,
              tiles: Array.from({ length: used }, (_, i) => ({
                index: tileCells[i],
                letter: placementLetters[tileCodes[i]],
              })),
            });
          }
          return;
        }
        if (moveCount >= budget.maxMoves) throw new SearchLimitError("moves");
        moveCount++;
        if (trackEquity) {
          if (score > bestScore) bestScore = score;
          const equity = score + replyLeave(available, blanks);
          if (equity > scoreToBeat) scoreToBeat = equity;
          return;
        }
        if (summaryOnly) {
          if (score > bestScore) {
            bestScore = score;
            // Heatmaps need every tied best reply once it reaches the threshold.
            scoreToBeat =
              bigReplies && score >= BIG_REPLY_SCORE ? score - 1 : score;
            if (bigReplies) bigReplies.length = 0;
            if (captureBingo) {
              const row = direction === "across" ? startLine : startPosition;
              const col = direction === "across" ? startPosition : startLine;
              const start = row * size + col;
              let word = "";
              let nextTile = 0;
              for (let i = 0; i < length; i++)
                word += letters[start + i * step] || placementLetters[tileCodes[nextTile++]];
              captureBingo({
                word: word.toUpperCase(),
                row, col, direction, score,
                tiles: Array.from({ length: used }, (_, i) => ({
                  index: tileCells[i],
                  letter: placementLetters[tileCodes[i]],
                })),
              });
            }
          }
          if (bigReplies && score >= BIG_REPLY_SCORE && score === bestScore) {
            let word = "";
            for (let i = 0; i < length; i++) word += placementLetters[wordCodes[i]];
            bigReplies.push({
              word,
              score,
              tiles: Array.from({ length: used }, (_, i) => ({
                index: tileCells[i],
                letter: placementLetters[tileCodes[i]],
              })),
            });
          }
          hasBingo ||= trackBingo && bingoCounts[used];
          return;
        }
        let leave: string | undefined;
        let replyValue = score;
        if (replyOnly) {
          if (replyLeaveCache) {
            let cached = replyLeaveCache[leaveKey];
            if (Number.isNaN(cached)) {
              leave = remainingLeave(available, blanks);
              cached = replyLeaveCache[leaveKey] = evaluateLeave(leave);
            }
            replyValue += cached;
          }
          // Reply ties follow the same anchor traversal as the full move list.
          if (replyValue <= scoreToBeat) return;
          if (!replyValues) scoreToBeat = replyValue;
        }
        const tiles: Placement[] = [];
        const keys: string[] = [];
        const crosses: string[] = [];
        for (let k = 0; k < used; k++) {
          const index = tileCells[k];
          const letter = placementLetters[tileCodes[k]];
          tiles.push({ index, letter });
          keys.push(indexPrefixes[index] + letter);
          if (prefix[index] || suffix[index]) {
            crosses.push(prefix[index] + letter.toUpperCase() + suffix[index]);
          }
        }
        let word = "";
        for (let k = 0; k < length; k++) word += placementLetters[wordCodes[k]];
        leave ??= remainingLeave(available, blanks);
        const move: Move = {
          id: keys.sort().join(","),
          word,
          row: direction === "across" ? startLine : startPosition,
          col: direction === "across" ? startPosition : startLine,
          direction,
          score,
          tiles,
          leave,
          ...(table && { leaveEquity: evaluateLeave(leave) }),
          blanks: blankCount - blanks,
          crosses,
        };
        if (!replyOnly) moves.push(move);
        else if (!replyValues) moves[0] = move;
        else {
          const before = replyValues.findIndex((value) => value < replyValue);
          const index = before < 0 ? replyValues.length : before;
          replyValues.splice(index, 0, replyValue);
          moves.splice(index, 0, move);
          if (moves.length > replyCount) {
            replyValues.pop();
            moves.pop();
          }
          // The pruning threshold is the last accepted reply once the list is full.
          if (moves.length === replyCount) scoreToBeat = replyValues[replyCount - 1];
        }
      }

      function walk(
        cell: number,
        length: number,
        node: number,
        used: number,
        available: number,
        blanks: number,
        sum: number,
        multiplier: number,
        crossTotal: number,
        connected: boolean,
        hitsPremium = false,
      ) {
        if (++nodes > budget.maxNodes) throw new SearchLimitError("nodes");
        if ((nodes & 255) === 0 && performance.now() >= deadline)
          throw new SearchLimitError("time");
        const position = startPosition + length;
        const atEdge = position === size;
        if (
          toPremium &&
          !hitsPremium &&
          (atEdge || toPremium[cell] > rackLength - used)
        )
          return false;
        if (
          bingoOnly &&
          (maxTail[node] < bingoTiles - used ||
            (atEdge ? used < bingoTiles : bingoSpace[cell] < bingoTiles - used))
        )
          return false;
        if (!connected && (atEdge || toAnchor[cell] > rackLength - used))
          return false;
        if (upperBound) {
          const scoreCeiling = upperBound(cell, position, node, used, sum, multiplier, crossTotal);
          if ((!trackEquity || scoreCeiling <= bestScore) &&
              scoreCeiling + (learnedCeilings?.[leaveKey] ?? leaveCeiling) <= scoreToBeat)
            return false;
        }
        if (
          terminal[node] &&
          length >= 2 &&
          used &&
          connected &&
          (atEdge || !letters[cell]) &&
          (!bingoOnly || bingoCounts[used])
        ) {
          emit(
            length,
            used,
            sum * multiplier + crossTotal + bonuses[used],
            available,
            blanks,
          );
          if (bingoOnly && !summaryOnly && !replyOnly && moveCount) return true;
        }
        if (atEdge) return false;
        if (letters[cell]) {
          const code = codes[cell];
          const child = lexicon.child(node, code);
          if (!child) return false;
          if (!summaryOnly || bigReplies) wordCodes[length] = code;
          return walk(
            cell + step,
            length + 1,
            child,
            used,
            available,
            blanks,
            sum + points[cell],
            multiplier,
            crossTotal,
            connected,
            hitsPremium,
          );
        }
        if (used === rackLength) return false;
        const allChildren = children[node];
        let possible = allChildren & mask[cell] & (blanks ? allLetters : available);
        if (!possible) return false;
        const nextMultiplier = multiplier * wm[cell];
        const hasCross = !!(prefix[cell] || suffix[cell]);
        const baseCross = crossTotal + crossScore[cell] * wm[cell];
        const nextConnected = connected || !!anchors[cell];
        const nextHitsPremium = hitsPremium || premiumSearch?.targets.has(cell);
        tileCells[used] = cell;
        while (possible) {
          const code = 31 - Math.clz32(possible);
          const bit = 1 << code;
          possible ^= bit;
          const child = first[node] + edgeOffset(allChildren, code);
          if (!summaryOnly || bigReplies) wordCodes[length] = code;
          if (available & bit) {
            const value = letterPoints[code];
            const points = value * lm[cell];
            const left = --counts[code] ? available : available ^ bit;
            tileCodes[used] = code;
            if (bounds) remainingPoints -= value;
            if (weights) {
              leaveKey -= weights[code];
              if (leaveCeilings) leaveCeiling -= leaveCeilings[code];
            }
            const found = walk(
              cell + step,
              length + 1,
              child,
              used + 1,
              left,
              blanks,
              sum + points,
              nextMultiplier,
              baseCross + (hasCross ? points * wm[cell] : 0),
              nextConnected,
              nextHitsPremium,
            );
            if (bounds) remainingPoints += value;
            if (weights) {
              leaveKey += weights[code];
              if (leaveCeilings) leaveCeiling += leaveCeilings[code];
            }
            counts[code]++;
            if (found) return true;
          }
          if (blanks) {
            tileCodes[used] = code + letterCount;
            if (weights) {
              leaveKey -= radix;
              leaveCeiling -= blankLeave;
            }
            const found = walk(
              cell + step,
              length + 1,
              child,
              used + 1,
              available,
              blanks - 1,
              sum,
              nextMultiplier,
              baseCross,
              nextConnected,
              nextHitsPremium,
            );
            if (weights) {
              leaveKey += radix;
              leaveCeiling += blankLeave;
            }
            if (found) return true;
          }
        }
        return false;
      }

      // Enumerating from each leftmost anchor shares rack-prefix traversal.
      // Keep ranked word starts for score-bound searches and the established
      // ordering of tied heatmap examples.
      if ((!pruneScore || replyOnly) && !bigReplies) {
        const leftCodes = new Uint8Array(rackLength);
        for (const anchor of anchorSquares) {
          if (performance.now() >= deadline) throw new SearchLimitError("time");
          startLine = anchor.line;
          if (anchor.position > 0 && letters[anchor.cell - step]) {
            // A fixed contiguous prefix belongs to this anchor. Mixed prefixes
            // are generated from the earlier anchor where their first tile goes.
            let position = anchor.position,
              cell = anchor.cell;
            while (position > 0 && letters[cell - step]) {
              position--;
              cell -= step;
            }
            if (lane && lane[cell] < bingoTiles) continue;
            startPosition = position;
            if (walk(cell, 0, 0, 0, rackMask, blankCount, 0, 1, 0, false))
              return { moves, bestScore, hasBingo, bestEquity: scoreToBeat };
            continue;
          }
          // Assign each play to its first newly covered anchor. The rack-only
          // prefix may cover neither an earlier anchor nor an existing tile.
          let limit = 0;
          while (limit < anchor.position && limit < rackLength - 1) {
            const cell = anchor.cell - (limit + 1) * step;
            if (letters[cell] || anchors[cell]) break;
            limit++;
          }
          const minimumPrefix = lane
            ? Math.max(0, bingoTiles - lane[anchor.cell])
            : 0;
          if (minimumPrefix > limit) continue;
          function leftPart(
            node: number,
            length: number,
            available: number,
            blanks: number,
          ): boolean {
            if (lane && maxTail[node] < bingoTiles - length) {
              visitNode();
              return false;
            }
            if (length < minimumPrefix) visitNode();
            else {
              startPosition = anchor.position - length;
              let sum = 0,
                multiplier = 1,
                hitsPremium = false;
              // Growing the prefix shifts it left, changing its premium squares.
              for (let i = 0; i < length; i++) {
                const cell = anchor.cell - (length - i) * step;
                const code = leftCodes[i];
                tileCells[i] = cell;
                tileCodes[i] = code;
                wordCodes[i] = code % letterCount;
                sum += (code < letterCount ? letterPoints[code] : 0) * lm[cell];
                multiplier *= wm[cell];
                hitsPremium ||= !!premiumSearch?.targets.has(cell);
              }
              if (
                walk(
                  anchor.cell,
                  length,
                  node,
                  length,
                  available,
                  blanks,
                  sum,
                  multiplier,
                  0,
                  false,
                  hitsPremium,
                )
              )
                return true;
            }
            if (length === limit) return false;
            const allChildren = children[node];
            for (
              let possible = allChildren & (blanks ? allLetters : available);
              possible;
            ) {
              const code = 31 - Math.clz32(possible),
                bit = 1 << code;
              possible ^= bit;
              const child = first[node] + edgeOffset(allChildren, code);
              if (available & bit) {
                const left = --counts[code] ? available : available ^ bit;
                leftCodes[length] = code;
                if (bounds) remainingPoints -= letterPoints[code];
                if (weights) {
                  leaveKey -= weights[code];
                  if (leaveCeilings) leaveCeiling -= leaveCeilings[code];
                }
                const found = leftPart(child, length + 1, left, blanks);
                if (bounds) remainingPoints += letterPoints[code];
                if (weights) {
                  leaveKey += weights[code];
                  if (leaveCeilings) leaveCeiling += leaveCeilings[code];
                }
                counts[code]++;
                if (found) return true;
              }
              if (blanks) {
                leftCodes[length] = code + letterCount;
                if (weights) {
                  leaveKey -= radix;
                  leaveCeiling -= blankLeave;
                }
                const found = leftPart(
                  child,
                  length + 1,
                  available,
                  blanks - 1,
                );
                if (weights) {
                  leaveKey += radix;
                  leaveCeiling += blankLeave;
                }
                if (found) return true;
              }
            }
            return false;
          }
          if (leftPart(0, 0, rackMask, blankCount))
            return { moves, bestScore, hasBingo, bestEquity: scoreToBeat };
        }
        continue;
      }

      const ordering = prioritizeStarts
        ? startOrders?.byDirection[axis]
        : undefined;
      // Bingo orders can omit blocked lanes and have a separate cache key.
      const orderKey = lane ? ~remainingPoints : remainingPoints;
      let ranked = ordering?.get(orderKey);
      if (ordering && upperBound && !ranked) {
        const priorities = starts
          .filter(({ cell }) =>
            toAnchor[cell] <= rackLength && (!lane || lane[cell] >= bingoTiles),
          )
          .map((start) => ({
            start,
            ceiling: upperBound(start.cell, start.position, 0, 0, 0, 1, 0),
          }))
          .sort(
            (a, b) =>
              b.ceiling - a.ceiling ||
              toAnchor[a.start.cell] - toAnchor[b.start.cell],
          );
        ranked = {
          starts: priorities.map(({ start }) => start),
          ceilings: priorities.map(({ ceiling }) => ceiling),
        };
        // The relaxed score uses the rack's tile count and total face points.
        ordering.set(orderKey, ranked);
      }
      const candidates = ranked?.starts ?? starts;
      for (let index = 0; index < candidates.length; index++) {
        if (performance.now() >= deadline) throw new SearchLimitError("time");
        // The remaining starts have the same or a lower ceiling.
        if (ranked && ranked.ceilings[index] <= scoreToBeat) break;
        const start = candidates[index];
        if (
          toAnchor[start.cell] > rackLength ||
          (toPremium && toPremium[start.cell] > rackLength) ||
          (bingoOnly && bingoSpace[start.cell] < bingoTiles)
        )
          continue;
        startLine = start.line;
        startPosition = start.position;
        if (walk(start.cell, 0, 0, 0, rackMask, blankCount, 0, 1, 0, false)) {
          return { moves, bestScore, hasBingo, bestEquity: scoreToBeat };
        }
      }
    }
    if (!options.unsorted && mode === "moves") {
      moves.sort(
        (a, b) =>
          b.score - a.score ||
          b.tiles.length - a.tiles.length ||
          a.word.localeCompare(b.word) ||
          a.id.localeCompare(b.id),
      );
    }
    return { moves, bestScore, hasBingo, bestEquity: scoreToBeat };
  }

  return {
    evaluateLeave: (leave: string) => leaveValue(leave, template),
    solve: (rack: string, limits: Limits = {}, options: Options = {}) =>
      run(rack, limits, options, "moves").moves,
    bestReply: (rack: string, rankLeave: boolean, limits: Limits = {}) =>
      run(rack, limits, { rankLeave }, "reply").moves[0] ?? null,
    bestReplies: (rack: string, count: number, limits: Limits = {}) =>
      run(rack, limits, { rankLeave: true, replyCount: count }, "reply").moves,
    bestBingoScore: (rack: string, limits: Limits = {}) =>
      run(rack, limits, { bingoOnly: true }, "score").bestScore,
    bestBingoPlacement(rack: string, limits: Limits = {}) {
      let best: BingoTarget | undefined;
      run(rack, limits, { bingoOnly: true }, "score", undefined, undefined,
        (placement) => { best = placement; });
      return best;
    },
    bestBingo: (rack: string, limits: Limits = {}) =>
      run(rack, limits, { bingoOnly: true }, "reply").moves[0] ?? null,
    bingoDrawLanes: (leave: string, pool: readonly string[], drawSize: number, deadline: number) =>
      searchBingoDrawLanes(lexicon, { letters, points, anchors, directions }, layout, leave, pool, drawSize, deadline),
    bestScoreAndEquity: (rack: string, limits: Limits = {}) => {
      const { bestScore, bestEquity } = run(rack, limits, { rankLeave: true }, "score-and-equity");
      return { score: bestScore, equity: bestEquity === -Infinity ? 0 : bestEquity };
    },
    bestScore: (rack: string, limits: Limits = {}) =>
      run(rack, limits, {}, "score").bestScore,
    summarize: (rack: string, limits: Limits = {}) => {
      const { bestScore, hasBingo } = run(rack, limits, {}, "score-and-bingo");
      return { score: bestScore, bingo: hasBingo };
    },
    summarizeReply: (rack: string, limits: Limits = {}) => {
      const bigReplies: PremiumReply[] = [];
      const { bestScore } = run(
        rack,
        limits,
        {},
        "score",
        undefined,
        bigReplies,
      );
      return { score: bestScore, bigReplies };
    },
    premiumReplies(
      counts: readonly number[],
      targets: ReadonlySet<number>,
      limits: Limits,
    ) {
      const replies = new Map<number, PremiumReply>();
      run("", limits, {}, "moves", { counts, targets, replies });
      return replies;
    },
  };
}

export function solve(
  lexicon: Lexicon,
  board: Board,
  rack: string,
  template: BoardTemplate,
  limits: Limits = {},
  options: Options = {},
): Move[] {
  return prepareSolver(lexicon, board, template).solve(rack, limits, options);
}

/** Search with the available tiles, but keep held tiles in each physical leave. */
export function solvePosition(
  lexicon: Lexicon,
  position: Position,
  template: BoardTemplate,
  limits?: Limits,
) {
  const solver = prepareSolver(lexicon, position.board, template);
  return solveAvailableTiles(solver, position, limits);
}

/** Find playable moves and the points reference for a rack with no marks. */
export function solvePositionWithBaseline(
  lexicon: Lexicon,
  position: Position,
  template: BoardTemplate,
  limits?: Limits,
) {
  const solver = prepareSolver(lexicon, position.board, template);
  const moves = solveAvailableTiles(solver, position, limits);
  let topScore: number | null = moves[0]?.score ?? 0;
  if (
    moves.length &&
    (position.excludedRackSlots?.length || position.requiredRackSlots?.length)
  ) {
    try {
      topScore = solver.summarize(position.rack, limits).score;
    } catch (error) {
      // A full rack can exceed the search budget even if its marked search fits.
      if (!(error instanceof SearchLimitError)) throw error;
      topScore = null;
    }
  }
  return { moves, topScore };
}

function solveAvailableTiles(
  solver: ReturnType<typeof prepareSolver>,
  position: Position,
  limits?: Limits,
) {
  const { available, held } = splitRack(position);
  const requiredTiles = position.requiredRackSlots
    ?.map((slot) => position.rack[slot])
    .join("");
  const moves = solver.solve(available, limits, {
    requiredTiles,
  });
  if (held) {
    for (const move of moves) {
      move.leave = (move.leave + held).split("").sort().join("");
      if (move.leaveEquity !== undefined) move.leaveEquity = solver.evaluateLeave(move.leave);
    }
  }
  return moves;
}

/** Diagnose entered positions without preventing transcription of an in-progress board. */
export function inspectBoard(
  lexicon: Lexicon,
  board: Board,
  template: BoardTemplate,
): string[] {
  const n = template.size,
    warnings: string[] = [],
    occupied = board.map((c, i) => (c ? i : -1)).filter((i) => i >= 0);
  if (!occupied.length) return warnings;
  if (!board[template.start])
    warnings.push(
      "The starting square is empty. Check the board transcription.",
    );
  const visited = new Set<number>(),
    queue = [occupied[0]];
  while (queue.length) {
    const i = queue.pop()!;
    if (visited.has(i)) continue;
    visited.add(i);
    const r = Math.floor(i / n),
      c = i % n;
    for (const j of [
      r > 0 ? i - n : -1,
      r < n - 1 ? i + n : -1,
      c > 0 ? i - 1 : -1,
      c < n - 1 ? i + 1 : -1,
    ])
      if (j >= 0 && board[j] && !visited.has(j)) queue.push(j);
  }
  if (visited.size !== occupied.length)
    warnings.push(
      "Some tiles are disconnected. Check the board transcription.",
    );
  const invalid = new Set<string>();
  for (const across of [true, false])
    for (let line = 0; line < n; line++) {
      let word = "";
      for (let p = 0; p <= n; p++) {
        const char = p < n ? board[across ? line * n + p : p * n + line] : "";
        if (char) word += char.toUpperCase();
        else {
          if (word.length > 1 && !lexicon.has(word)) invalid.add(word);
          word = "";
        }
      }
    }
  if (invalid.size)
    warnings.push(`Not in this dictionary: ${[...invalid].join(", ")}.`);
  return warnings;
}

type Geometry = {
  letters: string[];
  codes: Int16Array;
  points: Uint8Array;
  anchors: Uint8Array;
  directions: Direction[];
};
function buildGeometry(
  board: Board,
  layout: ReturnType<typeof prepareLayout>,
  crossMask: (prefix: string, suffix: string) => number,
  prior?: Geometry,
  changed?: number[],
): Geometry {
  const { size, rackSize, rules, start, alphabet } = layout;
  const letters = prior
    ? prior.letters.slice()
    : board.map((tile) => tile.toUpperCase());
  if (prior && changed)
    for (const i of changed) letters[i] = board[i].toUpperCase();
  const codes = prior
    ? prior.codes.slice()
    : Int16Array.from(letters, (letter) =>
        alphabet.code(letter),
      );
  if (prior && changed)
    for (const i of changed) codes[i] = alphabet.code(letters[i]);
  const points = prior
    ? prior.points.slice()
    : Uint8Array.from(board, (tile) => tileScore(tile, rules));
  if (prior && changed)
    for (const i of changed) points[i] = tileScore(board[i], rules);
  const empty = !board.some(Boolean);
  const anchors = prior ? prior.anchors.slice() : new Uint8Array(board.length);
  const dirtyCells = new Set<number>();
  const neighbors = (i: number) =>
    [
      i - size,
      i + size,
      ...(i % size ? [i - 1] : []),
      ...(i % size < size - 1 ? [i + 1] : []),
    ].filter((i) => i >= 0 && i < board.length);
  if (prior && changed)
    for (const i of changed) {
      dirtyCells.add(i);
      for (const j of neighbors(i)) dirtyCells.add(j);
    }
  else for (let i = 0; i < board.length; i++) dirtyCells.add(i);
  for (const i of dirtyCells)
    anchors[i] = board[i]
      ? 0
      : empty
        ? Number(i === start)
        : Number(neighbors(i).some((j) => !!board[j]));
  const dirtyAxes = [new Set<number>(), new Set<number>()];
  for (const i of dirtyCells) {
    dirtyAxes[0].add(Math.floor(i / size));
    dirtyAxes[1].add(i % size);
  }
  if (prior && changed)
    for (const i of changed)
      for (const axis of [0, 1]) {
        // Cross-checks change at the empty endpoints of the newly joined word.
        const step = axis === 0 ? size : 1;
        for (const sign of [-1, 1]) {
          let cell = i;
          while (true) {
            const next = cell + sign * step;
            if (
              next < 0 ||
              next >= board.length ||
              (step === 1 &&
                Math.floor(next / size) !== Math.floor(cell / size))
            )
              break;
            cell = next;
            if (!board[cell]) {
              dirtyAxes[axis].add(
                axis === 0 ? Math.floor(cell / size) : cell % size,
              );
              break;
            }
          }
        }
      }
  const directions = [true, false].map((across, axis) =>
    prepareDirection(
      crossMask,
      letters,
      points,
      anchors,
      size,
      rackSize,
      across,
      alphabet.all,
      prior?.directions[axis],
      dirtyAxes[axis],
    ),
  );
  return { letters, codes, points, anchors, directions };
}

/** One-tile moves are terminal in an empty-bag search; no word-tree traversal is needed. */
function singleTileMoves(
  board: Board,
  rack: string,
  layout: ReturnType<typeof prepareLayout>,
  data: Geometry,
): Move[] {
  const moves: Move[] = [];
  const [across, down] = data.directions;
  const blank = rack === "?";
  const { all, code: tileCode, letters } = layout.alphabet;
  const natural = tileCode(rack.toUpperCase());
  const available = blank ? all : natural < 0 ? 0 : 1 << natural;
  for (let cell = 0; cell < board.length; cell++) {
    if (board[cell] || !data.anchors[cell]) continue;
    const hp = down.prefix[cell],
      hs = down.suffix[cell];
    const vp = across.prefix[cell],
      vs = across.suffix[cell];
    const h = !!(hp || hs),
      v = !!(vp || vs);
    if (!h && !v) continue;
    let allowed = across.mask[cell] & down.mask[cell] & available;
    while (allowed) {
      const code = 31 - Math.clz32(allowed);
      allowed ^= 1 << code;
      const letter = letters[code],
        placed = blank ? letter.toLowerCase() : letter;
      const point = blank ? 0 : layout.letterPoints[code] * layout.lm[cell];
      const score =
        ((h ? down.crossScore[cell] + point : 0) +
          (v ? across.crossScore[cell] + point : 0)) *
          layout.wm[cell] +
        layout.bonuses[1];
      const first = h ? cell - hp.length : cell - vp.length * layout.size;
      moves.push({
        id: `${cell}:${placed}`,
        word: h ? hp + letter + hs : vp + letter + vs,
        row: Math.floor(first / layout.size),
        col: first % layout.size,
        direction: h ? "across" : "down",
        score,
        tiles: [{ index: cell, letter: placed }],
        leave: "",
        blanks: Number(blank),
        crosses: h && v ? [vp + letter + vs] : [],
      });
    }
  }
  // Match the general generator's order so tied optimal lines stay deterministic.
  return moves.sort(
    (a, b) =>
      Number(a.direction === "down") - Number(b.direction === "down") ||
      (a.direction === "across"
        ? a.row - b.row || a.col - b.col
        : a.col - b.col || a.row - b.row) ||
      b.tiles[0].letter.localeCompare(a.tiles[0].letter),
  );
}
