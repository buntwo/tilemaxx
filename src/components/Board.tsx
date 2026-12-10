import {
  Fragment,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { ChevronDown, ChevronRight, Sparkles, Star } from "lucide-react";
import { boardWordsThrough, type boardWordsAt } from "../../shared/game-scoring";
import {
  type Board as BoardState,
  type BoardTemplate,
  type Move,
  type Player,
  type Premium,
  coordinate,
} from "../../shared/model";
import { BingoBadge } from "./MoveWord";
import BoardCoordinates, { type CoordinateSelection } from "./BoardCoordinates";
import { canHoverWithMouse } from "../move-preview";
import { BoardZoomPreview } from "./LayoutThumbnail";
import TileFace from "./TileFace";
import type { BoardZoom } from "./useBoardZoom";
import type { AutoEntryTile, EntryChevron, EntryOutline } from "../useAutoEntry";

const TILE_HOLD_MS = 450;
const premiumNames: Record<Exclude<Premium, "">, string> = {
  DL: "double letter",
  TL: "triple letter",
  QL: "quadruple letter",
  DW: "double word",
  TW: "triple word",
  QW: "quadruple word",
};

function EntryChevrons({ direction, style }: { direction: EntryChevron; style?: CSSProperties }) {
  return (
    <span className="entry-chevrons" aria-hidden="true" style={style}>
      {direction !== "down" && (
        <>
          <ChevronRight className="entry-chevron-outline" strokeWidth={5.2} />
          <ChevronRight strokeWidth={2.7} />
        </>
      )}
      {direction !== "across" && (
        <>
          <ChevronDown className="entry-chevron-outline" strokeWidth={5.2} />
          <ChevronDown strokeWidth={2.7} />
        </>
      )}
    </span>
  );
}

function heatmapPreviewOutlines(
  placed: ReadonlyMap<number, string>,
  board: BoardState,
  size: number,
): EntryOutline[] {
  const indices = [...placed.keys()].filter((index) => !board[index]).sort((a, b) => a - b);
  if (!indices.length) return [];
  const sameRow = Math.floor(indices[0] / size) === Math.floor(indices[indices.length - 1] / size);
  const direction = sameRow ? "across" : "down";
  const step = sameRow ? 1 : size;
  const outlines: EntryOutline[] = [];
  for (const index of indices) {
    const previous = outlines.at(-1);
    if (previous && previous.last + step === index) previous.last = index;
    else outlines.push({ direction, first: index, last: index });
  }
  return outlines;
}

export default function Board({
  template,
  board,
  archivedBoard,
  trialTiles,
  draftTiles,
  missingRackTiles,
  preview,
  previewPlayer = "you",
  selected,
  markedSquares,
  selectingSquares = false,
  disabled = false,
  onSelect,
  onTileHold,
  paint,
  compact = false,
  entryChevrons,
  entryTiles,
  entryOutlines,
  entryAnchorChoice,
  showAutoEntryStar = false,
  blankPreviews,
  keepInputFocus = false,
  uncertain,
  highlight,
  cellOverlay,
  gridOverlay,
  coordinateSelection,
  overlay,
  wordScores,
  definedWordCells,
  defining = false,
  showPremiums = false,
  moveHeatmap = false,
  onDefine,
  zoom,
}: {
  template: BoardTemplate;
  board: BoardState;
  archivedBoard?: BoardState;
  trialTiles?: ReadonlySet<number>;
  draftTiles?: ReadonlySet<number>;
  missingRackTiles?: ReadonlyMap<number, string>;
  preview?: Pick<Move, "tiles"> | null;
  previewPlayer?: Player;
  selected?: number | null;
  markedSquares?: ReadonlySet<number>;
  selectingSquares?: boolean;
  disabled?: boolean;
  onSelect?: (index: number, selectionBeforeTap?: number | null) => void;
  onTileHold?: (index: number) => void;
  paint?: boolean;
  compact?: boolean;
  entryChevrons?: ReadonlyMap<number, EntryChevron>;
  entryTiles?: ReadonlyMap<number, AutoEntryTile>;
  entryOutlines?: readonly EntryOutline[];
  entryAnchorChoice?: Move["direction"];
  showAutoEntryStar?: boolean;
  blankPreviews?: ReadonlyMap<number, readonly Move["direction"][]>;
  keepInputFocus?: boolean;
  uncertain?: ReadonlySet<number>;
  highlight?: number;
  cellOverlay?: (
    index: number,
  ) => { style: CSSProperties; label: string; dimmed?: boolean; lightInk?: boolean; bingoEnd?: boolean } | undefined;
  gridOverlay?: ReactNode;
  coordinateSelection?: CoordinateSelection;
  overlay?: ReactNode;
  wordScores?: (index: number) => ReturnType<typeof boardWordsAt>;
  definedWordCells?: ReadonlySet<number>;
  defining?: boolean;
  showPremiums?: boolean;
  moveHeatmap?: boolean;
  onDefine?: (tile: HTMLButtonElement, index: number) => boolean;
  zoom?: BoardZoom;
}) {
  const press = useRef<{
    index: number;
    pointerId: number;
    x: number;
    y: number;
    selectionBeforeTap?: number | null;
  } | null>(null);
  const canceledTap = useRef(false);
  const holdTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const holdAction = useRef(onTileHold);
  holdAction.current = onTileHold;
  const canHoldTile = !!onTileHold;
  const canHoverWords = !!wordScores || (defining && !disabled && !definedWordCells);
  const [hoveredTile, setHoveredTile] = useState<number | null>(null);
  const zoomLayout = zoom?.enabled;
  const zoomAllowed = !coordinateSelection && !overlay;
  const activeZoom = zoomAllowed && zoomLayout ? zoom : undefined;
  const fit = zoom?.fit;
  const reveal = activeZoom?.reveal;
  const previewTiles = preview?.tiles;
  useLayoutEffect(() => {
    if (!zoomAllowed) fit?.();
  }, [zoomAllowed, fit]);
  useLayoutEffect(() => {
    if (previewTiles?.length) reveal?.(previewTiles.map(({ index }) => index));
    else if (selected != null) reveal?.([selected]);
  }, [previewTiles, selected, reveal]);
  useLayoutEffect(() => {
    if (!canHoverWords) setHoveredTile(null);
  }, [canHoverWords]);

  useEffect(() => () => clearTimeout(holdTimer.current), [board, canHoldTile]);
  function cancelPress(pointerId?: number) {
    if (pointerId !== undefined && press.current?.pointerId !== pointerId) return;
    clearTimeout(holdTimer.current);
    press.current = null;
    canceledTap.current = true;
  }
  const words = useMemo(
    () => (hoveredTile === null ? undefined : wordScores?.(hoveredTile)),
    [hoveredTile, wordScores],
  );
  const highlightedWords = defining && canHoverWords && hoveredTile !== null
    ? boardWordsThrough(board, template.size, hoveredTile)
    : words;
  const wordTiles = new Set(highlightedWords?.flatMap(({ cells }) => cells));
  const n = template.size,
    placed = new Map(preview?.tiles.map((t) => [t.index, t.letter]) || []);
  const columns = Array.from({ length: n }, (_, column) => (
    <span className="axis" key={column}><span>{String.fromCharCode(65 + column)}</span></span>
  ));
  const rows = Array.from({ length: n }, (_, row) => (
    <span className="axis board-row-label" key={row}><span>{row + 1}</span></span>
  ));
  // The non-zoom grid has a coordinate header row and column.
  const tileGridStart = zoomLayout ? 1 : 2;
  function tileGridArea(first: number, last = first): CSSProperties {
    return {
      gridRowStart: Math.floor(first / n) + tileGridStart,
      gridRowEnd: Math.floor(last / n) + tileGridStart + 1,
      gridColumnStart: first % n + tileGridStart,
      gridColumnEnd: last % n + tileGridStart + 1,
    };
  }
  const hasEntryOutlines = !!entryOutlines?.length;
  const cornerOutlines = moveHeatmap ? heatmapPreviewOutlines(placed, board, n) : entryOutlines;
  const cornerClass = moveHeatmap ? "heatmap-preview-outline" : "entry-direction-outline";
  const corners = cornerOutlines?.map(({ direction, first, last }) => (
    <span
      key={`${cornerClass}-${first}`}
      className={`board-corner-outline ${cornerClass}`}
      aria-hidden="true"
      data-direction={direction}
      style={tileGridArea(first, last)}
    >
      <span /><span /><span /><span />
    </span>
  ));
  // As grid siblings, the chevrons can stack above the outlines.
  const entryIndicators = hasEntryOutlines && Array.from(entryChevrons ?? [], ([index, direction]) => (
    <EntryChevrons key={index} direction={direction} style={tileGridArea(index)} />
  ));

  function renderSquare(i: number) {
    const entryTile = entryTiles?.get(i);
    const entryDirection = entryChevrons?.get(i);
    const replaced = entryTile && board[i];
    const tile = entryTile?.letter || board[i] || placed.get(i) || "",
      trial = trialTiles?.has(i),
      draft = draftTiles?.has(i),
      missing = entryTile ? entryTile.missingRackTile : missingRackTiles?.get(i),
      ghost = !board[i] && placed.has(i),
      archiveEdit = Boolean(
        archivedBoard && board[i] && board[i] !== archivedBoard[i],
      ),
      bonus = template.premiums[i],
      marked = markedSquares?.has(i),
      overlay = cellOverlay?.(i),
      bingoEnd = overlay?.bingoEnd && !ghost,
      overlayLabel = overlay && `${overlay.label}${bingoEnd ? ", far end of a possible bingo" : ""}`,
      awaitingBlank = blankPreviews?.get(i),
      autoEntryStar = showAutoEntryStar && selected === i && !bonus,
      revealedPremium = showPremiums && tile && !awaitingBlank ? bonus : "";
    return (
      <button
        type="button"
        key={i}
        data-cell={i}
        data-entry-indicator={entryDirection}
        data-entry-preview={entryTile?.tone}
        aria-description={i === selected && entryAnchorChoice ? `Choose ${entryAnchorChoice}` : undefined}
        data-draft-tile={draft || undefined}
        data-missing-rack={!!missing || undefined}
        data-defined-word={definedWordCells?.has(i) || undefined}
        data-revealed-premium={revealedPremium || undefined}
        disabled={disabled || (defining && !board[i])}
        tabIndex={compact && !overlay ? -1 : undefined}
        title={selectingSquares ? overlayLabel : undefined}
        className={`square ${bonus.toLowerCase()} ${tile ? "occupied" : ""} ${tile || awaitingBlank ? "tile-face" : ""} ${ghost ? "ghost" : ""} ${archiveEdit ? "archive-edit" : ""} ${trial ? "trial-tile" : ""} ${selected === i ? "selected" : ""} ${tile && tile === tile.toLowerCase() ? "blank" : ""} ${awaitingBlank ? "pending-blank" : ""}${highlight === i ? " defense-square" : ""}${!entryTile && !awaitingBlank && wordTiles.has(i) ? " word-hover" : ""}${marked ? " move-filter-square" : ""}`}
        aria-label={`${coordinate(i, n)}${awaitingBlank ? `: blank awaiting a letter, ${awaitingBlank.join(" or ")}` : tile ? `: ${tile.toUpperCase()}${tile === tile.toLowerCase() ? " blank" : ""}` : bonus ? `: ${bonus}` : ": empty"}${revealedPremium ? `, ${premiumNames[revealedPremium]}` : ""}${i === template.start ? ", start" : ""}${archiveEdit ? ", edited after archiving" : ""}${trial ? ", trial tile" : ""}${overlayLabel ? `, ${overlayLabel}` : ""}${marked && !selectingSquares ? ", required for move filter" : ""}${missing ? `, missing ${missing} from rack` : draft ? ", draft tile" : ""}${entryTile ? `, ${entryTile.directions.join(" or ")} preview` : ""}${replaced ? `, replaces ${replaced.toUpperCase()}` : ""}${entryTile?.invalidWords.length ? `, invalid word ${entryTile.invalidWords.join(", ")}` : ""}`}
        aria-pressed={
          selectingSquares
            ? !!marked
            : cellOverlay
              ? overlay ? highlight === i : undefined
              : selected === i
        }
        onPointerDown={(e) => {
          if (e.isPrimary === false || e.button !== 0) return;
          clearTimeout(holdTimer.current);
          canceledTap.current = false;
          press.current = null;
          const touch = e.pointerType === "touch";
          const holdTile = canHoldTile && !!board[i];
          // Keep the current input focused on desktop. Touch waits
          // for click, after the browser finishes its focus handling.
          if (keepInputFocus && !touch) e.preventDefault();
          if (touch) setHoveredTile(null);
          if ((keepInputFocus && touch) || holdTile) {
            press.current = {
              index: i,
              pointerId: e.pointerId,
              x: e.clientX,
              y: e.clientY,
              selectionBeforeTap: touch ? selected ?? null : undefined,
            };
          }
          if (holdTile) {
            holdTimer.current = setTimeout(() => {
              canceledTap.current = true;
              holdAction.current?.(i);
            }, TILE_HOLD_MS);
          }
        }}
        onPointerMove={(e) => {
          const active = press.current;
          if (
            active &&
            active.pointerId === e.pointerId &&
            Math.hypot(e.clientX - active.x, e.clientY - active.y) > 10
          ) cancelPress(e.pointerId);
        }}
        onPointerUp={(e) => {
          if (press.current?.pointerId === e.pointerId)
            clearTimeout(holdTimer.current);
        }}
        onPointerCancel={(e) => cancelPress(e.pointerId)}
        onPointerLeave={(e) => {
          if (e.pointerType !== "touch" && press.current?.index === i)
            cancelPress(e.pointerId);
        }}
        onContextMenu={
          canHoldTile && board[i]
            ? (e) => {
                if (press.current?.index === i && e.button !== 2 && !e.ctrlKey)
                  e.preventDefault();
              }
            : undefined
        }
        onMouseDown={(e) => {
          if (keepInputFocus) e.preventDefault();
        }}
        onKeyDown={() => {
          clearTimeout(holdTimer.current);
          press.current = null;
          canceledTap.current = false;
        }}
        onClick={(e) => {
          clearTimeout(holdTimer.current);
          const tap = press.current;
          press.current = null;
          if (keepInputFocus) e.preventDefault();
          if (canceledTap.current) {
            canceledTap.current = false;
            return;
          }
          if (defining) {
            onDefine?.(e.currentTarget, i);
            return;
          }
          // Do not focus on pointerup: Safari may move focus again
          // before click. Remember the pre-blur selection instead.
          onSelect?.(i, tap?.index === i ? tap.selectionBeforeTap : undefined);
        }}
        onPointerEnter={(e) => {
          if (paint && e.buttons === 1) onSelect?.(i);
        }}
      >
        {overlay && (
          <span
            className="board-cell-overlay"
            style={overlay.style}
            data-dimmed={overlay.dimmed || undefined}
            data-light-ink={overlay.lightInk || undefined}
            aria-hidden="true"
          />
        )}
        {bingoEnd && (
          <BingoBadge heatmap title="Far end of a possible bingo" />
        )}
        {uncertain?.has(i) && (
          <span
            className="uncertain-tile"
            aria-label="Check this square"
          />
        )}
        {awaitingBlank ? (
          <svg className="entry-blank" viewBox="0 0 24 24" aria-hidden="true">
            <text x="12" y="12" dy=".04em" textAnchor="middle" dominantBaseline="central">?</text>
          </svg>
        ) : tile ? (
          <TileFace
            tile={tile}
            rules={template.rules}
            hidePoints={!!missing}
            premium={revealedPremium}
            mini={moveHeatmap && !!overlay && !overlay.dimmed && !!board[i] && !draft}
          />
        ) : autoEntryStar ? (
          <Sparkles className="auto-entry-star" aria-hidden="true" />
        ) : i === template.start ? (
          <>
            <Star className="center-star" size={15} fill="currentColor" />
            <span className="start-bonus">{bonus}</span>
          </>
        ) : bonus ? (
          <span className="premium-label">{bonus}</span>
        ) : null}
        {!entryTile && !awaitingBlank && words
          ?.filter(({ cells }) => cells.at(-1) === i)
          .map((word) => (
            <span
              key={word.direction}
              className={`board-word-score ${word.direction}${word.player === "opponent" ? " opponent-word-score" : ""}${word.bingo ? " bingo-word-score" : ""}`}
              aria-label={`${word.word} ${word.direction}, ${word.score} ${word.fromPlay ? "points" : "face-value points"}${word.player === "opponent" ? ", opponent play" : ""}${word.bingo ? ", bingo" : ""}`}
            >
              {word.bingo && <BingoBadge />}
              {word.score}
            </span>
          ))}
        {entryDirection && !hasEntryOutlines && (
          <EntryChevrons direction={entryDirection} />
        )}
      </button>
    );
  }

  return (
    <div
      className={`board-wrap${compact ? " compact" : ""}${coordinateSelection ? " selecting-coordinate" : ""}`}
      style={{ "--size": n } as CSSProperties}
      data-board-zoom={activeZoom ? (activeZoom.zoomed ? "zoomed" : "fit") : undefined}
      onPointerDownCapture={activeZoom && ((event) => {
        if (activeZoom.pointerDown(event)) cancelPress();
      })}
      onPointerMoveCapture={activeZoom && ((event) => {
        if (activeZoom.pointerMove(event)) cancelPress();
      })}
      onPointerUpCapture={activeZoom?.pointerUp}
      onPointerCancelCapture={activeZoom && ((event) => {
        if (activeZoom.pointerCancel(event)) cancelPress();
      })}
      onLostPointerCapture={activeZoom && ((event) => {
        if (event.target === event.currentTarget && activeZoom.pointerCancel(event)) cancelPress();
      })}
      onClickCapture={activeZoom?.click}
    >
      <div
        ref={activeZoom?.attachGrid}
        className={`board-grid${zoomLayout ? " board-grid-with-zoom" : ""} ${paint ? "paint-board" : ""} ${placed.size ? "has-move-preview" : ""}`}
        aria-label={`${template.name} board`}
        data-preview-player={placed.size ? previewPlayer : undefined}
        data-defining={defining || undefined}
        data-definition-open={!!definedWordCells || undefined}
        data-show-premiums={showPremiums || undefined}
        onPointerOver={
          canHoverWords ?
          ((event) => {
            if (
              event.pointerType !== "mouse" ||
              !(event.target instanceof Element)
            )
              return;
            const index = event.target
              .closest("button[data-cell]")
              ?.getAttribute("data-cell");
            // Keep the last tile active in the gap between squares.
            if (index != null)
              setHoveredTile(board[Number(index)] ? Number(index) : null);
          }) : undefined
        }
        onPointerLeave={canHoverWords ? () => setHoveredTile(null) : undefined}
        onContextMenu={onDefine && !defining ? (event) => {
          if (
            event.defaultPrevented ||
            (event.button !== 2 && !event.ctrlKey) ||
            ("pointerType" in event.nativeEvent && event.nativeEvent.pointerType === "touch") ||
            !canHoverWithMouse("mouse") ||
            !(event.target instanceof Element)
          ) return;
          const tile = event.target.closest<HTMLButtonElement>("button[data-cell]");
          if (tile && onDefine(tile, Number(tile.dataset.cell)))
            event.preventDefault();
        } : undefined}
      >
        <span className="axis corner" />
        {zoomLayout ? (
          <>
            <div className="board-column-labels">
              <div className="board-label-track">{columns}</div>
            </div>
            <div className="board-row-labels">
              <div className="board-label-track">{rows}</div>
            </div>
            <div className="board-tile-viewport">
              <div className="board-tiles">
                {Array.from({ length: n * n }, (_, index) => renderSquare(index))}
                {gridOverlay}
                {corners}
                {entryIndicators}
              </div>
              {activeZoom?.showPreview && (
                <BoardZoomPreview template={template} board={board} preview={previewTiles} />
              )}
            </div>
          </>
        ) : (
          <>
            {columns}
            {rows.map((label, row) => (
              <Fragment key={row}>
                {label}
                {Array.from({ length: n }, (_, column) => renderSquare(row * n + column))}
              </Fragment>
            ))}
          </>
        )}
        {!zoomLayout && gridOverlay}
        {!zoomLayout && corners}
        {!zoomLayout && entryIndicators}
        {overlay}
      </div>
      {coordinateSelection && (
        <BoardCoordinates size={n} selection={coordinateSelection} />
      )}
    </div>
  );
}
