import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { createPortal } from "react-dom";
import type {
  DefinitionLanguage,
  DefinitionLookup,
  WordDefinition,
} from "../../shared/definitions";
import type { Move } from "../../shared/model";
import { api } from "../store";
import {
  boardDefinitionOutline,
  definitionViewportInset,
  fitBoardDefinitionContent,
  placeBoardDefinition,
} from "./definitionPlacement";
import Modal from "./Modal";

const HOVER_DELAY_MS = 500;
const LEAVE_DELAY_MS = 200;
const MAX_TOOLTIP_HEIGHT = 362;
const PREFERRED_TOOLTIP_HEIGHT = 198;
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));

type TargetWord = { word: string; direction?: Move["direction"] };
type BoardTargetWord = TargetWord & { direction: Move["direction"]; cells: number[] };
type Selection = { anchor: HTMLElement } & (
  | { kind: "hover"; words: TargetWord[] }
  | { kind: "tile"; words: BoardTargetWord[]; title: string }
  | { kind: "sheet"; words: TargetWord[]; title: string }
);
type TileSelection = Extract<Selection, { kind: "tile" }>;

export function useDefinitionTooltip(
  language: DefinitionLanguage | undefined,
  positionKey: unknown,
  sheetLocked = false,
) {
  const id = useId();
  const [selection, setSelection] = useState<Selection>();
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const tip = useRef<HTMLDivElement>(null);
  const result = useDefinitionLookup(language, selection?.words);
  const cancelTimer = useCallback(() => clearTimeout(timer.current), []);
  const close = useCallback(() => {
    cancelTimer();
    setSelection(undefined);
  }, [cancelTimer]);
  const showSheet = useCallback((tile: TileSelection) => {
    setSelection(current => current === tile ? { ...tile, kind: "sheet" } : current);
  }, []);

  useLayoutEffect(() => {
    close();
    return cancelTimer;
  }, [language, positionKey, close, cancelTimer]);

  useEffect(() => {
    if (!language || selection?.kind === "sheet") return;
    function outside(event: Event) {
      if (event.target instanceof Node && tip.current?.contains(event.target))
        return;
      close();
    }
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape") close();
    }
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", escape);
    window.addEventListener("scroll", outside, true);
    if (selection?.kind !== "tile") window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", escape);
      window.removeEventListener("scroll", outside, true);
      window.removeEventListener("resize", close);
    };
  }, [language, selection?.kind, close]);

  useEffect(() => {
    if (!selection) return;
    const observer = new MutationObserver(() => {
      if (!selection.anchor.isConnected || selection.anchor.closest("dialog:not([open]), [hidden]")) close();
    });
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["open", "hidden"],
    });
    return () => observer.disconnect();
  }, [selection, close]);

  function openBoard(anchor: HTMLElement, words: BoardTargetWord[], title: string) {
    if (!language || !words.length) return;
    cancelTimer();
    setSelection({ anchor, words, title, kind: "tile" });
  }

  function openSheet(anchor: HTMLElement, words: TargetWord[], title: string) {
    if (!language || !words.length) return;
    cancelTimer();
    setSelection({ anchor, words, kind: "sheet", title });
  }

  function hover(anchor: HTMLElement, word: string) {
    if (!language) return;
    cancelTimer();
    if (selection?.anchor === anchor) return;
    setSelection(undefined);
    timer.current = setTimeout(() => {
      if (anchor.isConnected)
        setSelection({ anchor, words: [{ word }], kind: "hover" });
    }, HOVER_DELAY_MS);
  }

  function leave() {
    cancelTimer();
    timer.current = setTimeout(close, LEAVE_DELAY_MS);
  }

  return {
    id: selection?.kind === "sheet" ? undefined : id,
    openBoard,
    openSheet,
    hover,
    leave,
    anchor: selection?.anchor,
    popup:
      language &&
      selection &&
      createPortal(
        selection.kind === "sheet" ? (
          <DefinitionSheet
            language={language}
            selection={selection}
            locked={sheetLocked}
            onClose={close}
            result={result}
          />
        ) : (
          <DefinitionTooltip
            id={id}
            language={language}
            selection={selection}
            tip={tip}
            onEnter={cancelTimer}
            onLeave={leave}
            onPlacementFailure={showSheet}
            result={result}
          />
        ),
        selection.kind === "sheet"
          ? document.body
          : selection.anchor.closest("dialog[open]") ?? document.body,
      ),
  };
}

