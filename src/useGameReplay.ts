import { gameAnalysisTemplate } from "./game-analysis-template";
import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from "react";
import { gameReplayTimeline, hasRecordedMoves, replayGamePosition } from "../shared/game-replay";
import type { Game } from "../shared/model";
import { profileWordHash } from "../shared/player-profiles";
import { endgameStreaks } from "../shared/endgame";
import { crossplayTurnsRemaining, summarizeRecordedBoardPlay } from "../shared/game-scoring";
import { useReplayStyleAnalysis, type ReplayStylePosition } from "./useReplayStyleAnalysis";

const STEP_MS = 1100;
type Timeline = ReturnType<typeof gameReplayTimeline>;

type Session = {
  source: Game;
  timeline: Timeline;
  index: number;
  playing: boolean;
  showRecorded: boolean;
  showAlternative?: boolean;
  trial?: Game;
  returnFocus: HTMLElement | null;
};

export function useGameReplay(
  game: Game | undefined,
  shortcutsEnabled: boolean,
  move: number | undefined,
  setMove: (move: number | undefined, replace?: boolean) => void,
) {
  const [session, setSession] = useState<Session>();
  const focusAfterClose = useRef<HTMLElement | null>(null);
  const available = useMemo(() => !!game && hasRecordedMoves(game), [game]);
  const linked = move !== undefined;
  const savedTimeline = useMemo(() => {
    if (game && available && (game.archived || linked)) return gameReplayTimeline(game);
  }, [game, available, linked]);
  const activeSession = session && game && session.source.id === game.id &&
    session.source.archived === game.archived && session.index === move ? session : undefined;
  const current = activeSession && game && savedTimeline && activeSession.source.opponentRacks !== game.opponentRacks
    ? { ...activeSession, source: game, timeline: savedTimeline }
    : activeSession ?? (game && savedTimeline && {
    source: game,
    timeline: savedTimeline,
    index: move === undefined ? savedTimeline.frames.length : Math.min(move, savedTimeline.frames.length - 1),
    playing: false,
    showRecorded: move !== undefined && move > 0,
    returnFocus: null,
  });
  const timeline = current?.timeline;
  const recordedCount = timeline ? timeline.frames.length - 1 : 0;
  const last = recordedCount + (game?.archived ? 1 : 0);
  const index = current?.index ?? 0;
  const historical = !!current && index <= recordedCount;
  const frame = timeline?.frames[Math.min(index, recordedCount)];
  const trial = historical ? current?.trial : undefined;
  const lastPlay = useMemo(() => {
    if (!historical || !frame?.move || !timeline) return null;
    if (!trial) return summarizeRecordedBoardPlay(frame.move, frame.position, frame.template);
    if (index === timeline.scoreStart + 1) return null;
    const previous = timeline.frames[index - 1];
    if (!previous?.move || (!previous.move.action && !trial.board.some(Boolean)) ||
      previous.position?.tiles.some(({ index, letter }) => trial.board[index] !== letter)) return null;
    return summarizeRecordedBoardPlay(previous.move, previous.position, trial.template);
  }, [historical, frame, timeline, index, trial]);
  const playing = !!current?.playing;
  const setup = useMemo(() => {
    if (!historical || !frame || !timeline || !current?.source) return;
    const before = index === timeline.scoreStart + 1 ? undefined : timeline.frames[index - 1];
    const previousTurns = timeline.frames.slice(Math.max(timeline.scoreStart + 1, index - 3), index);
    return replayGamePosition(current.source, frame, before?.scores ?? { you: 0, opponent: 0 }, index, previousTurns);
  }, [historical, frame, timeline, index, current?.source]);
  const position = setup?.game;
  const streak = position && endgameStreaks[position.template.rules];
  let scorelessTurns = 0;
  if (timeline && streak) {
    for (let previous = index - 1; previous > timeline.scoreStart; previous--) {
      const move = timeline.frames[previous].move;
      if (!move || (streak.passesOnly ? move.action?.kind !== "pass" : move.score > 0)) break;
      if (scorelessTurns === streak.limit - 1) break;
      scorelessTurns++;
    }
  }
  const legacyPlacement = historical && frame?.move && !frame.move.action && !frame.move.styleExplanation;
  const reanalysisPosition = useMemo((): ReplayStylePosition | undefined => {
    if (!legacyPlacement || trial || !setup || !frame?.position?.tiles.length || !frame.move ||
      !frame.bag || frame.bag.invalid || setup.rackLayout.incomplete || !current?.source || !timeline) return;
    const { board, rack, dictionaryId, solo, excludedRackSlots, requiredRackSlots, scoring } = setup.game;
    const template = gameAnalysisTemplate(setup.game);
    return {
      board, rack, template, dictionaryId, solo, excludedRackSlots, requiredRackSlots, scorelessTurns,
      opponentHasFinalTurn: crossplayTurnsRemaining(setup.game) !== 1,
      bagSize: frame.bag.count, playerSeed: profileWordHash(current.source.id),
      scoreSpread: (scoring?.you.points ?? 0) - (scoring?.opponent.points ?? 0),
      recorded: { word: frame.move.word, score: frame.move.score,
        tiles: frame.position.tiles, direction: frame.position.direction },
    };
  }, [legacyPlacement, trial, setup, frame, current?.source, timeline, scorelessTurns]);
  const reanalysis = useReplayStyleAnalysis(reanalysisPosition);

  useEffect(() => {
    if (session && !activeSession) setSession(undefined);
  }, [session, activeSession]);
  const advance = useEffectEvent(() => {
    if (!current?.playing) return;
    const next = index + 1;
    setSession(next <= recordedCount ? {
      ...current,
      index: next,
      playing: next < last,
      showRecorded: true,
      showAlternative: false,
    } : undefined);
    setMove(next <= recordedCount ? next : undefined, true);
  });
  useEffect(() => {
    if (!playing) return;
    const timer = setTimeout(() => advance(), STEP_MS);
    return () => clearTimeout(timer);
  }, [index, playing]);

  function close() {
    if (!current || !historical) return;
    focusAfterClose.current = current.returnFocus;
    setSession(undefined);
    setMove(undefined);
  }
  useLayoutEffect(() => {
    if (historical || !focusAfterClose.current) return;
    focusAfterClose.current.focus({ preventScroll: true });
    focusAfterClose.current = null;
  }, [historical]);

  function open(returnFocus: HTMLElement | null) {
    if (!game || !available) return;
    const timeline = savedTimeline ?? gameReplayTimeline(game);
    const index = game.archived ? 0 : timeline.frames.length - 1;
    setSession({
      source: game,
      timeline,
      index,
      showRecorded: !game.archived,
      playing: false,
      returnFocus,
    });
    setMove(index);
  }
  function seek(next: number, replace = false) {
    if (!current) return;
    const index = Math.max(0, Math.min(next, last));
    if (index === current.index && !current.trial && !current.playing) return;
    setSession(index > recordedCount ? undefined : {
      ...current,
      index,
      playing: false,
      showRecorded: index > 0,
      showAlternative: false,
      trial: undefined,
    });
    setMove(index <= recordedCount ? index : undefined, replace);
  }
  function togglePlay() {
    if (!current) return;
    const index = current.index >= last ? 0 : current.index;
    setSession({
      ...current,
      index,
      playing: !current.playing,
      showRecorded: true,
      showAlternative: false,
      trial: undefined,
    });
    setMove(index);
  }
  function pause() {
    if (current?.playing) setSession({ ...current, playing: false });
  }
  function hideRecorded() {
    if (current && (current.playing || current.showRecorded || current.showAlternative))
      setSession({ ...current, playing: false, showRecorded: false, showAlternative: false });
  }
  function toggleRecorded() {
    if (current && historical && !trial && frame?.position)
      setSession({ ...current, playing: false, showRecorded: !current.showRecorded, showAlternative: false });
  }
  const alternative = (frame?.move?.styleExplanation ?? reanalysis.result?.explanation)?.alternative?.move;
  const board = frame?.board;
  const canPreviewAlternative = !!(historical && !trial && board && alternative &&
    alternative.tiles.every(({ index }) => board[index] === ""));
  function toggleAlternative() {
    if (!current || !canPreviewAlternative) return;
    setSession({
      ...current, playing: false, showAlternative: !current.showAlternative,
      showRecorded: !!current.showAlternative && !!frame?.position,
    });
  }
  function updateTrial(game: Game) {
    if (!current || !historical || position?.id !== game.id) return;
    setSession({ ...current, playing: false, showRecorded: false, showAlternative: false, trial: game });
  }
  function backToTurn() {
    if (current?.trial)
      setSession({ ...current, playing: false, showRecorded: current.index > 0, trial: undefined });
  }

  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || !shortcutsEnabled || event.isComposing ||
      document.querySelector("dialog[open]") ||
      event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const target = event.target instanceof HTMLElement ? event.target : null;
    if (!historical && !target?.closest(".board-replay-controls, .score-chart-range")) return;
    if (target?.closest(
      ".board-entry, .rack-entry, textarea, select, [contenteditable], input:not(.board-replay-slider, .score-chart-range)",
    )) return;
    if (event.key === "Escape" && historical) {
      event.preventDefault();
      if (current?.showAlternative) toggleAlternative();
      else if (trial) backToTurn();
      else close();
    } else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      if (target?.matches(".board-replay-slider")) {
        target.closest<HTMLElement>(".board-replay-controls")?.focus({ preventScroll: true });
      }
      seek(index + (event.key === "ArrowLeft" ? -1 : 1));
    } else if (event.key === " " && !target?.closest("summary, a, button:not(.board-replay-transport button)")) {
      event.preventDefault();
      if (!event.repeat) togglePlay();
    }
  });
  useEffect(() => {
    if (!current) return;
    const listener = (event: KeyboardEvent) => onKeyDown(event);
    document.addEventListener("keydown", listener);
    return () => document.removeEventListener("keydown", listener);
  }, [!!current]);

  return {
    available,
    open,
    position: trial ?? position,
    historical,
    trial,
    pause,
    hideRecorded,
    updateTrial,
    backToTurn,
    active: current && timeline && frame && {
      ...timeline,
      frame,
      lastPlay,
      rackLayout: trial ? undefined : setup?.rackLayout,
      index,
      last,
      recordedCount,
      historical,
      scorelessTurns,
      playing,
      showRecorded: current.showRecorded && !trial,
      alternativePreview: canPreviewAlternative && current.showAlternative ? alternative : undefined,
      canPreviewAlternative,
      reanalysis: legacyPlacement ? {
        ...reanalysis,
        solo: !!position?.solo,
        estimatedBag: !!frame.bag?.estimated,
        unavailable: reanalysisPosition ? undefined : trial ? "Return to the recorded position to analyze this move."
          : !frame.position ? "The board before this move is unavailable."
          : setup?.rackLayout.incomplete ? "The rack before this move is incomplete."
          : "Tile counts for this turn are unavailable or invalid.",
      } : undefined,
      seek,
      pause,
      togglePlay,
      toggleRecorded,
      toggleAlternative,
      close,
    },
  };
}
