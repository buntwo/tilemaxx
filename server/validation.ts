import { alphabetFor, boardTile, KNOWN_TILE_LETTERS, rackTile } from "../shared/alphabet";
import type { Rules } from "../shared/model";
import { z } from "zod";
import { validateCrop } from "../shared/screenshot";
import { countOtherGameTags, gameTagKey, MAX_GAME_TAG_LENGTH, MAX_GAME_TAGS } from "../shared/game-tags";
import { MAX_TILE_COUNT } from "../shared/tile-pool";
import { englishVariants, gameWordLanguage, MAX_GAME_NOTES, MAX_UNDO_HISTORY, RULE_NAMES } from "../shared/model";
import { PLAYER_PROFILES } from "../shared/player-profiles";
import { SIMULATED_STYLES } from "../shared/simulated-styles";
import { sameStylePlacement, STYLE_FACTORS } from "../shared/style-explanation";
export const nameSchema = z.string().trim().min(1).max(80);
export const playerSchema = z.enum(["you", "opponent"]);
export const gameTagSchema = z.string().trim().min(1).max(MAX_GAME_TAG_LENGTH);
const gameTagsSchema = z.array(gameTagSchema).max(MAX_GAME_TAGS + 1)
  .refine((tags) => countOtherGameTags(tags) <= MAX_GAME_TAGS, `A game can have at most ${MAX_GAME_TAGS} other tags.`)
  .refine((tags) => new Set(tags.map(gameTagKey)).size === tags.length, "Tags must be unique regardless of case.");
const upper = KNOWN_TILE_LETTERS;
const either = upper + upper.toLowerCase();
export const tile = z.string().regex(new RegExp(`^[${either}]$`));
export const cell = z.string().regex(new RegExp(`^[${either}]?$`));
export const tileWord = z.string().regex(new RegExp(`^[${upper}]{2,25}$`));
const occupiedRack = z.string().regex(new RegExp(`^[${upper}?]{1,10}$`));
export const rulesSchema = z.enum(Object.keys(RULE_NAMES) as Rules[]);
const premium = z.enum(["", "DL", "TL", "QL", "DW", "TW", "QW"]);
export const premiums = z.array(premium).max(625);
export const screenshotExampleSchema = z
  .object({
    size: z.number().int().min(5).max(25),
    crop: z.object({
      left: z.number(),
      top: z.number(),
      width: z.number(),
      height: z.number(),
    }),
    sourceWidth: z.number().int().positive(),
    sourceHeight: z.number().int().positive(),
    recognized: z.object({
      board: z.array(cell).max(625),
      uncertain: z.array(z.number().int().min(0).max(624)).max(625),
      candidates: z.number().int().min(0).max(625),
      premiums: z
        .object({
          style: z.enum(["wordfeud", "scrabble-go"]),
          squares: z.array(premium.nullable()).max(625),
          fixed: premiums.optional(),
        })
        .optional(),
    }),
    corrected: z.array(cell).max(625),
    correctedPremiums: z.array(premium.nullable()).max(625).optional(),
    croppedPng: z
      .string()
      .min(32)
      .max(12_100_000)
      .regex(/^[A-Za-z0-9+/]+={0,2}$/),
  })
  .refine((example) => {
    try {
      validateCrop(
        example.crop,
        example.sourceWidth,
        example.sourceHeight,
        example.size,
      );
    } catch {
      return false;
    }
    const cells = example.size ** 2;
    return (
      example.sourceWidth * example.sourceHeight <= 32_000_000 &&
      example.recognized.board.length === cells &&
      example.corrected.length === cells &&
      (!example.correctedPremiums ||
        example.correctedPremiums.length === cells) &&
      (!example.recognized.premiums ||
        (example.recognized.premiums.squares.length === cells &&
          (!example.recognized.premiums.fixed ||
            example.recognized.premiums.fixed.length === cells))) &&
      example.recognized.candidates <= cells &&
      example.recognized.uncertain.every((index) => index < cells)
    );
  }, "The example must match the cropped board.");
export const rack = z
  .string()
  .regex(new RegExp(`^[${upper}?.]*$`))
  .max(10);
