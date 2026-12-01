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
import { ArrowDown, ArrowRight, ChevronDown, ChevronRight, Star } from "lucide-react";
import type { boardWordsAt } from "../../shared/game-scoring";
import {
  type Board as BoardState,
  type BoardTemplate,
  type Move,
  type Player,
  coordinate,
} from "../../shared/model";
import { BingoBadge } from "./MoveWord";
import BoardCoordinates, { type CoordinateSelection } from "./BoardCoordinates";
import { canHoverWithMouse } from "../move-preview";
import TileFace from "./TileFace";
import type { BoardZoom } from "./useBoardZoom";

const TILE_HOLD_MS = 450;

export type BoardEntryIndicator = "arrow" | "chevrons";

function EntryIndicator({ direction, mode, pendingBlank }: {
  direction: "across" | "down";
  mode: BoardEntryIndicator;
  pendingBlank: boolean;
}) {
  if (mode === "chevrons") {
    const Chevron = direction === "across" ? ChevronRight : ChevronDown;
    return (
      <span className="entry-chevrons" data-direction={direction} aria-hidden="true">
        {["start", "end"].map((edge) => (
          <span className="entry-chevron" data-edge={edge} key={edge}>
            <Chevron className="entry-chevron-outline" strokeWidth={5} />
            <Chevron strokeWidth={2.5} />
          </span>
        ))}
      </span>
    );
  }
  if (pendingBlank) return null;
  const Arrow = direction === "across" ? ArrowRight : ArrowDown;
  return <span className="entry-arrow" aria-hidden="true"><Arrow strokeWidth={4} /></span>;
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
  entryDirection,
  entryIndicator = "arrow",
  pendingBlank = false,
  keepInputFocus = false,
  uncertain,
  highlight,
  cellOverlay,
  coordinateSelection,
  overlay,
  wordScores,
  defining = false,
  definedSquare,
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
  entryDirection?: "across" | "down";
  entryIndicator?: BoardEntryIndicator;
  pendingBlank?: boolean;
  keepInputFocus?: boolean;
  uncertain?: ReadonlySet<number>;
  highlight?: number;
  cellOverlay?: (
    index: number,
  ) => { style: CSSProperties; label: string } | undefined;
  coordinateSelection?: CoordinateSelection;
  overlay?: ReactNode;
  wordScores?: (index: number) => ReturnType<typeof boardWordsAt>;
  defining?: boolean;
  definedSquare?: number;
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
  const [hoveredTile, setHoveredTile] = useState<number | null>(null);
  const zoomAllowed = !coordinateSelection && !overlay;
  const touchZoom = zoomAllowed && zoom?.enabled ? zoom : undefined;
  const fit = zoom?.fit;
  const reveal = touchZoom?.reveal;
  const previewTiles = preview?.tiles;
  useLayoutEffect(() => {
    if (!zoomAllowed) fit?.();
  }, [zoomAllowed, fit]);
  useLayoutEffect(() => {
    if (previewTiles?.length) reveal?.(previewTiles.map(({ index }) => index));
    else if (selected != null) reveal?.([selected]);
  }, [previewTiles, selected, reveal]);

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
  const wordTiles = new Set(words?.flatMap(({ cells }) => cells));
  const n = template.size,
    placed = new Map(preview?.tiles.map((t) => [t.index, t.letter]) || []);
  const columns = Array.from({ length: n }, (_, column) => (
    <span className="axis" key={column}><span>{String.fromCharCode(65 + column)}</span></span>
  ));
  const rows = Array.from({ length: n }, (_, row) => (
    <span className="axis" key={row}><span>{row + 1}</span></span>
  ));

  function renderSquare(i: number) {
    const tile = board[i] || placed.get(i) || "",
      trial = trialTiles?.has(i),
      draft = draftTiles?.has(i),
      missing = missingRackTiles?.get(i),
      ghost = !board[i] && placed.has(i),
      archiveEdit = Boolean(
        archivedBoard && board[i] && board[i] !== archivedBoard[i],
      ),
      bonus = template.premiums[i],
      marked = markedSquares?.has(i),
      overlay = cellOverlay?.(i);
    return (
      <button
        type="button"
        key={i}
        data-cell={i}
        data-entry-indicator={selected === i && entryDirection ? entryIndicator : undefined}
        data-draft-tile={draft || undefined}
        data-missing-rack={!!missing || undefined}
        data-definition-open={definedSquare === i || undefined}
        disabled={disabled || (defining && !board[i])}
        tabIndex={compact && !overlay ? -1 : undefined}
        className={`square ${bonus.toLowerCase()} ${tile ? "occupied tile-face" : ""} ${ghost ? "ghost" : ""} ${archiveEdit ? "archive-edit" : ""} ${trial ? "trial-tile" : ""} ${selected === i ? "selected" : ""} ${tile && tile === tile.toLowerCase() ? "blank" : ""} ${selected === i && pendingBlank ? "pending-blank" : ""}${highlight === i ? " defense-square" : ""}${wordTiles.has(i) ? " word-hover" : ""}${marked ? " move-filter-square" : ""}`}
        aria-label={`${coordinate(i, n)}${tile ? `: ${tile.toUpperCase()}${tile === tile.toLowerCase() ? " blank" : ""}` : bonus ? `: ${bonus}` : ": empty"}${i === template.start ? ", start" : ""}${archiveEdit ? ", edited after archiving" : ""}${trial ? ", trial tile" : ""}${overlay ? `, ${overlay.label}` : ""}${marked && !selectingSquares ? ", required for move filter" : ""}${missing ? `, missing ${missing} from rack` : draft ? ", draft tile" : ""}`}
        aria-pressed={
          cellOverlay
            ? overlay
              ? highlight === i
              : undefined
            : selectingSquares
              ? !!marked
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
            aria-hidden="true"
          />
        )}
        {uncertain?.has(i) && (
          <span
            className="uncertain-tile"
            aria-label="Check this square"
          />
        )}
        {selected === i && entryDirection && (
          <EntryIndicator direction={entryDirection} mode={entryIndicator} pendingBlank={pendingBlank} />
        )}
        {tile ? (
          <TileFace tile={tile} rules={template.rules} hidePoints={!!missing} />
        ) : i === template.start ? (
          <>
            <Star
              className="center-star"
              size={15}
              fill="currentColor"
            />
            <span className="start-bonus">{bonus}</span>
          </>
        ) : bonus ? (
          <span className="premium-label">{bonus}</span>
        ) : null}
        {words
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
      </button>
    );
  }

  return (
    <div
      className={`board-wrap${compact ? " compact" : ""}${coordinateSelection ? " selecting-coordinate" : ""}`}
      style={{ "--size": n } as CSSProperties}
      data-board-touch-zoom={touchZoom ? (touchZoom.zoomed ? "zoomed" : "fit") : undefined}
      onPointerDownCapture={touchZoom && ((event) => {
        if (touchZoom.pointerDown(event)) cancelPress();
      })}
      onPointerMoveCapture={touchZoom && ((event) => {
        if (touchZoom.pointerMove(event)) cancelPress();
      })}
      onPointerUpCapture={touchZoom?.pointerUp}
      onPointerCancelCapture={touchZoom && ((event) => {
        if (touchZoom.pointerCancel(event)) cancelPress();
      })}
      onLostPointerCapture={touchZoom && ((event) => {
        if (event.target === event.currentTarget && touchZoom.pointerCancel(event)) cancelPress();
      })}
      onClickCapture={touchZoom?.click}
    >
      <div
        ref={touchZoom?.attachGrid}
        className={`board-grid${touchZoom ? " board-grid-with-zoom" : ""} ${paint ? "paint-board" : ""} ${placed.size ? "has-move-preview" : ""}`}
        aria-label={`${template.name} board`}
        data-preview-player={placed.size ? previewPlayer : undefined}
        data-defining={defining || undefined}
        onPointerOver={
          wordScores &&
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
          })
        }
        onPointerLeave={wordScores && (() => setHoveredTile(null))}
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
        {touchZoom ? (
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
              </div>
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
        {overlay}
      </div>
      {coordinateSelection && (
        <BoardCoordinates size={n} selection={coordinateSelection} />
      )}
    </div>
  );
}
