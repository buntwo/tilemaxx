import type { ReactNode, Ref } from "react";
import { ArrowLeft, ArrowRight, Pencil } from "lucide-react";
import { opponentNameMatches, type GameSummary } from "../../shared/game-index";
import { gameTagsMatch } from "../../shared/game-tags";
import type { Dictionary } from "../../shared/model";
import { IncompleteMoveHistoryIcon, GameMetadata } from "./GameDetails";
import GameScoreBadge, { describeGameScore } from "./GameScoreBadge";
import GameTagInput from "./GameTagInput";
import LayoutThumbnail from "./LayoutThumbnail";

export type ArchiveSort = "date" | "opponent";
const opponentOrder = new Intl.Collator(undefined, {
  sensitivity: "base",
  numeric: true,
});

export default function ArchivedGames({
  games,
  dictionaries,
  headerControl,
  filterRef,
  query,
  onQueryChange,
  tagQuery,
  onTagQueryChange,
  sort,
  onSort,
  onOpen,
  onEdit,
  onBack,
}: {
  games: GameSummary[];
  dictionaries: readonly Dictionary[];
  headerControl?: ReactNode;
  filterRef?: Ref<HTMLInputElement>;
  query: string;
  onQueryChange: (query: string) => void;
  tagQuery: string;
  onTagQueryChange: (query: string) => void;
  sort: ArchiveSort;
  onSort: (sort: ArchiveSort) => void;
  onOpen: (id: string) => void;
  onEdit: (id: string) => void;
  onBack: () => void;
}) {
  const dictionaryNames = new Map(dictionaries.map(({ id, name }) => [id, name]));
  const filterLabel = games.some((game) => game.solo) ? "Filter by name" : "Filter by opponent";
  const results = games
    .filter((game) => opponentNameMatches(game.name, query) && gameTagsMatch(game.tags, tagQuery))
    .sort((a, b) => {
      const byDate = (b.endedOn ?? b.startedOn ?? "").localeCompare(
        a.endedOn ?? a.startedOn ?? "",
      );
      const byTime = (b.archiveSortTime ?? Number.MIN_SAFE_INTEGER) -
        (a.archiveSortTime ?? Number.MIN_SAFE_INTEGER);
      const byFinish = byDate || byTime;
      const byOpponent = opponentOrder.compare(a.name, b.name);
      return sort === "date" ? byFinish || byOpponent : byOpponent || byFinish;
    });
  const total = games.length.toLocaleString();
  const count = query.trim() || tagQuery.trim()
    ? `${results.length.toLocaleString()} / ${total}`
    : total;

  return (
    <section className="archive-view" aria-labelledby="archive-heading">
      <div className="workspace-heading">
        <div className="archive-title">
          {headerControl}
          <h1 id="archive-heading">Archived games</h1>
          <output
            className="count-badge archive-count"
            aria-label="Archived game count"
          >
            {count}
          </output>
        </div>
        <button className="button secondary archive-back" aria-label="Back to games" title="Back to games" onClick={onBack}>
          <ArrowLeft size={16} aria-hidden="true" />
          <span>Back to games</span>
        </button>
      </div>
      <div className="panel archive-panel">
        {games.length ? (
          <>
            <div className="archive-controls">
              <input
                ref={filterRef}
                className="archive-filter"
                type="search"
                aria-label={filterLabel}
                aria-keyshortcuts="Alt+F"
                placeholder={filterLabel}
                value={query}
                onChange={(event) => onQueryChange(event.currentTarget.value)}
              />
              <GameTagInput
                games={games}
                className="archive-filter"
                type="search"
                aria-label="Filter by tag"
                placeholder="Filter by tag"
                value={tagQuery}
                onValueChange={onTagQueryChange}
              />
              <label className="archive-sort">
                Sort by
                <select
                  value={sort}
                  onChange={(e) =>
                    onSort(e.target.value === "opponent" ? "opponent" : "date")
                  }
                >
                  <option value="date">Date (newest first)</option>
                  <option value="opponent">{filterLabel === "Filter by name" ? "Name" : "Opponent"} (A–Z)</option>
                </select>
              </label>
            </div>
            {results.length ? (
              <ul className="archive-games">
                {results.map((game) => (
                  <li key={game.id}>
                    <button
                      className="archive-open"
                      aria-description={
                        game.score ? describeGameScore(game.score) : undefined
                      }
                      onClick={() => onOpen(game.id)}
                    >
                      <LayoutThumbnail
                        thumbnail={game.thumbnail}
                        platform={game.platform}
                      />
                      <span className="game-picker-label">
                        <strong>
                          {game.name}
                          {!game.fullMoveHistory && <IncompleteMoveHistoryIcon />}
                        </strong>
                        <small>
                          <GameMetadata
                            game={game}
                            endedOn={game.endedOn}
                            endedAt={game.endedAt}
                            wordList={game.dictionaryId
                              ? dictionaryNames.get(game.dictionaryId) ?? "Word list unavailable"
                              : undefined}
                          />
                        </small>
                        {!!game.tags?.length && (
                          <span className="archive-game-tags">
                            {game.tags.map((tag) => (
                              <span className="archive-game-tag" key={tag}>{tag}</span>
                            ))}
                          </span>
                        )}
                      </span>
                      {game.score && <GameScoreBadge score={game.score} />}
                      <ArrowRight className="archive-arrow" size={16} />
                    </button>
                    <button
                      className="icon-button"
                      aria-label={game.solo ? `Edit ${game.name}` : `Edit game with ${game.name}`}
                      title="Edit game details"
                      onClick={() => onEdit(game.id)}
                    >
                      <Pencil size={16} />
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted" role="status">
                No matching games.
              </p>
            )}
          </>
        ) : (
          <p className="muted">No archived games.</p>
        )}
      </div>
    </section>
  );
}