export const rackSlots = z.array(z.number().int().min(0).max(9)).max(10).optional();
export const exchangeSlots = rackSlots.unwrap().min(1);
export const exchangeCount = z.number().int().min(1).max(10);
export const templateSchema = z
  .object({
    id: z.string().max(100),
    name: nameSchema,
    size: z.number().int().min(5).max(25),
    premiums,
    start: z.number().int().min(0),
    rackSize: z.number().int().min(1).max(10),
    bingo: z.number().int().min(0).max(200),
    additionalBonuses: z
      .record(z.string().regex(/^[1-9]$/), z.number().int().min(1).max(200))
      .optional(),
    rules: rulesSchema,
    tileCounts: z
      .record(z.string().regex(new RegExp(`^[${upper}?]$`)), z.number().int().min(0).max(MAX_TILE_COUNT))
      .optional(),
    builtin: z.boolean().optional(),
  })
  .refine(
    (t) => t.premiums.length === t.size * t.size && t.start < t.size * t.size,
    "Invalid board dimensions",
  )
  .refine(
    ({ tileCounts, rules }) => !tileCounts ||
      [...alphabetFor(rules).natural, "?"].every((tile) => Object.hasOwn(tileCounts, tile)) &&
      Object.entries(tileCounts).every(([letter, count]) => !count || rackTile(letter, rules)),
    "Invalid letters in starting tile counts.",
  )
  .refine(
    (t) =>
      Object.keys(t.additionalBonuses ?? {}).every(
        (count) => Number(count) < t.rackSize,
      ),
    {
      path: ["additionalBonuses"],
      message: "Additional bonuses must use fewer tiles than the rack size.",
    },
  );
const score = z.object({
  points: z.number().int().nonnegative(),
  moves: z.number().int().nonnegative(),
  best: z.number().int().nonnegative(),
  bingos: z.number().int().nonnegative(),
});
const finishTime = {
  endedOn: z.iso.date().optional(),
  endedAt: z.iso.datetime().optional(),
};
const scoringSchema = z.object({
  you: score,
  opponent: score,
  pendingBase: z.array(cell).max(625).optional(),
  imported: z.boolean().optional(),
  historyStart: z.number().int().nonnegative().optional(),
  incomplete: z.boolean().optional(),
  end: z
    .union([
      z.object({
        out: z.enum(["you", "opponent"]),
        rackPoints: z.number().int().nonnegative(),
        deductOnly: z.literal(true).optional(),
        ...finishTime,
      }),
      z.object({ finalRound: z.literal(true), ...finishTime }),
      z
        .object({
          manual: z.literal(true),
          scores: z
            .object({ you: z.number().int(), opponent: z.number().int() })
            .optional(),
          outcome: z.enum(["win", "loss", "tie"]).optional(),
          ...finishTime,
        })
        .refine((end) => !end.outcome || !!end.scores),
    ])
    .optional(),
});
const review = z
  .object({
    board: z.array(cell).max(625),
    rack: rack.optional(),
    observerRack: rack.optional(),
    excludedRackSlots: rackSlots,
    requiredRackSlots: rackSlots,
    dictionaryId: z.string().max(100),
    premiums: premiums.optional(),
    tiles: z
      .array(
        z.object({
          index: z.number().int().min(0).max(624),
          letter: tile,
        }),
      )
      .max(10),
    direction: z.enum(["across", "down"]).optional(),
  })
  .optional();
const boardlessTurn = z.union([
  z.strictObject({ kind: z.literal("pass") }),
  z.strictObject({
    kind: z.literal("exchange"),
    slots: exchangeSlots,
  }),
  z.strictObject({
    kind: z.literal("exchange"),
    count: exchangeCount.optional(),
  }),
]).optional();
const moveServerVersion = z.string().max(40).regex(/^\d+\.\d+\.\d+$/).optional();
const styleEvaluation = z.object({
  factors: z.partialRecord(z.enum(STYLE_FACTORS), z.number()),
  rank: z.number().int().positive().optional(),
  total: z.number().optional(),
  modeledReply: z.number().nonnegative().optional(),
  modeledFollowUp: z.number().nonnegative().optional(),
  samples: z.number().int().nonnegative().optional(),
  followUpSamples: z.number().int().nonnegative().optional(),
  exact: z.boolean().optional(),
  selection: z.enum(["winning-rack-out", "known-rack"]).optional(),
});
const styleCandidate = z.object({
  move: z.object({
    word: tileWord,
    row: z.number().int().min(0).max(24),
    col: z.number().int().min(0).max(24),
    direction: z.enum(["across", "down"]),
    score: z.number().int().nonnegative(),
    tiles: z.array(z.object({
      index: z.number().int().min(0).max(624),
      letter: tile,
    })).min(1).max(10).refine((tiles) => new Set(tiles.map(({ index }) => index)).size === tiles.length),
    leave: rack,
  }),
  evaluation: styleEvaluation,
});
const explanationFields = {
  style: z.enum([...PLAYER_PROFILES, ...SIMULATED_STYLES]),
  alternative: styleCandidate.optional(),
  provisional: z.boolean().optional(),
};
export const styleExplanationSchema = z.discriminatedUnion("kind", [
  z.object({
    ...explanationFields, kind: z.literal("play"), played: styleCandidate, recommended: z.boolean(),
    preferred: z.enum(["pass", "exchange"]).optional(),
  }),
  z.object({
    ...explanationFields, kind: z.literal("exchange"),
    tiles: occupiedRack, problem: z.enum(["balance", "duplicates", "awkward", "leave"]),
    edge: z.number().optional(),
  }),
  z.object({ ...explanationFields, kind: z.literal("pass"), evaluation: styleEvaluation.optional() }),
]);
const trackedMoves = z
  .array(
    z.object({
      player: z.enum(["you", "opponent"]),
      word: tileWord,
      score: z.number().int().nonnegative(),
      bingo: z.boolean().optional(),
      action: boardlessTurn,
      at: z.string().max(50),
      serverVersion: moveServerVersion,
      review,
      styleExplanation: styleExplanationSchema.optional(),
    }),
  )
  .optional();
