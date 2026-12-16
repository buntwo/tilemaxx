import { useEffect, useState, type ReactNode, type Ref } from "react";
import { ArrowLeft, Check, Flag } from "lucide-react";
import { dictionaryWordListLanguage } from "../../shared/dictionaries";
import { opponentNameMatches, type GameSummary } from "../../shared/game-index";
import { gameTagsMatch } from "../../shared/game-tags";
import type { Dictionary } from "../../shared/model";
import { gameLanguageCode, wordListLanguage, wordListLanguageLabels } from "../../shared/presets";
import type { ActiveGameSort as GameListSort, GameListFilters } from "../navigation";
import { gamePlatformLabel } from "../premium-palettes";
import { IncompleteMoveHistoryIcon, GameMetadata } from "./GameDetails";
import GameScoreBadge, { describeGameScore } from "./GameScoreBadge";
import GameTagBadges from "./GameTagBadges";
import GameTagInput from "./GameTagInput";
import LayoutThumbnail from "./LayoutThumbnail";

const opponentOrder = new Intl.Collator(undefined, {
  sensitivity: "base",
  numeric: true,
});

const languageFilterLabels = {
  ...wordListLanguageLabels,
  unknown: "Unknown language",
};

const resignationDescription = "Assumed quit or resignation";
const rackHistoryDescription = "Complete rack history for both players";

const turnLabels: Record<NonNullable<GameSummary["turnStatus"]>, string> = {
  you: "Your turn",
  opponent: "Opponent’s turn",
  finished: "Finished",
  solo: "Solo game",
  unknown: "Turn unknown",
};

function describeGameMoves(game: GameSummary) {
  if (game.archived) {
    const moves = game.archiveMoves;
    if (!moves || (!moves.complete && !moves.count)) return "Moves unknown";
    return formatMoveCount(moves.count, moves.complete);
  }
  // Older cached summaries expose the next move number during play.
  const completed = game.completedMoves === undefined && game.moveNumber != null
    ? game.moveNumber - (game.turnStatus === "finished" ? 0 : 1)
    : game.completedMoves;
  return completed == null ? undefined : formatMoveCount(completed);
}

function formatMoveCount(count: number, complete = true) {
  const noun = count === 1 ? "move" : "moves";
  return `${count.toLocaleString()} ${complete ? noun : `recorded ${noun}`}`;
}

function gameActivityAt(game: GameSummary) {
  if (game.archived) return;
  const unplayed = game.unplayed ?? game.completedMoves === 0;
  return game.lastMoveAt ?? (unplayed ? game.startedAt : undefined);
}

function activitySortTime(game: GameSummary) {
  const time = Date.parse(gameActivityAt(game) ?? "");
  return Number.isFinite(time) ? time : Number.MIN_SAFE_INTEGER;
}

function GameListValues({ game, now }: { game: GameSummary; now: number }) {
  const moves = describeGameMoves(game);
  const at = gameActivityAt(game);
  const totalMinutes = at ? Math.floor((now - Date.parse(at)) / 60_000) : NaN;
  const totalHours = Math.floor(totalMinutes / 60);
  const days = Math.floor(totalHours / 24);
  const hours = totalHours % 24;
  const minutes = totalMinutes % 60;
  const elapsed = !Number.isFinite(totalMinutes) ? undefined
    : totalMinutes < 1 ? "<1m ago"
    : totalHours < 1 ? `${totalMinutes}m ago`
    : days < 1 ? `${totalHours}h${minutes ? ` ${minutes}m` : ""} ago`
    : `${days}d${hours ? ` ${hours}h` : ""} ago`;
  const ageColor = days < 1 ? "green"
    : days < 3 ? "blue"
    : days < 7 ? "yellow"
    : "red";
  if (!moves && !elapsed && !game.score && !game.resigned) return null;
  const score = <GameScoreBadge score={game.score} showMargin="inline" />;
  return (
    <span className="game-list-values" data-archive-status={game.archived || undefined}>
      {moves && <span className="game-list-move">{moves}</span>}
      {score}
      {game.archived && (
        <span className="game-list-status-icons" aria-hidden="true">
          {game.resigned && (
            <Flag size={13} className="game-score-resigned">
              <title>{resignationDescription}</title>
            </Flag>
          )}
          {game.archiveRackHistoryComplete && (
            <Check size={15} strokeWidth={3.5} className="game-score-complete-racks">
              <title>{rackHistoryDescription}</title>
            </Check>
          )}
        </span>
      )}
      {elapsed && (
        <time className="game-list-move-age" data-age-color={ageColor} dateTime={at ?? undefined}>
          {elapsed}
        </time>
      )}
    </span>
  );
}