function positionTooltip(tip: HTMLElement, anchor: HTMLElement) {
  const edge = definitionViewportInset;
  const gap = 8;
  const viewportWidth =
    document.documentElement.clientWidth || window.innerWidth;
  const width = Math.min(280, viewportWidth - edge * 2);
  const rect = anchor.getBoundingClientRect();
  const right = viewportWidth - rect.right - gap - edge;
  const left = rect.left - gap - edge;
  const side =
    right >= Math.min(200, width)
      ? "right"
      : left >= Math.min(200, width)
        ? "left"
        : "vertical";
  const fittedWidth = Math.min(
    width,
    side === "right" ? right : side === "left" ? left : width,
  );
  tip.style.width = `${fittedWidth}px`;
  const center = rect.top + rect.height / 2;
  const viewportBottom = window.innerHeight - edge;
  const maxHeight = Math.min(MAX_TOOLTIP_HEIGHT, viewportBottom - edge);
  const below = viewportBottom - rect.bottom - gap;
  const above = rect.top - gap - edge;
  const reserveAbove = side === "vertical" && below < Math.min(PREFERRED_TOOLTIP_HEIGHT, maxHeight) && above > below;
  const reserveTop = side === "vertical"
    ? reserveAbove ? Math.max(edge, rect.top - gap - maxHeight) : rect.bottom + gap
    : clamp(center - 24, edge, viewportBottom - Math.min(PREFERRED_TOOLTIP_HEIGHT, maxHeight));
  const reserveBottom = side === "vertical" && reserveAbove ? rect.top - gap
    : Math.min(viewportBottom, reserveTop + maxHeight);
  const borderHeight = tip.offsetHeight - tip.clientHeight;
  tip.style.setProperty("--definition-content-max-height", `${Math.max(0, reserveBottom - reserveTop - borderHeight)}px`);
  const height = tip.offsetHeight;
  const leftOffset =
    side === "right"
      ? rect.right + gap
      : side === "left"
        ? rect.left - gap - fittedWidth
        : Math.min(rect.left, viewportWidth - edge - fittedWidth);
  const pointerTop = clamp(center, reserveTop + 11, reserveBottom - 11);
  const top = side === "vertical" ? reserveAbove ? reserveBottom - height : reserveTop
    : clamp(pointerTop - Math.min(24, height - 11), reserveTop, reserveBottom - height);
  tip.style.left = `${Math.max(edge, leftOffset)}px`;
  tip.style.top = `${top}px`;
  tip.style.setProperty("--definition-arrow-offset", `${pointerTop - top}px`);
  tip.dataset.side = side;
}

type BoardPlacement = NonNullable<ReturnType<typeof placeBoardDefinition>> & { width: number };

function positionBoardTooltip(
  tip: HTMLElement,
  selection: TileSelection,
): boolean {
  const grid = selection.anchor.closest(".board-grid");
  const anchor = selection.anchor.getBoundingClientRect();
  const viewport = {
    left: 0,
    top: 0,
    right: document.documentElement.clientWidth || window.innerWidth,
    bottom: window.innerHeight,
  };
  const words = selection.words.flatMap(({ cells, direction }) => {
    const first = grid?.querySelector(`[data-cell="${cells[0]}"]`)?.getBoundingClientRect();
    const last = grid?.querySelector(`[data-cell="${cells.at(-1)}"]`)?.getBoundingClientRect();
    return first?.width && last?.width ? [{
      direction, left: first.left, top: first.top, right: last.right, bottom: last.bottom,
    }] : [];
  });
  if (words.length !== selection.words.length) return false;

  const maxWidth = Math.min(280, viewport.right - 2 * definitionViewportInset);
  if (maxWidth < 160) return false;
  const maxHeight = Math.min(MAX_TOOLTIP_HEIGHT, viewport.bottom - 2 * definitionViewportInset);
  const preferredHeight = Math.min(PREFERRED_TOOLTIP_HEIGHT, maxHeight);
  const widths = new Set([maxWidth, Math.min(220, maxWidth)]);
  let best: BoardPlacement | undefined;
  for (const width of widths) {
    const placement = placeBoardDefinition({
      anchor, words, viewport, width, height: maxHeight, preferredHeight,
    });
    if (!placement) continue;
    if (placement.height >= preferredHeight) {
      best = { ...placement, width };
      break;
    }
    if (!best || placement.height > best.height) best = { ...placement, width };
  }
  if (!best) return false;

  const borderHeight = tip.offsetHeight - tip.clientHeight;
  tip.dataset.side = best.side;
  tip.style.width = `${best.width}px`;
  tip.style.setProperty("--definition-content-max-height", `${best.height - borderHeight}px`);
  const placement = fitBoardDefinitionContent(best, tip.offsetHeight);
  tip.style.left = `${placement.left}px`;
  tip.style.top = `${placement.top}px`;
  const { width, height } = tip.getBoundingClientRect();
  tip.querySelector(".definition-tooltip-outline path")?.setAttribute("d", boardDefinitionOutline(placement, width, height));
  return true;
}

