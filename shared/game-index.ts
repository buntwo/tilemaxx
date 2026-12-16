import {
  gameWordLanguage,
  localDate,
  restoreArchivedGame,
  trackedMoveHistory,
  type AppState,
  type Game,
  type GameOutcome,
  type PlayerScore,
  type TrackedMove,
} from "./model";
import {
  currentScoreStart,
  displayedGameScoring,
  inferredResignation,
  isImportedPosition,
  nextPlayerToMove,
  summarizeGameScore,
  tracksScores,
  type GameScoreSummary,
} from "./game-scoring";
import { hasCompleteReplayRacks } from "./game-replay";
import { reviewTurns } from "./turn-review";

export const thumbnailKinds = [
  "",
  "DL",
  "TL",
  "QL",
  "DW",
  "TW",
  "QW",
  "played",
] as const;

export type GameThumbnail = { size: number; squares: string };

export type ArchivedGameStats = {
  outcome?: GameOutcome;
  finalScore?: number;
  margin?: number;
  plays?: PlayerScore;
};

export type GameSummary = Pick<
  Game,
  | "id"
  | "profileId"
  | "name"
  | "tags"
  | "solo"
  | "platform"
  | "startedOn"
  | "archived"
  | "revision"
  | "englishVariant"
> & {
  dictionaryId?: Game["dictionaryId"];
  startedAt?: string | null;
  endedOn?: string;
  endedAt?: string | null;
  lastMoveAt?: string | null;
  unplayed?: boolean;
  archiveSortTime?: number | null;
  resigned?: true;
  language?: ReturnType<typeof gameWordLanguage>;
  archiveStats?: ArchivedGameStats | null;
  archiveMoves?: { count: number; complete: boolean };
  archiveRackHistoryComplete?: boolean;
  thumbnail: GameThumbnail;
  fullMoveHistory: boolean;
  score: GameScoreSummary | null;
  turnStatus?: "you" | "opponent" | "finished" | "solo" | "unknown";
  moveNumber?: number | null;
  completedMoves?: number | null;
};

export type GameIndex = Omit<AppState, "games"> & { games: GameSummary[] };

export function opponentNameMatches(name: string, query: string): boolean {
  return name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());
}

export function recentOpponentNames(
  games: readonly GameSummary[],
  profileId: string,
): string[] {
  const now = new Date();
  const today = localDate(now);
  now.setDate(now.getDate() - 14);
  const cutoff = localDate(now);
  const opponents = new Map<string, { name: string; date: string }>();
  for (const game of games) {
    if (game.profileId !== profileId || game.solo) continue;
    const date = game.endedOn ?? game.startedOn;
    if (!date || date < cutoff || date > today) continue;
    const name = game.name.trim();
    if (!name) continue;
    const key = name.toLocaleLowerCase();
    const previous = opponents.get(key);
    if (!previous || date > previous.date) opponents.set(key, { name, date });
  }
  return [...opponents.values()]
    .sort((a, b) => b.date.localeCompare(a.date) || a.name.localeCompare(b.name))
    .map(({ name }) => name);
}

function hasFullMoveHistory(position: Game, history: readonly TrackedMove[]): boolean {
  const { scoring } = position;
  if (scoring?.imported) return false;
  // Pending opponent tiles do not belong to the recorded position yet.
  const board = !position.archived && !position.solo && tracksScores(position)
    ? scoring?.pendingBase ?? position.board
    : position.board;
  const count = scoring
    ? scoring.you.moves + scoring.opponent.moves
    : history.length;
  if (!count)
    return (
      !history.length &&
      !scoring?.incomplete &&
      tracksScores(position) &&
      !board.some(Boolean)
    );
  if (count > history.length) return false;
  const played = Array<string>(board.length).fill("");
  let legacyTurns: ReturnType<typeof reviewTurns> | undefined;
  for (let i = history.length - count; i < history.length; i++) {
    const review =
      history[i].review ?? (legacyTurns ??= reviewTurns(position))[i].position;
    if (
      !review ||
      (!review.tiles.length && !history[i].action) ||
      !review.board.every((tile, index) => tile.toUpperCase() === played[index])
    )
      return false;
    for (const { index, letter } of review.tiles)
      played[index] = letter.toUpperCase();
  }
  return board.every((tile, index) => tile.toUpperCase() === played[index]);
}

