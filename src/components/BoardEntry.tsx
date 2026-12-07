import { alphabetFor, boardTile, LATIN_LETTERS, tileInputLetter } from "../../shared/alphabet";
import { languageRule } from "../../shared/language-rules";
import {
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
} from "react";
import { BookOpenText, Grid2X2, Trash2, X } from "lucide-react";
import Board from "./Board";
import MoveHeatmapOutline from "./MoveHeatmapOutline";
import type { BoardZoom } from "./useBoardZoom";
import BoardHistoryControls from "./BoardHistoryControls";
import MoveWord from "./MoveWord";
import OwnPlayRackConfirmation from "./OwnPlayRackConfirmation";
import { parseBoardCoordinate } from "./BoardCoordinates";
import { useDefinitionTooltip } from "./DefinitionTooltip";
import {
  BoardEditHistory,
  inferBoardEntryDirection,
} from "../../shared/board-entry";
import { boardWordsAt, boardWordsThrough, recordOpponentPlay } from "../../shared/game-scoring";
import { definitionLanguageForRules, type DefinitionLanguage } from "../../shared/definitions";
import { moveLocation } from "../../shared/notation";
import { missingRackLabel, prepareOwnPlay, type OwnPlayRackCorrection } from "../../shared/own-play";
import { rackLetters } from "../../shared/rack-entry";
import { useOpponentEntry } from "../useOpponentEntry";
import {
  coordinate,
  type Board as BoardState,
  type BoardTemplate,
  type Game,
  type Move,
  type Player,
} from "../../shared/model";

// A sentinel lets mobile keyboards send deletion even when no text is waiting.
// The actual letters live on the board; this input only receives keyboard events.
const SENTINEL = "\u200b";
type Direction = "across" | "down";
type EditKind = "enter" | "erase" | "blank";
type MoveFilterSelection = {
  marks: ReadonlySet<number>;
  coverage?: Uint32Array;
  coverageFiltered?: boolean;
  coveragePending?: boolean;
  onToggle?: (index: number) => void;
};
type MoveReviewStrip = (controls: {
  defineButton: ReactNode;
  defineHint?: string;
  premiumsButton: ReactNode;
}) => ReactNode;

export type BoardEntryHandle = {
  toggleCoordinateOverlay: () => "opened" | "closed" | false;
  changeDraftHistory: (action: "undo" | "redo") => void;
  commitOpponentEntry: (waitForWordList?: boolean) => Game | false | undefined;
};

type BoardInputHandle = Pick<BoardEntryHandle, "toggleCoordinateOverlay"> & {
  focusStartSquare: () => void;
  commitOpponentEntry: (waitForWordList?: boolean) => BoardState | false | undefined;
};

type Draft = { board: BoardState; direction: Direction };
export type DraftHistory = { current: Draft; past: Draft[]; future: Draft[] };
type OwnPlayInput = {
  base: BoardState;
  board: BoardState;
  tiles: ReadonlySet<number>;
  missing: ReadonlyMap<number, string>;
  confirm: () => void;
  cancel: () => void;
};

