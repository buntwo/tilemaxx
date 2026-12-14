import { languageRules, languageRuleIds, languageRule, type LanguageRules } from "./language-rules";
import { rackAfterMove } from "./rack-entry";
import type { StyleExplanation } from "./style-explanation";
import type { ImportedWordListLanguage, WordListDefaults } from "./dictionaries";

export type Premium = "" | "DL" | "TL" | "QL" | "DW" | "TW" | "QW";
export const RULE_NAMES = {
  scrabble: "Scrabble",
  "scrabble-fr": "French Scrabble",
  wwf: "Words With Friends",
  wordfeud: "Wordfeud",
  "wordfeud-fr": "Wordfeud (French)",
  crossplay: "Crossplay",
  lexulous: "Lexulous",
  "lexulous-fr": "Lexulous (French)",
  "lexulous-it": "Lexulous (Italian)",
  ...Object.fromEntries(languageRuleIds.map((rules) => [
    rules, `${rules.startsWith("wordfeud-") ? "Wordfeud" : "Scrabble"} (${languageRules[rules].label})`,
  ])) as Record<LanguageRules, string>,
} as const;
export type Rules = keyof typeof RULE_NAMES;
export const isWordfeudRules = (rules: Rules) =>
  rules === "wordfeud" || rules.startsWith("wordfeud-");

export const englishVariants = ["en-US", "en-GB"] as const;
export type EnglishVariant = (typeof englishVariants)[number];
export const defaultEnglishVariant: EnglishVariant = "en-US";

export function getEnglishVariant(language: string | undefined) {
  return englishVariants.find((variant) => variant === language);
}

export function gameWordLanguage(rules: Rules) {
  const variant = languageRule(rules);
  if (variant) return variant.language;
  switch (rules) {
    case "scrabble-fr":
    case "wordfeud-fr":
    case "lexulous-fr":
      return "fr";
    case "lexulous-it":
      return "it";
    default:
      return "en";
  }
}

export interface BoardTemplate {
  id: string;
  name: string;
  size: number;
  premiums: Premium[];
  start: number;
  rackSize: number;
  bingo: number;
  additionalBonuses?: Record<number, number>;
  rules: Rules;
  tileCounts?: Record<string, number>;
  builtin?: boolean;
  // Set on analysis requests from the game’s English variant.
  englishVariant?: EnglishVariant;
}
// Lowercase letters are assigned blanks (zero points); empty cells are ''.
export type Board = string[];
export interface Position {
  board: Board;
  // Uppercase tiles follow the active rules. ? is a blank and . is an empty slot.
  rack: string;
  excludedRackSlots?: number[];
  requiredRackSlots?: number[];
}
export type Player = "you" | "opponent";
export type BoardlessTurn =
  | { kind: "pass" }
  | { kind: "exchange"; slots: number[] }
  | { kind: "exchange"; count?: number };
export interface TrackedMove {
  player: Player;
  word: string;
  score: number;
  bingo?: boolean;
  action?: BoardlessTurn;
  at: string;
  // The server build that first stored this turn, when known.
  serverVersion?: string;
  review?: TurnPosition;
  styleExplanation?: StyleExplanation;
}
export interface TurnPosition {
  board: Board;
  rack?: string;
  // The observer’s physical rack at an opponent play, when established by the entry history.
  observerRack?: string;
  excludedRackSlots?: number[];
  requiredRackSlots?: number[];
  dictionaryId: string;
  premiums?: Premium[];
  tiles: Placement[];
  direction?: Move["direction"];
}
export type ReplayDraw = { tiles: string; count?: number };
export type RecoveredReplayTurn = {
  // Bind recovered facts to the corresponding entry in the frozen move log.
  move: string;
  correctionAfter?: true;
  position?: TurnPosition;
  observerRack?: string;
  afterRack?: string;
  draw?: ReplayDraw;
};
export type OpponentRack = {
  // Physical tiles before the recorded move. Dots preserve unfilled slots.
  tiles: string;
  complete: boolean;
};
export interface PlayerScore {
  points: number;
  moves: number;
  best: number;
  bingos: number;
}
export type GameOutcome = "win" | "loss" | "tie";
export type ManualGameEnd = {
  manual: true;
  scores?: Record<Player, number>;
  outcome?: GameOutcome;
};
export interface GameScoring {
  you: PlayerScore;
  opponent: PlayerScore;
  pendingBase?: Board;
  imported?: boolean;
  // The score can cover only a suffix of the saved move log after a reset.
  historyStart?: number;
  incomplete?: boolean;
  end?: ({ out: Player; rackPoints: number; deductOnly?: true } | { finalRound: true } | ManualGameEnd) & {
    endedOn?: string;
    endedAt?: string;
  };
}
export const BOARD_EDIT_LABELS = {
  enter: "Entered board letters",
  correctAndEnter: "Corrected board and entered letters",
  erase: "Erased board letters",
  blank: "Changed blank tile",
} as const;

