import { SIMULATED_STYLE_LABELS, isSimulatedStyle, simulatedStylesFor, type SimulatedStyle } from "../../shared/simulated-styles";
import { useBingoHunter } from "../useBingoHunter";
import type { HunterProgress } from "../parallel-bingo-hunter";
import type { RunBingoHunter } from "../useSolver";
import type { MoveStyle } from "../../shared/move-results";
import type { MoveListNavigation, MoveListView } from "../useMoveListNavigation";
import { moveLocation } from "../../shared/notation";
import {
  useContext,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useEffect,
  useEffectEvent,
  type CSSProperties,
  type ReactElement,
  type ReactNode,
  type Ref,
} from "react";
import {
  ChevronDown,
  ChevronUp,
  Search,
  Shuffle,
  Sparkles,
  Swords,
  X,
  LoaderCircle,
  Trophy,
  ChartNoAxesCombined,
  Check,
  Flame,
  Focus,
  List,
  ListChecks,
  SlidersHorizontal,
  UserRound,
} from "lucide-react";
import {
  bingoPoints,
  isBingo,
  type BingoRules,
  type Game,
  type Move,
  type Player,
} from "../../shared/model";
import {
  REPLY_REFINED_SAMPLES,
  REPLY_SAMPLES,
} from "../../shared/reply-analysis";
import { ANALYSIS_LIMIT } from "../../shared/move-analysis";
import { PLAYER_PROFILES, PLAYER_PROFILE_LABELS, profileWordHash, usesLearnerPolicy } from "../../shared/player-profiles";
import { compileMoveWordFilter } from "../../shared/move-word-filter";
import { endgameAfterRefill } from "../../shared/endgame-refill";
import { reverseEndgamePerspective } from "../../shared/endgame";
import { rackLetters } from "../../shared/rack-entry";
import { scoreTotalsAtPosition } from "../../shared/game-scoring";
import { type BoardOddsResult, type RackOdds } from "../../shared/bingo-odds";
import { finalMarginLabel, scoreTone, signedPoints } from "../score-tone";
import { endgameLength } from "../endgame-line-format";
import { canHoverWithMouse, shouldPlayMove } from "../move-preview";
import { definitionLanguageForRules } from "../../shared/definitions";
import { useMoveDefinitions } from "./useMoveDefinitions";
import { DefinitionWord, useMoveDefinitionContext } from "./MoveDefinitions";
import MoveAnalysis from "./MoveAnalysis";
import SelectedEndgameLines from "./SelectedEndgameLines";
import HighCeilingSetups from "./HighCeilingSetups";
import PremiumLookaheadDetails from "./PremiumLookaheadDetails";
import EmptyMoveTiles from "./EmptyMoveTiles";
import MoveWord, { BingoBadge, MoveLetters } from "./MoveWord";
import BingoOddsControls from "./BingoOddsControls";
import CalculationIndicator from "./CalculationIndicator";
import OptimalReplyDetails from "./OptimalReplyDetails";
import OpponentEndgameResults, {
  OpponentEndgamePending,
} from "./OpponentEndgameResults";
import { ComputeWorkerLimit } from "./ComputeWorkerLimit";
import { computeWorkerLimit } from "../compute-workers";
import { useExactEndgame, type SavedExactEndgame, type SolvedMoveOptions } from "../useOpponentEndgame";
import { useGameCalculating } from "./GameCalculations";
import { formatUtility, useMoveScoreTooltip } from "./MoveScoreTooltip";
import PremiumDefense, {
  createPremiumReplyChance,
  PremiumRiskButton,
} from "./PremiumDefense";
import type { DefenseResults, MoveDefense } from "../../shared/premium-defense";
import type { useReplyAnalysis } from "../useReplyAnalysis";
import type { BoardOddsProgress } from "../useSolver";
import {
  moveViewTiming,
  timingNow,
  type InitialAnalysisTiming,
  type MoveTiming,
  type MoveTimingStage,
} from "../move-timing";
import MoveTimingButton from "./MoveTimingButton";
import type { ShortlistEntry } from "../../shared/move-shortlist";
import { explainStylePlay, styleCandidate, stylePlacement, type StyleExplanation } from "../../shared/style-explanation";
import {
  coversRequiredSquares,
  defaultSortDescending,
  moveComparator,
  profileQueryKey,
  replyAdjustedPoints,
  MOVE_CACHE_LIMIT,
  type CalculationSpan,
  type MoveResults,
  type MoveSort,
  type RequiredSquares,
  type ShortlistOptions,
  styleScorelessTurns,
} from "../../shared/move-results";
import {
  moveRowHeight,
  useMoveResults,
  type FetchMovePage,
} from "../useMoveResults";
import ReplyHeatmapDialog, {
  ReplyCell,
  ReplyHistogramStatus,
  ReplyLimitNotice,
  ReplyPreview,
  ReplySettings,
} from "./ReplyAnalysis";

const INITIAL_MOVE_LIMIT = 100;

type MoveListOrder = { sort: MoveSort; reversed: boolean };
type EndgameAction = "own" | "opponent" | "recorded";

const hunterStageLabels: Record<HunterProgress["phase"], string> = {
  exact: "Checking exact tile deals",
  screen: "Screening bingo setups",
  "screen-replies": "Screening opponent replies",
  sample: "Simulating replies",
  "follow-up": "Checking follow-up plays",
  checkpoint: "Comparing bingo finalists",
  refine: "Refining bingo estimates",
  "ceiling-discovery": "Finding high-scoring bingo setups",
  "ceiling-replies": "Checking replies to high-scoring setups",
  "master-screen": "Comparing plays and replies",
  "master-refine": "Refining Master estimates",
  "master-endgame": "Solving known-rack endings",
  "solo-bingo": "Checking next-turn bingos",
  "solo-points": "Checking the next turn",
  "solo-follow-up": "Checking the second future turn",
  "premium-screen": "Comparing scores and premium setups",
  "premium-refine": "Checking more tile draws",
};

function formatOdds(chance: number, exact: boolean) {
  const value =
    chance > 0 && chance < 0.005
      ? "<1%"
      : chance < 1 && chance > 0.995
        ? ">99%"
        : `${Math.round(chance * 100)}%`;
  return exact ? value : `≈${value}`;
}

function ResultSortMenu({
  label,
  accessibleLabel,
  sortDirection,
  children,
}: {
  label: string;
  accessibleLabel: string;
  sortDirection?: "ascending" | "descending";
  children: ReactNode;
}) {
  const root = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    function dismissOutside(event: PointerEvent) {
      const menu = root.current;
      if (menu?.open && event.target instanceof Node && !menu.contains(event.target))
        menu.open = false;
    }
    document.addEventListener("pointerdown", dismissOutside, true);
    return () => document.removeEventListener("pointerdown", dismissOutside, true);
  }, []);

  function closeAndFocus() {
    if (!root.current) return;
    root.current.open = false;
    root.current.querySelector("summary")?.focus({ preventScroll: true });
  }

  return (
    <details
      className="result-sort-menu"
      ref={root}
      onBlur={(event) => {
        // A pointer click can blur the summary without focusing its option.
        // Outside pointer presses are handled separately.
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget))
          event.currentTarget.open = false;
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !event.currentTarget.open) return;
        event.preventDefault();
        closeAndFocus();
      }}
    >
      <summary
        className="result-column-sort"
        aria-label={accessibleLabel}
        aria-description={sortDirection && `Sorted ${sortDirection}`}
        data-sort-direction={sortDirection}
      >
        {label}
        {sortDirection === "ascending" ? (
          <ChevronUp size={9} aria-hidden="true" />
        ) : (
          <ChevronDown size={9} aria-hidden="true" />
        )}
      </summary>
      <div
        className="result-sort-options"
        onClick={(event) => {
          if (event.target instanceof Element && event.target.closest("button"))
            closeAndFocus();
        }}
      >
        {children}
      </div>
    </details>
  );
}

export type ResultMoveOptions = SolvedMoveOptions & { sourceStyle?: MoveStyle };

