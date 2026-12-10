import {
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useState,
} from "react";
import type { Game } from "../../shared/model";
import { reviewDraws } from "../../shared/review-draws";
import { refillKey, type ReviewMetrics } from "../../shared/review-luck";
import { gameAnalysisTemplate } from "../game-analysis-template";
import type { ReviewDrawJob, ReviewDrawUpdate } from "../review-draw-batch";
import { usePractice } from "./usePractice";

const noTurns: ReviewDrawJob[] = [];

export function useReviewLuck(game?: Game) {
  const variant = game && gameAnalysisTemplate(game).englishVariant;
  const turns = useMemo(
    () =>
      game
        ? reviewDraws(game, variant).map((input) => ({
            input,
            key: JSON.stringify([
              game.dictionaryId,
              input.index,
              input.replyIndex,
              input.template.englishVariant,
              refillKey(input),
              input.rack,
            ]),
          }))
        : noTurns,
    [game, variant],
  );
  const timelineKey = useMemo(
    () => JSON.stringify(turns.map(({ key }) => key)),
    [turns],
  );
  const [updates, setUpdates] = useState<Record<string, ReviewMetrics>>({});
  const [overview, setOverview] = useState<{
    key: string;
    luck: ReviewDrawUpdate["gameLuck"];
  }>();
  const update = useCallback(
    ({ key, metrics, gameLuck }: ReviewDrawUpdate) => {
      setUpdates((previous) => ({ ...previous, [key]: metrics }));
      setOverview({ key: timelineKey, luck: gameLuck });
    },
    [timelineKey],
  );
  const { run, reset, progress, error, result } = usePractice<
    true,
    ReviewDrawUpdate
  >(update);
  const discardStaleUpdates = useEffectEvent(() => {
    const keys = new Set(turns.map(({ key }) => key));
    setUpdates((previous) => {
      const entries = Object.entries(previous);
      return entries.every(([key]) => keys.has(key))
        ? previous
        : Object.fromEntries(entries.filter(([key]) => keys.has(key)));
    });
  });
  useEffect(() => {
    reset();
    discardStaleUpdates();
  }, [reset, timelineKey]);

  function turnAt(index: number | null) {
    return turns.find(
      ({ input }) => input.index === index || input.replyIndex === index,
    );
  }

  return {
    turns,
    timelineKey,
    turnAt,
    updates,
    gameLuck: overview?.key === timelineKey ? overview.luck : undefined,
    progress,
    error,
    result,
    reset,
    analyze(selected: number | null = null) {
      if (!game || !turns.length) return;
      run({
        kind: "review-draw-batch",
        dictionaryId: game.dictionaryId,
        turns,
        priority: turnAt(selected)?.key,
      });
    },
  };
}