function summarizeArchivedStats(
  position: Game,
  fullMoveHistory: boolean,
): ArchivedGameStats | null {
  const { scoring } = position;
  if (!scoring?.end) return null;
  const { end } = scoring;
  const score = summarizeGameScore(position, scoring);
  const result = score?.outcome ?? ("manual" in end ? end.outcome : undefined);
  const outcome = result === "win" || result === "loss" || result === "tie"
    ? result
    : undefined;
  let plays: PlayerScore | undefined;
  if (fullMoveHistory && tracksScores(position) && !scoring.incomplete) {
    const history = trackedMoveHistory(position);
    const moves = history.slice(currentScoreStart(position, history))
      .filter((move) => move.player === "you" && !move.action).length;
    if (moves) plays = { ...scoring.you, moves };
  }
  return {
    outcome: position.solo ? undefined : outcome,
    finalScore: score?.you,
    margin: score && !position.solo ? score.you - score.opponent : undefined,
    plays,
  };
}

export function summarizeGame(game: Game): GameSummary {
  const {
    id,
    profileId,
    name,
    dictionaryId,
    englishVariant,
    platform,
    startedOn,
    archived,
    revision,
    template,
    board,
  } = game;
  const scoring = displayedGameScoring(game);
  const archivePosition = archived ? restoreArchivedGame(game) : game;
  const end = archivePosition.scoring?.end ?? scoring?.end;
  const endedOn = end?.endedOn;
  const history = trackedMoveHistory(archivePosition);
  const lastMoveAt = history.at(-1)?.at;
  // Older games may only have a date. Their final recorded move approximates
  // the finish without using a save time that edits or imports can change.
  const archiveSortTime = archived
    ? Date.parse(end?.endedAt ?? lastMoveAt ?? "")
    : NaN;
  const fullMoveHistory = hasFullMoveHistory(archivePosition, history);
  const completeMoveCount = fullMoveHistory && !archivePosition.scoring?.incomplete;
  const moveNumber = completeMoveCount
    ? (end ? history.length || null : history.length + 1)
    : null;
  return {
    id,
    profileId,
    name,
    dictionaryId,
    ...(englishVariant && { englishVariant }),
    ...(game.solo && { solo: game.solo }),
    ...(platform !== undefined && { platform }),
    ...(game.tags?.length && { tags: game.tags }),
    ...(startedOn !== undefined && { startedOn }),
    ...(endedOn !== undefined && { endedOn }),
    endedAt: end?.endedAt ?? null,
    archived,
    revision,
    language: gameWordLanguage(template.rules),
    ...(archived && {
      ...(inferredResignation(archivePosition, history) && { resigned: true }),
      archiveSortTime: Number.isFinite(archiveSortTime) ? archiveSortTime : null,
      archiveStats: summarizeArchivedStats(archivePosition, fullMoveHistory),
      archiveMoves: { count: history.length, complete: completeMoveCount },
      archiveRackHistoryComplete: completeMoveCount && history.length >= 2 && hasCompleteReplayRacks(game),
    }),
    ...(!archived && {
      startedAt: game.startedAt ?? null,
      turnStatus: end ? "finished" : game.solo ? "solo" : nextPlayerToMove(game) ?? "unknown",
      moveNumber,
      completedMoves: completeMoveCount ? history.length : null,
      unplayed: !history.length && (completeMoveCount || (
        game.trackScores === false && !isImportedPosition(game) &&
        !scoring?.incomplete && !scoring?.you.moves && !scoring?.opponent.moves &&
        !board.some(Boolean)
      )),
      // Date-only legacy records do not have enough precision for elapsed hours.
      lastMoveAt: lastMoveAt?.includes("T") && Number.isFinite(Date.parse(lastMoveAt))
        ? lastMoveAt
        : null,
    }),
    fullMoveHistory,
    score: !archived || scoring ? summarizeGameScore(game, scoring) : null,
    thumbnail: {
      size: template.size,
      squares: template.premiums
        .map((premium, index) =>
          board[index] ? 7 : thumbnailKinds.indexOf(premium),
        )
        .join(""),
    },
  };
}