export interface HistoryEntry extends Position {
  // Present on the undo boundary of a layout change.
  premiums?: Premium[];
  label: string;
  score?: number;
  bingo?: boolean;
  action?: BoardlessTurn;
  player?: Player;
  recordedOnSearch?: true;
  // Rebuilt from archive replay, so this step is not new evidence about a move.
  restoredFromReplay?: true;
  trackScores?: boolean;
  scoring?: GameScoring;
  // Only score-log edits need to snapshot the whole log for undo and redo.
  trackedMoves?: TrackedMove[];
  review?: TurnPosition;
  styleExplanation?: StyleExplanation;
  at: string;
  serverVersion?: string;
}
export type SavedBoardWordScores = {
  board: string;
  words: {
    start: number;
    direction: Move["direction"];
    score: number;
    fromPlay: boolean;
    player?: Player;
    bingo?: boolean;
  }[];
};
export interface Game extends Position {
  id: string;
  profileId: string;
  name: string;
  solo?: true;
  firstPlayer?: Player;
  platform?: string;
  startedOn?: string;
  startedAt?: string;
  notes?: string;
  tags?: string[];
  trackScores?: boolean;
  scoring?: GameScoring;
  template: BoardTemplate;
  // Keep the starting layout after premium imports age out of undo history.
  originalPremiums?: Premium[];
  trackedMoves?: TrackedMove[];
  dictionaryId: string;
  englishVariant?: EnglishVariant;
  past: HistoryEntry[];
  future: HistoryEntry[];
  revision: number;
  updatedAt: string;
  archived: boolean;
  archivedBoard?: Board;
  archivedState?: ArchiveState;
  // Entered rack evidence is independent of the position saved at archiving.
  opponentRacks?: Record<string, OpponentRack>;
  // Recovery carried forward when an archived game is resumed.
  replayRecovery?: (RecoveredReplayTurn | null)[];
  savedBoardWordScores?: SavedBoardWordScores;
}
export type ArchiveState = Pick<
  Game,
  | "rack"
  | "excludedRackSlots"
  | "requiredRackSlots"
  | "scoring"
  | "trackScores"
  | "trackedMoves"
  | "past"
  | "future"
  | "savedBoardWordScores"
> & { premiums?: Premium[]; replayRecovery?: (RecoveredReplayTurn | null)[] };

export function archiveGame(game: Game): Game {
  const {
    rack,
    excludedRackSlots,
    requiredRackSlots,
    scoring,
    trackScores,
    trackedMoves,
    future,
    savedBoardWordScores,
  } = game;
  const past = game.past.filter((entry) => !entry.restoredFromReplay);
  return {
    ...game,
    past,
    archived: true,
    archivedBoard: game.board,
    archivedState: {
      premiums: game.template.premiums,
      rack,
      excludedRackSlots,
      requiredRackSlots,
      scoring,
      trackScores,
      trackedMoves,
      past,
      future,
      savedBoardWordScores,
    },
  };
}

export function newGameFromSettings(
  game: Game,
  startedOn: string,
): Omit<Game, "id" | "revision" | "updatedAt"> {
  return {
    profileId: game.profileId,
    name: game.name,
    ...(game.solo && { solo: game.solo }),
    firstPlayer: game.firstPlayer,
    platform: game.platform,
    startedOn,
    trackScores: game.trackScores,
    template: game.template,
    originalPremiums: game.originalPremiums,
    dictionaryId: game.dictionaryId,
    ...(game.englishVariant && { englishVariant: game.englishVariant }),
    board: emptyBoard(game.template.size),
    rack: "",
    past: [],
    future: [],
    archived: false,
  };
}

export function restoreArchivedGame(game: Game): Game {
  if (!game.archived || !game.archivedBoard) return game;
  if (!game.archivedState) {
    if (game.board.every((tile, i) => tile === game.archivedBoard?.[i]))
      return game;
    return {
      ...game,
      ...remember(game, "Restored archived board"),
      board: game.archivedBoard,
      scoring: game.scoring
        ? { ...game.scoring, pendingBase: undefined }
        : undefined,
    };
  }
  const {
    premiums,
    rack,
    excludedRackSlots,
    requiredRackSlots,
    scoring,
    trackScores,
    trackedMoves,
    past,
    future,
    savedBoardWordScores,
  } = game.archivedState;
  return {
    ...game,
    board: game.archivedBoard,
    template: premiums ? { ...game.template, premiums } : game.template,
    rack,
    excludedRackSlots,
    requiredRackSlots,
    scoring,
    trackScores,
    trackedMoves,
    past,
    future,
    savedBoardWordScores,
  };
}
export const MAX_GAME_NOTES = 2000;
export interface Profile {
  id: string;
  name: string;
  gameOrder?: string[];
}