export default function BoardEntry({
  ref,
  game,
  skipPlayedTiles,
  showBoardLetterButtons,
  phoneLayout,
  hideHelp,
  readOnly,
  displayBoard,
  trialBase,
  preview,
  previewPlayer,
  definePreview,
  onDefineStart,
  renderMoveReviewStrip,
  onChange,
  onSelect,
  onSolve,
  opponentTurn,
  ownPlay,
  storedDraft,
  moveFilter,
  historyControls,
  turnActions,
  turnHint,
  statusAction,
  overlay,
  zoom,
}: {
  ref?: Ref<BoardEntryHandle>;
  game: Game;
  skipPlayedTiles: boolean;
  showBoardLetterButtons: boolean;
  phoneLayout?: boolean;
  hideHelp?: boolean;
  readOnly?: boolean;
  displayBoard?: BoardState;
  trialBase?: BoardState;
  preview: Pick<Move, "tiles"> | null;
  previewPlayer?: Player;
  definePreview?: boolean;
  onDefineStart?: () => void;
  renderMoveReviewStrip?: MoveReviewStrip;
  onChange: (game: Game) => void;
  onSelect: () => void;
  onSolve?: () => boolean;
  opponentTurn?: boolean;
  ownPlay?: {
    onPlay: (move: Move) => void;
    onRecordAnyway: (correction: OwnPlayRackCorrection) => void;
    onCancel: () => void;
    onFixRack: () => void;
  };
  storedDraft?: { current: DraftHistory | undefined };
  moveFilter?: MoveFilterSelection;
  historyControls?: ReactNode;
  turnActions?: ReactNode;
  turnHint?: string;
  statusAction?: ReactNode;
  overlay?: ReactNode;
  zoom?: BoardZoom;
}) {
  const history = useRef(new BoardEditHistory());
  const input = useRef<BoardInputHandle>(null);
  const recordAnyway = useRef<HTMLButtonElement>(null);
  const rackConfirmationId = useId();
  const [confirmingRack, setConfirmingRack] = useState(false);
  const [draftHistory, setDraftHistory] = useState<DraftHistory>(() => storedDraft?.current ?? ({
    current: { board: game.board, direction: "across" },
    past: [],
    future: [],
  }));
  const board = displayBoard ?? game.board;
  const trialTiles = useMemo(
    () => trialBase && new Set(board.flatMap((tile, index) => tile && !trialBase[index] ? [index] : [])),
    [board, trialBase],
  );
  const draft = ownPlay
    ? prepareOwnPlay(game, draftHistory.current.board, draftHistory.current.direction)
    : undefined;
  const placement = draft?.placement;
  const missing = !!draft?.missing.size;
  const move = missing ? undefined : placement;
  const checkingRack = missing && confirmingRack && !!placement;
  const displayMove = checkingRack ? placement : move;
  const enteringOwnPlay = !!ownPlay;

  useLayoutEffect(() => {
    if (storedDraft && enteringOwnPlay) storedDraft.current = draftHistory;
  }, [draftHistory, enteringOwnPlay, storedDraft]);
  useEffect(() => setConfirmingRack(false), [draftHistory.current, game.rack]);

  useLayoutEffect(() => {
    if (enteringOwnPlay) input.current?.focusStartSquare();
  }, [enteringOwnPlay]);
  useImperativeHandle(ref, () => ({
    toggleCoordinateOverlay: () => input.current?.toggleCoordinateOverlay() ?? false,
    changeDraftHistory,
    commitOpponentEntry,
  }));

  function commitOpponentEntry(waitForWordList = false) {
    const board = input.current?.commitOpponentEntry(waitForWordList);
    if (!board) return board;
    history.current.reset();
    return history.current.apply(game, board, "enter");
  }

  function submitOpponentEntry(direct = false) {
    if (onSolve) return onSolve();
    const next = commitOpponentEntry(true);
    if (next === false || (!next && !direct)) return false;
    const recorded = recordOpponentPlay(next ?? game);
    if (recorded === game) return false;
    onChange(recorded);
    return true;
  }

  const wordScores = useCallback(
    (index: number) => boardWordsAt(game, index),
    [game],
  );

  function changeDraftHistory(action: "undo" | "redo") {
    setDraftHistory(({ current, past, future }) => {
      const next = (action === "undo" ? past : future).at(-1);
      if (!next) return { current, past, future };
      return action === "undo"
        ? { current: next, past: past.slice(0, -1), future: [...future, current] }
        : { current: next, past: [...past, current], future: future.slice(0, -1) };
    });
  }

  function confirm() {
    if (move) ownPlay?.onPlay(move);
  }

  function closeRackConfirmation() {
    setConfirmingRack(false);
    recordAnyway.current?.focus({ preventScroll: true });
  }

  return (
    <>
      <BoardInput
        ref={displayBoard ? undefined : input}
        board={draft ? draftHistory.current.board : board}
        directionForSquare={(index) =>
          inferBoardEntryDirection(
            board,
            index,
            game.template,
            rackLetters(game.rack).length,
          )
        }
        hideHelp={hideHelp}
        skipPlayedTiles={skipPlayedTiles}
        showBoardLetterButtons={showBoardLetterButtons}
        phoneLayout={phoneLayout}
        readOnly={readOnly}
        archivedBoard={game.archived ? game.archivedBoard : undefined}
        trialTiles={trialTiles}
        template={game.template}
        preview={ownPlay ? null : preview}
        previewPlayer={previewPlayer}
        definePreview={definePreview}
        onDefineStart={onDefineStart}
        renderMoveReviewStrip={renderMoveReviewStrip}
        premiumControl
        wordScores={displayBoard ? undefined : wordScores}
        definitionLanguage={displayBoard ? undefined : definitionLanguageForRules(game.template.rules)}
        onSelect={onSelect}
        onSolve={onSolve}
        opponentDictionary={opponentTurn && !ownPlay && !displayBoard && !readOnly ? game.dictionaryId : undefined}
        onSubmitOpponentEntry={submitOpponentEntry}
        moveFilter={moveFilter}
        historyControls={ownPlay ? (
          <BoardHistoryControls
            canUndo={draftHistory.past.length > 0}
            canRedo={draftHistory.future.length > 0}
            onUndo={() => changeDraftHistory("undo")}
            onRedo={() => changeDraftHistory("redo")}
          />
        ) : historyControls}
        turnActions={turnActions}
        turnHint={turnHint}
        statusAction={ownPlay ? undefined : statusAction}
        overlay={overlay}
        zoom={zoom}
        onBreak={() => history.current.reset()}
        ownPlay={draft && ownPlay ? {
          base: game.board,
          board: draft.board,
          tiles: new Set(draft.tiles.map(({ index }) => index)),
          missing: draft.missing,
          confirm,
          cancel: ownPlay.onCancel,
        } : undefined}
        onChange={(board, kind, direction) => {
          if (displayBoard) return;
          if (ownPlay) {
            setDraftHistory(({ current, past }) => ({
              current: { board, direction },
              past: [...past, current].slice(-100),
              future: [],
            }));
          } else {
            const next = history.current.apply(game, board, kind);
            if (next !== game) onChange(next);
          }
        }}
      />
      {draft && ownPlay && (
        <div className="own-play-actions" role="group" aria-label="Enter your play">
          <span aria-live="polite">
            {displayMove
              ? <><strong><MoveWord move={displayMove} rules={game.template} /></strong> · {displayMove.score} pts</>
              : draft.tiles.length && !placement
                ? "Place one connected word"
                : "Your play"}
          </span>
          <div className="own-play-buttons">
            {missing && (
              <button type="button" className="text-button" onClick={() => {
                setConfirmingRack(false);
                ownPlay.onFixRack();
              }}>Fix rack</button>
            )}
            {missing && placement && (
              <button
                ref={recordAnyway}
                type="button"
                className="text-button"
                aria-expanded={checkingRack}
                aria-controls={checkingRack ? rackConfirmationId : undefined}
                onClick={() => setConfirmingRack(!checkingRack)}
              >
                Record anyway
              </button>
            )}
            <button type="button" className="text-button" onClick={ownPlay.onCancel}>Cancel</button>
            <button className="button primary" type="button" disabled={!move} onClick={confirm}>Play</button>
          </div>
        </div>
      )}
      {ownPlay && checkingRack && (
        <OwnPlayRackConfirmation
          id={rackConfirmationId}
          game={game}
          placement={placement}
          onBack={closeRackConfirmation}
          onConfirm={ownPlay.onRecordAnyway}
        />
      )}
    </>
  );
}

