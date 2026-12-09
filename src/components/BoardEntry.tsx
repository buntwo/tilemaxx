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
import { BookOpenText, Grid2X2, Play, Trash2, X } from "lucide-react";
import Board from "./Board";
import MoveHeatmapOutline from "./MoveHeatmapOutline";
import type { BoardZoom } from "./useBoardZoom";
import BoardHistoryControls from "./BoardHistoryControls";
import MoveWord from "./MoveWord";
import OwnPlayRackConfirmation from "./OwnPlayRackConfirmation";
import { parseBoardCoordinate } from "./BoardCoordinates";
import { useDefinitionTooltip } from "./DefinitionTooltip";
import { BoardEditHistory } from "../../shared/board-entry";
import { boardWordsAt, boardWordsThrough, recordOpponentPlay } from "../../shared/game-scoring";
import { definitionLanguageForRules, type DefinitionLanguage } from "../../shared/definitions";
import { moveLocation } from "../../shared/notation";
import { missingRackLabel, prepareOwnPlay, type OwnPlayRackCorrection } from "../../shared/own-play";
import type { MoveCoverage } from "../../shared/move-results";
import { useAutoEntry, type AutoEntryTile } from "../useAutoEntry";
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
  coverage?: MoveCoverage;
  coveragePeak: number;
  coveragePending?: boolean;
  showOutline: boolean;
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
  commitBoardEntry: (waitForWordList?: boolean) => Game | false | undefined;
};

type BoardInputHandle = Pick<BoardEntryHandle, "toggleCoordinateOverlay"> & {
  focusStartSquare: () => void;
  finishEntry: () => void;
  focusEntry: () => void;
};

