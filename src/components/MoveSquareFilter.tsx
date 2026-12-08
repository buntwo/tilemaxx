import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { Game } from "../../shared/model";
import type { MoveCoverage, MoveResults, RequiredSquares } from "../../shared/move-results";

const noSquares: readonly number[] = [];
type SquareSelectionMode = "mark" | "heatmap";

export function useMoveSquareFilter(
  game: Game | undefined,
  results: MoveResults | undefined,
  fetchCoverage: (searchId: number, squares: RequiredSquares) => Promise<MoveCoverage | undefined>,
) {
  const size = game?.template.size ?? 0;
  const searchId = results?.searchId;
  const key = game && JSON.stringify([game.id, size, game.board]);
  const [selection, setSelection] = useState({
    key,
    indices: noSquares,
    mode: undefined as SquareSelectionMode | undefined,
    heatmapSearchId: undefined as number | undefined,
  });
  if (selection.key !== key)
    setSelection({ key, indices: noSquares, mode: undefined, heatmapSearchId: undefined });
  else if (selection.mode === "heatmap" && selection.heatmapSearchId !== searchId)
    setSelection({ ...selection, mode: undefined, heatmapSearchId: undefined });

  const { indices, mode } = selection;
  const marks = useMemo(() => new Set(indices), [indices]);
  const requiredSquares = useMemo<RequiredSquares | undefined>(
    () => (indices.length ? { size, indices } : undefined),
    [size, indices],
  );
  const heatmap = mode === "heatmap";
  const squares = heatmap ? requiredSquares : undefined;
  const [filtered, setFiltered] = useState<{ searchId: number; squares: RequiredSquares; coverage?: MoveCoverage }>();
  useEffect(() => {
    if (searchId === undefined || !squares) return;
    let current = true;
    void fetchCoverage(searchId, squares).then((coverage) => {
      if (current) setFiltered({ searchId, squares, coverage });
    });
    return () => { current = false; };
  }, [searchId, squares, fetchCoverage]);
  const lastCoverage = filtered?.searchId === searchId ? filtered : undefined;
  const coveragePending = !!squares && lastCoverage?.squares !== squares;
  const fullCoverage = results?.squareCoverage;
  const coverage = squares
    ? coveragePending ? lastCoverage?.coverage ?? fullCoverage : lastCoverage?.coverage
    : fullCoverage;

  return {
    marks,
    requiredSquares,
    selecting: mode !== undefined,
    heatmap,
    coverage: heatmap ? coverage : undefined,
    coveragePeak: heatmap && fullCoverage ? Math.max(...fullCoverage.counts) : 0,
    coveragePending,
    setMode(mode?: SquareSelectionMode) {
      setSelection((current) => ({ ...current, mode, heatmapSearchId: mode === "heatmap" ? searchId : undefined }));
    },
    toggle(index: number) {
      setSelection((current) => ({
        ...current,
        indices: current.indices.includes(index)
          ? current.indices.filter((i) => i !== index)
          : [...current.indices, index].sort((a, b) => a - b),
      }));
    },
    clear() {
      setSelection((current) => ({ ...current, indices: noSquares }));
    },
  };
}

export function MoveSquareFilterControls({
  count,
  heatmap,
  onClear,
  onDone,
  historyControls,
}: {
  count: number;
  heatmap?: boolean;
  onClear: () => void;
  onDone: () => void;
  historyControls?: ReactNode;
}) {
  return (
    <div className="move-square-controls">
      <span
        role="status"
        aria-label={
          !heatmap && !count && historyControls
            ? "Mark squares a word must cover"
            : undefined
        }
      >
        {count
          ? `${count} ${count === 1 ? "square" : "squares"} selected`
          : heatmap
            ? "Heatmap · Tap to filter"
            : historyControls
              ? "Mark squares"
              : "Mark squares a word must cover"}
      </span>
      <button
        className="text-button"
        type="button"
        disabled={!count}
        onClick={onClear}
      >
        Clear
      </button>
      <button className="text-button" type="button" onClick={onDone}>
        Done
      </button>
      {historyControls}
    </div>
  );
}