export default function Results({
  results: resultSet,
  findMovesRequest,
  exchangeAction,
  onPlayingStyleChange,
  styleSample,
  onResampleStyle,
  navigation,
  compact = false,
  opponentTurn = false,
  replayOpponent,
  recordedOpening,
  fetchPage,
  fetchShortlist,
  runBingoHunter,
  canAutoRunStyle,
  busy,
  calculating = false,
  initialCalculating = calculating,
  timing,
  onTimingComplete,
  error,
  size,
  bingoRules,
  preview,
  requiredSquares,
  squareFilter,
  optionsButtonRef,
  onPreview,
  phoneLayout = false,
  onPlay,
  onSolve,
  onCancelSearch,
  onCloseResults,
  hasRack,
  analysisGame,
  analysisKey,
  restoredEndgame,
  clearRestoredEndgame,
  replyAnalysis,
  replyEnabled = !!analysisGame,
  rackOdds: calculatedRackOdds,
  rackOddsPending,
  defense,
  defenseProgress,
  boardOdds: checkedBoardOdds,
  boardOddsProgress,
  boardOddsError,
  onBoardOdds,
  onCancelBoardOdds,
}: {
  results: MoveResults | null;
  findMovesRequest?: number;
  exchangeAction?: ReactElement | false;
  onPlayingStyleChange?: (style: MoveStyle | undefined) => void;
  styleSample?: number;
  onResampleStyle?: () => void;
  navigation: MoveListNavigation;
  compact?: boolean;
  opponentTurn?: boolean;
  replayOpponent?: { rackComplete: boolean };
  recordedOpening?: { move: Move | null };
  fetchPage: FetchMovePage;
  runBingoHunter?: RunBingoHunter;
  canAutoRunStyle?: (style: SimulatedStyle, searchId: number) => boolean;
  fetchShortlist: (
    searchId: number,
    options: ShortlistOptions,
  ) => Promise<ShortlistEntry[] | undefined>;
  busy: string;
  calculating?: boolean;
  initialCalculating?: boolean;
  timing?: MoveTiming;
  onTimingComplete?: (
    stoppedAt: number,
    analysis: InitialAnalysisTiming,
  ) => void;
  error: string;
  size: number;
  bingoRules: BingoRules;
  preview: Move | null;
  requiredSquares?: RequiredSquares;
  squareFilter?: {
    active: boolean;
    disabled: boolean;
    onToggle: () => void;
    heatmap?: { active: boolean; onToggle: () => void; buttonRef?: Ref<HTMLButtonElement> };
  };
  optionsButtonRef?: Ref<HTMLElement>;
  onPreview: (
    move: Move | null,
    analysis?: boolean,
    player?: Player,
    explanation?: StyleExplanation,
    options?: ResultMoveOptions,
  ) => void;
  phoneLayout?: boolean;
  onPlay?: (m: Move, options?: ResultMoveOptions & { styleExplanation?: StyleExplanation }) => void;
  onSolve: (reload?: boolean) => void;
  onCancelSearch: () => void;
  onCloseResults: () => void;
  hasRack: boolean;
  analysisGame?: Game;
  analysisKey?: string;
  restoredEndgame?: SavedExactEndgame;
  clearRestoredEndgame?: (value: undefined) => void;
  replyAnalysis: ReturnType<typeof useReplyAnalysis>;
  replyEnabled?: boolean;
  rackOdds?: RackOdds;
  rackOddsPending?: boolean;
  defense?: DefenseResults;
  defenseProgress?: string;
  boardOdds?: BoardOddsResult;
  boardOddsProgress?: BoardOddsProgress;
  boardOddsError?: string;
  onBoardOdds?: (moves: Move[], bagSize: number) => void;
  onCancelBoardOdds?: () => void;
}) {
  const [filter, setFilter] = useState(""),
    [locked, setLocked] = useState<string | null>(null);
  const wordFilter = useMemo(() => compileMoveWordFilter(filter), [filter]);
  useEffect(() => setFilter(""), [findMovesRequest]);
  const localCalculation = useGameCalculating();
  const workerLimit = useContext(ComputeWorkerLimit) ?? computeWorkerLimit();
  const { bagSize, bagConfirmed, invalid, opponentRack, scorelessTurns } =
    replyAnalysis;
  const opponentRackSize = replyAnalysis.unseen - bagSize;
  const boardOddsTitle = analysisGame?.solo
    ? "Chance of a legal bingo after your play"
    : "Chance of a legal bingo before the opponent replies";
  const premiumReplyChance = useMemo(
    () => createPremiumReplyChance(replyAnalysis.unseenPool, opponentRackSize),
    [replyAnalysis.unseenPool, opponentRackSize],
  );
  const opponentPosition = useMemo(() => {
    if (!analysisGame || analysisGame.solo || busy || bagSize !== 0 || invalid) return;
    // A recorded refill can establish a prior scoreless play when settings are unset.
    const refill = bagConfirmed ? undefined : endgameAfterRefill(analysisGame);
    return {
      opponentRack,
      scorelessTurns: refill?.scorelessTurns ?? scorelessTurns,
      opponentHasFinalTurn: replyAnalysis.trackedFinalReply,
    };
  }, [analysisGame, busy, bagSize, bagConfirmed, invalid, opponentRack, scorelessTurns, replyAnalysis.trackedFinalReply]);
  const emptyRackEndgame =
    !!analysisGame &&
    !rackLetters(analysisGame.rack) &&
    !replyAnalysis.crossplay;
  const emptyRackMessage = "Your rack is empty. There’s no opponent endgame to solve.";
  const opponentSolveUnavailable = replayOpponent?.rackComplete === false
    ? "The opponent’s rack before this move is incomplete."
    : emptyRackEndgame ? emptyRackMessage : undefined;
  const highlightEndgame = opponentTurn && !resultSet && !!opponentPosition && !emptyRackEndgame;
  // On the opponent's replay turn the visible rack and scores are actor-relative.
  // The dedicated opponent solve and its results use the game owner's perspective.
  const opponentEndgame = analysisGame && opponentPosition && {
    game: replayOpponent ? {
      ...analysisGame,
      rack: opponentPosition.opponentRack,
      scoring: analysisGame.scoring && {
        ...analysisGame.scoring,
        you: analysisGame.scoring.opponent,
        opponent: analysisGame.scoring.you,
      },
    } : analysisGame,
    opponentRack: replayOpponent ? rackLetters(analysisGame.rack) : opponentPosition.opponentRack,
  };
  const endgameKey =
    opponentPosition && !emptyRackEndgame && analysisKey
      ? JSON.stringify([
          analysisKey,
          opponentPosition.opponentRack,
          opponentPosition.scorelessTurns,
          scorelessTurns,
          replyAnalysis.opponentHasFinalTurn,
          opponentPosition.opponentHasFinalTurn,
        ])
      : undefined;
  const exactEndgame = useExactEndgame(endgameKey, workerLimit, restoredEndgame, clearRestoredEndgame);
  const endgameSearch = exactEndgame.current;
  const completedEndgame = endgameSearch && "result" in endgameSearch ? endgameSearch : undefined;
  const ownSolveButton = useRef<HTMLButtonElement>(null);
  const opponentSolveButton = useRef<HTMLButtonElement>(null);
  const recordedSolveButton = useRef<HTMLButtonElement>(null);
  const endgameAction = useRef<EndgameAction>("own");
  const restoreSolveFocus = useRef<EndgameAction>(undefined);
  useLayoutEffect(() => {
    if (!endgameSearch && restoreSolveFocus.current) {
      const buttons = { own: ownSolveButton, opponent: opponentSolveButton, recorded: recordedSolveButton };
      const button = buttons[restoreSolveFocus.current].current ?? moveOptions.current?.querySelector("summary");
      restoreSolveFocus.current = undefined;
      button?.focus({ preventScroll: true });
    }
  }, [endgameSearch]);
  const saveSolvedOpenings = useEffectEvent((search: NonNullable<typeof completedEndgame>) => {
    if (!replayOpponent && !recordedOpening) return;
    if (exactEndgame.firstPlayer !== (replayOpponent ? "opponent" : "you")) return;
    for (const line of [...search.result.lines, ...(search.result.extraLines ?? [])]) {
      const move = line.line[0];
      if (move) replyAnalysis.rememberEndgame(move.id, replayOpponent ? reverseEndgamePerspective(line) : line, exactEndgame.recorded);
    }
  });
  useEffect(() => {
    if (completedEndgame) saveSolvedOpenings(completedEndgame);
  }, [completedEndgame]);
  function startEndgame(action: EndgameAction) {
    if (!analysisGame || !opponentPosition || !opponentEndgame || !endgameKey) return;
    const opening = action === "recorded" ? recordedOpening : undefined;
    if (action === "recorded" && !opening) return;
    const firstPlayer = action === "opponent" || replayOpponent ? "opponent" : "you";
    if (firstPlayer === "opponent" && opponentSolveUnavailable) return;
    const visibleRackStarts = firstPlayer === "you" || !!replayOpponent;
    const { board, rack, template, dictionaryId } = firstPlayer === "opponent" ? opponentEndgame.game : analysisGame;
    setLocked(null);
    setInspectedReply(undefined);
    setSelectionMode(undefined);
    onPreview(null);
    endgameAction.current = action;
    const cached = visibleRackStarts && replyAnalysis.cachedEndgameLines;
    exactEndgame.start({
      board, rack, template, firstPlayer, opening,
      opponentRack: firstPlayer === "opponent" ? opponentEndgame.opponentRack : opponentPosition.opponentRack,
      scorelessTurns: visibleRackStarts ? scorelessTurns : opponentPosition.scorelessTurns,
      opponentHasFinalTurn: visibleRackStarts ? replyAnalysis.opponentHasFinalTurn : opponentPosition.opponentHasFinalTurn,
      retainExtraLines: !!replayOpponent && !opening,
      cachedLines: cached ? Array.from(cached.values(), (line) => replayOpponent ? reverseEndgamePerspective(line) : line) : undefined,
    }, dictionaryId);
  }

  function closeEndgame() {
    restoreSolveFocus.current = endgameAction.current;
    onPreview(null);
    exactEndgame.close();
  }
  const scroller = useRef<HTMLDivElement>(null),
    pinnedRow = useRef<HTMLDivElement>(null),
    pointer = useRef("mouse");
  const [searchOpen, setSearchOpen] = useState(false);
  const searching = searchOpen || !!filter;
  const [introCollapsed, setIntroCollapsed] = useState(false);
  const showIntro = !resultSet && !busy && !error;
  const introId = useId();
  const introToggle = useRef<HTMLButtonElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const searchButton = useRef<HTMLButtonElement>(null);
  const filterInputId = useId();
  const moveOptions = useRef<HTMLDetailsElement>(null);
  const findMovesButton = useRef<HTMLButtonElement>(null);
  const focusFindMoves = useRef(false);
  useEffect(() => {
    if (focusFindMoves.current && showIntro) {
      focusFindMoves.current = false;
      (introCollapsed ? introToggle : findMovesButton).current?.focus({ preventScroll: true });
    }
  }, [showIntro, introCollapsed]);
  useEffect(() => {
    if (searchOpen) searchInput.current?.focus({ preventScroll: true });
  }, [searchOpen]);
  function closeSearch() {
    setSearchOpen(false);
    setFilter("");
    searchButton.current?.focus({ preventScroll: true });
  }
  useEffect(() => {
    function dismissOutside(event: PointerEvent) {
      const menu = moveOptions.current;
      if (menu?.open && event.target instanceof Node && !menu.contains(event.target))
        menu.open = false;
    }
    document.addEventListener("pointerdown", dismissOutside, true);
    return () => document.removeEventListener("pointerdown", dismissOutside, true);
  }, []);
  function closeMoveOptions(restoreFocus = true) {
    const menu = moveOptions.current;
    if (!menu?.open) return;
    menu.open = false;
    if (restoreFocus) menu.querySelector("summary")?.focus({ preventScroll: true });
  }
  const [selectionMode, setSelectionMode] = useState<"analysis" | { endgameKey: string }>();
  const analyzing = selectionMode === "analysis";
  const selectingEndgames = !!endgameKey && typeof selectionMode === "object" && selectionMode.endgameKey === endgameKey;
  const selectingCandidates = analyzing || selectingEndgames;
  const replyMetricId = useId();
  const [candidates, setCandidates] = useState<Move[]>([]);
  const candidateIds = useMemo(() => new Set(candidates.map(({ id }) => id)), [candidates]);
  const searchId = resultSet?.searchId;
  const [expandedSearchId, setExpandedSearchId] = useState<number>();
  const { view, style, rememberedStyle, returnView } = navigation;
  const shortlistActive = view === "shortlist";
  const profile = resultSet ? style : undefined;
  const premiumProfile = profile === "premium-lookahead";
  const hunterStyle = profile ?? rememberedStyle;
  const bingoStyle = isSimulatedStyle(hunterStyle) ? hunterStyle : undefined;
  const hunterSelected = !!bingoStyle && view === "style";
  const autoMaster = hunterSelected && bingoStyle === "master";
  const hunterLabel = bingoStyle && SIMULATED_STYLE_LABELS[bingoStyle];
  const hunterKey = bingoStyle && resultSet?.total && !busy && !error && !invalid
    ? JSON.stringify([bingoStyle, analysisKey, resultSet.searchId, bagSize, scorelessTurns, replyAnalysis.opponentHasFinalTurn])
    : undefined;
  const hunter = useBingoHunter(hunterKey, runBingoHunter, {
    style: bingoStyle,
    selected: hunterSelected,
    canAutoRunStyle,
    searchId: resultSet?.searchId,
    bagSize,
    scorelessTurns,
    opponentHasFinalTurn: replyAnalysis.opponentHasFinalTurn,
    workerLimit,
  });
  const hunterResult = hunterSelected ? hunter.current?.result : undefined;
  const hunterProgress = hunter.current?.progress;
  const hunterPending = hunter.current?.pending;
  const profileScores = usesLearnerPolicy(profile) && bagSize === 0 && analysisGame && !analysisGame.solo
    ? scoreTotalsAtPosition(analysisGame)
    : undefined;
  const profileQuery = {
    profile,
    profileBagSize: profile ? bagSize : undefined,
    profileScorelessTurns: analysisGame?.solo
      ? undefined : styleScorelessTurns(profile, bagSize, scorelessTurns),
    profileSeed: hunterSelected ? hunterResult?.id :
      profile && analysisGame ? profileWordHash(analysisGame.id) : undefined,
    profileSample: profile && !hunterSelected ? styleSample : undefined,
    profileScoreSpread: profileScores ? profileScores.you - profileScores.opponent : undefined,
  };
  const profileKey = profile ? profileQueryKey(profileQuery) : undefined;
  const activeProfileReplies = profileKey ? replyAnalysis.profileReplies?.[profileKey] : undefined;
  const profileReplyTargets = useMemo(
    () => new Set(activeProfileReplies?.target.map(({ id }) => id)),
    [activeProfileReplies?.target],
  );
  const profileReplyResults = activeProfileReplies?.results;
  const replies = useMemo(() => {
    if (!profileReplyResults) return replyAnalysis.results;
    const combined = { ...replyAnalysis.results };
    for (const [id, result] of Object.entries(profileReplyResults))
      if (result && !combined[id]) combined[id] = result;
    return combined;
  }, [profileReplyResults, replyAnalysis.results]);
  const totalMoves = resultSet?.total ?? 0;
  const endgame = !!analysisGame && replyAnalysis.bagSize === 0;
  const rackOdds = endgame ? undefined : calculatedRackOdds;
  const boardOdds =
    !endgame && checkedBoardOdds?.bagSize === replyAnalysis.bagSize
      ? checkedBoardOdds
      : undefined;
  const targetIds = useMemo(
    () => new Set(replyAnalysis.target.map(({ id }) => id)),
    [replyAnalysis.target],
  );
  const [inspectedReply, setInspectedReply] = useState<{
    move: Move;
    searchId: number;
    histogramSelected?: true;
  }>();
  const [followHistogram, setFollowHistogram] = useState<{ moveId: string; searchId: number }>();
  const [heatmap, setHeatmap] = useState<{ move: Move; searchId: number }>();
  const replyInspection =
    inspectedReply?.searchId === resultSet?.searchId ? inspectedReply : undefined;
  const histogramSelection = replyInspection?.histogramSelected ? replyInspection.move : undefined;
  const replyMove =
    selectingCandidates ? undefined : histogramSelection ?? preview ?? replyInspection?.move;
  const replyDetail = replyMove && replies?.[replyMove.id];
  const requestedHistogram = replyMove &&
    replyAnalysis.detail?.key === `reply-histogram:${replyMove.id}`
      ? replyAnalysis.detail
      : undefined;
  const replyLine = replyMove && replyAnalysis.cachedEndgame(replyMove.id);
  const replyLength = replyLine && endgameLength(replyLine);
  const heatmapMove =
    heatmap?.searchId === resultSet?.searchId
      ? heatmap?.move
      : undefined;
  const originalHeatmap =
    heatmapMove && replies?.[heatmapMove.id];
  const heatmapDetail =
    heatmapMove &&
    replyAnalysis.detail?.key === `reply-detail:${heatmapMove.id}`
      ? replyAnalysis.detail
      : undefined;
  const heatmapResult = heatmapDetail?.result ?? originalHeatmap;
  function openHeatmap(move: Move) {
    if (resultSet === null) return;
    const detail =
      replyAnalysis.detail?.key === `reply-detail:${move.id}`
        ? replyAnalysis.detail
        : undefined;
    const result = detail?.result ?? replies?.[move.id];
    if (result?.kind !== "distribution") return;
    setHeatmap({ move, searchId: resultSet.searchId });
    if (!result.heatmap)
      replyAnalysis.requestDetail(move, {
        kind: "reply-detail",
        samples:
          result.count >= REPLY_REFINED_SAMPLES
            ? REPLY_REFINED_SAMPLES
            : REPLY_SAMPLES,
        captureHeatmap: true,
      });
  }
  const replyDeltas = useMemo(
    () =>
      Object.fromEntries(
        Object.entries(replies ?? {}).flatMap(([id, reply]) =>
          reply?.difference == null ? [] : [[id, reply.difference]],
        ),
      ),
    [replies],
  );
  const showAdjustedPoints = !!analysisGame && replyEnabled && !endgame && !replyAnalysis.invalid;
  const canSortAdjusted =
    showAdjustedPoints && !replyAnalysis.pending && Object.keys(replyDeltas).length > 0;
  const shortlistReplies = replyAnalysis.pending
    ? undefined
    : replyAnalysis.results;
  const [shortlistResult, setShortlistResult] = useState<{
    searchId: number;
    entries: ShortlistEntry[];
    timing: CalculationSpan;
  }>();
  const [ordering, setOrdering] = useState<{
    searchId?: number;
    views: Partial<Record<MoveListView, MoveListOrder>>;
  }>();
  const activeOrder = ordering?.searchId === searchId ? ordering?.views[view] : undefined;
  const ranking =
    replyEnabled && !shortlistActive ? replyAnalysis.ranking : undefined;
  const waitingForEndgame = replyEnabled && !profile && replyAnalysis.estimatingEndgame;
  const endgameProgress = replyEnabled ? replyAnalysis.endgameProgress : undefined;
  const recordInitialTiming = useEffectEvent((stoppedAt: number) => onTimingComplete?.(stoppedAt, {
    replies: replyAnalysis.repliesElapsed === undefined
      ? undefined : { elapsed: replyAnalysis.repliesElapsed, endgame },
    estimates: replyAnalysis.estimatesElapsed,
    exactLines: endgameProgress?.elapsed === undefined
      ? undefined : { elapsed: endgameProgress.elapsed, attempts: endgameProgress.attempts },
  }));
  const recordingInitialTiming = !!onTimingComplete;
  const initialWorkPending = initialCalculating || replyAnalysis.calculatingInitial;
  useEffect(() => {
    if (!recordingInitialTiming || initialWorkPending) return;
    const stoppedAt = performance.now();
    // Board odds can start as soon as the opening reply batch settles.
    const timer = setTimeout(() => recordInitialTiming(stoppedAt), 140);
    return () => clearTimeout(timer);
  }, [initialWorkPending, recordingInitialTiming]);
  const endgameRanked = !!ranking?.checked;
  const { exactEndgameSpreads } = replyAnalysis;
  const showEndgameSwing = endgameRanked || !!exactEndgameSpreads;
  const showReplyColumn = !!analysisGame && (replyEnabled || !!defense || showEndgameSwing);
  const sort = profile && !activeOrder ? "playing-style" :
    activeOrder &&
    (activeOrder.sort !== "endgame" || showEndgameSwing) &&
    (activeOrder.sort !== "reply-adjusted" || canSortAdjusted) &&
    (activeOrder.sort !== "playing-style" || profile) &&
    (!endgame || (activeOrder.sort !== "bingo-draw" && activeOrder.sort !== "board-bingo"))
      ? activeOrder.sort
      : showEndgameSwing
        ? "endgame"
        : canSortAdjusted && !shortlistActive
          ? "reply-adjusted"
          : shortlistActive ? "shortlist" : "score";
  const reversed =
    (activeOrder?.sort === sort && activeOrder.reversed) || false;
  const [scrollPositions, setScrollPositions] = useState<
    Partial<Record<MoveListView, MoveListOrder & { top: number }>>
  >({});
  const position = scrollPositions[view];
  const scroll = position?.sort === sort && position.reversed === reversed ? position.top : 0;
  const sortDirection = defaultSortDescending(sort) !== reversed ? "descending" : "ascending";
  const wordSorted = sort === "word" || sort === "length" || sort === "tiles";
  const pointsSorted = sort === "score" || sort === "reply-adjusted" || sort === "playing-style";
  const leaveSorted = sort === "leave" || sort === "bingo-draw" || sort === "board-bingo";
  function setSort(sort: MoveSort, reversed = false, target = view) {
    setOrdering((current) => ({
      searchId,
      views: {
        ...(current?.searchId === searchId && current?.views),
        [target]: { sort, reversed },
      },
    }));
  }
  function toggleView(target: "all" | "shortlist") {
    if (navigation.toggle(target)) onPreview(null);
  }
  function checkReplyHistogram(move: Move) {
    if (!resultSet || !replyAnalysis.canRequestHistogram) return;
    // A histogram can make adjusted sorting available for the first time.
    if (!activeOrder && !shortlistActive) setSort(sort, reversed);
    setFollowHistogram(!shortlistActive && (sort === "reply-adjusted" || sort === "reply")
      ? { moveId: move.id, searchId: resultSet.searchId }
      : undefined);
    setLocked(null);
    onPreview(null);
    setInspectedReply({ move, searchId: resultSet.searchId, histogramSelected: true });
    replyAnalysis.requestDetail(move, { kind: "reply-histogram" });
  }
  const estimateNotice = replyAnalysis.endgameEstimateUnavailable
    ? "Endgame estimates unavailable."
    : endgameRanked && ranking.checked < totalMoves
      ? `Estimated ${ranking.checked.toLocaleString()} of ${totalMoves.toLocaleString()} moves`
      : "";
  const canShortlist = !!analysisGame && !busy && !error;
  useEffect(() => {
    if (!canShortlist || searchId === undefined) return;
    let current = true;
    const start = timingNow();
    const settle = (entries: ShortlistEntry[] = []) => {
      if (current) setShortlistResult({ searchId, entries, timing: { start, end: timingNow() } });
    };
    // Board checks add odds to the selected rows without changing the shortlist.
    void fetchShortlist(searchId, {
      rackOdds,
      defense,
      replies: shortlistReplies,
      endgame,
    }).then(settle, () => settle());
    return () => {
      current = false;
    };
  }, [
    canShortlist,
    searchId,
    fetchShortlist,
    rackOdds,
    defense,
    shortlistReplies,
    endgame,
  ]);
  const shortlist =
    shortlistResult && shortlistResult.searchId === searchId
      ? shortlistResult.entries
      : [];
  const shortlistById = useMemo(
    () => new Map(shortlist.map((entry) => [entry.move.id, entry])),
    [shortlist],
  );
  const replyScores =
    analysisGame && endgame
      ? scoreTotalsAtPosition(analysisGame)
      : undefined;
  const topScore = resultSet ? resultSet.topScore : null;
  const rackMarked = !!(
    analysisGame?.excludedRackSlots?.length ||
    analysisGame?.requiredRackSlots?.length
  );
  const scoreDeltaHint =
    topScore === null
      ? "Best score with rack marks cleared exceeded the search limit"
      : rackMarked
        ? `Best score with rack marks cleared is ${topScore} points`
        : undefined;
  const headScoreRanks = useMemo(
    () => Object.fromEntries(resultSet?.head.map(({ id }, index) => [id, index + 1]) ?? []),
    [resultSet],
  );
  const [inspectedDefense, setInspectedDefense] = useState<{
    move: Move;
    risk: MoveDefense;
    key?: string;
  }>();
  const defenseDetail =
    inspectedDefense?.key === analysisKey ? inspectedDefense : undefined;
  const filteredShortlist = shortlist
    .map(({ move }) => move)
    .filter(
      (move) =>
        wordFilter.matches(move.word) &&
        (!requiredSquares || coversRequiredSquares(move, requiredSquares)),
    )
    .sort(
      moveComparator({ sort, reversed, rackOdds, boardOdds, replyDeltas, exactEndgameSpreads }) ??
        (() => 0),
    );
  const locateMoveId =
    followHistogram &&
    histogramSelection?.id === followHistogram.moveId &&
    followHistogram.searchId === searchId &&
    !replyAnalysis.pending &&
    replyAnalysis.detail?.key === `reply-histogram:${followHistogram.moveId}` &&
    !replyAnalysis.detail.pending &&
    replyAnalysis.detail.result?.kind === "distribution"
      ? followHistogram.moveId
      : undefined;
  const unstyledSquarePage = useMoveResults(
    profile && requiredSquares ? resultSet : null,
    { filter, requiredSquares, sort: "score", offset: 0 },
    fetchPage,
    !busy && !error && !wordFilter.error,
  );
  const page = useMoveResults(
    resultSet,
    {
      filter,
      ...profileQuery,
      requiredSquares,
      sort: shortlistActive || sort === "shortlist" ? "score" : sort,
      reversed: !shortlistActive && reversed,
      offset: shortlistActive
        ? 0
        : Math.max(0, Math.floor(scroll / moveRowHeight) - 5),
      locateMoveId,
      rackOdds: sort === "bingo-draw" ? rackOdds : undefined,
      boardOdds: sort === "board-bingo" ? boardOdds : undefined,
      replyDeltas:
        sort === "reply" || sort === "reply-adjusted" ? replyDeltas : undefined,
      endgameId: !profile && endgameRanked ? ranking.id : undefined,
      exactEndgameSpreads: !shortlistActive && sort === "endgame" ? exactEndgameSpreads : undefined,
    },
    fetchPage,
    !busy && !error && !wordFilter.error && !waitingForEndgame && (!hunterSelected || !!hunterResult),
    searchId !== expandedSearchId ? INITIAL_MOVE_LIMIT : undefined,
  );
  const { canRequestHistogram, requestProfileReplies } = replyAnalysis;
  useEffect(() => {
    const candidates = page.profileHead;
    if (!profileKey || !candidates?.length || !canRequestHistogram) return;
    // The parent owns the reply worker and may be replacing it this render.
    let current = true;
    queueMicrotask(() => {
      if (current) requestProfileReplies(profileKey, candidates);
    });
    return () => { current = false; };
  }, [searchId, profileKey, page.profileHead, canRequestHistogram, requestProfileReplies, workerLimit]);

  const profileTimings = useRef(new Map<string, CalculationSpan>());
  const timingKey = searchId !== undefined && profileKey ? `${searchId}:${profileKey}` : undefined;
  useEffect(() => {
    if (!timingKey || !page.profileTiming) return;
    const cache = profileTimings.current;
    cache.delete(timingKey);
    cache.set(timingKey, page.profileTiming);
    if (cache.size > 2 * MOVE_CACHE_LIMIT) cache.delete(cache.keys().next().value!);
  }, [timingKey, page.profileTiming]);
  const timingStages: MoveTimingStage[] = [];
  const previewUtility = premiumProfile && !selectingCandidates && preview ? page.utilities?.[preview.id] : undefined;
  const premiumLine = previewUtility && "kind" in previewUtility && previewUtility.kind === "premium-lookahead"
    ? previewUtility.bestLine : undefined;
  const profileRanking = page.profileTiming ?? (timingKey && profileTimings.current.get(timingKey));
  if (shortlistActive && shortlistResult?.searchId === searchId && shortlistResult)
    timingStages.push({ label: "Shortlist ranking", spans: [shortlistResult.timing] });
  if (profileRanking) timingStages.push({ label: "Playing style ranking", spans: [profileRanking] });
  if (hunterLabel && hunterResult?.runs.length)
    timingStages.push({ label: `${hunterLabel} simulation`, spans: hunterResult.runs });
  const profileReplySpans = hunterResult
    ? hunterResult.runs.flatMap(({ id }) => {
        const key = profileQueryKey({ ...profileQuery, profileSeed: id });
        const span = replyAnalysis.profileReplies?.[key]?.timing;
        return span ? [span] : [];
      })
    : activeProfileReplies?.timing ? [activeProfileReplies.timing] : [];
  if (profileReplySpans.length)
    timingStages.push({ label: "Playing style reply histograms", spans: profileReplySpans });
  const viewTiming = view === "all" ? timing : moveViewTiming(timingStages);
  const scoreTooltip = useMoveScoreTooltip(analysisGame, (move) => {
    const delta = replyDeltas[move.id];
    const adjusted = replyAdjustedPoints(move, delta);
    if (!showAdjustedPoints || delta === undefined || adjusted === undefined) return;
    return `${move.score} pts − (${signedPoints(delta, 1)} Δ Reply) = ${Number(adjusted.toFixed(1))} reply-adjusted pts`;
  }, (move) => {
    const utility = page.utilities?.[move.id];
    return profile && utility
      ? { profile, utility, checksDefense: !analysisGame?.solo && !hunterSelected && bagSize > 0 }
      : undefined;
  });
  function explain(move: Move): StyleExplanation | undefined {
    if (!profile) return;
    const utility = page.utilities?.[move.id];
    const ceiling = hunterResult?.ceilings?.find((setup) => setup.move.id === move.id);
    const played = utility ? styleCandidate(move, utility) : ceiling && {
      move: stylePlacement(move),
      evaluation: {
        factors: {
          "Play points now": move.score,
          "Next-turn bingo chance": ceiling.chance * 100,
          "Highest bingo found": ceiling.bingo.score,
        },
        samples: ceiling.cases,
        exact: ceiling.exact,
      },
    };
    if (!played) return;
    return explainStylePlay(profile, played, page.styleLeaders ?? [],
      !!hunterResult && (hunterResult.limited || (!!hunterResult.canContinue && !hunterResult.ceilingPass)));
  }
  function previewCandidate(move: Move, analysis?: boolean) {
    const explanation = analysis ? undefined : explain(move);
    if (profile && !analysis) onPreview(move, analysis, undefined, explanation, { sourceStyle: profile });
    else if (analysis !== undefined) onPreview(move, analysis);
    else onPreview(move);
  }
  function playCandidate(move: Move) {
    if (!onPlay) return;
    if (profile) onPlay(move, { sourceStyle: profile, styleExplanation: explain(move) });
    else onPlay(move);
  }
  const total = shortlistActive ? filteredShortlist.length : page.total;
  const displayedTotal = shortlistActive ? total : page.displayedTotal;
  const hiddenMoves = total - displayedTotal;
  const solvedCount = shortlistActive
    ? sort === "endgame" ? filteredShortlist.filter(({ id }) => exactEndgameSpreads?.[id] !== undefined).length : 0
    : page.solvedEndgameCount ?? 0;
  const endgameDivider = solvedCount > 0 && solvedCount < displayedTotal ? solvedCount : -1;
  const start = shortlistActive ? 0 : page.start;
  const visible = shortlistActive ? filteredShortlist : page.visible;
  const pagePending = shortlistActive
    ? shortlistResult?.searchId !== searchId
    : page.pending;
  // Style rankings can omit legal plays. Use the same counts as No style.
  const countPage = profile ? unstyledSquarePage : page;
  const bingoCount = !requiredSquares
    ? resultSet?.bingoCount ?? 0
    : shortlistActive
      ? filteredShortlist.filter((move) => isBingo(bingoRules, move.tiles.length)).length
      : countPage.bingoCount;
  const moveCount = !requiredSquares ? totalMoves : shortlistActive ? total : countPage.total;
  const moveCountPending = requiredSquares && (shortlistActive ? pagePending : countPage.pending);
  const formattedBingoCount = bingoCount.toLocaleString();
  const bingoLabel = `${formattedBingoCount} ${bingoCount === 1 ? "bingo" : "bingos"}`;
  useEffect(() => {
    setSelectionMode(undefined);
    setCandidates([]);
  }, [resultSet]);
  function toggleCandidate(move: Move) {
    setCandidates((current) =>
      current.some((candidate) => candidate.id === move.id)
        ? current.filter((candidate) => candidate.id !== move.id)
        : !analyzing || current.length < ANALYSIS_LIMIT
          ? [...current, move]
          : current,
    );
  }
  const showList = !busy && !error && !wordFilter.error && !!resultSet &&
    !waitingForEndgame && (!hunterSelected || !!hunterResult?.checked) &&
    !(profile && page.error) && (shortlistActive || !page.unavailable) &&
    !pagePending && total > 0;
  const definitionPosition = useMemo(
    () => ({}),
    [resultSet, filter, requiredSquares, sort, reversed, view, profile, styleSample, analysisKey],
  );
  const sharedDefinitions = useMoveDefinitionContext();
  const localDefinitions = useMoveDefinitions(
    !sharedDefinitions && showList && !endgameSearch
      ? definitionLanguageForRules(bingoRules.rules)
      : undefined,
    definitionPosition,
    phoneLayout,
  );
  const definitions = sharedDefinitions ?? localDefinitions;
  useEffect(() => {
    setScrollPositions({});
    if (scroller.current) scroller.current.scrollTop = 0;
  }, [resultSet, filter, requiredSquares, rememberedStyle]);
  const restoreScroll = useEffectEvent(() => {
    if (scroller.current) scroller.current.scrollTop = scroll;
  });
  useLayoutEffect(() => restoreScroll(), [view, sort, reversed, showList]);
  useEffect(() => {
    setLocked(null);
    setInspectedReply((current) => current?.histogramSelected ? undefined : current);
    setFollowHistogram(undefined);
    scoreTooltip.close();
  }, [resultSet, filter, requiredSquares, sort, reversed, view, profile]);
  useEffect(() => {
    const index = page.locatedIndex;
    const list = scroller.current;
    if (index === undefined || !list) return;
    setFollowHistogram(undefined);
    if (index < 0 || index >= displayedTotal) return;
    const rowTop = index * moveRowHeight;
    if (
      rowTop >= list.scrollTop &&
      rowTop + moveRowHeight <= list.scrollTop + list.clientHeight
    ) return;
    list.scrollTo({
      top: Math.max(0, rowTop - (list.clientHeight - moveRowHeight) / 2),
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "instant"
        : "smooth",
    });
  }, [page.locatedIndex, displayedTotal]);
  useEffect(() => {
    setInspectedReply(undefined);
    if (requiredSquares)
      setCandidates((current) => current.filter((move) => coversRequiredSquares(move, requiredSquares)));
  }, [requiredSquares]);
  useEffect(() => {
    if (!preview) setLocked(null);
  }, [preview]);
  useEffect(() => {
    if (!locked && !histogramSelection) return;
    function dismissPreview(event: MouseEvent) {
      const target = event.target;
      if (
        !(target instanceof Element) ||
        pinnedRow.current?.contains(target) ||
        target.closest("[data-move-preview-action], .definition-sheet, .definition-tooltip") ||
        (histogramSelection && (target === scroller.current || target.closest("dialog")))
      )
        return;
      setLocked(null);
      setInspectedReply(undefined);
      onPreview(null);
    }
    // A completed tap dismisses the preview. Starting a scroll does not.
    document.addEventListener("click", dismissPreview, true);
    return () => document.removeEventListener("click", dismissPreview, true);
  }, [locked, histogramSelection, onPreview]);
  function togglePin(move: Move) {
    if (histogramSelection) {
      setInspectedReply(undefined);
      setFollowHistogram(undefined);
      if (histogramSelection.id === move.id) {
        onPreview(null);
        return;
      }
    }
    setLocked((current) => (current === move.id ? null : move.id));
    previewCandidate(move);
  }
  function column(
    label: string,
    value: MoveSort,
    title: string,
    disabled = false,
  ) {
    const active = sort === value;
    const displayedDirection = value === "endgame" && replayOpponent
      ? sortDirection === "descending" ? "ascending" : "descending" : sortDirection;
    return (
      <button
        className="result-column-sort"
        type="button"
        onClick={() => setSort(value, active && !reversed)}
        aria-label={`Sort by ${title}`}
        aria-pressed={active}
        data-sort-direction={active ? displayedDirection : undefined}
        title={active ? `${title} (${displayedDirection})` : title}
        disabled={disabled}
      >
        {label}
        {active &&
          (displayedDirection === "descending" ? (
            <ChevronDown size={9} aria-hidden="true" />
          ) : (
            <ChevronUp size={9} aria-hidden="true" />
          ))}
      </button>
    );
  }
  const showFilters = !!resultSet && !!(totalMoves || requiredSquares || analysisGame) && !busy && !error;
  const hunterStatus = hunterPending && (
    <span role="status">
      {hunterProgress
        ? `${hunterProgress.stage}. ${hunterStageLabels[hunterProgress.phase]}`
        : `Starting ${hunterLabel}…`}
      {!!hunterProgress?.total && ` · ${hunterProgress.done}/${hunterProgress.total} moves`}
    </span>
  );
  const hunterAction = hunterPending ? (
    <button type="button" className="button secondary" onClick={hunter.cancel}>Cancel</button>
  ) : hunterResult?.canContinue ? (
    <button type="button" className="button secondary"
      onClick={() => hunter.start(hunter.current?.error ? undefined : hunterResult.id)}>
      {hunter.current?.error ? `Restart ${hunterLabel}` : "Run another 10 seconds"}
    </button>
  ) : undefined;
  const masterIdleStatus = hunter.current?.canceled ? "Master calculation canceled."
    : hunterResult || !totalMoves ? "No moves to compare." : "Starting Master…";
  const returnViewLabel = returnView === "style" && rememberedStyle
    ? isSimulatedStyle(rememberedStyle)
      ? SIMULATED_STYLE_LABELS[rememberedStyle]
      : PLAYER_PROFILE_LABELS[rememberedStyle]
    : "All moves";
  const shortlistCount = requiredSquares ? filteredShortlist.length : shortlist.length;
  const shortlistLabel = `Shortlist ${shortlistCount}`;
  const shortlistTitle = shortlistActive && returnView
    ? `Return to ${returnViewLabel}`
    : shortlistLabel;
  const markedSquares = requiredSquares?.indices.length ?? 0;
  const moveHeatmap = squareFilter?.heatmap;
  const analyzeLabel = analyzing ? "Close analysis" : "Analyze";
  const movePanelLabel = replayOpponent ? "Opponent moves" : "Possible moves";
  const findMovesLabel = replayOpponent ? "Find opponent moves" : "Find moves";
  const title = endgame && !replyAnalysis.invalid ? `${movePanelLabel} - Endgame` : movePanelLabel;
  function changeSelectionMode(mode: typeof selectionMode) {
    const first = preview ?? (shortlistActive ? filteredShortlist[0] : page.head[0]);
    setCandidates(!mode ? [] : mode === "analysis" && shortlistActive
      ? filteredShortlist.slice(0, ANALYSIS_LIMIT)
      : first ? [first] : []);
    setLocked(null);
    setInspectedReply(undefined);
    onPreview(null);
    setSelectionMode(mode);
    if (moveOptions.current?.open) closeMoveOptions();
    else moveOptions.current?.querySelector("summary")?.focus({ preventScroll: true });
  }
  const solveEndgame = !resultSet && opponentPosition && (
    <button
      className={`button ${highlightEndgame ? "primary" : "secondary"}`}
      type="button"
      ref={opponentSolveButton}
      title={opponentSolveUnavailable ?? "Solve opponent endgame"}
      disabled={!!opponentSolveUnavailable}
      onClick={() => startEndgame("opponent")}
    >
      <Swords size={16} aria-hidden="true" />
      <span>Solve opponent endgame</span>
    </button>
  );
  const canSolveRecorded = !!recordedOpening && !!endgameKey && replayOpponent?.rackComplete !== false;
  const solveRecordedMove = canSolveRecorded && !resultSet && (
    <button className="button secondary" type="button" ref={recordedSolveButton}
      onClick={() => startEndgame("recorded")}>
      <Swords size={16} aria-hidden="true" />
      Solve recorded move
    </button>
  );
  const bingoOddsControls = !busy && !error && resultSet && !!totalMoves &&
    analysisGame && onBoardOdds && onCancelBoardOdds && (
      <BingoOddsControls
        key={`bingo-odds:${analysisKey}`}
        game={analysisGame}
        searchId={resultSet.searchId}
        bagSize={bagSize}
        minimumBag={replyAnalysis.minimumBag}
        repliesPending={replyAnalysis.pending}
        invalid={invalid}
        moves={resultSet.head}
        manualMoves={phoneLayout ? undefined : shortlistActive ? filteredShortlist : page.head}
        rackOddsPending={rackOddsPending}
        boardOdds={boardOdds}
        progress={boardOddsProgress}
        onCheck={onBoardOdds}
        onCancel={onCancelBoardOdds}
      />
    );
  const playingStyleControl = analysisGame && (
    <div className="move-style-control">
      <UserRound className="move-style-icon" size={16} aria-hidden="true" />
      <select
        className="move-playing-style"
        aria-label="Playing style"
        title="Rank moves by a playing style"
        value={profile ?? ""}
        onChange={(event) => {
          const value = event.target.value as MoveStyle | "";
          onPlayingStyleChange?.(value || undefined);
          navigation.reset();
          setOrdering(undefined);
          setLocked(null);
          onPreview(null);
        }}
      >
        <option value="">No style</option>
        {PLAYER_PROFILES.map((profile) => (
          <option key={profile} value={profile}>{PLAYER_PROFILE_LABELS[profile]}</option>
        ))}
        {runBingoHunter && simulatedStylesFor(!!analysisGame.solo).map(style => (
          <option key={style} value={style}>{SIMULATED_STYLE_LABELS[style]}</option>
        ))}
      </select>
    </div>
  );
  const resampleStyle = profile && !hunterSelected && totalMoves > 0 && onResampleStyle && (
    <button
      type="button"
      className="move-list-option"
      disabled={pagePending}
      onClick={() => {
        setSort("playing-style");
        setScrollPositions((current) => ({
          ...current,
          style: { sort: "playing-style", reversed: false, top: 0 },
        }));
        setLocked(null);
        setInspectedReply(undefined);
        setFollowHistogram(undefined);
        scoreTooltip.close();
        onPreview(null);
        onResampleStyle();
        closeMoveOptions();
      }}
    >
      <Shuffle size={15} aria-hidden="true" />
      Resample style
    </button>
  );
  if (analysisGame && opponentPosition && opponentEndgame && endgameSearch && exactEndgame.firstPlayer) {
    const firstPlayer = exactEndgame.firstPlayer;
    const recorded = exactEndgame.recorded;
    const title = recorded ? "Recorded endgame line" : firstPlayer === "you" ? "Your endgame" : "Opponent endgame";
    if ("result" in endgameSearch) {
      const canPlay = onPlay && firstPlayer === "you" && !squareFilter?.disabled && !recorded;
      const moveOptions = { useRackMarks: false, solvedEndgame: canPlay ? exactEndgame.savedResult : undefined };
      const resultPosition = firstPlayer === "opponent"
        ? opponentEndgame : { game: analysisGame, opponentRack: opponentPosition.opponentRack };
      return (
        <OpponentEndgameResults
          game={resultPosition.game}
          opponentRack={resultPosition.opponentRack}
          result={endgameSearch.result}
          timing={endgameSearch.timing}
          firstPlayer={firstPlayer}
          recorded={recorded}
          phoneLayout={phoneLayout}
          onClose={closeEndgame}
          onPreview={(move) => onPreview(move, !canPlay, firstPlayer, undefined, moveOptions)}
          onPlay={canPlay ? (move) => onPlay(move, moveOptions) : undefined}
          onContinueSearch={() => {
            onPreview(null);
            exactEndgame.continueSearch();
          }}
        />
      );
    }
    return (
      <section className="results-panel panel" aria-label={`${title} search`}>
        <header className="results-title possible-moves-title">
          <div className="heading-with-icon">
            <CalculationIndicator
              active={endgameSearch.pending}
              idleIcon={<Swords />}
            />
            <h2>{title}</h2>
          </div>
        </header>
        {endgameSearch.pending ? (
          <OpponentEndgamePending
            progress={endgameSearch.progress}
            firstPlayer={firstPlayer}
            recorded={recorded}
            onCancel={closeEndgame}
          />
        ) : (
          <div className="results-empty">
            <h3>{recorded ? "Couldn’t solve the recorded move" : firstPlayer === "you" ? "Couldn’t solve your endgame" : "Couldn’t solve the opponent endgame"}</h3>
            <p className="error" role="alert">{endgameSearch.error}</p>
            <button type="button" className="button secondary" onClick={closeEndgame}>
              Back
            </button>
          </div>
        )}
      </section>
    );
  }
  return (
    <section
      aria-label={movePanelLabel}
      data-intro-collapsed={(showIntro && introCollapsed) || undefined}
      className={`results-panel panel ${!endgame && (analysisGame || rackOdds) ? "with-bingo-odds" : ""}${showReplyColumn ? " with-reply-column" : ""}${showEndgameSwing ? " with-endgame-estimates" : ""}${(showAdjustedPoints || profile) ? " with-third-score-line" : ""}${premiumProfile ? " with-future-best" : ""}`}
      style={{
        "--move-row-height": `${moveRowHeight}px`,
        "--result-rank-digits": String(totalMoves).length,
      } as CSSProperties}
    >
      <header
        className={`results-title possible-moves-title${resultSet ? " has-move-results" : ""}${exchangeAction ? " has-exchange-advice" : ""}`}
        data-searching={(showFilters && searching) || undefined}
      >
        <div className="heading-with-icon">
          <CalculationIndicator
            active={
              calculating ||
              localCalculation ||
              replyAnalysis.calculating
            }
            idleIcon={showFilters ? <Search /> : undefined}
            action={showFilters && (
              <button
                className="icon-button move-search-toggle"
                type="button"
                aria-label="Search possible moves"
                aria-expanded={searching}
                aria-controls={filterInputId}
                title="Search possible moves"
                ref={searchButton}
                onClick={() => {
                  if (searching) closeSearch();
                  else setSearchOpen(true);
                }}
              />
            )}
            onFindMoves={hasRack && showIntro ? () => onSolve() : undefined}
          />
          <h2 className={resultSet ? "move-results-heading" : undefined}>
            {showIntro ? (
              <button
                type="button"
                className="move-intro-toggle"
                aria-expanded={!introCollapsed}
                aria-controls={introId}
                ref={introToggle}
                onClick={() => setIntroCollapsed((collapsed) => !collapsed)}
              >
                <span>{title}</span>
                {introCollapsed ? <ChevronDown size={15} aria-hidden="true" /> : <ChevronUp size={15} aria-hidden="true" />}
              </button>
            ) : title}
          </h2>
        </div>
        {showFilters && (
          <>
            <input
              id={filterInputId}
              className="move-word-filter"
              ref={searchInput}
              aria-label="Filter moves"
              aria-invalid={!!wordFilter.error || undefined}
              title="Enter text or a regular expression such as ^Q.*T$"
              value={filter}
              hidden={!searching}
              onChange={(event) => setFilter(event.target.value)}
              placeholder="Find a word…"
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.preventDefault();
                  event.stopPropagation();
                  closeSearch();
                }
              }}
            />
            {analysisGame && (
              <button
                type="button"
                className={`icon-button move-all-toggle${phoneLayout ? "" : " move-all-toggle-text"}`}
                aria-label="All moves"
                aria-pressed={view === "all"}
                title={view === "all" && returnView ? `Return to ${returnViewLabel}` : "All moves"}
                onClick={() => toggleView("all")}
              >
                {phoneLayout ? <List size={16} aria-hidden="true" /> : "All moves"}
              </button>
            )}
            {endgameKey && replyAnalysis.unseenPool && analysisGame && rackLetters(analysisGame.rack) && (
              <button type="button" className="icon-button move-all-toggle move-all-toggle-text move-own-solve"
                ref={ownSolveButton} title={replayOpponent ? "Solve the opponent endgame exactly" : "Solve your endgame exactly"} aria-label="Solve" data-move-preview-action
                onClick={() => startEndgame("own")}>
                <Swords size={16} aria-hidden="true" />
                <span>Solve</span>
              </button>
            )}
            {playingStyleControl}
          </>
        )}
        {resultSet && (
          <div className="result-counts">
            {bingoCount > 0 && (
              <span
                className="count-badge result-bingo-count"
                role="img"
                aria-label={bingoLabel}
                title={!requiredSquares ? `${bingoLabel} across all legal moves` : bingoLabel}
              >
                <Trophy size={11} aria-hidden="true" />
                {formattedBingoCount}
              </span>
            )}
            <span className="count-badge" title={requiredSquares
              ? "Moves covering the selected squares"
              : "All legal moves"}>
              {moveCountPending ? "…" : moveCount.toLocaleString()}
            </span>
          </div>
        )}
        {exchangeAction}
        {showFilters && moveHeatmap && (
          <button
            type="button"
            className="icon-button move-heatmap-toggle"
            ref={moveHeatmap.buttonRef}
            aria-label="Move heatmap"
            aria-pressed={moveHeatmap.active}
            title="Heatmap"
            data-move-preview-action
            onClick={() => {
              closeMoveOptions(false);
              moveHeatmap.onToggle();
            }}
          >
            <Flame size={16} aria-hidden="true" />
          </button>
        )}
        {showFilters && (analysisGame || squareFilter) && (
          <details
            className="move-list-options"
            ref={moveOptions}
            data-move-preview-action
            onBlur={(event) => {
              if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget))
                closeMoveOptions(false);
            }}
            onKeyDown={(event) => {
              if (event.key !== "Escape" || !event.currentTarget.open) return;
              event.preventDefault();
              event.stopPropagation();
              closeMoveOptions();
            }}
          >
            <summary
              className="icon-button"
              ref={optionsButtonRef}
              aria-label="Options"
              data-marked={(squareFilter?.active && !moveHeatmap?.active) || markedSquares > 0 || undefined}
              title={markedSquares ? `Options · ${markedSquares} marked` : "Options"}
            >
              <SlidersHorizontal size={16} aria-hidden="true" />
              Options
            </summary>
            <div className="move-list-options-panel">
              {analysisGame && (
                <button
                  type="button"
                  className="move-list-option"
                  aria-label={shortlistLabel}
                  aria-pressed={shortlistActive}
                  title={shortlistTitle}
                  onClick={() => {
                    toggleView("shortlist");
                    closeMoveOptions();
                  }}
                >
                  <ListChecks size={16} aria-hidden="true" />
                  Shortlist <span className="move-list-option-count">{shortlistCount}</span>
                </button>
              )}
              {analysisGame && !analysisGame.solo && !!totalMoves && (
                <button
                  type="button"
                  className="move-list-option"
                  aria-expanded={analyzing}
                  disabled={
                    !analyzing &&
                    (waitingForEndgame ||
                      !total ||
                      pagePending ||
                      (!shortlistActive && page.unavailable))
                  }
                  onClick={() => changeSelectionMode(analyzing ? undefined : "analysis")}
                >
                  <ChartNoAxesCombined size={15} aria-hidden="true" />
                  {analyzeLabel}
                </button>
              )}
              {endgameKey && !!totalMoves && (
                <button
                  type="button"
                  className="move-list-option"
                  aria-expanded={selectingEndgames}
                  onClick={() => changeSelectionMode(selectingEndgames ? undefined : { endgameKey })}
                >
                  <Swords size={16} aria-hidden="true" />
                  Solve endgame lines
                </button>
              )}
              {canSolveRecorded && (
                <button type="button" className="move-list-option" onClick={() => {
                  closeMoveOptions(false);
                  startEndgame("recorded");
                }}>
                  <Swords size={16} aria-hidden="true" />
                  Solve recorded move
                </button>
              )}
              {squareFilter && (
                <button
                  type="button"
                  className="move-list-option"
                  disabled={squareFilter.disabled}
                  aria-pressed={squareFilter.active}
                  onClick={() => {
                    closeMoveOptions(false);
                    squareFilter.onToggle();
                  }}
                >
                  <Focus size={16} aria-hidden="true" />
                  Mark squares
                  {markedSquares > 0 && (
                    <span className="move-list-option-count" aria-hidden="true">{markedSquares}</span>
                  )}
                </button>
              )}
              {resampleStyle}
              {bingoOddsControls}
              {bingoOddsControls && replyEnabled && <ReplySettings analysis={replyAnalysis} />}
            </div>
          </details>
        )}
        {(resultSet || error) && (
          <button
            className="icon-button results-close move-results-close"
            type="button"
            aria-label="Close possible moves"
            onClick={() => {
              setFilter("");
              setSearchOpen(false);
              setOrdering(undefined);
              navigation.reset();
              setInspectedReply(undefined);
              setHeatmap(undefined);
              focusFindMoves.current = true;
              onCloseResults();
            }}
          >
            <X size={16} aria-hidden="true" />
          </button>
        )}
      </header>
      {bingoOddsControls && bagSize > 0 && (rackOdds?.error || boardOddsError) && (
        <div className="bingo-odds-messages">
          {rackOdds?.error && <p role="status">{rackOdds.error}</p>}
          {boardOddsError && <p className="error" role="alert">{boardOddsError}</p>}
        </div>
      )}
      {analyzing && analysisGame && !busy && (
        <MoveAnalysis
          key={`move-analysis:${analysisKey}`}
          game={analysisGame}
          candidates={candidates}
          onRemove={toggleCandidate}
          endgameSettings={replyAnalysis}
          opponentOpening={!!replayOpponent}
        />
      )}
      {selectingEndgames && analysisGame && replyAnalysis.endgamePosition && (
        <SelectedEndgameLines
          key={JSON.stringify([endgameKey, searchId, workerLimit])}
          game={analysisGame}
          position={replyAnalysis.endgamePosition}
          opponentRack={opponentRack}
          opponentOpening={!!replayOpponent}
          candidates={candidates}
          cachedLines={replyAnalysis.cachedEndgameLines}
          onSolved={(moveId, line) => replyAnalysis.rememberEndgame(moveId, line, true)}
          workerLimit={workerLimit}
          onRemove={toggleCandidate}
          onClose={() => changeSelectionMode(undefined)}
        />
      )}
      {busy ? (
        <div className="results-empty">
          <LoaderCircle className="spin" size={30} />
          <h3>{busy}</h3>
          <p>Your board stays ready while we look.</p>
          <button className="button secondary" onClick={onCancelSearch}>
            Cancel search
          </button>
        </div>
      ) : error ? (
        <div className="results-empty">
          <h3>Couldn’t finish this search</h3>
          <p className="error" role="alert">
            {error}
          </p>
          <div className="results-search-actions">
            <button className="button secondary" type="button" onClick={() => onSolve()}>
              Try again
            </button>
            {solveEndgame}
            {solveRecordedMove}
          </div>
        </div>
      ) : resultSet === null ? (
        <div className="results-empty" id={introId} hidden={introCollapsed}>
          <EmptyMoveTiles rules={bingoRules.rules} />
          <h3>{replayOpponent ? "Find moves from the opponent’s rack" : solveEndgame && emptyRackEndgame ? "No opponent endgame" : "A good move starts here."}</h3>
          {replayOpponent ? (
            <p>{replayOpponent.rackComplete ? "Preview and analyze legal plays." : "The opponent’s rack before this move is incomplete."}</p>
          ) : solveEndgame && emptyRackEndgame ? (
            <p>{emptyRackMessage}</p>
          ) : (
            <p>
              Enter the board and your rack.
              <br />
              We’ll find the possibilities.
            </p>
          )}
          <div className="results-search-actions">
            <button
              className={`button ${highlightEndgame ? "secondary" : "primary"}`}
              type="button"
              onClick={() => onSolve()}
              ref={findMovesButton}
              disabled={!hasRack}
            >
              <Sparkles size={16} />
              {findMovesLabel}
            </button>
            {solveEndgame}
            {solveRecordedMove}
          </div>
        </div>
      ) : wordFilter.error ? (
        <div className="results-empty">
          <h3>Invalid search pattern</h3>
          <p className="error" role="alert">{wordFilter.error}</p>
        </div>
      ) : waitingForEndgame ? (
        <div className="results-empty">
          <LoaderCircle className="spin" size={24} aria-hidden="true" />
          <h3 role="status">Estimating endgames…</h3>
          <button
            type="button"
            className="button secondary"
            onClick={() => {
              replyAnalysis.skipEndgameEstimate();
              if (shortlistActive) toggleView("all");
              setSort("score", false, "all");
            }}
          >
            Skip endgame analysis
          </button>
        </div>
      ) : hunterSelected && !hunterResult?.checked ? (
        <div className="results-empty">
          {hunterPending ? (
            <>
              <LoaderCircle className="spin" size={24} aria-hidden="true" />
              {hunterStatus}
              {hunterAction}
            </>
          ) : (
            <>
              <p role="status">{hunter.current?.error ?? (invalid
                ? `Check tile counts before running ${hunterLabel}.`
                : hunterResult?.canContinue
                  ? "Search paused before enough moves could be compared."
                  : hunterResult?.limited
                    ? "The search reached its complexity limit."
                    : bingoStyle === "greedy-bingo"
                      ? "Take a bingo when available, then rank by the chance of a bingo after refilling."
                      : bingoStyle === "triple-play"
                        ? "Rank by points now plus expected points over your next two turns."
                        : bingoStyle === "triple-threat"
                          ? "Take a bingo when available, then weigh points now, the next-turn bingo chance, and open triple-word lanes."
                          : bingoStyle === "premium-lookahead"
                            ? "Rank setups by the expected score of your best play over your next two turns."
                            : bingoStyle === "master"
                            ? masterIdleStatus
                            : "Rank moves by weighted play points now and expected bingo points after the reply. Bingos count in full.")}</p>
              {hunterAction ?? ((!autoMaster || hunter.current?.error || hunter.current?.canceled) && (
                <button type="button" className="button primary" disabled={!hunterKey} onClick={() => hunter.start()}>
                  {autoMaster ? "Try again" : `Run ${hunterLabel}`}
                </button>
              ))}
            </>
          )}
        </div>
      ) : profile && page.error ? (
        <div className="results-empty" role="status"><p>{page.error}</p></div>
      ) : !shortlistActive && page.unavailable ? (
        <div className="results-empty">
          <p role="status">
            Move results are unavailable. Run the search again to reload them.
          </p>
          <button className="button primary" onClick={() => onSolve(true)}>
            {findMovesLabel}
          </button>
        </div>
      ) : pagePending ? (
        <div className="results-empty" role="status">
          <LoaderCircle className="spin" size={24} />
          <p>{profile && !isSimulatedStyle(profile) && !profileRanking
            ? `Ranking moves with ${PLAYER_PROFILE_LABELS[profile]}…`
            : "Loading move list…"}</p>
        </div>
      ) : !total ? (
        <div className="results-empty">
          <Search size={30} />
          <h3>{profile && !filter && !requiredSquares ? "No moves spotted" : totalMoves ? "No matching words" : "No legal moves found"}</h3>
          <p>
            {!totalMoves
              ? "Check your rack and board, or try a different dictionary."
              : requiredSquares
                ? "Change the selected squares or clear the square filter."
                : filter
                  ? "Try a different word or clear the filter."
                  : "Try the All moves view."}
          </p>
        </div>
      ) : (
        <>
          {replyEnabled && (replyAnalysis.invalid || replyAnalysis.error) && (
            <div className="reply-controls" role="status">
              {replyAnalysis.error ?? "Check tile counts for reply analysis."}
            </div>
          )}
          {replyEnabled && <ReplyLimitNotice analysis={replyAnalysis} size={size} />}
          {replyEnabled && (estimateNotice || endgameProgress) && (
            <div className="reply-controls">
              {estimateNotice && <span role="status">{estimateNotice}</span>}
              {endgameProgress && (
                <span
                  role="status"
                  title={[...endgameProgress.limits, endgameProgress.error].filter(Boolean).join("\n") || undefined}
                >
                  {endgameProgress.pending
                    ? `Solving exact lines · ${endgameProgress.checked}/${endgameProgress.total} checked`
                    : `${endgameProgress.ready}/${endgameProgress.total} exact lines ready`}
                  {!!endgameProgress.limits.length &&
                    ` · ${endgameProgress.limits.length} hit a limit`}
                  {endgameProgress.error && " · Background search stopped"}
                </span>
              )}
              {replyAnalysis.canContinueEndgames && (
                <button
                  type="button" className="button secondary"
                  title="Continue each unfinished line for up to 10 more seconds."
                  onClick={replyAnalysis.continueEndgames}
                >
                  Run another 10 seconds
                </button>
              )}
            </div>
          )}
          {replyEnabled && analysisGame && !onBoardOdds && (
            <div className="reply-controls">
              <ReplySettings analysis={replyAnalysis} />
            </div>
          )}
          {hunterResult && (
            <div className="reply-controls">
              {hunterStatus ?? (
                <span role="status">
                  {hunterResult.passRecommended ? "Master recommends passing · " : ""}
                  {hunterResult.checked} candidates checked
                  {hunterResult.canContinue && (hunterResult.ceilingPass ? " · High-ceiling setups ready to check" : " · Provisional")}
                  {hunterResult.ceilings?.length === 0 && !hunterResult.canContinue && " · No high-ceiling setups found"}
                  {hunterResult.finalistsRefined && " · Finalists checked more deeply"}
                  {hunterResult.limited && " · Search limit reached"}
                  {hunter.current?.error && ` · ${hunter.current.error}`}
                </span>
              )}
              {hunterAction}
            </div>
          )}
          {!!hunterResult?.ceilings?.length && (
            <HighCeilingSetups setups={hunterResult.ceilings} selected={locked}
              onPreview={togglePin} onPlay={onPlay ? (move) => { setLocked(null); playCandidate(move); } : undefined} />
          )}
          <div className="result-columns">
            <div className="result-word-heading">
              <ResultSortMenu
                label={sort === "length" ? "LENGTH" : sort === "tiles" ? "TILES" : "WORD"}
                accessibleLabel="Word sort options"
                sortDirection={wordSorted ? sortDirection : undefined}
              >
                {column("Alphabetical", "word", "word")}
                {column("Word length", "length", "word length")}
                {column("Tiles used", "tiles", "tiles used")}
              </ResultSortMenu>
            </div>
            <div className="result-points-heading">
              {canSortAdjusted || profile ? (
                <ResultSortMenu
                  label={sort === "playing-style" ? "STYLE" : sort === "reply-adjusted" ? "ADJ. PTS" : "PTS"}
                  accessibleLabel={profile ? "Sort by playing style or points" : "Sort by points or reply-adjusted points"}
                  sortDirection={pointsSorted ? sortDirection : undefined}
                >
                  {column("Points", "score", "points")}
                  {canSortAdjusted && column("Reply-adjusted points", "reply-adjusted", "reply-adjusted points")}
                  {profile && (
                    <button className="result-column-sort" type="button" aria-pressed={sort === "playing-style"}
                      onClick={() => setSort("playing-style")}>Playing style</button>
                  )}
                </ResultSortMenu>
              ) : (
                column("PTS", "score", "points")
              )}
            </div>
            {showReplyColumn && (
              <div className="result-reply-heading">
                {showEndgameSwing
                  ? column("EST. SWING", "endgame", "estimated endgame swing")
                  : column(
                      "Δ REPLY",
                      "reply",
                      "reply change",
                      !Object.keys(replyDeltas).length,
                    )}
              </div>
            )}
            <div className="result-leave-heading">
              {!endgame && (analysisGame || rackOdds || boardOdds?.checked) ? (
                <ResultSortMenu
                  label={
                    sort === "bingo-draw"
                      ? "DRAW %"
                      : sort === "board-bingo"
                        ? "AFTER %"
                        : "LEAVE"
                  }
                  accessibleLabel="Sort by leave or bingo odds"
                  sortDirection={leaveSorted ? sortDirection : undefined}
                >
                  {column("Rack leave", "leave", "rack leave")}
                  {column(
                    "Bingo draw %",
                    "bingo-draw",
                    "bingo draw odds",
                    !rackOdds || !!rackOdds.error,
                  )}
                  {column(
                    "Bingo after play %",
                    "board-bingo",
                    "bingo odds after play",
                    !boardOdds?.checked,
                  )}
                </ResultSortMenu>
              ) : (
                column("LEAVE", "leave", "rack leave")
              )}
            </div>
            <div className="result-position-heading">
              {column("POS", "position", "position")}
            </div>
          </div>
          <div
            className={`result-scroll${shortlistActive ? " is-shortlist" : ""}`}
            ref={scroller}
            onScroll={(e) => {
              const top = e.currentTarget.scrollTop;
              setScrollPositions((current) => ({ ...current, [view]: { sort, reversed, top } }));
            }}
            aria-label="Suggested moves"
            tabIndex={-1}
          >
            <div
              style={{ height: displayedTotal * moveRowHeight, position: "relative" }}
            >
              {visible.map((m, offset) => {
                const bingo = isBingo(bingoRules, m.tiles.length);
                const bingoBonus = bingoPoints(bingoRules, m.tiles.length);
                const rackChance = rackOdds?.byLeave[m.leave];
                const rackPercent =
                  rackChance === undefined
                    ? undefined
                    : formatOdds(rackChance, !!rackOdds?.exact);
                const boardChance = boardOdds?.byMove[m.id];
                const boardPercent =
                  boardChance &&
                  formatOdds(boardChance.chance, boardChance.exact);
                const risk = analysisGame && defense?.[m.id];
                const reply = replies?.[m.id];
                const extraReason = replyAnalysis.extraReasons[m.id];
                const extraLabel = extraReason === "block" ? "Premium block" :
                  extraReason === "leave" ? "Better leave" : undefined;
                const movePosition = moveLocation(m);
                const adjusted = showAdjustedPoints && reply?.kind === "distribution"
                  ? replyAdjustedPoints(m, reply.difference)
                  : undefined;
                const adjustedLabel = adjusted === undefined
                  ? undefined
                  : Number(adjusted.toFixed(1));
                const utility = page.utilities?.[m.id];
                const peak = utility && "kind" in utility && utility.kind === "premium-lookahead" ? utility : undefined;
                const sampledStyleRank = utility && "visibility" in utility ? utility.rank : undefined;
                const utilityTotal = utility && formatUtility(utility.total);
                const estimate = page.endgame?.[m.id];
                const exactLine = showEndgameSwing
                  ? replyAnalysis.cachedEndgame(m.id)
                  : undefined;
                const length = exactLine && endgameLength(exactLine);
                const actorSwing = exactLine?.spread ?? estimate?.spread;
                const swing = replayOpponent && actorSwing !== undefined ? -actorSwing : actorSwing;
                const exact = !!exactLine || !!estimate?.exact;
                const finalMargin = swing !== undefined && replyScores
                  ? (replayOpponent ? replyScores.opponent - replyScores.you : replyScores.you - replyScores.opponent) + swing
                  : undefined;
                const openingReply = exactLine?.line[1];
                const threat = exactLine
                  ? openingReply && !openingReply.leave && !replyAnalysis.crossplay
                    ? openingReply
                    : undefined
                  : estimate?.reply?.goesOut
                    ? estimate.reply
                    : undefined;
                const threatBingo =
                  !!threat &&
                  isBingo(
                    bingoRules,
                    "tiles" in threat ? threat.tiles.length : replyAnalysis.opponentRack.length,
                  );
                const metricId =
                  (reply || showEndgameSwing) && analysisGame
                    ? `${replyMetricId}-${start + offset}`
                    : undefined;
                const replyPending =
                  (targetIds.has(m.id) &&
                    replyAnalysis.pending &&
                    !(m.id in (replies ?? {}))) ||
                  (!!activeProfileReplies && !activeProfileReplies.done &&
                    profileReplyTargets.has(m.id) && !(m.id in activeProfileReplies.results)) ||
                  (!!replyAnalysis.detail?.pending &&
                    replyAnalysis.detail.key === `reply-histogram:${m.id}`);
                const checkHistogram = !selectingCandidates && replyEnabled && replyAnalysis.canRequestHistogram;
                const sacrifice = topScore === null ? 0 : topScore - m.score;
                const sacrificeLabel =
                  topScore === null
                    ? ", top score unavailable"
                    : sacrifice
                      ? `, ${sacrifice} below top score${rackMarked ? " with rack marks cleared" : ""}`
                      : "";
                const short = shortlistActive
                  ? shortlistById.get(m.id)
                  : undefined;
                const scoreRank = short?.scoreRank ?? page.scoreRanks?.[m.id] ?? headScoreRanks[m.id];
                const scoreRankLabel = scoreRank === undefined ? "" : `Rank ${scoreRank} by points`;
                const selected = selectingCandidates && candidateIds.has(m.id);
                const histogramSelected = histogramSelection?.id === m.id;
                const pinned = locked === m.id || histogramSelected;
                const definitionId = definitions.descriptionId(m.id);
                return (
                  <div
                    className="result-slot"
                    key={m.id}
                    ref={pinned ? pinnedRow : undefined}
                    style={{ top: (start + offset) * moveRowHeight }}
                    onContextMenu={(event) => {
                      if (definitions.ownsContextMenu(event.target)) {
                        event.preventDefault();
                        return;
                      }
                      if (selectingCandidates) return;
                      event.preventDefault();
                      togglePin(m);
                    }}
                    onPointerEnter={(e) => {
                      if (locked || histogramSelection || !canHoverWithMouse(e.pointerType)) return;
                      previewCandidate(m, selectingCandidates);
                      if (
                        !selectingCandidates &&
                        searchId !== undefined &&
                        (reply || exactLine || (compact && replyPending))
                      )
                        setInspectedReply({ move: m, searchId });
                    }}
                    onPointerLeave={(e) => {
                      if (!locked && !histogramSelection && canHoverWithMouse(e.pointerType))
                        onPreview(null);
                    }}
                  >
                    {start + offset === endgameDivider && (
                      <span
                        className="result-endgame-divider"
                        role="separator"
                        aria-label="End of solved endgame lines"
                      />
                    )}
                    <button
                      className={`result-row${bingo ? " bingo" : ""}${preview?.id === m.id || selected || histogramSelected ? " active" : ""}${pinned ? " pinned" : ""}`}
                      aria-pressed={selectingCandidates ? selected : undefined}
                      aria-describedby={definitionId
                        ? [metricId, definitionId].filter(Boolean).join(" ")
                        : metricId}
                      disabled={
                        analyzing &&
                        !selected &&
                        candidates.length >= ANALYSIS_LIMIT
                      }
                      aria-label={`${m.word}, ${m.score} points, ${movePosition} ${m.direction}, ${m.tiles.length} tiles${bingo ? `, bingo, ${bingoBonus}-point bonus included` : ""}${rackPercent ? `, bingo draw ${rackPercent}` : ""}${boardPercent ? `, bingo after your play ${boardPercent}` : ""}${sacrificeLabel}${sampledStyleRank ? `, playing style rank ${sampledStyleRank}` : peak ? `, Future Best ${peak.highest}, rank ${peak.rank} by playing style` : utility ? `, Utility ${utilityTotal}, rank ${utility.rank} by playing style` : adjustedLabel === undefined ? "" : `, ${adjustedLabel} reply-adjusted points`}${short ? `, ${short.reason}${short.detail ? `, ${short.detail}` : ""}` : extraLabel ? `, ${extraLabel}` : ""}${scoreRankLabel ? `, ${scoreRankLabel}` : ""}${histogramSelected ? ", selected for reply details" : ""}`}
                      onPointerDown={(e) => {
                        pointer.current = e.pointerType;
                      }}
                      onFocus={() => {
                        if (!locked && !histogramSelection) previewCandidate(m, selectingCandidates);
                      }}
                      onKeyDown={(event) => {
                        if (selectingCandidates || event.key.toLowerCase() !== "p")
                          return;
                        event.preventDefault();
                        if (!event.repeat) togglePin(m);
                      }}
                      onClick={(e) => {
                        if (selectingCandidates) {
                          toggleCandidate(m);
                          onPreview(m, true);
                          return;
                        }
                        if (histogramSelection) setInspectedReply(undefined);
                        if (onPlay && shouldPlayMove(e.detail, pointer.current, locked === m.id)) {
                          setLocked(null);
                          playCandidate(m);
                        } else {
                          setLocked(m.id);
                          previewCandidate(m);
                        }
                      }}
                    >
                      <span className="result-word result-stack">
                        <span className="result-rank" title={scoreRankLabel} aria-hidden="true">
                          {scoreRank}
                        </span>
                        <span
                          className="result-letters"
                          aria-hidden="true"
                          {...definitions.wordProps(m.word, m.id)}
                        >
                          <MoveLetters
                            move={m}
                            size={size}
                            board={analysisGame?.board}
                            showTileTitles={!definitions.available}
                          />
                        </span>
                        <small
                          className="result-word-detail"
                          title={short?.detail}
                        >
                          {bingo && (
                            <BingoBadge
                              title={`${m.tiles.length === bingoRules.rackSize ? "All " : ""}${m.tiles.length} tiles · +${bingoBonus} bonus included in score`}
                            />
                          )}
                          <span className="result-word-note">
                            {short
                              ? `${short.reason}${short.detail ? ` · ${short.detail}` : ""}`
                              : extraLabel ?? `${m.tiles.length} tile${m.tiles.length !== 1 ? "s" : ""}`}
                            {!short && !extraLabel && m.blanks
                              ? ` · ${m.blanks} blank${m.blanks > 1 ? "s" : ""}`
                              : ""}
                            {!short && !extraLabel && m.crosses.length
                              ? ` · +${m.crosses.length} cross`
                              : ""}
                          </span>
                        </small>
                      </span>
                      <span className="result-score result-stack">
                        <strong>{m.score}</strong>
                        <small
                          className="result-score-delta"
                          title={scoreDeltaHint}
                          data-loss={
                            sacrifice >= 6
                              ? "high"
                              : sacrifice >= 3
                                ? "mid"
                                : sacrifice
                                  ? "low"
                                  : "none"
                          }
                        >
                          {topScore === null ? "—" : signedPoints(-sacrifice)}
                        </small>
                        {utility ? (
                          <small className="result-score-extra">{peak ? `Future Best ${peak.highest}` : sampledStyleRank ? `#${sampledStyleRank}` : `U ${utilityTotal}`}</small>
                        ) : adjustedLabel !== undefined && (
                          <small className="result-score-extra">Adj. {adjustedLabel}</small>
                        )}
                      </span>
                      {showEndgameSwing ? (
                        <span className="result-reply-metric" id={metricId}>
                          {swing !== undefined ? (
                            <span
                              className="reply-cell endgame-estimate"
                              title={`${exact ? "Exact" : "Estimated"} endgame swing ${signedPoints(swing)}${threat ? `. ${replayOpponent ? "You" : "Opponent"} can go out with ${threat.word} for ${threat.score} points.` : ""}`}
                            >
                              <strong
                                className={scoreTone(swing) ?? "reply-neutral"}
                              >
                                {!exact && "≈"}
                                {signedPoints(swing)}
                                {threatBingo && finalMargin === undefined && (
                                  <BingoBadge className="endgame-threat-badge" />
                                )}
                              </strong>
                              {finalMargin !== undefined ? (
                                <small
                                  className={scoreTone(finalMargin) ?? "reply-neutral"}
                                  title={exact ? "Final margin" : "Estimated final margin"}
                                >
                                  {finalMarginLabel(finalMargin)}
                                </small>
                              ) : threat && (
                                <small
                                  className={
                                    threatBingo ? "bingo-move-word" : "value-bad"
                                  }
                                >
                                  <DefinitionWord word={threat.word} /> out
                                </small>
                              )}
                              {length && (
                                <small
                                  className="reply-neutral endgame-ply-count"
                                  title={length.expanded}
                                >
                                  {length.compact}
                                </small>
                              )}
                            </span>
                          ) : (
                            <span
                              className="reply-neutral"
                              title="Endgame swing unavailable"
                            >
                              —
                            </span>
                          )}
                        </span>
                      ) : (
                        reply &&
                        analysisGame && (
                          <span className="result-reply-metric" id={metricId}>
                            <ReplyCell
                              move={m}
                              result={reply}
                              scores={replyScores}
                            />
                          </span>
                        )
                      )}
                      <span className="result-leave">
                        <span>{m.leave || "—"}</span>
                        {!endgame && (analysisGame || rackOdds) && (
                          <strong
                            className="result-draw-odds"
                            title="Chance the refilled rack spells a full-length word"
                          >
                            <span className="result-odds-label">Draw</span>{" "}
                            {rackPercent ?? (rackOddsPending ? "…" : "—")}
                          </strong>
                        )}
                        {boardChance && boardPercent && (
                          <span
                            className="result-board-odds"
                            title={
                              boardChance.samples
                                ? `${boardOddsTitle} · ${boardChance.samples} sampled refills`
                                : boardOddsTitle
                            }
                          >
                            <span className="result-odds-label">After</span>{" "}
                            {boardPercent}
                          </span>
                        )}
                      </span>
                      <span className="result-coordinate">
                        {moveLocation(m)}
                      </span>
                    </button>
                    {analysisGame &&
                      scoreTooltip.trigger(
                        m,
                        `${sampledStyleRank ? "Style" : utility ? "Utility" : "Score"} breakdown for ${m.word} at ${moveLocation(m)} ${m.direction}`,
                      )}
                    {!showEndgameSwing && replyPending && (
                      <span
                        className="result-defense-action result-reply-pending"
                        role="img"
                        aria-label={`Checking replies after ${m.word}`}
                      >
                        <LoaderCircle
                          size={14}
                          className="spin"
                          aria-hidden="true"
                        />
                      </span>
                    )}
                    {!showEndgameSwing && !reply && !replyPending && (risk || checkHistogram) && (
                      <div className="result-defense-action result-reply-actions">
                        {risk && (
                          <PremiumRiskButton
                            defense={risk}
                            size={size}
                            moveLabel={`${m.word} at ${movePosition} ${m.direction}`}
                            chanceFor={premiumReplyChance}
                            onClick={() =>
                              setInspectedDefense({ move: m, risk, key: analysisKey })
                            }
                          />
                        )}
                        {checkHistogram && (
                          <button
                            type="button"
                            className="icon-button result-histogram-trigger"
                            aria-label={`Check reply histogram for ${m.word} at ${movePosition} ${m.direction}`}
                            title="Check reply histogram"
                            data-move-preview-action
                            onClick={() => checkReplyHistogram(m)}
                          >
                            <ChartNoAxesCombined size={15} aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            {hiddenMoves > 0 && (
              <div className="result-more">
                <button
                  className="button secondary"
                  type="button"
                  data-move-preview-action
                  onClick={() => {
                    setExpandedSearchId(searchId);
                    scroller.current?.focus({ preventScroll: true });
                  }}
                >
                  Show all moves ({hiddenMoves.toLocaleString()} more)
                </button>
              </div>
            )}
          </div>
        </>
      )}
      <footer className="results-foot">
        {analyzing ? (
          <span>Choose up to three moves to analyze</span>
        ) : !selectingEndgames && (
          <>
            <span className="hover-hint">
              Hover to preview · right-click or P to pin/unpin{onPlay && " · click to play"}
            </span>
            <span className="tap-hint">
              Tap to preview{onPlay && " · tap again to play"}
              {showList && definitions.touch && " · hold the word to define"}
            </span>
          </>
        )}
        {replyAnalysis.pending ? (
          <span title="Checking opponent replies">
            Replies {replyAnalysis.target.filter(({ id }) => id in (replyAnalysis.results ?? {})).length}/
            {replyAnalysis.target.length}
          </span>
        ) : activeProfileReplies && !activeProfileReplies.done ? (
          <span role="status" title="Checking replies to playing style suggestions">
            Replies {activeProfileReplies.target.filter(({ id }) => id in activeProfileReplies.results).length}/
            {activeProfileReplies.target.length}
          </span>
        ) : !endgame && boardOddsProgress ? (
          <span role="status" title="Checking bingo odds after your play">
            Bingo {boardOddsProgress.checked}/{boardOddsProgress.total}
          </span>
        ) : !endgame && rackOddsPending ? (
          <span role="status">Calculating bingo draws…</span>
        ) : defenseProgress ? (
          <span title="Checking premium replies">Risk {defenseProgress}</span>
        ) : (
          viewTiming && <MoveTimingButton timing={viewTiming} />
        )}
      </footer>
      {analysisGame && preview && premiumLine && (
        <section className="inline-reply premium-line" aria-label={`Highest-scoring continuation after ${preview.word}`}
          data-move-preview-action>
          <h3>Highest-scoring continuation</h3>
          <PremiumLookaheadDetails key={`${timingKey}:${preview.id}`} game={analysisGame} line={premiumLine} />
        </section>
      )}
      {analysisGame && !premiumLine && replyMove && (replyLine || replyDetail || requestedHistogram) && (
        <section
          className={`inline-reply${compact && replyDetail?.kind === "distribution" ? " compact-reply" : ""}`}
          aria-label={`Reply after ${replyMove.word}`}
          data-move-preview-action
        >
          <h3 className={replyLine ? "optimal-reply-title" : undefined}>
            <span>Reply after <MoveWord move={replyMove} rules={analysisGame.template} /></span>
            {replyLength && (
              <span className="exact-reply-metadata">
                <span className="optimal-reply-badge"><Check size={13} aria-hidden="true" /> Exact line</span>
                <small>{replyLength.expanded}</small>
              </span>
            )}
          </h3>
          {replyLine ? (
            <OptimalReplyDetails
              key={replyMove.id}
              game={analysisGame}
              line={replyLine}
              opponentRack={replyAnalysis.opponentRack}
              opponentOpening={!!replayOpponent}
              definitions={definitions}
            />
          ) : replyDetail ? (
            <ReplyPreview
              game={analysisGame}
              move={replyMove}
              result={replyDetail}
              defense={defense?.[replyMove.id]}
              analysis={replyAnalysis}
              onHeatmap={() => openHeatmap(replyMove)}
            />
          ) : <ReplyHistogramStatus detail={requestedHistogram} size={size} />}
        </section>
      )}
      {scoreTooltip.popup}
      {localDefinitions.popup}
      {analysisGame && defenseDetail && (
        <PremiumDefense
          game={analysisGame}
          move={defenseDetail.move}
          defense={defense?.[defenseDetail.move.id] ?? defenseDetail.risk}
          opponentRackSize={opponentRackSize}
          onClose={() => setInspectedDefense(undefined)}
        />
      )}
      {analysisGame &&
        heatmapMove &&
        heatmapResult?.kind === "distribution" &&
        replyAnalysis.reference && (
          <ReplyHeatmapDialog
            game={analysisGame}
            move={heatmapMove}
            result={heatmapResult}
            reference={replyAnalysis.reference}
            pending={heatmapDetail?.pending}
            error={heatmapDetail?.error}
            limit={heatmapDetail?.limit}
            onClose={() => setHeatmap(undefined)}
            onRetry={() => openHeatmap(heatmapMove)}
          />
        )}
    </section>
  );
}