export function BoardInput({
  ref,
  board,
  archivedBoard,
  trialTiles,
  template,
  preview,
  previewPlayer,
  definePreview,
  onDefineStart,
  renderMoveReviewStrip,
  premiumControl = false,
  onChange,
  onSelect,
  onSolve,
  opponentDictionary,
  onSubmitOpponentEntry,
  onBreak,
  onCursorChange,
  directionForSquare,
  selection,
  uncertain,
  inputLabel = "Type on board",
  hideHelp = false,
  readOnly = false,
  skipPlayedTiles = false,
  showBoardLetterButtons = true,
  phoneLayout = false,
  showTileEditButtons = false,
  wordScores,
  definitionLanguage,
  ownPlay,
  moveFilter,
  historyControls,
  turnActions,
  turnHint,
  statusAction,
  overlay,
  zoom,
}: {
  ref?: Ref<BoardInputHandle>;
  board: BoardState;
  archivedBoard?: BoardState;
  trialTiles?: ReadonlySet<number>;
  template: BoardTemplate;
  preview?: Pick<Move, "tiles"> | null;
  previewPlayer?: Player;
  definePreview?: boolean;
  onDefineStart?: () => void;
  renderMoveReviewStrip?: MoveReviewStrip;
  premiumControl?: boolean;
  onChange: (board: BoardState, kind: EditKind, direction: Direction) => void;
  onSelect?: () => void;
  onSolve?: () => void;
  opponentDictionary?: string;
  onSubmitOpponentEntry?: (direct?: boolean) => boolean;
  onBreak?: () => void;
  onCursorChange?: (index: number | null) => void;
  directionForSquare?: (index: number) => Direction;
  selection?: { index: number };
  uncertain?: ReadonlySet<number>;
  inputLabel?: string;
  hideHelp?: boolean;
  readOnly?: boolean;
  skipPlayedTiles?: boolean;
  showBoardLetterButtons?: boolean;
  phoneLayout?: boolean;
  showTileEditButtons?: boolean;
  wordScores?: (index: number) => ReturnType<typeof boardWordsAt>;
  definitionLanguage?: DefinitionLanguage;
  ownPlay?: OwnPlayInput;
  moveFilter?: MoveFilterSelection;
  historyControls?: ReactNode;
  turnActions?: ReactNode;
  turnHint?: string;
  statusAction?: ReactNode;
  overlay?: ReactNode;
  zoom?: BoardZoom;
}) {
  const [selected, setSelected] = useState<number | null>(null);
  const [focused, setFocused] = useState(false);
  const [direction, setDirection] = useState<Direction>("across");
  const [pendingBlank, setPendingBlank] = useState(false);
  const [atEnd, setAtEnd] = useState(false);
  const [coordinateQuery, setCoordinateQuery] = useState<string | null>(null);
  const [defining, setDefining] = useState(false);
  const [showPremiums, setShowPremiums] = useState(false);
  const entry = useRef<HTMLDivElement>(null);
  const coordinatePrefix = useRef<string | null>(null);
  // Backspace reverses an automatic jump without erasing the intervening tiles.
  const skippedSteps = useRef(new Map<number, number>());
  const input = useRef<HTMLInputElement>(null);
  const focusing = useRef(false);
  const shiftHeld = useRef(false);
  const directOpponentBoard = useRef<BoardState>(undefined);
  const opponent = useOpponentEntry(board, template, opponentDictionary, skipPlayedTiles);
  const [queuedOpponentEntry, setQueuedOpponentEntry] = useState<typeof opponent.active>();
  useEffect(() => {
    if (!queuedOpponentEntry) return;
    if (queuedOpponentEntry !== opponent.active) {
      setQueuedOpponentEntry(undefined);
    } else if (!opponent.checking) {
      setQueuedOpponentEntry(undefined);
      if (onSubmitOpponentEntry?.()) input.current?.blur();
    }
  }, [queuedOpponentEntry, opponent.active, opponent.checking, onSubmitOpponentEntry]);
  const breakHistory = useRef(onBreak);
  breakHistory.current = onBreak;
  const resetHistory = () => {
    coordinatePrefix.current = null;
    skippedSteps.current.clear();
    breakHistory.current?.();
  };
  useEffect(() => {
    const reset = () => {
      breakHistory.current?.();
      coordinatePrefix.current = null;
      skippedSteps.current.clear();
      shiftHeld.current = false;
      setFocused(false);
      setPendingBlank(false);
      setCoordinateQuery(null);
    };
    const restore = () => setFocused(document.activeElement === input.current);
    const visibility = () => {
      if (document.hidden) reset();
    };
    window.addEventListener("blur", reset);
    window.addEventListener("focus", restore);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      window.removeEventListener("blur", reset);
      window.removeEventListener("focus", restore);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, []);
  useEffect(() => onCursorChange?.(selected), [selected, onCursorChange]);
  useEffect(() => {
    if (!selection) return;
    setSelected(selection.index);
    setPendingBlank(false);
    setAtEnd(false);
  }, [selection]);
  const helpId = useId();
  const n = template.size;
  const alphabet = alphabetFor(template.rules);
  const variant = !!languageRule(template.rules);
  const tile = selected === null ? "" : board[selected];
  const isBlank = Boolean(tile && tile === tile.toLowerCase());
  const cursor = focused && selected !== null
    ? moveLocation({ row: Math.floor(selected / n), col: selected % n, direction })
    : "";
  const toggleMark = readOnly ? undefined : moveFilter?.onToggle;
  const coverage = toggleMark ? moveFilter?.coverage : undefined;
  let minCoverage = Infinity;
  let peakCoverage = 0;
  for (const count of coverage ?? []) {
    if (!count) continue;
    minCoverage = Math.min(minCoverage, count);
    peakCoverage = Math.max(peakCoverage, count);
  }
  const scaleStart = moveFilter?.coverageFiltered ? minCoverage : 0;
  const locating = coordinateQuery !== null && !readOnly && !toggleMark;
  const boardSelection =
    !readOnly && !preview && !toggleMark && !locating && !defining ? selected : null;
  const showingOpponentEntry = !!opponent.active && boardSelection !== null;
  const lookupLanguage = readOnly || toggleMark || locating ? undefined : definitionLanguage;
  const definitionBoard = useMemo(() => {
    if (!definePreview || !preview) return board;
    const shown = board.slice();
    for (const { index, letter } of preview.tiles) shown[index] = letter;
    return shown;
  }, [board, preview, definePreview]);
  const definitions = useDefinitionTooltip(lookupLanguage, definitionBoard);
  const definitionIndex = definitions.anchor?.dataset.cell;
  const definedWordCells = definitionIndex === undefined ? undefined : new Set(
    boardWordsThrough(definitionBoard, n, Number(definitionIndex)).flatMap(({ cells }) => cells),
  );
  const canDefine = !!lookupLanguage && definitionBoard.some(Boolean);
  useLayoutEffect(() => setDefining(false), [definitionBoard, phoneLayout, lookupLanguage]);
  useLayoutEffect(() => {
    if (preview) setDefining(false);
  }, [preview]);
  useLayoutEffect(() => {
    if (locating && !defining && document.activeElement !== input.current) focus();
  }, [locating, defining]);
  useEffect(() => {
    if (!defining) return;
    function outside(event: PointerEvent) {
      if (event.target instanceof Node && !entry.current?.contains(event.target))
        setDefining(false);
    }
    function escape(event: globalThis.KeyboardEvent) {
      if (event.key === "Escape") setDefining(false);
    }
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", escape);
    };
  }, [defining]);
  const target = locating ? parseBoardCoordinate(coordinateQuery, n) : null;
  const directionHint = direction === "across" ? "Down" : "Across";
  const repeatHint = `${phoneLayout ? "Tap" : "Click"} again: ${directionHint}`;
  const instruction = pendingBlank
    ? "Type a blank’s letter"
    : atEnd
      ? historyControls
        ? "Board edge"
        : "Board edge — choose another square"
      : historyControls
        ? ownPlay
          ? `${skipPlayedTiles ? "" : "Period: skip · "}${repeatHint}`
          : `Space: blank${skipPlayedTiles ? "" : " · Period: skip"} · ${repeatHint}`
        : "Type to enter";
  const missing = ownPlay && !defining && !locating && missingRackLabel(ownPlay.missing);
  const defineHint = defining ? `${phoneLayout ? "Tap" : "Click"} a tile in a word` : undefined;
  const status = defineHint ?? (locating
      ? coordinateStatus()
      : readOnly
        ? "Board locked"
        : opponent.active && !toggleMark && !preview
          ? opponentStatus()
        : missing
          ? <>{cursor && `${cursor} · `}<span className="board-rack-warning">Missing {missing}</span></>
          : cursor
            ? `${cursor} · ${instruction}`
            : ownPlay
              ? `${phoneLayout ? "Tap" : "Click"} a square to enter your play`
              : "Tap a square and type");
  const help = <BoardEntryHelp id={helpId} hidden={hideHelp} />;

  useImperativeHandle(ref, () => ({
    commitOpponentEntry(waitForWordList) {
      if (waitForWordList && opponent.checking && opponent.active && !opponent.active.choice) {
        setQueuedOpponentEntry(opponent.active);
        return false;
      }
      const result = opponent.commit();
      if (result === false && !opponent.checking) focus();
      if (result) {
        setSelected(null);
        setPendingBlank(false);
      }
      return result;
    },
    focusStartSquare() {
      entry.current?.querySelector<HTMLButtonElement>(`[data-cell="${template.start}"]`)
        ?.focus({ preventScroll: true });
    },
    toggleCoordinateOverlay() {
      if (readOnly || toggleMark) return false;
      if (locating) {
        closeCoordinateOverlay();
        return "closed";
      }
      resetHistory();
      setPendingBlank(false);
      setCoordinateQuery("");
      // Clear any pinned move before focusing the board keyboard.
      if (document.activeElement === input.current) onSelect?.();
      if (!defining) focus();
      return "opened";
    },
  }));

  function opponentStatus() {
    const draft = opponent.active!;
    const start = coordinate(draft.anchor, n);
    const choice = draft.mode === "auto" ? draft.choice ?? opponent.selected?.direction : draft.mode;
    const label = choice === "across" ? "Across" : choice === "down" ? "Down" : "";
    const mode = draft.mode === "auto" && label ? `Auto · ${label}` : label || "Auto";
    if (opponent.error)
      return <>{start} · {mode} · <span className="opponent-entry-error">{opponent.error}</span></>;
    if (pendingBlank) return `${start} · Type a blank’s letter`;
    if (!draft.letters.length) return `${start} · ${mode} · Type new tiles`;
    if (opponent.checking) return `${start} · Checking word list…`;
    if (opponent.unavailable)
      return `${start} · Word list unavailable · ${draft.choice ? label : "Choose direction"}`;
    if (opponent.single && !label) return `${start} · Single tile`;
    if (label) return `${start} · ${mode}`;
    return `${start} · ${phoneLayout ? "Tap a preview tile" : "Tap a tile or press → / ↓"}`;
  }

  useEffect(() => {
    if (readOnly || toggleMark) {
      coordinatePrefix.current = null;
      setCoordinateQuery(null);
    }
  }, [readOnly, toggleMark]);

  function coordinateStatus() {
    if (!target)
      return coordinateQuery
        ? `Use A1–${coordinate(n * n - 1, n)}`
        : "Type a coordinate";
    if (target.row === null && target.column !== null)
      return `Column ${coordinate(target.column, n)[0]} · ← →`;
    if (target.column === null && target.row !== null)
      return `Row ${target.row + 1} · ↑ ↓`;
    return `${coordinateQuery} · Enter ↵`;
  }

  function chooseCoordinate(match: typeof target) {
    if (!match || match.row === null || match.column === null) return false;
    select(match.row * n + match.column, null);
    return true;
  }

  function updateCoordinate(query: string) {
    const match = parseBoardCoordinate(query, n);
    if (chooseCoordinate(match)) {
      // Select H1 immediately. The very next digit can still complete H10, H11, etc.
      coordinatePrefix.current = match?.ambiguous ? query : null;
    } else {
      setCoordinateQuery(query);
    }
  }

  function typeBoardInput(text: string) {
    const prefix = coordinatePrefix.current;
    coordinatePrefix.current = null;
    if (locating) {
      const typed = text.toUpperCase().replace(/[^A-Z0-9]/g, "");
      updateCoordinate((coordinateQuery + typed).slice(0, 3));
    } else if (prefix && /^\d$/.test(text)) {
      updateCoordinate(prefix + text);
    } else {
      enter(text);
    }
  }

  function deleteCoordinateDigit() {
    const query = coordinatePrefix.current ?? coordinateQuery;
    if (query === null) return false;
    coordinatePrefix.current = null;
    updateCoordinate(query.slice(0, -1));
    return true;
  }

  function closeCoordinateOverlay() {
    setCoordinateQuery(null);
    input.current?.blur();
  }

  function coordinateKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Escape") {
      closeCoordinateOverlay();
    } else if (event.key === "Backspace" || event.key === "Delete") {
      deleteCoordinateDigit();
    } else if (event.key === "Enter") {
      chooseCoordinate(target);
    } else if (event.key.startsWith("Arrow")) {
      if (target?.row === null && target.column !== null) {
        const column =
          target.column +
          Number(event.key === "ArrowRight") -
          Number(event.key === "ArrowLeft");
        if (column >= 0 && column < n)
          setCoordinateQuery(coordinate(column, n)[0]);
      } else if (target?.column === null && target.row !== null) {
        const row =
          target.row + Number(event.key === "ArrowDown") - Number(event.key === "ArrowUp");
        if (row >= 0 && row < n) setCoordinateQuery(String(row + 1));
      }
    } else return;
    event.preventDefault();
  }

  function focus() {
    setFocused(true);
    focusing.current = true;
    input.current?.focus({ preventScroll: true });
    focusing.current = false;
    input.current?.setSelectionRange(SENTINEL.length, SENTINEL.length);
  }
  function select(i: number, selectionBeforeTap = focused ? boardSelection : null) {
    resetHistory();
    setCoordinateQuery(null);
    const candidate = !locating && opponent.marks.get(i);
    if (opponent.active && candidate && i !== opponent.active.anchor && candidate.directions.length === 1) {
      opponent.choose(candidate.directions[0]);
    } else if (opponentDictionary && !board[i]) {
      if (locating || i !== opponent.active?.anchor) {
        opponent.begin(i, !locating && selectionBeforeTap !== null ? opponent.active?.mode : undefined);
        setPendingBlank(false);
      } else if (!opponent.active.letters.length && i === selectionBeforeTap) {
        cycleEntryDirection();
      }
      setSelected(i);
      setAtEnd(false);
    } else if (!locating && i === selectionBeforeTap) cycleEntryDirection();
    else {
      opponent.clear();
      if (selectionBeforeTap === null && directionForSquare)
        setDirection(directionForSquare(i));
      setSelected(i);
      setPendingBlank(false);
      setAtEnd(false);
    }
    onSelect?.();
    // Synchronous focus within the tap is needed to open the iPhone keyboard.
    focus();
  }
  function setEntryMode(mode: Direction | "auto") {
    if (opponent.active) opponent.begin(opponent.active.anchor, mode);
    if (mode !== "auto") setDirection(mode);
    setAtEnd(false);
  }
  function cycleEntryDirection() {
    const draft = opponent.active;
    if (draft && !draft.letters.length) {
      const { mode } = draft;
      setEntryMode(mode === "auto" ? "across" : mode === "across" ? "down" : "auto");
    } else if (draft?.mode === "auto") {
      opponent.choose((draft.choice ?? opponent.selected?.direction) === "across" ? "down" : "across");
    } else {
      setEntryMode(direction === "across" ? "down" : "across");
    }
  }
  function neighbor(i: number, dr: number, dc: number) {
    const r = Math.floor(i / n) + dr,
      c = (i % n) + dc;
    return r >= 0 && r < n && c >= 0 && c < n ? r * n + c : null;
  }
  function move(dr: number, dc: number) {
    resetHistory();
    if (selected === null) return;
    const next = neighbor(selected, dr, dc);
    if (next !== null) {
      setSelected(next);
      if (opponent.active) opponent.begin(next, opponent.active.mode);
      setPendingBlank(false);
      setAtEnd(false);
    }
  }
  function save(next: string[], kind: EditKind) {
    if (!readOnly && next.some((letter, i) => letter !== board[i])) {
      if (directOpponentBoard.current === board || (kind === "enter" && opponent.active))
        directOpponentBoard.current = next;
      onChange(next, kind, direction);
    }
  }
  function erase(backspace = false) {
    coordinatePrefix.current = null;
    if (selected === null) return;
    if (pendingBlank) {
      setPendingBlank(false);
      return;
    }
    if (opponent.active?.mode === "auto") {
      opponent.erase();
      return;
    }
    opponent.clear();
    let i = selected;
    if (backspace && !tile) {
      const from = skippedSteps.current.get(i);
      skippedSteps.current.delete(i);
      i =
        from ??
        neighbor(
          i,
          direction === "down" ? -1 : 0,
          direction === "across" ? -1 : 0,
        ) ?? i;
    }
    const next = [...board];
    if (!ownPlay?.base[i]) {
      next[i] = "";
      save(next, "erase");
    }
    setSelected(i);
    setAtEnd(false);
  }
  function enter(text: string, assignBlank = pendingBlank) {
    if (selected === null) return;
    if (opponent.active?.mode === "auto") {
      setPendingBlank(opponent.type(text, assignBlank));
      return;
    }
    let i = selected,
      blank = assignBlank,
      end = atEnd;
    const nextBoard = [...board];
    const dr = direction === "down" ? 1 : 0;
    const dc = direction === "across" ? 1 : 0;
    let advanced = false;
    for (const char of text.normalize("NFC")) {
      if (char === " ") {
        if (!end) blank = !blank;
        continue;
      }
      if (end) continue;
      const existing = ownPlay?.base[i];
      if (char !== ".") {
        const letter = tileInputLetter(char, template.rules);
        if (!letter || letter === "?") continue;
        if (existing && existing.toUpperCase() !== letter) continue;
        if (!existing) {
          const placed = blank ? letter.toLowerCase() : letter;
          if (!boardTile(placed, template.rules)) continue;
          nextBoard[i] = placed;
        }
      }
      advanced = true;
      blank = false;
      const adjacent = neighbor(i, dr, dc);
      let next = adjacent;
      if (skipPlayedTiles) {
        const played = ownPlay?.base ?? nextBoard;
        while (next !== null && played[next]) next = neighbor(next, dr, dc);
      }
      if (next === null) end = true;
      else {
        if (next !== adjacent) skippedSteps.current.set(next, i);
        i = next;
      }
    }
    if (advanced && opponent.active) opponent.clear();
    save(nextBoard, "enter");
    setSelected(i);
    setPendingBlank(blank);
    setAtEnd(end);
  }
  function toggleBlank() {
    coordinatePrefix.current = null;
    if (selected === null) return;
    if (tile) togglePlacedBlank(selected);
    else setPendingBlank((v) => !v);
    focus();
  }
  function togglePlacedBlank(index: number) {
    const letter = board[index];
    if (!letter || ownPlay?.base[index]) return;
    const shown = ownPlay?.board[index] ?? letter;
    const next = [...board];
    const letterAfter = shown === shown.toLowerCase() ? shown.toUpperCase() : shown.toLowerCase();
    if (!boardTile(letterAfter, template.rules)) return;
    next[index] = letterAfter;
    save(next, "blank");
  }

  function openDefinition(anchor: HTMLButtonElement, index: number) {
    const words = boardWordsThrough(definitionBoard, n, index);
    if (!words.length) return false;
    const title = `Words at ${coordinate(index, n)}`;
    if (defining && phoneLayout) {
      definitions.openSheet(anchor, words, title);
    } else {
      definitions.openBoard(anchor, words, title);
    }
    setDefining(false);
    return true;
  }

  function toggleDefine() {
    input.current?.blur();
    if (!defining) onDefineStart?.();
    setDefining(!defining);
  }

  const defineButton = <BoardDefineButton disabled={!canDefine} defining={defining} onClick={toggleDefine} />;
  const premiumsButton = premiumControl && (
    <button type="button" className="text-button board-premiums"
      aria-label="Show premiums" aria-pressed={showPremiums} title="Show premiums"
      data-move-preview-action onClick={() => setShowPremiums((shown) => !shown)}>
      <Grid2X2 size={15} aria-hidden="true" />
      <span className="board-control-label">Show premiums</span>
    </button>
  );

  return (
    <div
      ref={entry}
      aria-busy={moveFilter?.coveragePending || undefined}
      className={`board-entry${toggleMark ? " selecting-move-squares" : ""}${coverage ? " move-heatmap-board" : ""}`}
    >
      <Board
        template={template}
        board={ownPlay?.board ?? (defining ? definitionBoard : board)}
        archivedBoard={archivedBoard}
        trialTiles={trialTiles}
        draftTiles={ownPlay?.tiles}
        missingRackTiles={ownPlay?.missing}
        preview={preview}
        previewPlayer={previewPlayer}
        disabled={readOnly}
        selected={focused || onCursorChange || (showingOpponentEntry && opponent.active?.letters.length) ? boardSelection : null}
        markedSquares={moveFilter?.marks}
        selectingSquares={!!toggleMark}
        cellOverlay={coverage && ((index) => {
          const count = coverage[index];
          const density = minCoverage < peakCoverage ? (count - scaleStart) / (peakCoverage - scaleStart) : .5;
          return {
            style: count ? {
              "--move-heat-density": `${100 * density}%`,
            } as CSSProperties : {},
            label: `${count.toLocaleString()} ${count === 1 ? "possible move" : "possible moves"}`,
            dimmed: count === 0,
            lightInk: count > 0 && density < .5,
          };
        })}
        gridOverlay={coverage && <MoveHeatmapOutline coverage={coverage} board={board} size={n} />}
        onSelect={toggleMark ?? select}
        onTileHold={readOnly || toggleMark || locating || defining ? undefined : (index) => {
          resetHistory();
          togglePlacedBlank(index);
        }}
        entryDirection={showingOpponentEntry && opponent.active?.mode === "auto"
          ? opponent.active.letters.length ? undefined : opponent.active.choice ?? "both"
          : direction}
        entryTiles={showingOpponentEntry ? opponent.marks : undefined}
        pendingBlank={pendingBlank && !(showingOpponentEntry && opponent.active?.letters.length)}
        uncertain={uncertain}
        wordScores={readOnly || toggleMark || locating || defining || definedWordCells ? undefined : wordScores}
        definedWordCells={definedWordCells}
        defining={defining}
        showPremiums={showPremiums}
        onDefine={lookupLanguage ? openDefinition : undefined}
        keepInputFocus={!toggleMark}
        coordinateSelection={
          locating ? (target ?? { row: null, column: null }) : undefined
        }
        overlay={overlay}
        zoom={zoom}
      />
      <input
        ref={input}
        className="board-keyboard-input"
        aria-label={inputLabel}
        aria-describedby={helpId}
        aria-keyshortcuts={ref && !readOnly && !toggleMark ? "Alt+B" : undefined}
        disabled={readOnly || !!toggleMark || defining}
        value={SENTINEL}
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="off"
        enterKeyHint={ownPlay || opponentDictionary || directOpponentBoard.current === board ? "done" : onSolve ? "search" : undefined}
        spellCheck={false}
        onFocus={() => {
          setFocused(true);
          if (selected === null && !focusing.current) {
            setSelected(template.start);
            opponent.begin(template.start);
          }
          onSelect?.();
        }}
        onBlur={() => {
          resetHistory();
          shiftHeld.current = false;
          setCoordinateQuery(null);
          setFocused(false);
          setPendingBlank(false);
        }}
        onChange={(e) => {
          const text = e.currentTarget.value.replaceAll(SENTINEL, "");
          if (!e.currentTarget.value) {
            if (!deleteCoordinateDigit()) erase(true);
          } else typeBoardInput(text);
          e.currentTarget.value = SENTINEL;
          e.currentTarget.setSelectionRange(1, 1);
        }}
        onPaste={(e) => {
          e.preventDefault();
          typeBoardInput(e.clipboardData.getData("text"));
        }}
        onKeyUp={(e) => {
          if (e.key === "Shift") shiftHeld.current = false;
        }}
        onKeyDown={(e) => {
          if (readOnly) return;
          if (e.key === "Shift") shiftHeld.current = true;
          if (e.nativeEvent.isComposing || e.metaKey || e.ctrlKey || e.altKey)
            return;
          if (locating) {
            coordinateKey(e);
            return;
          }
          if (
            ![
              "ArrowRight",
              "ArrowDown",
              "ArrowLeft",
              "ArrowUp",
              "Backspace",
              "Delete",
              "Escape",
              "Enter",
            ].includes(e.key)
          )
            return;
          e.preventDefault();
          if (
            (e.key === "Backspace" || e.key === "Delete") &&
            deleteCoordinateDigit()
          )
            return;
          const hadCoordinatePrefix = coordinatePrefix.current !== null;
          coordinatePrefix.current = null;
          switch (e.key) {
            case "ArrowRight":
              if (opponent.active?.mode === "auto") opponent.choose("across");
              else if (direction === "down") {
                resetHistory();
                setEntryMode("across");
              } else move(0, 1);
              break;
            case "ArrowDown":
              if (opponent.active?.mode === "auto") opponent.choose("down");
              else if (direction === "across") {
                resetHistory();
                setEntryMode("down");
              } else move(1, 0);
              break;
            case "ArrowLeft":
              if (!opponent.active?.letters.length) move(0, -1);
              break;
            case "ArrowUp":
              if (!opponent.active?.letters.length) move(-1, 0);
              break;
            case "Backspace":
              erase(true);
              break;
            case "Delete":
              erase();
              break;
            case "Enter":
              if (e.repeat) break;
              // iOS auto-capitalization can set shiftKey on the Search key.
              if (e.shiftKey && shiftHeld.current) {
                resetHistory();
                cycleEntryDirection();
              } else if (!hadCoordinatePrefix) {
                if (ownPlay) ownPlay.confirm();
                else if (opponent.active?.letters.length) {
                  if (onSubmitOpponentEntry?.()) input.current?.blur();
                } else if (directOpponentBoard.current === board) {
                  if (onSubmitOpponentEntry?.(true)) {
                    directOpponentBoard.current = undefined;
                    input.current?.blur();
                  }
                } else if (onSolve) {
                  e.currentTarget.blur();
                  onSolve();
                }
              }
              break;
            case "Escape":
              if (ownPlay) {
                ownPlay.cancel();
                break;
              }
              if (opponent.active?.mode === "auto") {
                if (e.repeat) break;
                if (opponent.active.letters.length) {
                  setEntryMode("auto");
                  setPendingBlank(false);
                  break;
                }
              }
              setSelected(null);
              opponent.clear();
              setPendingBlank(false);
              setAtEnd(false);
              input.current?.blur();
          }
        }}
      />
      {showBoardLetterButtons && variant && !readOnly && !toggleMark && !locating && !defining && selected !== null &&
        (pendingBlank || alphabet.natural !== LATIN_LETTERS) && (
          <div className="tile-letter-picker" role="group" aria-label={pendingBlank ? "Assign blank letter" : "Board letters"}>
            {[...(pendingBlank ? alphabet.letters : alphabet.natural)].filter(
              (letter) => pendingBlank || !LATIN_LETTERS.includes(letter),
            ).map((letter) => (
              <button key={letter} type="button" className="button secondary"
                aria-label={pendingBlank ? `Assign blank ${letter}` : `Place ${letter}`}
                onPointerDown={(event) => event.preventDefault()}
                onClick={() => {
                  enter(letter);
                  focus();
                }}>
                {letter}
              </button>
            ))}
          </div>
        )}
      {renderMoveReviewStrip ? renderMoveReviewStrip({ defineButton, defineHint, premiumsButton }) : <div
        className={`direct-entry-tools${historyControls ? " with-board-history" : ""}`}
        data-opponent-entry={showingOpponentEntry || undefined}
      >
        {statusAction}
        <div className="direct-entry-status" role="status" data-missing-rack={!!missing || undefined}>
          {status}
        </div>
        <div className={`direct-entry-actions${historyControls ? " board-strip-actions" : ""}`}>
          {showTileEditButtons && (
            <>
              <button
                className={`text-button ${pendingBlank || isBlank ? "active" : ""}`}
                disabled={readOnly || locating || selected === null}
                aria-label={`Blank tile: ${pendingBlank || isBlank ? "on" : "off"}`}
                aria-pressed={pendingBlank || isBlank}
                onPointerDown={(e) => e.preventDefault()}
                onClick={toggleBlank}
              >
                {historyControls
                  ? "Blank"
                  : `Blank tile: ${pendingBlank || isBlank ? "on" : "off"}`}
              </button>
              <button
                className="icon-button"
                aria-label="Erase selected tile"
                title="Erase selected tile"
                disabled={readOnly || locating || selected === null || (!tile && !pendingBlank)}
                onPointerDown={(e) => e.preventDefault()}
                onClick={() => {
                  erase();
                  focus();
                }}
              >
                <Trash2 size={15} />
              </button>
            </>
          )}
          {turnActions}
          {premiumsButton}
          {(definitionLanguage || historyControls) && defineButton}
          {historyControls}
        </div>
        {turnHint && <div className="board-turn-hint">{turnHint}</div>}
        {!historyControls && help}
      </div>}
      {historyControls && help}
      {definitions.popup}
    </div>
  );
}

function BoardDefineButton({ disabled, defining, onClick }: {
  disabled: boolean;
  defining: boolean;
  onClick: () => void;
}) {
  const label = defining ? "Cancel" : "Define";
  return (
    <button type="button" className="text-button board-define" aria-label={label} title={label}
      disabled={disabled} onClick={onClick}>
      {defining
        ? <X className="board-define-cancel-icon" size={15} aria-hidden="true" />
        : <BookOpenText size={15} aria-hidden="true" />}
      <span className="board-control-label">{label}</span>
    </button>
  );
}

export function BoardEntryHelp({
  id,
  hidden,
}: {
  id?: string;
  hidden?: boolean;
}) {
  return (
    <p id={id} className="direct-entry-help" hidden={hidden}>
      Tap again to turn · Hold a tile to toggle blank · Space then letter = blank · . skips a square
    </p>
  );
}