export default function GameList({
  archived,
  games,
  dictionaries,
  headerControl,
  filterRef,
  filters,
  onFiltersChange,
  query,
  onQueryChange,
  tagQuery,
  onTagQueryChange,
  sort,
  onSort,
  onOpen,
  onBack,
}: {
  archived: boolean;
  games: GameSummary[];
  dictionaries: readonly Dictionary[];
  headerControl?: ReactNode;
  filterRef?: Ref<HTMLInputElement>;
  filters?: GameListFilters;
  onFiltersChange: (filters: GameListFilters) => void;
  query: string;
  onQueryChange: (query: string) => void;
  tagQuery: string;
  onTagQueryChange: (query: string) => void;
  sort: GameListSort;
  onSort: (sort: GameListSort) => void;
  onOpen: (id: string) => void;
  onBack: () => void;
}) {
  const dictionariesById = new Map(dictionaries.map((dictionary) => [dictionary.id, dictionary]));
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (archived) return;
    const interval = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(interval);
  }, [archived]);
  const title = archived ? "Archived games" : "Active games";
  const backLabel = archived ? "Back to games" : "Back to board";
  const hasSoloGames = games.some((game) => game.solo);
  const filterLabel = archived && !hasSoloGames ? "Filter by opponent" : "Filter by name";
  const platforms = new Map<string, string>();
  const languages = new Set<keyof typeof languageFilterLabels>();
  const entries = games.map((game) => {
    const dictionary = game.dictionaryId ? dictionariesById.get(game.dictionaryId) : undefined;
    const language = game.language ?? (dictionary && dictionaryWordListLanguage(dictionary));
    const languageKey = language ? wordListLanguage(language) : "unknown";
    const platform = gamePlatformLabel(game.platform);
    const platformKey = platform ? `platform:${platform.toLowerCase()}` : "unknown";
    if (!platforms.has(platformKey)) platforms.set(platformKey, platform || "Unknown platform");
    languages.add(languageKey);
    return { game, dictionary, language, languageKey, platformKey };
  });
  const selectedPlatform = filters?.platform && platforms.has(filters.platform) ? filters.platform : "";
  const languageOptions = [...languages].sort((a, b) => languageFilterLabels[a].localeCompare(languageFilterLabels[b]));
  const selectedLanguage = languageOptions.find((language) => language === filters?.language) ?? "";
  const results = entries.filter(({ game, languageKey, platformKey }) =>
    (!selectedLanguage || languageKey === selectedLanguage) &&
    (!selectedPlatform || platformKey === selectedPlatform) &&
    opponentNameMatches(game.name, query) &&
    gameTagsMatch(game.tags, tagQuery)
  );
  if (sort !== "order") {
    results.sort(({ game: a }, { game: b }) => {
      if (sort === "turn") return Number(b.turnStatus === "you") - Number(a.turnStatus === "you");
      if (sort === "last-move") return activitySortTime(b) - activitySortTime(a);
      const date = (game: GameSummary) => (archived ? game.endedOn ?? game.startedOn : game.startedOn) ?? "";
      const byDate = date(b).localeCompare(date(a));
      const byTime = (b.archiveSortTime ?? Number.MIN_SAFE_INTEGER) -
        (a.archiveSortTime ?? Number.MIN_SAFE_INTEGER);
      const byFinish = byDate || byTime;
      const byOpponent = opponentOrder.compare(a.name, b.name);
      return sort === "date" ? byFinish || byOpponent : byOpponent || byFinish;
    });
  }
  const total = games.length.toLocaleString();
  const count = query.trim() || tagQuery.trim() || selectedLanguage || selectedPlatform
    ? `${results.length.toLocaleString()} / ${total}`
    : total;

  return (
    <section className="game-list-view" data-archived={archived || undefined} aria-labelledby="game-list-heading">
      <div className="workspace-heading">
        <div className="game-list-title">
          {headerControl}
          <h1 id="game-list-heading">{title}</h1>
          <output
            className="count-badge game-list-count"
            aria-label={archived ? "Archived game count" : "Active game count"}
          >
            {count}
          </output>
        </div>
        <button className="button secondary game-list-back" aria-label={backLabel} title={backLabel} onClick={onBack}>
          <ArrowLeft size={16} aria-hidden="true" />
          <span>{backLabel}</span>
        </button>
      </div>
      <div className="panel game-list-panel">
        {games.length ? (
          <>
            <div className="game-list-controls">
              <input
                ref={filterRef}
                className="game-list-name-filter"
                type="search"
                aria-label={filterLabel}
                aria-keyshortcuts="Alt+F"
                placeholder={filterLabel}
                value={query}
                onChange={(event) => onQueryChange(event.currentTarget.value)}
              />
              <GameTagInput
                games={games}
                className="game-list-tag-filter"
                type="search"
                aria-label="Filter by tag"
                placeholder="Filter by tag"
                value={tagQuery}
                onValueChange={onTagQueryChange}
              />
              <select
                className="game-list-language-filter"
                aria-label="Language"
                value={selectedLanguage}
                onChange={(event) => onFiltersChange({ ...filters, language: event.currentTarget.value })}
              >
                <option value="">All languages</option>
                {languageOptions.map((value) => (
                  <option key={value} value={value}>{languageFilterLabels[value]}</option>
                ))}
              </select>
              <select
                className="game-list-platform-filter"
                aria-label="Platform"
                value={selectedPlatform}
                onChange={(event) => onFiltersChange({ ...filters, platform: event.currentTarget.value })}
              >
                <option value="">All platforms</option>
                {[...platforms].sort((a, b) => a[1].localeCompare(b[1])).map(([value, label]) => (
                  <option key={value} value={value}>{label}</option>
                ))}
              </select>
              <select
                className="game-list-sort"
                aria-label="Sort by"
                value={sort}
                onChange={(event) => onSort(event.currentTarget.value as GameListSort)}
              >
                {!archived && <option value="last-move">Activity (newest first)</option>}
                {!archived && <option value="order">Game order</option>}
                <option value="date">{archived ? "Date (newest first)" : "Start date (newest first)"}</option>
                <option value="opponent">{hasSoloGames ? "Name" : "Opponent"} (A–Z)</option>
                {!archived && <option value="turn">Your turn first</option>}
              </select>
            </div>
            {results.length ? (
              <ul className="game-list-rows">
                {results.map(({ game, dictionary, language }) => {
                  return (
                    <li key={game.id}>
                      <button
                        className="game-list-open"
                        aria-description={[
                          game.score && describeGameScore(game.score, true),
                          game.resigned && `${resignationDescription}.`,
                          game.archiveRackHistoryComplete && `${rackHistoryDescription}.`,
                        ].filter(Boolean).join(" ") || undefined}
                        onClick={() => onOpen(game.id)}
                      >
                        <LayoutThumbnail
                          thumbnail={game.thumbnail}
                          platform={game.platform}
                        />
                        <span className="game-picker-label">
                          <span className="game-picker-name-line">
                            <strong className="game-picker-name">
                              <span className={archived ? undefined : "game-picker-opponent"} title={game.name}>
                                {game.name}
                              </span>
                              {!game.fullMoveHistory && <IncompleteMoveHistoryIcon />}
                            </strong>
                            {!archived && (
                              <small className="game-list-turn" data-turn={game.turnStatus}>
                                {turnLabels[game.turnStatus ?? (game.solo ? "solo" : "unknown")]}
                              </small>
                            )}
                          </span>
                          <small>
                            <GameMetadata
                              game={game}
                              startedAt={game.startedAt}
                              endedOn={game.endedOn}
                              endedAt={game.endedAt}
                              languageCode={gameLanguageCode(language, game.englishVariant)}
                              wordList={game.dictionaryId
                                ? dictionary?.name ?? "Word list unavailable"
                                : undefined}
                            />
                          </small>
                          <GameTagBadges tags={game.tags} />
                        </span>
                        <GameListValues game={game} now={now} />
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="muted" role="status">
                No matching games.
              </p>
            )}
          </>
        ) : (
          <p className="muted">{archived ? "No archived games." : "No active games."}</p>
        )}
      </div>
    </section>
  );
}
