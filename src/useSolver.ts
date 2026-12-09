import { gameAnalysisTemplate } from "./game-analysis-template";
import { isSimulatedStyle, type SimulatedStyle } from "../shared/simulated-styles";
import type { HunterProgress } from "./parallel-bingo-hunter";
import { useCallback, useEffect, useRef, useState } from "react";
import { alphabetFor } from "../shared/alphabet";
import type { Game, Move } from "../shared/model";
import type { BoardOddsResult, RackOdds } from "../shared/bingo-odds";
import type { DefenseResults } from "../shared/premium-defense";
import type { PlayerProfile } from "../shared/player-profiles";
import type { ExchangeAdvice } from "../shared/exchange-advice";
import { rackSlotsForLetters } from "../shared/rack-entry";
import type { ExchangeAdviceMessage, PracticeRequest } from "./practice.worker";
import type {
  EndgameRanking,
  MovePage,
  MoveQuery,
  MoveResults,
  RequiredSquares,
  ShortlistOptions,
} from "../shared/move-results";
import { MOVE_CACHE_LIMIT, profileQueryKey, styleScorelessTurns } from "../shared/move-results";
import type { ShortlistEntry } from "../shared/move-shortlist";
import type { HunterOptions, SolverMessage, SolverRequest } from "./solver-messages";
import type { EndgameSettings } from "../shared/endgame";
import type { InitialAnalysisTiming, MoveTiming, SolverStages } from "./move-timing";
import type { ReplyCandidate } from "../shared/reply-candidates";

type Snapshot = {
  results: MoveResults | null;
  warnings: string[];
  startedAt?: number;
  stages?: SolverStages;
  timing?: MoveTiming;
  rackOdds?: RackOdds;
  defense?: DefenseResults;
  replyCandidates?: ReplyCandidate[] | null;
  boardOdds?: BoardOddsResult;
  exchangeAdvice?: Omit<ExchangeAdvice, "slots"> & { tiles: string };
};
const styleChoiceKey = (searchId: number, profile: PlayerProfile, bag: number, seed: number, sample: number, scorelessTurns?: number) =>
  `${searchId}:${profileQueryKey({
    profile, profileBagSize: bag, profileSeed: seed, profileSample: sample,
    profileScorelessTurns: styleScorelessTurns(profile, bag, scorelessTurns),
  })}`;
const styleRunKey = (gameId: string, style: SimulatedStyle) =>
  `tilemaxx:ran-style:${style}:${gameId}`;

const emptySnapshot: Snapshot = { results: null, warnings: [] };
type QueryReply = Extract<
  SolverMessage,
  { kind: "page" | "move-coverage" | "shortlist" | "endgame" | "bingo-hunter" }
>;
export type RankEndgame = (
  searchId: number,
  game: Game,
  settings: EndgameSettings,
  signal: AbortSignal,
) => Promise<EndgameRanking | undefined>;
export type RunBingoHunter = (
  searchId: number, options: HunterOptions, signal: AbortSignal,
  progress: (value: HunterProgress) => void,
) => Promise<Extract<SolverMessage, { kind: "bingo-hunter" }> | undefined>;
export type BoardOddsProgress = Omit<BoardOddsResult, "byMove">;

