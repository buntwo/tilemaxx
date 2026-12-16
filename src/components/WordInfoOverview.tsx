import type { ReactNode } from "react";
import { Layers2, MoveHorizontal, Replace, Scissors, Shuffle } from "lucide-react";
import type { BoardTemplate, Dictionary } from "../../shared/model";
import { wordTileFacts, type RelatedWord, type WordInfoGroup } from "../../shared/word-info";
import type { WordGroupPages, WordListComparison } from "../word-list-checker.worker";
import TileFace from "./TileFace";

export function WordInfoTiles({ word, rulesLabel, template }: {
  word: string;
  rulesLabel: string;
  template: Pick<BoardTemplate, "id" | "rules" | "tileCounts">;
}) {
  const { tiles, points, blanks, availableBlanks } = wordTileFacts(word, template);
  const blankCount = blanks === 1 ? "1 blank" : `${blanks} blanks`;
  return (
    <>
      <div className="word-info-tiles" aria-hidden="true">
        {tiles.map((tile, index) => (
          <span key={index} className={`tile-face${tile !== tile.toUpperCase() ? " blank" : ""}`}>
            <TileFace tile={tile} rules={template.rules} hidePoints={blanks > availableBlanks} />
          </span>
        ))}
      </div>
      <p className="word-info-facts">
        {word.length} tiles · {blanks > availableBlanks
          ? `${blankCount} needed (${availableBlanks} in the bag)`
          : `${points} tile points · ${blanks ? `${blankCount} required` : "No blanks needed"}`}
        <span>{rulesLabel}</span>
      </p>
    </>
  );
}

const labels: Record<WordInfoGroup, string> = {
  front: "Front hooks",
  back: "Back hooks",
  insert: "Insert inside",
  remove: "Remove a tile",
  replace: "Replace a tile",
  swap: "Swap adjacent tiles",
  anagram: "Same tiles",
  add: "Add one tile",
  short: "Longest first",
};

function wordLabel({ word, changed, tile }: RelatedWord) {
  const [offset, length] = changed ?? [0, 0];
  return (
    <>
      {changed ? <>
        {word.slice(0, offset)}
        <mark>{word.slice(offset, offset + length)}</mark>
        {word.slice(offset + length)}
      </> : word}
      {tile && <small>{tile.change === "add" ? "+" : "−"}{tile.letter}</small>}
    </>
  );
}

export function WordInfoOverview({
  groups, onWord, onMore, pagePending, pageError, comparisons,
}: {
  groups: WordGroupPages;
  onWord: (group: WordInfoGroup, word: string) => void;
  onMore: (group: WordInfoGroup) => void;
  pagePending?: WordInfoGroup;
  pageError?: WordInfoGroup;
  comparisons: ReactNode;
}) {
  function group(key: WordInfoGroup) {
    const { items, total } = groups[key];
    return (
      <div key={key} role="group" aria-label={labels[key]} data-word-info-group={key}>
        <p className="word-info-group-label">{labels[key]}</p>
        {items.length ? (
          <div className="word-info-words">
            {items.map((entry) => (
              <button key={entry.word} type="button" className="word-info-word" data-word={entry.word} onClick={() => onWord(key, entry.word)}>
                {wordLabel(entry)}
              </button>
            ))}
            {items.length < total && (
              <button
                type="button"
                className="text-button word-info-more"
                aria-label={`Show more ${key === "short" ? "shorter rack plays" : labels[key].toLowerCase()}`}
                disabled={pagePending !== undefined}
                onClick={() => onMore(key)}
              >
                {pagePending === key ? "Loading…" : `+${total - items.length} more`}
              </button>
            )}
          </div>
        ) : <p className="word-info-group-label">None</p>}
        {pageError === key && <p className="error" role="alert">Could not load more words. Try again.</p>}
      </div>
    );
  }

  return (
    <div className="word-info-overview">
      <div>
        <section className="word-info-section">
          <h3><MoveHorizontal size={16} aria-hidden="true" /> Hooks</h3>
          {(["front", "back"] as const).map(group)}
        </section>
        <section className="word-info-section">
          <h3><Replace size={16} aria-hidden="true" /> One-tile edits</h3>
          {(["insert", "remove", "replace", "swap"] as const).map(group)}
        </section>
      </div>
      <div>
        <section className="word-info-section">
          <h3><Shuffle size={16} aria-hidden="true" /> Anagrams</h3>
          {(["anagram", "add"] as const).map(group)}
        </section>
        <section className="word-info-section">
          <h3><Scissors size={16} aria-hidden="true" /> Shorter rack plays</h3>
          {group("short")}
        </section>
        {comparisons}
      </div>
    </div>
  );
}

export function WordInfoComparisons({ lists, results, pending, error, onCompare }: {
  lists: readonly Dictionary[];
  results?: WordListComparison[];
  pending: boolean;
  error: boolean;
  onCompare: () => void;
}) {
  return (
    <section className="word-info-section">
      <h3><Layers2 size={16} aria-hidden="true" /> Other lists</h3>
      {lists.length === 0 ? <p className="word-info-group-label">No other installed lists with a matching language.</p> : (
        <div aria-live="polite">
          <button type="button" className="text-button word-info-more" onClick={onCompare} disabled={pending} aria-expanded={!!results}>
            {pending ? "Checking other lists…" : results ? "Hide comparison" : "Check other lists"}
          </button>
          {error && <p className="error">Could not check the other lists. Try again.</p>}
          {results && (
            <dl className="word-info-comparisons">
              {results.map(({ source, found }) => {
                const list = lists.find(({ id }) => id === source);
                if (!list) return null;
                return (
                  <div key={source}>
                    <dt>{list.name}</dt>
                    <dd className={found === null ? "muted" : found ? "value-good" : "value-bad"}>
                      {found === null ? "Unavailable" : found ? "In list" : "Absent"}
                    </dd>
                  </div>
                );
              })}
            </dl>
          )}
        </div>
      )}
    </section>
  );
}