function DefinitionTooltip({
  id,
  language,
  selection,
  tip,
  onEnter,
  onLeave,
  onPlacementFailure,
  result,
}: {
  id: string;
  language: DefinitionLanguage;
  selection: Exclude<Selection, { kind: "sheet" }>;
  tip: React.RefObject<HTMLDivElement | null>;
  onEnter: () => void;
  onLeave: () => void;
  onPlacementFailure: (selection: TileSelection) => void;
  result: ReturnType<typeof useDefinitionLookup>;
}) {
  const hover = selection.kind === "hover";

  useLayoutEffect(() => {
    const element = tip.current;
    if (!element) return;
    if (selection.kind === "hover") {
      positionTooltip(element, selection.anchor);
      return;
    }
    const boardSelection = selection;
    const update = () => {
      if (!element.isConnected || !boardSelection.anchor.getBoundingClientRect().width) return;
      if (!positionBoardTooltip(element, boardSelection)) onPlacementFailure(boardSelection);
    };
    update();
    window.addEventListener("resize", update);
    const board = selection.anchor.closest(".board-grid");
    const observer = board && typeof ResizeObserver !== "undefined" ? new ResizeObserver(update) : undefined;
    if (board) observer?.observe(board);
    return () => {
      window.removeEventListener("resize", update);
      observer?.disconnect();
    };
  }, [tip, selection, result, onPlacementFailure]);

  return (
    <div
      className="definition-tooltip"
      data-board={hover ? undefined : true}
      id={id}
      ref={tip}
      role={hover ? "tooltip" : "region"}
      aria-label={hover ? undefined : "Word definitions"}
      onPointerEnter={hover ? onEnter : undefined}
      onPointerLeave={hover ? onLeave : undefined}
    >
      {!hover && <svg className="definition-tooltip-outline" aria-hidden="true"><path /></svg>}
      <div className="definition-tooltip-content">
        <DefinitionContent
          language={language}
          words={selection.words}
          result={result}
        />
      </div>
    </div>
  );
}

function DefinitionSheet({
  language,
  selection,
  locked,
  onClose,
  result,
}: {
  language: DefinitionLanguage;
  selection: Extract<Selection, { kind: "sheet" }>;
  locked: boolean;
  onClose: () => void;
  result: ReturnType<typeof useDefinitionLookup>;
}) {
  const board = selection.anchor.closest(".board-grid");
  const [backdropStyle, setBackdropStyle] = useState<CSSProperties>();
  useLayoutEffect(() => {
    if (!board) return;
    const update = () => {
      const rect = board.getBoundingClientRect();
      setBackdropStyle({
        "--definition-board-left": `${rect.left}px`,
        "--definition-board-right": `${rect.right}px`,
        "--definition-board-top": `${clamp(rect.top, 0, window.innerHeight)}px`,
        "--definition-board-bottom": `${clamp(rect.bottom, 0, window.innerHeight)}px`,
      } as CSSProperties);
    };
    update();
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(update) : undefined;
    observer?.observe(board);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
      observer?.disconnect();
    };
  }, [board]);

  return (
    <Modal
      title={selection.title}
      focusTitle
      className={
        locked ? "definition-sheet waiting-for-release" : "definition-sheet"
      }
      style={board ? backdropStyle : undefined}
      onClose={onClose}
      closeDisabled={locked}
    >
      <div aria-live="polite" inert={locked}>
        <DefinitionContent language={language} words={selection.words} result={result} />
      </div>
    </Modal>
  );
}

export function DefinitionResults({ language, words, onlyAvailable = false }: {
  language: DefinitionLanguage;
  words?: TargetWord[];
  onlyAvailable?: boolean;
}) {
  const result = useDefinitionLookup(language, words);
  return words ? <DefinitionContent language={language} words={words} result={result} onlyAvailable={onlyAvailable} /> : null;
}

function useDefinitionLookup(
  language: DefinitionLanguage | undefined,
  words: TargetWord[] | undefined,
) {
  const [response, setResponse] = useState<{
    words: TargetWord[];
    lookup?: DefinitionLookup;
  }>();
  useEffect(() => {
    if (!language || !words) return;
    const request = new AbortController();
    const query = new URLSearchParams({ language });
    for (const { word } of words) query.append("word", word);
    void api<DefinitionLookup>(
      `/definitions?${query}`,
      "GET",
      undefined,
      request.signal,
    )
      .then((lookup) => {
        if (!request.signal.aborted) setResponse({ words, lookup });
      })
      .catch(() => {
        if (!request.signal.aborted) setResponse({ words });
      });
    return () => request.abort();
  }, [language, words]);
  return response?.words === words ? response : undefined;
}

