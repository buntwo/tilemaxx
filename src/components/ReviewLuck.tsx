import { useCallback, useEffect, useMemo, useState } from "react";
import type { Game } from "../../shared/model";
import { reviewDraws } from "../../shared/review-draws";
import { refillKey, type ReviewMetrics } from "../../shared/review-luck";
import { gameAnalysisTemplate } from "../game-analysis-template";
import type { ReviewDrawUpdate } from "../review-draw-batch";
import { scoreTone, signedPoints } from "../score-tone";
import { usePractice } from "./usePractice";

function Metrics({ metrics }: { metrics: ReviewMetrics }) {
  const values = [
    ["Luck rating", metrics.luckRating, 0, 1],
    ["Luck equity", metrics.luckEquity, 1, 1],
    ["Expected points denied", metrics.expectedDenied, 1, -1],
    ["Actual points denied", metrics.actualDenied, 0, -1],
  ] as const;
  return (
    <>
      <dl className="review-luck-values">
        {values.map(([label, value, decimals, sign]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd
              className={
                value === undefined ? undefined : scoreTone(sign * value)
              }
            >
              {value === undefined ? (
                <span aria-label="Unavailable">—</span>
              ) : (
                signedPoints(value, decimals)
              )}
            </dd>
          </div>
        ))}
      </dl>
      {metrics.error && <p className="error">{metrics.error}</p>}
    </>
  );
}

export default function ReviewLuck({
  game,
  selected,
  turnCount,
  onSelect,
}: {
  game: Game;
  selected: number | null;
  turnCount: number;
  onSelect: (index: number | null) => void;
}) {
  const variant = gameAnalysisTemplate(game).englishVariant;
  const turns = useMemo(
    () =>
      reviewDraws(game, variant).map((input) => ({
        input,
        key: JSON.stringify([
          game.dictionaryId,
          input.index,
          input.replyIndex,
          input.template.englishVariant,
          refillKey(input),
          input.rack,
        ]),
      })),
    [game, variant],
  );
  const timelineKey = JSON.stringify(turns.map(({ key }) => key));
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
  useEffect(reset, [reset, timelineKey]);
  const priority = turns.find(
    ({ input }) => input.index === selected || input.replyIndex === selected,
  );
  const metrics = priority && updates[priority.key];
  const gameLuck = overview?.key === timelineKey ? overview.luck : undefined;
  const completed = turns.filter(({ key }) => updates[key]);
  const eligible = turns.filter(
    ({ input }) => input.refill?.size && input.rack !== undefined,
  ).length;
  const finished =
    result &&
    completed.length === turns.length &&
    completed.every(({ key }) => !updates[key].error);

  if (!turns.length) return null;
  return (
    <section
      className="review-luck practice-body"
      aria-label="Luck and defense"
    >
      {!progress && !finished && (
        <button
          className="button primary"
          onClick={() =>
            run({
              kind: "review-draw-batch",
              dictionaryId: game.dictionaryId,
              turns,
              priority: priority?.key,
            })
          }
        >
          Calculate luck and defense
        </button>
      )}
      {progress && (
        <>
          <p role="status">
            {progress.total
              ? `Luck and defense · ${progress.completed} of ${progress.total} turns checked`
              : "Preparing luck and defense…"}
          </p>
          <button className="button secondary" onClick={reset}>
            Cancel luck and defense
          </button>
        </>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {selected === null ? (
        <>
          {gameLuck && (
            <div className="review-luck-overview">
              <dl className="review-luck-values">
                <div>
                  <dt>Game luck rating</dt>
                  <dd className={scoreTone(gameLuck.rating)}>
                    {signedPoints(gameLuck.rating)}
                  </dd>
                </div>
                <div>
                  <dt>Total luck equity</dt>
                  <dd className={scoreTone(gameLuck.equity)}>
                    {signedPoints(gameLuck.equity, 1)}
                  </dd>
                </div>
              </dl>
              <p>
                {gameLuck.draws} of {eligible} eligible draws rated
              </p>
            </div>
          )}
          {completed.length > 0 && (
            <ul
              className="review-luck-turns"
              aria-label="Luck and defense by turn"
            >
              {completed.map(({ key, input }) => (
                <li key={key}>
                  <button
                    className="score-review-link"
                    onClick={() =>
                      onSelect(
                        input.index < turnCount
                          ? input.index
                          : input.replyIndex!,
                      )
                    }
                  >
                    {input.index < turnCount
                      ? `Move ${input.index + 1}`
                      : `After move ${input.replyIndex! + 1}`}
                  </button>
                  <Metrics metrics={updates[key]} />
                </li>
              ))}
            </ul>
          )}
        </>
      ) : metrics ? (
        <Metrics metrics={metrics} />
      ) : (
        finished &&
        !priority && <p>Luck and defense are unavailable for this move.</p>
      )}
    </section>
  );
}