export function useSolver(positionKey: string, game: Game | undefined, prepareWordList: boolean) {
  const [snapshot, setSnapshot] = useState<Snapshot>(emptySnapshot);
  const [snapshotKey, setSnapshotKey] = useState(positionKey);
  const [resultsClosed, setResultsClosed] = useState(false);
  const [styleChoices, setStyleChoices] = useState(new Map<string, NonNullable<MovePage["styleChoice"]>>());
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [rackOddsPending, setRackOddsPending] = useState(false);
  const [defenseProgress, setDefenseProgress] = useState<number>();
  const [boardOddsProgress, setBoardOddsProgress] = useState<BoardOddsProgress>();
  const [liveBoardOdds, setLiveBoardOdds] = useState<BoardOddsResult>();
  const [boardOddsError, setBoardOddsError] = useState("");
  const [exchangeAdvicePending, setExchangeAdvicePending] = useState(false);
  const [queriesPending, setQueriesPending] = useState(false);
  const worker = useRef<Worker | null>(null);
  const oddsWorker = useRef<Worker | null>(null);
  const exchangeWorker = useRef<Worker | null>(null);
  const nextId = useRef(0);
  const solving = useRef<number | undefined>(undefined);
  const startedAt = useRef(0);
  const visibleSearch = useRef<number | undefined>(undefined);
  const freshStyleSearch = useRef<number | undefined>(undefined);
  const lastStyleRuns = useRef(new Map<string, number>());
  const queries = useRef(new Map<number, (message?: QueryReply) => void>());
  const hunterProgress = useRef(new Map<number, (value: HunterProgress) => void>());
  const saved = useRef(new Map<string, Snapshot>());
  const restore = useRef<string | null>(null);

  function clearQueries() {
    for (const complete of queries.current.values()) complete();
    queries.current.clear();
    setQueriesPending(false);
  }

  function stopExchangeAdvice() {
    exchangeWorker.current?.terminate();
    exchangeWorker.current = null;
    setExchangeAdvicePending(false);
  }

  function checkExchange(
    {
      dictionaryId,
      ...exchange
    }: NonNullable<Extract<SolverMessage, { kind: "moves" }>["exchange"]>,
    searchId: number,
  ) {
    const started = performance.now();
    function finish(advice?: ExchangeAdvice) {
      stopExchangeAdvice();
      const elapsed = performance.now() - started;
      const exchangeAdvice = advice && {
        tiles: advice.slots.map((slot) => exchange.rack[slot]).join(""),
        edge: advice.edge,
        comparedWith: advice.comparedWith,
      };
      setSnapshot((current) =>
        current.results?.searchId === searchId && current.stages
          ? {
              ...current,
              exchangeAdvice,
              stages: { ...current.stages, exchangeAdvice: elapsed },
            }
          : current,
      );
    }
    try {
      const active = new Worker(
        new URL("./practice.worker.ts", import.meta.url),
        {
          type: "module",
        },
      );
      exchangeWorker.current = active;
      setExchangeAdvicePending(true);
      active.onmessage = ({ data }: MessageEvent<ExchangeAdviceMessage>) => {
        if (exchangeWorker.current !== active) return;
        finish("result" in data ? data.result : undefined);
      };
      active.onerror = () => {
        if (exchangeWorker.current === active) finish();
      };
      active.postMessage({
        kind: "exchange-advice",
        dictionaryId,
        exchange,
      } satisfies PracticeRequest);
    } catch {
      finish();
    }
  }

  function stopBoardOdds() {
    oddsWorker.current?.terminate();
    oddsWorker.current = null;
    setBoardOddsProgress(undefined);
    setLiveBoardOdds(undefined);
  }

  function stopSearch() {
    const id = solving.current;
    if (id === undefined) return;
    solving.current = undefined;
    if (visibleSearch.current === undefined && !saved.current.size) {
      worker.current?.terminate();
      worker.current = null;
      clearQueries();
    } else {
      worker.current?.postMessage({
        kind: "cancel",
        searchId: id,
      } satisfies SolverRequest);
      if (id !== visibleSearch.current) discard(id);
    }
    setBusy("");
    setRackOddsPending(false);
    setDefenseProgress(undefined);
  }

  function discard(searchId: number | undefined) {
    if (
      searchId === undefined ||
      Array.from(saved.current.values()).some(
        (item) => item.results?.searchId === searchId,
      )
    )
      return;
    worker.current?.postMessage({
      kind: "discard",
      searchId,
    } satisfies SolverRequest);
  }

  function replaceResults(next = emptySnapshot) {
    stopSearch();
    stopBoardOdds();
    stopExchangeAdvice();
    freshStyleSearch.current = undefined;
    const previous = visibleSearch.current;
    visibleSearch.current = next.results?.searchId;
    if (previous !== visibleSearch.current) discard(previous);
    setSnapshotKey(positionKey);
    setSnapshot(next);
    setResultsClosed(false);
    setBusy("");
    setError("");
    setRackOddsPending(false);
    setDefenseProgress(undefined);
    setBoardOddsError("");
  }

  useEffect(() => {
    const restored =
      restore.current === positionKey
        ? saved.current.get(positionKey)
        : undefined;
    restore.current = null;
    replaceResults(restored);
  }, [positionKey]);

  useEffect(
    () => () => {
      worker.current?.terminate();
      oddsWorker.current?.terminate();
      stopExchangeAdvice();
      worker.current = oddsWorker.current = null;
      clearQueries();
    },
    [],
  );

  function startWorker() {
    if (worker.current) return worker.current;
    const active = new Worker(new URL("./solver.worker.ts", import.meta.url), {
      type: "module",
    });
    worker.current = active;
    active.onmessage = ({ data: message }: MessageEvent<SolverMessage>) => {
      if (worker.current !== active) return;
      if (message.kind === "bingo-hunter-progress") {
        hunterProgress.current.get(message.id)?.(message.progress);
        return;
      }
      if (
        message.kind === "bingo-hunter" ||
        message.kind === "page" ||
        message.kind === "move-coverage" ||
        message.kind === "shortlist" ||
        message.kind === "endgame"
      ) {
        const complete = queries.current.get(message.id);
        queries.current.delete(message.id);
        if (!queries.current.size) setQueriesPending(false);
        complete?.(message);
        return;
      }
      if (message.id !== solving.current) return;
      switch (message.kind) {
        case "solve-status":
          setBusy(message.status);
          break;
        case "solve-error":
          solving.current = undefined;
          setError(message.error);
          setBusy("");
          break;
        case "moves": {
          discard(visibleSearch.current);
          visibleSearch.current = message.id;
          const { results, warnings, stages, exchange } = message;
          setSnapshot({
            results,
            warnings,
            stages,
            startedAt: startedAt.current,
            replyCandidates: message.replyCandidatesPending ? null : undefined,
          });
          setBusy("");
          if (exchange) checkExchange(exchange, message.id);
          const pending = results.total > 0;
          setRackOddsPending(pending);
          setDefenseProgress(pending && !message.solo ? 0 : undefined);
          if (!pending) solving.current = undefined;
          break;
        }
        case "defense":
          if (message.defense || message.elapsed !== undefined || message.replyCandidates)
            setSnapshot((current) => ({
              ...current,
              defense: message.defense ?? current.defense,
              replyCandidates: message.replyCandidates ?? current.replyCandidates,
              stages: current.stages && {
                ...current.stages,
                premiumReplies: message.elapsed,
              },
            }));
          if (message.elapsed !== undefined) setDefenseProgress(undefined);
          break;
        case "defense-progress":
          setDefenseProgress(message.checked);
          break;
        case "rack-odds":
          solving.current = undefined;
          setRackOddsPending(false);
          setSnapshot((current) => ({
            ...current,
            rackOdds: message.odds,
            stages: current.stages && {
              ...current.stages,
              bingoDraws: message.elapsed,
            },
          }));
          break;
      }
    };
    active.onerror = () => {
      if (worker.current !== active) return;
      const hadSearch = solving.current !== undefined || visibleSearch.current !== undefined;
      active.terminate();
      worker.current = null;
      solving.current = visibleSearch.current = undefined;
      saved.current.clear();
      clearQueries();
      setSnapshot(emptySnapshot);
      setBusy("");
      setRackOddsPending(false);
      setDefenseProgress(undefined);
      if (hadSearch) setError("The solver stopped unexpectedly. Try again.");
    };
    return active;
  }

  const dictionaryId = game?.dictionaryId;
  const dictionaryRules = alphabetFor(game?.template.rules).rules;
  useEffect(() => {
    if (!prepareWordList || !dictionaryId) return;
    try {
      startWorker().postMessage({
        kind: "prepare-dictionary", dictionaryId, rules: dictionaryRules,
      } satisfies SolverRequest);
    } catch {
      // An explicit search can retry worker setup and display a failure.
    }
  }, [prepareWordList, dictionaryId, dictionaryRules]);

  function solve(game: Game, reload = false) {
    if (
      busy ||
      (solving.current !== undefined &&
        solving.current !== visibleSearch.current)
    )
      return false;
    setResultsClosed(false);
    if (!reload && !error && snapshotKey === positionKey && snapshot.results)
      return false;
    stopSearch();
    stopBoardOdds();
    stopExchangeAdvice();
    startedAt.current = performance.now();
    setError("");
    setBusy("Finding moves…");
    setSnapshot((current) => ({
      ...current,
      rackOdds: undefined,
      defense: undefined,
      boardOdds: undefined,
      exchangeAdvice: undefined,
      startedAt: undefined,
      timing: undefined,
    }));
    setBoardOddsError("");
    const id = ++nextId.current;
    try {
      const active = startWorker();
      solving.current = id;
      freshStyleSearch.current = id;
      const { dictionaryId, board, rack, excludedRackSlots, requiredRackSlots } = game;
      const template = gameAnalysisTemplate(game);
      active.postMessage({
        id,
        kind: "solve",
        ...(game.solo && { solo: game.solo }),
        dictionaryId,
        board,
        rack,
        excludedRackSlots,
        requiredRackSlots,
        template,
      } satisfies SolverRequest);
      return true;
    } catch {
      stopSearch();
      setBusy("");
      setError("The solver could not start. Try again.");
      return false;
    }
  }

  function runBoardOdds(game: Game, candidates: Move[], bagSize: number, workerLimit: number) {
    if (
      solving.current !== undefined ||
      oddsWorker.current ||
      !candidates.length
    )
      return;
    const started = performance.now();
    const searchId = visibleSearch.current;
    setSnapshot((current) => ({ ...current, boardOdds: undefined }));
    setBoardOddsError("");
    const total = candidates.length;
    setBoardOddsProgress({ checked: 0, total, bagSize });
    function finish(odds?: BoardOddsResult, error = "") {
      stopBoardOdds();
      const elapsed = performance.now() - started;
      setSnapshot((current) =>
        current.results?.searchId === searchId
          ? {
              ...current,
              boardOdds: odds,
              stages: current.stages && { ...current.stages, boardBingo: elapsed },
            }
          : current,
      );
      setBoardOddsError(error);
    }
    try {
      const active = new Worker(
        new URL("./solver.worker.ts", import.meta.url),
        {
          type: "module",
        },
      );
      oddsWorker.current = active;
      const id = ++nextId.current;
      active.onmessage = ({ data: message }: MessageEvent<SolverMessage>) => {
        if (oddsWorker.current !== active || message.id !== id) return;
        if (message.kind === "board-odds-progress") {
          const { checked, moveId, odds } = message;
          setBoardOddsProgress({ checked, total, bagSize });
          setLiveBoardOdds((current) => ({
            checked,
            total,
            bagSize,
            byMove: { ...current?.byMove, [moveId]: odds },
          }));
        } else if (message.kind === "board-odds") {
          finish(message.odds, message.error);
        }
      };
      active.onerror = () => {
        if (oddsWorker.current !== active) return;
        finish(undefined, "The board check stopped unexpectedly. Try again.");
      };
      const { dictionaryId, board, rack } = game;
      const template = gameAnalysisTemplate(game);
      active.postMessage({
        id,
        kind: "board-odds",
        workerLimit,
        dictionaryId,
        board,
        rack,
        template,
        candidates,
        bagSize,
      } satisfies SolverRequest);
    } catch {
      finish(undefined, "The board check could not start. Try again.");
    }
  }

  const query = useCallback(
    (
      request:
        | Omit<Extract<SolverRequest, { kind: "page" }>, "id">
        | Omit<Extract<SolverRequest, { kind: "move-coverage" }>, "id">
        | Omit<Extract<SolverRequest, { kind: "shortlist" }>, "id">
        | Omit<Extract<SolverRequest, { kind: "endgame" }>, "id">
        | Omit<Extract<SolverRequest, { kind: "bingo-hunter" }>, "id">,
      signal?: AbortSignal,
      progress?: (value: HunterProgress) => void,
    ) =>
      new Promise<QueryReply | undefined>((resolve) => {
        const active = worker.current;
        if (!active || signal?.aborted) return resolve(undefined);
        const id = ++nextId.current;
        function complete(message?: QueryReply) {
          hunterProgress.current.delete(id);
          signal?.removeEventListener("abort", onAbort);
          resolve(message);
        }
        function onAbort() {
          if (!queries.current.delete(id)) return;
          if (!queries.current.size) setQueriesPending(false);
          complete();
          active?.postMessage({
            kind: request.kind === "bingo-hunter" ? "cancel-bingo-hunter" : "cancel-endgame",
            id,
          } satisfies SolverRequest);
        }
        queries.current.set(id, complete);
        if (progress) hunterProgress.current.set(id, progress);
        signal?.addEventListener("abort", onAbort, { once: true });
        setQueriesPending(true);
        try {
          active.postMessage({ ...request, id });
        } catch {
          queries.current.delete(id);
          if (!queries.current.size) setQueriesPending(false);
          complete();
        }
      }),
    [],
  );
  const page = useCallback(
    async (
      searchId: number,
      options: MoveQuery,
    ): Promise<MovePage | undefined> => {
      const result = await query({ kind: "page", searchId, query: options });
      const page = result?.kind === "page" ? result.page : undefined;
      const { profile, profileBagSize = 0, profileSeed = 0, profileSample = 0 } = options;
      const choice = !page?.error && page?.styleChoice;
      if (profile && !isSimulatedStyle(profile) && choice) {
        const key = styleChoiceKey(searchId, profile, profileBagSize, profileSeed, profileSample, options.profileScorelessTurns);
        setStyleChoices((current) => {
          if (current.has(key)) return current;
          const next = new Map(current);
          next.set(key, choice);
          if (next.size > 3 * MOVE_CACHE_LIMIT) next.delete(next.keys().next().value!);
          return next;
        });
      }
      return page;
    },
    [query],
  );
  const shortlist = useCallback(
    async (
      searchId: number,
      options: ShortlistOptions,
    ): Promise<ShortlistEntry[] | undefined> => {
      const result = await query({ kind: "shortlist", searchId, options });
      return result?.kind === "shortlist" ? result.shortlist : undefined;
    },
    [query],
  );
  const moveCoverage = useCallback(async (searchId: number, squares: RequiredSquares) => {
    const result = await query({ kind: "move-coverage", searchId, squares });
    return result?.kind === "move-coverage" ? result.coverage : undefined;
  }, [query]);
  const rankEndgame = useCallback<RankEndgame>(
    async (searchId, game, settings, signal) => {
      const { dictionaryId, board, rack } = game;
      const template = gameAnalysisTemplate(game);
      const result = await query(
        {
          kind: "endgame",
          searchId,
          dictionaryId,
          board,
          rack,
          template,
          ...settings,
        },
        signal,
      );
      return result?.kind === "endgame" ? result.ranking : undefined;
    },
    [query],
  );

  const masterPass = useRef<{
    searchId: number;
    bagSize: number;
    scorelessTurns: HunterOptions["scorelessTurns"];
    opponentHasFinalTurn: HunterOptions["opponentHasFinalTurn"];
    explanation: NonNullable<Extract<SolverMessage, { kind: "bingo-hunter" }>["summary"]>["passExplanation"];
  }>(undefined);
  const gameId = game?.id;
  const canAutoRunStyle = useCallback((style: SimulatedStyle, searchId: number) => {
    if (!gameId || freshStyleSearch.current !== searchId) return false;
    const key = styleRunKey(gameId, style);
    const previous = lastStyleRuns.current.get(key);
    if (previous !== undefined) return searchId > previous;
    try {
      return localStorage.getItem(key) === "true";
    } catch {
      return false;
    }
  }, [gameId]);
  const runBingoHunter = useCallback<RunBingoHunter>(async (searchId, options, signal, progress) => {
    const { style } = options;
    if (gameId && style && style !== "master") {
      const key = styleRunKey(gameId, style);
      lastStyleRuns.current.set(key, searchId);
      try {
        localStorage.setItem(key, "true");
      } catch {
        // The in-memory record still allows later searches in this tab.
      }
    }
    const result = await query({ kind: "bingo-hunter", searchId, ...options }, signal, progress);
    if (!signal.aborted && result?.kind === "bingo-hunter" && style === "master") {
      const { bagSize, scorelessTurns, opponentHasFinalTurn } = options;
      masterPass.current = {
        searchId, bagSize, scorelessTurns, opponentHasFinalTurn, explanation: result.summary?.passExplanation,
      };
    }
    return result?.kind === "bingo-hunter" ? result : undefined;
  }, [gameId, query]);

  function rememberResults() {
    if (!snapshot.results) return;
    const cache = saved.current;
    const old = cache.get(positionKey);
    cache.delete(positionKey);
    cache.set(positionKey, { ...snapshot, startedAt: undefined });
    if (old?.results?.searchId !== visibleSearch.current)
      discard(old?.results?.searchId);
    if (cache.size > MOVE_CACHE_LIMIT) {
      const key = cache.keys().next().value!;
      const dropped = cache.get(key);
      cache.delete(key);
      discard(dropped?.results?.searchId);
    }
  }

  function finishTiming(
    searchId: number,
    stoppedAt: number,
    analysis: InitialAnalysisTiming,
  ) {
    setSnapshot((current) => {
      if (
        current.results?.searchId !== searchId ||
        current.startedAt === undefined ||
        !current.stages
      )
        return current;
      return {
        ...current,
        startedAt: undefined,
        timing: {
          total: stoppedAt - current.startedAt,
          solver: current.stages,
          ...analysis,
        },
      };
    });
  }

  const current = snapshotKey === positionKey ? snapshot : emptySnapshot;
  const shown = resultsClosed ? emptySnapshot : current;
  const computing = !!(
    busy ||
    rackOddsPending ||
    defenseProgress !== undefined ||
    boardOddsProgress ||
    exchangeAdvicePending
  );
  const recommendation = shown.exchangeAdvice;
  const slots = game && recommendation && rackSlotsForLetters(game, recommendation.tiles);
  return {
    ...shown,
    searchResults: current.results,
    replyCandidates: current.replyCandidates,
    startedAt: current.startedAt,
    exchangeAdvice: slots && recommendation ? {
      slots: slots.sort((a, b) => a - b),
      edge: recommendation.edge,
      comparedWith: recommendation.comparedWith,
    } : undefined,
    boardOdds:
      shown.boardOdds ??
      (!resultsClosed && snapshotKey === positionKey ? liveBoardOdds : undefined),
    busy,
    calculating: computing || queriesPending,
    initialCalculating: computing,
    error,
    rackOddsPending,
    defenseProgress,
    boardOddsProgress,
    boardOddsError,
    solve,
    cancelSearch: stopSearch,
    closeResults(repliesFinished: boolean) {
      freshStyleSearch.current = undefined;
      if (current.results && !error && !computing && repliesFinished)
        setResultsClosed(true);
      else replaceResults();
    },
    page,
    moveCoverage,
    styleChoice(searchId: number, profile: PlayerProfile, bag: number, seed: number, sample: number, scorelessTurns?: number) {
      return styleChoices.get(styleChoiceKey(searchId, profile, bag, seed, sample, scorelessTurns));
    },
    shortlist,
    rankEndgame,
    runBingoHunter,
    canAutoRunStyle,
    masterPass(searchId: number | undefined, bagSize: number, scorelessTurns: number | undefined, opponentHasFinalTurn?: boolean) {
      const saved = masterPass.current;
      if (saved && saved.searchId === searchId && saved.bagSize === bagSize &&
        saved.scorelessTurns === scorelessTurns && saved.opponentHasFinalTurn === opponentHasFinalTurn)
        return saved.explanation;
    },
    runBoardOdds,
    finishTiming,
    cancelBoardOdds: stopBoardOdds,
    rememberResults,
    restoreOnUndo: (key: string) => {
      restore.current = key;
    },
  };
}