const historySchema = z.object({
  premiums: premiums.optional(),
  board: z.array(cell).max(625),
  rack,
  excludedRackSlots: rackSlots,
  requiredRackSlots: rackSlots,
  label: z.string().max(100),
  score: z.number().optional(),
  bingo: z.boolean().optional(),
  action: boardlessTurn,
  player: z.enum(["you", "opponent"]).optional(),
  recordedOnSearch: z.literal(true).optional(),
  restoredFromReplay: z.literal(true).optional(),
  trackScores: z.boolean().optional(),
  scoring: scoringSchema.optional(),
  trackedMoves,
  review,
  styleExplanation: styleExplanationSchema.optional(),
  at: z.string().max(50),
  serverVersion: moveServerVersion,
});
const savedBoardWordScores = z.object({
  board: z.string().max(625).regex(new RegExp(`^[${either}.]+$`)),
  words: z.array(z.object({
    start: z.number().int().min(0).max(624),
    direction: z.enum(["across", "down"]),
    score: z.number().int().nonnegative(),
    fromPlay: z.boolean(),
    player: z.enum(["you", "opponent"]).optional(),
    bingo: z.boolean().optional(),
  })).max(1250),
}).optional();
const gameProgress = z.object({
  trackScores: z.boolean().optional(),
  scoring: scoringSchema.optional(),
  trackedMoves,
  rack,
  excludedRackSlots: rackSlots,
  requiredRackSlots: rackSlots,
  past: z.array(historySchema).max(MAX_UNDO_HISTORY),
  future: z.array(historySchema).max(MAX_UNDO_HISTORY),
  savedBoardWordScores,
});
const replayRecovery = z.array(z.object({
  move: z.string().min(1).max(512),
  correctionAfter: z.literal(true).optional(),
  position: review,
  observerRack: rack.optional(),
  afterRack: rack.optional(),
  draw: z.object({
    tiles: occupiedRack,
    count: z.number().int().min(1).max(10).optional(),
  }).optional(),
}).nullable()).optional();
export const gameSchema = gameProgress
  .extend({
    id: z.string().max(100),
    profileId: z.string().max(100),
    name: nameSchema,
    solo: z.literal(true).optional(),
    firstPlayer: playerSchema.optional(),
    platform: nameSchema.optional(),
    startedOn: z.iso.date().optional(),
    startedAt: z.iso.datetime().optional(),
    notes: z.string().trim().max(MAX_GAME_NOTES).optional(),
    tags: gameTagsSchema.optional(),
    template: templateSchema,
    originalPremiums: premiums.optional(),
    dictionaryId: z.string().max(100),
    englishVariant: z.enum(englishVariants).optional(),
    board: z.array(cell).max(625),
    revision: z.number().int().min(0),
    updatedAt: z.string().max(50),
    archived: z.boolean(),
    opponentRacks: z.record(z.string().min(1).max(512), z.object({
      tiles: z.string().regex(new RegExp(`^[${upper}?.]{1,10}$`)),
      complete: z.boolean(),
    })).optional(),
    replayRecovery,
    archivedBoard: z.array(cell).max(625).optional(),
    archivedState: gameProgress
      .extend({ premiums: premiums.optional(), replayRecovery })
      .optional(),
  })
  .refine((g) => !g.englishVariant || gameWordLanguage(g.template.rules) === "en", {
    path: ["englishVariant"],
    message: "An English variant requires English game rules.",
  })
  .refine((g) => {
    const size = g.template.size ** 2;
    const { rules } = g.template;
    const validBoard = (board: readonly string[]) => board.length === size &&
      board.every((tile) => boardTile(tile, rules));
    const validRack = (rack: string, slots: number[] = []) =>
      rack.length <= g.template.rackSize &&
      [...rack].every((tile) => tile === "." || rackTile(tile, rules)) &&
      new Set(slots).size === slots.length &&
      slots.every((slot) => slot < rack.length && rack[slot] !== ".");
    const validRackMarks = ({
      rack = "",
      excludedRackSlots = [],
      requiredRackSlots = [],
    }: {
      rack?: string;
      excludedRackSlots?: number[];
      requiredRackSlots?: number[];
    }) => validRack(rack, [...excludedRackSlots, ...requiredRackSlots]);
    const validReview = (position: z.infer<typeof review>, boardless = false) =>
      !position ||
      (validBoard(position.board) &&
        (boardless ? position.tiles.length === 0 : position.tiles.length > 0) &&
        (!position.premiums || position.premiums.length === size) &&
        validRackMarks(position) &&
        validRack(position.observerRack ?? "") &&
        position.tiles.every(
          (tile) => tile.index < size && !position.board[tile.index] && boardTile(tile.letter, rules),
        ) &&
        new Set(position.tiles.map((tile) => tile.index)).size ===
          position.tiles.length);
    const validTurn = ({
      action, bingo, player, review: position, score, styleExplanation,
    }: Pick<z.infer<typeof historySchema>, "action" | "bingo" | "player" | "review" | "score" | "styleExplanation">, label: string) => {
      if (styleExplanation) {
        if (!player || !position || styleExplanation.kind !== (action?.kind ?? "play")) return false;
        const other = styleExplanation.alternative?.move;
        if (other && (other.row >= g.template.size || other.col >= g.template.size ||
          other.tiles.some(({ index }) => index >= size || position.board[index] !== "") ||
          other.leave.length > g.template.rackSize)) return false;
        if (styleExplanation.kind === "play") {
          const { move } = styleExplanation.played;
          if (move.word !== label || move.score !== score || !sameStylePlacement(move, position) ||
            move.row >= g.template.size || move.col >= g.template.size || move.leave.length > g.template.rackSize)
            return false;
        }
        if (styleExplanation.kind === "exchange" && action?.kind === "exchange" && "slots" in action &&
          [...styleExplanation.tiles].sort().join("") !== action.slots.map((slot) => position.rack?.[slot]).sort().join(""))
          return false;
      }
      if (!action) return validReview(position);
      if (!player || (g.solo && player !== "you") || !position || score !== 0 || bingo ||
          label !== (action.kind === "pass" ? "PASS" : "EXCHANGE") || !validReview(position, true))
        return false;
      if (action.kind === "pass") return true;
      return "slots" in action
        ? player === "you" && validRack(position.rack ?? "", action.slots)
        : player === "opponent" && (action.count ?? 0) <= g.template.rackSize;
    };
    const validTrackedMoves = (moves: z.infer<typeof trackedMoves>) =>
      moves?.every((move) => validTurn(move, move.word)) ?? true;
    const validProgress = (progress: z.infer<typeof gameProgress>) =>
      validTrackedMoves(progress.trackedMoves) &&
      (!progress.savedBoardWordScores ||
        (validBoard([...progress.savedBoardWordScores.board].map((tile) => tile === "." ? "" : tile)) &&
          progress.savedBoardWordScores.words.every(({ start }) => start < size))) &&
      [progress, ...progress.past, ...progress.future].every(
        (entry) =>
          validRackMarks(entry) &&
          (!entry.scoring?.pendingBase ||
            validBoard(entry.scoring.pendingBase)),
      ) &&
      [...progress.past, ...progress.future].every(
        (entry) =>
          validBoard(entry.board) &&
          (!entry.premiums || entry.premiums.length === size) &&
          validTurn(entry, entry.label) &&
          validTrackedMoves(entry.trackedMoves),
      );
    const validRecovery = (recovery: z.infer<typeof replayRecovery>) =>
      recovery?.every((turn) =>
        !turn ||
        (validReview(turn.position) &&
          validRack(turn.observerRack ?? "") &&
          validRack(turn.afterRack ?? "") &&
          (!turn.draw ||
            (validRack(turn.draw.tiles) &&
              (turn.draw.count === undefined ||
                (turn.draw.count >= turn.draw.tiles.length && turn.draw.count <= g.template.rackSize))))),
      ) ?? true;
    return (
      validBoard(g.board) &&
      (!g.originalPremiums || g.originalPremiums.length === size) &&
      (!g.archivedBoard || validBoard(g.archivedBoard)) &&
      validProgress(g) &&
      (!g.opponentRacks || (!g.solo && Object.values(g.opponentRacks).every(({ tiles, complete }) =>
        validRack(tiles) && /[^.]/.test(tiles) && (!complete || !tiles.includes("."))))) &&
      validRecovery(g.replayRecovery) &&
      (!g.archivedState ||
        (g.archived &&
          !!g.archivedBoard &&
          (!g.archivedState.premiums ||
            g.archivedState.premiums.length === size) &&
          validProgress(g.archivedState) &&
          validRecovery(g.archivedState.replayRecovery)))
    );
  }, "Invalid position dimensions or tile alphabet.");