export function orderGames<T extends Pick<Game, "id">>(
  games: T[],
  order: readonly string[] = [],
) {
  const byId = new Map(games.map((game) => [game.id, game]));
  const ordered: T[] = [];
  for (const id of order) {
    const game = byId.get(id);
    if (game) {
      ordered.push(game);
      byId.delete(id);
    }
  }
  // The game index is in creation order. Put new games above the saved order.
  return [...byId.values()].reverse().concat(ordered);
}
export interface Dictionary {
  id: string;
  name: string;
  count: number;
  description: string;
  builtin: boolean;
  language?: ImportedWordListLanguage;
  rules?: LanguageRules;
}
export interface AppState {
  profiles: Profile[];
  games: Game[];
  templates: BoardTemplate[];
  dictionaries: Dictionary[];
  wordListDefaults?: WordListDefaults;
}
export interface Placement {
  index: number;
  letter: string;
}
export interface Move {
  id: string;
  word: string;
  row: number;
  col: number;
  direction: "across" | "down";
  score: number;
  tiles: Placement[];
  leave: string;
  leaveEquity?: number;
  blanks: number;
  crosses: string[];
}
function letterValues(values: readonly number[]) {
  return Object.fromEntries(
    [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"].map((letter, i) => [letter, values[i]]),
  );
}

export const SCORES: Record<Rules, Record<string, number>> = {
  ...Object.fromEntries(languageRuleIds.map((rules) => [rules, languageRules[rules].scores])) as Record<LanguageRules, Record<string, number>>,
  scrabble: letterValues([
    1, 3, 3, 2, 1, 4, 2, 4, 1, 8, 5, 1, 3, 1, 1, 3, 10, 1, 1, 1, 1, 4, 4, 8, 4,
    10,
  ]),
  "scrabble-fr": letterValues([
    1, 3, 3, 2, 1, 4, 2, 4, 1, 8, 10, 1, 2, 1, 1, 3, 8, 1, 1, 1, 1, 4, 10,
    10, 10, 10,
  ]),
  wwf: letterValues([
    1, 4, 4, 2, 1, 4, 3, 3, 1, 10, 5, 2, 4, 2, 1, 4, 10, 1, 1, 1, 2, 5, 4, 8, 3,
    10,
  ]),
  wordfeud: letterValues([
    1, 4, 4, 2, 1, 4, 3, 4, 1, 10, 5, 1, 3, 1, 1, 4, 10, 1, 1, 1, 2, 4, 4, 8, 4,
    10,
  ]),
  "wordfeud-fr": letterValues([
    1, 3, 3, 2, 1, 4, 2, 4, 1, 8, 10, 2, 2, 1, 1, 3, 8, 1, 1, 1, 1, 5, 10,
    10, 10, 10,
  ]),
  crossplay: letterValues([
    1, 4, 3, 2, 1, 4, 4, 3, 1, 10, 6, 2, 3, 1, 1, 3, 10, 1, 1, 1, 2, 6, 5, 8, 4,
    10,
  ]),
  lexulous: letterValues([
    1, 4, 4, 2, 1, 5, 2, 5, 1, 8, 6, 1, 4, 1, 1, 4, 12, 1, 1, 2, 1, 5, 5, 8, 5,
    12,
  ]),
  "lexulous-fr": letterValues([
    1, 4, 4, 2, 1, 5, 2, 5, 1, 10, 12, 1, 2, 1, 1, 3, 8, 1, 1, 1, 1, 5, 12,
    12, 12, 12,
  ]),
  "lexulous-it": letterValues([
    1, 4, 4, 2, 1, 5, 2, 5, 1, 10, 6, 1, 4, 1, 1, 4, 12, 1, 1, 2, 1, 5, 5, 10,
    5, 12,
  ]),
};
export const tileScore = (letter: string, rules: Rules) =>
  letter && letter === letter.toUpperCase() ? (SCORES[rules][letter] ?? 0) : 0;

export type BingoRules = Pick<
  BoardTemplate,
  "rackSize" | "bingo" | "rules" | "additionalBonuses"
>;

const legacyLexulousBonuses = { 7: 40 };
const noAdditionalBonuses: Readonly<Record<number, number>> = {};

export function additionalPlayBonuses({
  rackSize,
  rules,
  additionalBonuses,
}: BingoRules): Readonly<Record<number, number>> {
  // Games and custom boards saved before the editor had an explicit bonus table.
  return (
    additionalBonuses ??
    (rules.startsWith("lexulous") && rackSize === 8
      ? legacyLexulousBonuses
      : noAdditionalBonuses)
  );
}

export function bingoTileCounts(template: BingoRules) {
  return [
    ...Object.keys(additionalPlayBonuses(template)).map(Number),
    template.rackSize,
  ];
}

export function minimumBingoTiles(template: BingoRules) {
  return Math.min(...bingoTileCounts(template));
}

export function isBingo(template: BingoRules, played: number) {
  return played === template.rackSize || bingoPoints(template, played) > 0;
}

export function bingoPoints(template: BingoRules, played: number) {
  if (played === template.rackSize) return template.bingo;
  return additionalPlayBonuses(template)[played] ?? 0;
}
export const letterBonuses: Partial<Record<Premium, number>> = {
  DL: 2,
  TL: 3,
  QL: 4,
};
export const wordBonuses: Partial<Record<Premium, number>> = {
  DW: 2,
  TW: 3,
  QW: 4,
};
export function localDate(date = new Date()) {
  return [
    String(date.getFullYear()).padStart(4, "0"),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}
export const coordinate = (index: number, size: number) =>
  `${String.fromCharCode(65 + (index % size))}${Math.floor(index / size) + 1}`;
export const emptyBoard = (size: number): Board => Array(size * size).fill("");
export const MAX_UNDO_HISTORY = 100;

function trackedMove(
  entry: HistoryEntry,
  after?: GameScoring,
): TrackedMove | undefined {
  const beforeScore =
    entry.player &&
    (entry.scoring?.[entry.player] ?? { moves: 0, points: 0, bingos: 0 });
  const afterScore = entry.player && after?.[entry.player];
  const bingo =
    entry.bingo ??
    (!entry.restoredFromReplay && beforeScore &&
    afterScore &&
    afterScore.moves === beforeScore.moves + 1 &&
    afterScore.points === beforeScore.points + (entry.score ?? 0)
      ? afterScore.bingos > beforeScore.bingos
      : undefined);
  if (entry.player && entry.score !== undefined)
    return {
      player: entry.player,
      word: entry.label,
      score: entry.score,
      ...(bingo !== undefined && { bingo }),
      ...(entry.review && { review: entry.review }),
      ...(entry.styleExplanation && { styleExplanation: entry.styleExplanation }),
      ...(entry.action && { action: entry.action }),
      ...(entry.serverVersion && { serverVersion: entry.serverVersion }),
      at: entry.at,
    };
}

export function trackedMoveHistory(game: Game): TrackedMove[] {
  if (game.trackedMoves?.every((move) => move.bingo !== undefined))
    return game.trackedMoves;
  const recent = game.past.flatMap((entry, index) => {
    const after =
      index + 1 < game.past.length
        ? game.past[index + 1].scoring
        : game.scoring;
    const move = trackedMove(entry, after);
    return move ? [move] : [];
  });
  if (!game.trackedMoves) return recent;
  // The undo history holds the most recent moves, in the same order as the log.
  const offset = game.trackedMoves.length - recent.length;
  return game.trackedMoves.map((move, index) => {
    const saved = recent[index - offset];
    return move.bingo === undefined &&
      saved?.bingo !== undefined &&
      saved.at === move.at &&
      saved.player === move.player &&
      saved.word === move.word &&
      saved.score === move.score
      ? { ...move, bingo: saved.bingo }
      : move;
  });
}

export function remember(
  game: Game,
  label: string,
  score?: number,
  player?: Player,
  bingo?: boolean,
  review?: TurnPosition,
  action?: BoardlessTurn,
  styleExplanation?: StyleExplanation,
): Pick<Game, "past" | "future" | "trackedMoves"> {
  const entry: HistoryEntry = {
    board: [...game.board],
    rack: game.rack,
    excludedRackSlots: game.excludedRackSlots,
    requiredRackSlots: game.requiredRackSlots,
    label,
    score,
    player,
    bingo,
    review,
    ...(action && { action }),
    ...(styleExplanation && { styleExplanation }),
    scoring: game.scoring,
    at: new Date().toISOString(),
  };
  const move = trackedMove(entry);
  const moves = trackedMoveHistory(game);
  return {
    past: [...game.past, entry].slice(-MAX_UNDO_HISTORY),
    future: [],
    trackedMoves: move ? [...moves, move] : moves,
  };
}
export function boardAfterMove(before: Board, tiles: Move["tiles"]): Board {
  const board = [...before];
  for (const { index, letter } of tiles) {
    if (board[index] !== "")
      throw new Error("The board changed. Find moves again.");
    board[index] = letter;
  }
  return board;
}

export function applyMove(
  game: Game,
  move: Move,
  player?: Player,
  useRackMarks = true,
  styleExplanation?: StyleExplanation,
): Game {
  const board = boardAfterMove(game.board, move.tiles);
  return {
    ...game,
    ...remember(
      game,
      move.word,
      move.score,
      player,
      player ? isBingo(game.template, move.tiles.length) : undefined,
      player
        ? {
            board: game.board,
            rack: game.rack,
            excludedRackSlots: useRackMarks ? game.excludedRackSlots ?? [] : [],
            ...(useRackMarks && game.requiredRackSlots?.length && {
              requiredRackSlots: game.requiredRackSlots,
            }),
            dictionaryId: game.dictionaryId,
            premiums: game.template.premiums,
            tiles: move.tiles,
            direction: move.direction,
          }
        : undefined,
      undefined,
      player ? styleExplanation : undefined,
    ),
    board,
    rack: useRackMarks ? rackAfterMove(game, move.tiles, move.leave) : move.leave,
    excludedRackSlots: undefined,
    requiredRackSlots: undefined,
  };
}
export function undo(game: Game): Game {
  const step = game.past.at(-1);
  if (!step) return game;
  return {
    ...game,
    board: step.board,
    template: step.premiums
      ? { ...game.template, premiums: step.premiums }
      : game.template,
    rack: step.rack,
    excludedRackSlots: step.excludedRackSlots,
    requiredRackSlots: step.requiredRackSlots,
    trackScores: step.trackScores ?? game.trackScores,
    scoring: step.scoring,
    trackedMoves:
      step.trackedMoves ??
      (trackedMove(step)
        ? trackedMoveHistory(game).slice(0, -1)
        : game.trackedMoves),
    past: game.past.slice(0, -1),
    future: [
      ...game.future,
      {
        board: game.board,
        ...(step.premiums && { premiums: game.template.premiums }),
        rack: game.rack,
        excludedRackSlots: game.excludedRackSlots,
        requiredRackSlots: game.requiredRackSlots,
        label: step.label,
        score: step.score,
        player: step.player,
        recordedOnSearch: step.recordedOnSearch,
        ...(step.restoredFromReplay && { restoredFromReplay: true }),
        trackScores:
          step.trackScores === undefined
            ? undefined
            : game.trackScores !== false,
        bingo: trackedMove(step, game.scoring)?.bingo,
        ...(step.action && { action: step.action }),
        review: step.review,
        ...(step.styleExplanation && { styleExplanation: step.styleExplanation }),
        scoring: game.scoring,
        trackedMoves: step.trackedMoves && trackedMoveHistory(game),
        ...(step.serverVersion && { serverVersion: step.serverVersion }),
        at: step.at,
      },
    ],
  };
}
export function redo(game: Game): Game {
  const step = game.future.at(-1);
  if (!step) return game;
  const move = trackedMove(step);
  return {
    ...game,
    board: step.board,
    template: step.premiums
      ? { ...game.template, premiums: step.premiums }
      : game.template,
    rack: step.rack,
    excludedRackSlots: step.excludedRackSlots,
    requiredRackSlots: step.requiredRackSlots,
    trackScores: step.trackScores ?? game.trackScores,
    scoring: step.scoring,
    trackedMoves:
      step.trackedMoves ??
      (move ? [...trackedMoveHistory(game), move] : game.trackedMoves),
    past: [
      ...game.past,
      {
        board: game.board,
        ...(step.premiums && { premiums: game.template.premiums }),
        rack: game.rack,
        excludedRackSlots: game.excludedRackSlots,
        requiredRackSlots: game.requiredRackSlots,
        label: step.label,
        score: step.score,
        player: step.player,
        recordedOnSearch: step.recordedOnSearch,
        ...(step.restoredFromReplay && { restoredFromReplay: true }),
        trackScores:
          step.trackScores === undefined
            ? undefined
            : game.trackScores !== false,
        bingo: move?.bingo,
        ...(step.action && { action: step.action }),
        review: step.review,
        ...(step.styleExplanation && { styleExplanation: step.styleExplanation }),
        scoring: game.scoring,
        trackedMoves: step.trackedMoves && trackedMoveHistory(game),
        ...(step.serverVersion && { serverVersion: step.serverVersion }),
        at: step.at,
      },
    ],
    future: game.future.slice(0, -1),
  };
}