type Draft = { board: BoardState; direction: Direction };
export type DraftHistory = { current: Draft; past: Draft[]; future: Draft[] };
type OwnPlayInput = {
  base: BoardState;
  board: BoardState;
  tiles: ReadonlySet<number>;
  missing: ReadonlyMap<number, string>;
  cancel: () => void;
  status?: ReactNode;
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
  onStartOwnPlay,
  focusOwnPlayStart,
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
  onStartOwnPlay?: () => void;
  focusOwnPlayStart?: boolean;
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
  const rackLeaveInput = useRef<HTMLInputElement>(null);
  const wasEnteringOwnPlay = useRef(false);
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
  const entryBoard = ownPlay ? draftHistory.current.board : board;
  const autoDictionary = displayBoard || readOnly ? undefined : game.dictionaryId;
  const autoEntry = useAutoEntry(entryBoard, game.template, autoDictionary, skipPlayedTiles, !ownPlay);
  const [queuedEntry, setQueuedEntry] = useState<{
    draft: NonNullable<typeof autoEntry.active>;
    action: "search" | "submit";
  }>();
  const typingAuto = !!autoEntry.active?.letters.length;
  const manualDraft = ownPlay
    ? prepareOwnPlay(game, draftHistory.current.board, draftHistory.current.direction)
    : undefined;
  const autoDrafts = ownPlay && typingAuto
    ? autoEntry.paths.map(({ board, direction }) => ({
        direction,
        ...prepareOwnPlay(game, board, direction),
      }))
    : [];
  const draft = ownPlay && typingAuto
    ? autoDrafts.find(({ direction }) => direction === autoEntry.target?.direction)
    : manualDraft;
  const entryTiles = new Map(autoEntry.marks);
  const previewDirection = autoEntry.previewDirection ?? "across";
  for (const { direction, tiles, missing } of autoDrafts) {
    for (const { index, letter } of tiles) {
      const mark = entryTiles.get(index);
      // Shared squares follow the displayed path. Each branch checks its own rack.
      if (!mark || (direction !== previewDirection && mark.directions.includes(previewDirection))) continue;
      entryTiles.set(index, { ...mark, letter, missingRackTile: missing.get(index) });
    }
  }
  const placement = draft?.placement;
  const missing = !!draft?.missing.size;
  const checkingRack = missing && confirmingRack && !!placement;
  const enteringOwnPlay = !!ownPlay;

  useLayoutEffect(() => {
    if (storedDraft && enteringOwnPlay) storedDraft.current = draftHistory;
  }, [draftHistory, enteringOwnPlay, storedDraft]);
  useEffect(() => setConfirmingRack(false), [autoEntry.active, draftHistory.current, game.rack]);

  useLayoutEffect(() => {
    if (focusOwnPlayStart) input.current?.focusStartSquare();
  }, [focusOwnPlayStart]);
  useLayoutEffect(() => {
    if (wasEnteringOwnPlay.current && !enteringOwnPlay) {
      autoEntry.clear();
      input.current?.finishEntry();
    }
    wasEnteringOwnPlay.current = enteringOwnPlay;
  }, [enteringOwnPlay, autoEntry.clear]);
  useImperativeHandle(ref, () => ({
    toggleCoordinateOverlay: () => input.current?.toggleCoordinateOverlay() ?? false,
    changeDraftHistory,
    commitBoardEntry,
  }));

  function takeAutoEntry(action?: "search" | "submit") {
    const active = autoEntry.active;
    if (action && autoEntry.checking && active?.letters.length && !active.choice) {
      setQueuedEntry({ draft: active, action });
      return false;
    }
    const placement = autoEntry.commit();
    if (placement === false && !autoEntry.checking) input.current?.focusEntry();
    return placement;
  }

  function commitBoardEntry(waitForWordList = false, action: "search" | "submit" = "search") {
    if (ownPlay) return;
    const placement = takeAutoEntry(waitForWordList ? action : undefined);
    if (!placement) return placement;
    input.current?.finishEntry();
    history.current.reset();
    return history.current.apply(game, placement.board, "enter", placement.overwrites);
  }

  function submitEntry(direct = false) {
    if (typingAuto && !autoEntry.target) autoEntry.requestDirectionChoice();
    if (ownPlay) {
      if (typingAuto && !autoEntry.target) takeAutoEntry("submit");
      else if (placement) {
        if (checkingRack) rackLeaveInput.current?.focus({ preventScroll: true });
        else if (missing) setConfirmingRack(true);
        else ownPlay.onPlay(placement);
      }
      return false;
    }
    const target = autoEntry.target;
    const recordingOpponent = opponentTurn || direct ||
      (!game.archived && target?.overwrites.length && target.tiles.length);
    if (onSolve) return onSolve();
    const next = commitBoardEntry(true, "submit");
    if (next === false || (!next && !direct)) return false;
    const recorded = recordingOpponent ? recordOpponentPlay(next ?? game) : next ?? game;
    if (recorded === game) return false;
    onChange(recorded);
    return true;
  }

  useEffect(() => {
    if (!queuedEntry) return;
    if (queuedEntry.draft !== autoEntry.active) setQueuedEntry(undefined);
    else if (!autoEntry.checking) {
      setQueuedEntry(undefined);
      if (queuedEntry.action === "search" && onSolve) onSolve();
      else submitEntry();
    }
  }, [autoEntry.active, autoEntry.checking, onSolve, queuedEntry, submitEntry]);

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

  function closeRackConfirmation() {
    setConfirmingRack(false);
    input.current?.focusEntry();
  }

  return (
    <>
      <BoardInput
        ref={displayBoard ? undefined : input}
        board={entryBoard}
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
        autoEntry={autoDictionary ? autoEntry : undefined}
        entryTiles={entryTiles}
        opponentTurn={opponentTurn && !ownPlay}
        onSubmitEntry={submitEntry}
        moveFilter={moveFilter}
        historyControls={ownPlay ? (
          <BoardHistoryControls
            canUndo={draftHistory.past.length > 0}
            canRedo={draftHistory.future.length > 0}
            onUndo={() => changeDraftHistory("undo")}
            onRedo={() => changeDraftHistory("redo")}
          />
        ) : historyControls}
        turnActions={ownPlay ? (
          <div className="own-play-buttons" role="group" aria-label="Enter your play">
            <button type="button" className="text-button" onClick={ownPlay.onCancel}
              aria-label="Cancel play" title="Cancel play">
              <X size={14} aria-hidden="true" />
            </button>
            <button type="button" className="button primary"
              aria-label="Play" title="Play" disabled={!placement} onClick={() => submitEntry()}>
              <Play size={14} aria-hidden="true" />
            </button>
          </div>
        ) : turnActions}
        turnHint={turnHint}
        statusAction={ownPlay ? undefined : statusAction}
        overlay={overlay}
        zoom={zoom}
        onBreak={() => history.current.reset()}
        onStartOwnPlay={onStartOwnPlay && (() => {
          setDraftHistory({ current: { board, direction: "across" }, past: [], future: [] });
          onStartOwnPlay();
        })}
        ownPlay={manualDraft && ownPlay ? {
          base: game.board,
          board: manualDraft.board,
          tiles: new Set(manualDraft.tiles.map(({ index }) => index)),
          missing: (typingAuto ? draft?.missing : manualDraft.missing) ?? manualDraft.missing,
          cancel: ownPlay.onCancel,
          status: placement && !missing
            ? <><strong><MoveWord move={placement} rules={game.template} /></strong> · {placement.score} pts</>
            : manualDraft.tiles.length && !placement && !typingAuto ? "Place one connected word" : undefined,
        } : undefined}
        onChange={(board, kind, direction) => {
          if (displayBoard) return;
          const startsPlay = kind === "enter" && onStartOwnPlay &&
            game.board.every((tile, index) => !tile || tile === board[index]);
          if (ownPlay || startsPlay) {
            if (!ownPlay) onStartOwnPlay?.();
            setDraftHistory(({ current, past }) => ({
              current: { board, direction },
              past: ownPlay ? [...past, current].slice(-100) : [{ board: game.board, direction }],
              future: [],
            }));
          } else {
            const next = history.current.apply(game, board, kind);
            if (next !== game) onChange(next);
          }
        }}
      />
      {ownPlay && checkingRack && (
        <OwnPlayRackConfirmation
          inputRef={rackLeaveInput}
          game={game}
          placement={placement}
          onBack={closeRackConfirmation}
          onFixRack={() => {
            setConfirmingRack(false);
            ownPlay.onFixRack();
          }}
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
  autoEntry,
  entryTiles,
  opponentTurn,
  onStartOwnPlay,
  onSubmitEntry,
  onBreak,
  onCursorChange,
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
  autoEntry?: ReturnType<typeof useAutoEntry>;
  entryTiles?: ReadonlyMap<number, AutoEntryTile>;
  opponentTurn?: boolean;
  onStartOwnPlay?: () => void;
  onSubmitEntry?: (direct?: boolean) => boolean;
  onBreak?: () => void;
  onCursorChange?: (index: number | null) => void;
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
  const enteringOpponentPlay = !ownPlay && (opponentTurn || directOpponentBoard.current === board);
  const autoDraft = autoEntry?.active;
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
  const peakCoverage = moveFilter?.coveragePeak ?? 0;
  const locating = coordinateQuery !== null && !readOnly && !toggleMark;
  const boardSelection =
    !readOnly && !preview && !toggleMark && !locating && !defining ? selected : null;
  const showingAutoEntry = !!autoDraft && boardSelection !== null;
  const visibleSelection = focused || onCursorChange || (showingAutoEntry && autoDraft.letters.length)
    ? boardSelection
    : null;
  const autoBlankPreviews = pendingBlank && showingAutoEntry && autoDraft.mode === "auto"
    ? autoEntry?.blankPreviews()
    : undefined;
  const entryChevrons = visibleSelection === null ? undefined : autoDraft?.mode === "auto"
    ? autoEntry?.chevrons(autoBlankPreviews)
    : new Map([[visibleSelection, direction]]);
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
  const canStartAuto = !!autoEntry && selected !== null;
  const directionHint = direction === "across" ? "Down" : canStartAuto ? "Auto" : "Across";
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
        : autoDraft && !toggleMark && !preview
          ? autoStatus()
        : missing
          ? <>{cursor && `${cursor} · `}<span className="board-rack-warning">Missing {missing}</span></>
          : ownPlay?.status ?? (cursor
            ? `${cursor} · ${instruction}`
            : "Tap a square and type"));
  const help = <BoardEntryHelp id={helpId} hidden={hideHelp} />;

  useImperativeHandle(ref, () => ({
    finishEntry() {
      setSelected(null);
      setPendingBlank(false);
      setAtEnd(false);
    },
    focusEntry: focus,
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

  function autoStatus() {
    const draft = autoDraft!;
    const start = coordinate(draft.anchor, n);
    const choice = draft.mode === "auto" ? draft.choice ?? autoEntry?.selected?.direction : draft.mode;
    const label = choice === "across" ? "Across" : choice === "down" ? "Down" : "";
    const mode = draft.mode === "auto" && label ? `Auto · ${label}` : label || "Auto";
    if (pendingBlank) return `${start} · Type a blank’s letter`;
    if (autoEntry?.error)
      return <>{start} · {mode} · <span className="auto-entry-error">{autoEntry.error}</span></>;
    if (!draft.letters.length) return `${start} · ${mode} · Type new tiles`;
    if (autoEntry?.checking) return `${start} · Checking word list…`;
    if (autoEntry?.unavailable)
      return `${start} · Word list unavailable · ${draft.choice ? label : "Choose direction"}`;
    if (missing) return <>{start} · {mode} · <span className="board-rack-warning">Missing {missing}</span></>;
    if (ownPlay?.status) return <>{start} · {mode} · {ownPlay.status}</>;
    if (autoEntry?.single && !label) return `${start} · Single tile`;
    if (label) return `${start} · ${mode}`;
    if (autoEntry?.needsDirection) return phoneLayout
      ? "Choose a direction · Tap an outlined tile"
      : "Choose a direction · Tap a tile or press → / ↓";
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
    const candidate = !locating && autoEntry?.marks.get(i);
    if (autoDraft && candidate && i !== autoDraft.anchor && candidate.directions.length === 1) {
      autoEntry?.choose(candidate.directions[0]);
    } else if (autoDraft?.anchor === i && candidate && autoEntry?.anchorChoice) {
      autoEntry.choose(autoEntry.anchorChoice);
    } else if (autoEntry) {
      if (locating || i !== autoDraft?.anchor) {
        autoEntry.begin(i, !locating && selectionBeforeTap !== null ? autoDraft?.mode : undefined);
        setPendingBlank(false);
      } else if (!autoDraft.letters.length && i === selectionBeforeTap) {
        cycleEntryDirection();
      } else if (!autoDraft.letters.length && selectionBeforeTap === null && autoDraft.mode !== "auto") {
        autoEntry.begin(i);
      }
      setSelected(i);
      setAtEnd(false);
    } else if (!locating && i === selectionBeforeTap) cycleEntryDirection();
    else {
      setSelected(i);
      setPendingBlank(false);
      setAtEnd(false);
    }
    onSelect?.();
    // Synchronous focus within the tap is needed to open the iPhone keyboard.
    focus();
  }
  function setEntryMode(mode: Direction | "auto") {
    if (autoDraft) autoEntry?.begin(autoDraft.anchor, mode);
    else if (mode === "auto" && selected !== null) autoEntry?.begin(selected);
    if (mode !== "auto") setDirection(mode);
    setAtEnd(false);
  }
  function cycleEntryDirection() {
    const draft = autoDraft;
    if (draft && !draft.letters.length) {
      const { mode } = draft;
      setEntryMode(mode === "auto" ? "across" : mode === "across" ? "down" : "auto");
    } else if (draft?.mode === "auto") {
      autoEntry?.choose((draft.choice ?? autoEntry.selected?.direction) === "across" ? "down" : "across");
    } else {
      setEntryMode(direction === "across" ? "down" : canStartAuto ? "auto" : "across");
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
      if (autoDraft) autoEntry?.begin(next, autoDraft.mode);
      setPendingBlank(false);
      setAtEnd(false);
    }
  }
  function save(next: string[], kind: EditKind) {
    if (!readOnly && next.some((letter, i) => letter !== board[i])) {
      if (directOpponentBoard.current === board || (opponentTurn && kind === "enter" && autoDraft))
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
    if (autoDraft?.mode === "auto") {
      if (autoDraft.letters.length) {
        autoEntry?.erase();
        return;
      }
      if (!tile) return;
    } else autoEntry?.clear();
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
    if (autoEntry && autoDraft?.mode === "auto") {
      const { letters, pendingBlank } = autoEntry.type(text, assignBlank);
      const anchor = board[autoDraft.anchor];
      const first = letters[0];
      // An intentional edit to the starting tile stays a board correction.
      const correctsAnchor = !skipPlayedTiles && anchor && first && first !== "." &&
        (first.toUpperCase() !== anchor.toUpperCase() || (first !== anchor && first === first.toLowerCase()));
      if (onStartOwnPlay && !correctsAnchor && letters.some((letter) => letter !== "."))
        onStartOwnPlay();
      setPendingBlank(pendingBlank);
      return;
    }
    let i = selected,
      blank = assignBlank,
      end = atEnd;
    const nextBoard = [...board];
    const dr = direction === "down" ? 1 : 0;
    const dc = direction === "across" ? 1 : 0;
    let advanced = false;
    const base = ownPlay?.base;
    for (const char of text.normalize("NFC")) {
      if (char === " ") {
        if (!end) blank = !blank;
        continue;
      }
      if (end) continue;
      const existing = base?.[i];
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
        const played = base ?? nextBoard;
        while (next !== null && played[next]) next = neighbor(next, dr, dc);
      }
      if (next === null) end = true;
      else {
        if (next !== adjacent) skippedSteps.current.set(next, i);
        i = next;
      }
    }
    if (advanced && autoDraft) autoEntry?.clear();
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
      data-opponent-entry={enteringOpponentPlay || undefined}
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
        selected={visibleSelection}
        markedSquares={moveFilter?.marks}
        selectingSquares={!!toggleMark}
        cellOverlay={coverage && ((index) => {
          const count = coverage.counts[index];
          const density = peakCoverage > 0 ? count / peakCoverage : 0;
          return {
            style: count ? {
              "--move-heat-density": `${100 * density}%`,
            } as CSSProperties : {},
            label: `${count.toLocaleString()} ${count === 1 ? "possible move" : "possible moves"}`,
            dimmed: count === 0,
            lightInk: count > 0 && density < .5,
            bingoEnd: !!coverage.bingoEnds[index],
          };
        })}
        gridOverlay={coverage && moveFilter?.showOutline && <MoveHeatmapOutline coverage={coverage.counts} size={n} />}
        onSelect={toggleMark ?? select}
        onTileHold={readOnly || toggleMark || locating || defining ? undefined : (index) => {
          resetHistory();
          togglePlacedBlank(index);
        }}
        entryChevrons={entryChevrons}
        entryTiles={showingAutoEntry ? entryTiles : undefined}
        entryOutlines={showingAutoEntry ? autoEntry?.directionOutlines : undefined}
        entryAnchorChoice={showingAutoEntry ? autoEntry?.anchorChoice : undefined}
        showAutoEntryStar={autoDraft?.mode === "auto" && !autoDraft.letters.length}
        blankPreviews={autoBlankPreviews ?? (pendingBlank && boardSelection !== null
          ? new Map([[boardSelection, [direction]]])
          : undefined)}
        uncertain={uncertain}
        wordScores={readOnly || toggleMark || locating || defining || definedWordCells ? undefined : wordScores}
        definedWordCells={definedWordCells}
        defining={defining}
        showPremiums={showPremiums && !coverage}
        showHeatmapMiniTiles={!!coverage}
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
        enterKeyHint={ownPlay || enteringOpponentPlay || autoDraft?.mode === "auto" ? "done" : onSolve ? "search" : undefined}
        spellCheck={false}
        onFocus={() => {
          setFocused(true);
          if (selected === null && !focusing.current) {
            setSelected(template.start);
            autoEntry?.begin(template.start);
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
              if (autoDraft?.mode === "auto" && autoDraft.letters.length) autoEntry?.choose("across");
              else move(0, 1);
              break;
            case "ArrowDown":
              if (autoDraft?.mode === "auto" && autoDraft.letters.length) autoEntry?.choose("down");
              else move(1, 0);
              break;
            case "ArrowLeft":
              if (!autoDraft?.letters.length) move(0, -1);
              break;
            case "ArrowUp":
              if (!autoDraft?.letters.length) move(-1, 0);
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
                if (ownPlay) onSubmitEntry?.();
                else if (autoDraft?.letters.length) {
                  if (onSubmitEntry?.()) input.current?.blur();
                } else if (directOpponentBoard.current === board) {
                  if (onSubmitEntry?.(true)) {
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
              if (e.repeat) break;
              if (autoDraft?.mode === "auto" && autoDraft.letters.length) {
                setEntryMode("auto");
                setPendingBlank(false);
                break;
              } else if (ownPlay) {
                ownPlay.cancel();
                break;
              }
              setSelected(null);
              autoEntry?.clear();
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
        data-auto-entry={showingAutoEntry || undefined}
        data-own-play={!!ownPlay || undefined}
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
      Tap again or Shift + Enter to switch entry mode · Hold a tile to toggle blank · Space then letter = blank · . skips a square
    </p>
  );
}