function DefinitionContent({
  language,
  words,
  result,
  onlyAvailable = false,
}: {
  language: DefinitionLanguage;
  words: TargetWord[];
  result: ReturnType<typeof useDefinitionLookup>;
  onlyAvailable?: boolean;
}) {
  if (!result)
    return <p className="definition-muted definition-loading">Looking up definitions…</p>;
  const lookup = result.lookup;
  const frequencies = lookup?.wordFrequencyZipf;
  const familiarity = language === "de" ? lookup?.wordFamiliarity : undefined;
  if (onlyAvailable && !lookup?.available &&
      !frequencies?.some((score) => score != null) && !familiarity?.some((score) => score != null))
    return null;
  if (!lookup || (!lookup.available && !frequencies && !familiarity))
    return <p className="definition-muted">Definitions unavailable.</p>;
  return (
    <>
      {words.map(({ word, direction }, index) => {
        const entries = lookup.entries[index] ?? [];
        const zipf = frequencies?.[index];
        const rating = familiarity?.[index];
        return (
          <section className="definition-word" key={direction ?? word}>
            {(direction || (!entries.length && !onlyAvailable)) && (
              <p className="definition-heading">
                {direction && <span>{direction === "across" ? "Across" : "Down"}</span>}
                <strong>{word}</strong>
              </p>
            )}
            {lookup.available ? (
              <Glosses
                language={language}
                compact={!direction}
                entries={preferredSpellings(entries)}
              />
            ) : !onlyAvailable && (language === "en" || language === "fr") && (
              <p className="definition-muted">Definitions unavailable.</p>
            )}
            {rating != null ? (
              <DefinitionFrequency
                level={rating >= 6 ? 3 : rating >= 4 ? 2 : 1}
                estimate={`Estimated familiarity ${frequencyNumber.format(rating)}/7`}
              />
            ) : zipf !== undefined && <CorpusFrequency language={language} zipf={zipf} />}
          </section>
        );
      })}
    </>
  );
}

const frequencyNumber = new Intl.NumberFormat("en", { maximumSignificantDigits: 3 });

function CorpusFrequency({ language, zipf }: { language: DefinitionLanguage; zipf: number | null }) {
  if (zipf === null) {
    return <DefinitionFrequency level={0} estimate={language === "en" || language === "fr" ? "No wordfreq estimate" : "No frequency estimate"} />;
  }
  return <DefinitionFrequency
    level={zipf > 3 ? 3 : zipf >= 3 + Math.log10(0.3) ? 2 : 1}
    estimate={`~${frequencyNumber.format(10 ** (zipf - 3))} per million words`}
  />;
}

function DefinitionFrequency({ level, estimate }: { level: number; estimate: string }) {
  const label = level === 3 ? "Common" : level === 2 ? "Uncommon" : "Rare";
  return (
    <div className="definition-frequency">
      <span className="definition-frequency-indicator" data-level={level} aria-hidden="true">
        {level ? [1, 2, 3].map((dot) => (
          <span key={dot} className="definition-frequency-dot" data-filled={dot <= level} />
        )) : "—"}
      </span>
      <strong>{label}</strong>
      <span className="definition-frequency-estimate">{estimate}</span>
    </div>
  );
}

function preferredSpellings(entries: WordDefinition[]) {
  const bySpelling = new Map<string, WordDefinition>();
  for (const entry of entries) {
    const first = bySpelling.get(entry.spelling);
    if (
      !first ||
      (entry.spelling === entry.headword && first.headword !== entry.spelling)
    ) {
      bySpelling.set(entry.spelling, entry);
    }
  }
  return [...bySpelling.values()];
}

function Glosses({
  language,
  compact,
  entries,
}: {
  language: DefinitionLanguage;
  compact: boolean;
  entries: WordDefinition[];
}) {
  if (!entries.length)
    return <p className="definition-muted">No definition found.</p>;
  return (
    <dl className={compact ? "definition-preview" : "definition-glosses"}>
      {entries.map(
        ({ spelling, headword, partOfSpeech, glosses, sourceUrl }) => (
          <div key={spelling}>
            <dt>
              <span lang={language}>
                {sourceUrl ? (
                  <a href={sourceUrl} target="_blank" rel="noreferrer">
                    {spelling}
                    {headword !== spelling && ` → ${headword}`}
                  </a>
                ) : (
                  spelling
                )}
              </span>
              {compact && partOfSpeech && <i>{partOfSpeech}</i>}
            </dt>
            <dd>{glosses[0]}</dd>
          </div>
        ),
      )}
    </dl>
  );
}
