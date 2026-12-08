import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { Play, Plus } from "lucide-react";
import type { scoreHistoryMoves } from "../../shared/game-scoring";
import type { BoardTemplate } from "../../shared/model";
import { trackedTurnLabel } from "../../shared/notation";
import type { MoveStrengthResult } from "../../shared/move-strength";
import type { PracticeRequest } from "../practice.worker";
import { DefinitionWord } from "./MoveDefinitions";
import { BingoBadge } from "./MoveWord";
import { ScoreBreakdownContent } from "./ScoreBreakdown";
import { usePractice } from "./usePractice";
import { useScoreTooltip } from "./useScoreTooltip";

type HistoryMove = ReturnType<typeof scoreHistoryMoves>[number];
type StrengthRequest = Extract<PracticeRequest, { kind: "move-strength" }>;
const playerNames = { you: "You", opponent: "Opponent" } as const;
const strengthSegmentStarts = [0, 20, 40, 60, 80];

function historyRows(moves: readonly HistoryMove[], solo: boolean) {
  const opener = moves[0]?.player ?? "you";
  const totals = { you: 0, opponent: 0 };
  const rows: { number: number; slots: (HistoryMove | undefined)[]; lead: number }[] = [];
  // Keep small leads comparable across games and expand the scale for larger leads.
  let leadScale = 80;
  for (let index = 0; index < moves.length; index++) {
    const move = moves[index];
    const next = moves[index + 1];
    // Keep the opener on the left even when a saved history skips a turn.
    const reply = !solo && move.player === opener && next && next.player !== opener ? next : undefined;
    totals[move.player] = move.total;
    if (reply) {
      totals[reply.player] = reply.total;
      index++;
    }
    const slots = solo ? [move] : move.player === opener ? [move, reply] : [undefined, move];
    const lead = solo ? 0 : totals.you - totals.opponent;
    leadScale = Math.max(leadScale, Math.abs(lead));
    rows.push({ number: move.number, slots, lead });
  }
  return { rows, leadScale };
}

function MoveCell({
  move,
  onSelect,
  replayIndex,
  strengthMeter,
}: {
  move: HistoryMove;
  onSelect: (number: number) => void;
  replayIndex?: number;
  strengthMeter: ReactNode;
}) {
  return (
    <div className="score-move-play">
      <div className="score-move-word">
        <button
          type="button"
          className="score-review-link"
          aria-label={`${replayIndex === undefined ? "Review" : "Replay"} move ${move.number}: ${trackedTurnLabel(move)}`}
          aria-current={move.number === replayIndex ? "step" : undefined}
          onClick={() => onSelect(move.number)}
        >
          {move.action ? <span className="score-history-action">{trackedTurnLabel(move, "compact")}</span> :
          <DefinitionWord word={move.word} className="score-history-word move-notation">
            {move.notation}
          </DefinitionWord>}
        </button>
        {strengthMeter}
      </div>
      {move.bingo && <BingoBadge className="score-history-bingo" />}
    </div>
  );
}

export default function TrackedMoveHistory({
  moves,
  template,
  dictionaryId,
  solo,
  replayIndex,
  highlightedMove,
  onSelect,
  onEdit,
  onAdd,
  onStartReplay,
}: {
  moves: readonly HistoryMove[];
  template: BoardTemplate;
  dictionaryId: string;
  solo?: true;
  replayIndex?: number;
  highlightedMove?: number;
  onSelect: (number: number) => void;
  onEdit?: (number: number) => void;
  onAdd?: () => void;
  onStartReplay?: (returnFocus: HTMLButtonElement) => void;
}) {
  const opener = moves[0]?.player ?? "you";
  const reply = opener === "you" ? "opponent" : "you";
  const players: HistoryMove["player"][] = solo ? ["you"] : [opener, reply];
  const { rows, leadScale } = useMemo(() => historyRows(moves, !!solo), [moves, solo]);
  // Board and rack edits can recreate the history without changing any of the comparisons.
  const requestKey = useMemo(() => JSON.stringify({
    kind: "move-strength",
    dictionaryId,
    template,
    turns: [...moves].reverse().flatMap(({ number, player, word, score, position, rackOut, action }) =>
      !action && position && (position.rack || position.observerRack !== undefined)
        ? [{ number, player, word, score, position, rackOut }]
        : [],
    ),
  } satisfies StrengthRequest), [dictionaryId, moves, template]);
  const [activeRequest, setActiveRequest] = useState<string>();
  const { result, progress, run, reset } = usePractice<MoveStrengthResult>(undefined, { background: true });
  useEffect(() => {
    const request = JSON.parse(requestKey) as StrengthRequest;
    if (!request.turns.length) return;
    setActiveRequest(requestKey);
    run(request);
    return reset;
  }, [requestKey, run, reset]);
  const strengths = activeRequest === requestKey ? result : undefined;
  const calculating = activeRequest === requestKey && !!progress;
  const scoreTooltip = useScoreTooltip<number | "crosses" | { number: number }>((item) => {
    if (item === "crosses") return "Number of additional words formed by the play.";
    const move = moves.find((entry) => entry.number === (typeof item === "number" ? item : item.number));
    if (!move) return null;
    if (typeof item !== "number") {
      const strength = strengths?.[move.number];
      return strength && `${Math.round(100 * move.score / strength.best)}% · ${move.score}/${strength.best} pts`;
    }
    return (
      <>
        <strong>Score breakdown</strong>
        {move.breakdown ? <ScoreBreakdownContent breakdown={move.breakdown} /> : (
          <div className="score-breakdown-content">
            <p>{move.action ? trackedTurnLabel(move) : "Placement details unavailable"}</p>
            <div className="score-breakdown-line score-breakdown-total">
              <strong>{move.action ? "Total" : "Recorded total"}</strong>
              <strong>{move.score} pts</strong>
            </div>
          </div>
        )}
      </>
    );
  });

  function renderMove(move: HistoryMove | undefined, column: HistoryMove["player"]) {
    if (!move) return <td key={column} className="score-history-empty" aria-label="No recorded move">—</td>;
    const strength = strengths?.[move.number];
    const percent = strength && Math.round(100 * move.score / strength.best);
    const strengthMeter = percent === undefined ? null : (
      <button
        className="score-strength-trigger"
        {...scoreTooltip.triggerProps({ number: move.number }, `strength-${move.number}`, `Move strength ${percent}%`)}
      >
        <span className="score-strength-track" data-band={percent <= 60 ? "green" : percent <= 80 ? "yellow" : "red"} aria-hidden="true">
          {strengthSegmentStarts.map((start) => {
            const fill = Math.max(0, Math.min(100, (percent - start) * 5));
            return <span key={start} className="score-strength-segment" style={{ "--strength-fill": `${fill}%` } as CSSProperties} />;
          })}
        </span>
      </button>
    );
    const mainPoints = move.breakdown?.words[0].score;
    const crosses = move.breakdown ? move.breakdown.words.length - 1 : move.action ? 0 : undefined;
    return (
      <td key={column} className="score-history-entry" data-player={move.player}>
        <div className="score-history-move">
          {onEdit && !move.action ? (
            <button
              type="button"
              className="score-edit-move"
              aria-label={`Edit move ${move.number}: ${move.word}`}
              title={`Edit move ${move.number}`}
              onClick={() => onEdit(move.number)}
            >
              {move.number}
            </button>
          ) : <span className="score-move-index">{move.number}</span>}
          <MoveCell move={move} onSelect={onSelect} replayIndex={replayIndex} strengthMeter={strengthMeter} />
          <button
            className="score-history-points"
            {...scoreTooltip.triggerProps(
              move.number,
              move.number,
              `Score breakdown for move ${move.number}: ${move.score} points${mainPoints === undefined ? "" : `, ${mainPoints} from the main word`}`,
            )}
          >
            {mainPoints !== undefined && <small>({mainPoints})</small>}
            <span>{move.score}</span>
          </button>
          <div className="score-history-details">
            <button
              className="score-move-crosses"
              {...scoreTooltip.triggerProps("crosses", `crosses-${move.number}`, crosses === undefined ? "Crosses unavailable" : `Xs ${crosses} for move ${move.number}`)}
            >
              Xs {crosses ?? "—"}
            </button>
            {percent === undefined && !move.action && <span aria-label="Move strength unavailable">—</span>}
          </div>
          <span className="score-move-total" aria-label={`Running total ${move.total}`}>{move.total}</span>
        </div>
      </td>
    );
  }

  return (
    <div className="score-history-section">
      <div className="score-history-header">
        <h3><span>Tracked move history</span> <small>({moves.length})</small></h3>
        {onStartReplay && (
          <button
            type="button"
            className="text-button score-history-replay"
            onClick={(event) => onStartReplay(event.currentTarget)}
          >
            <Play size={14} aria-hidden="true" /> Replay game
          </button>
        )}
      </div>
      {moves.length ? (
        <table aria-label="Tracked moves" aria-busy={calculating || undefined}>
          <thead>
            <tr>
              {players.map((player) => (
                <th key={player} scope="col" aria-label={playerNames[player]}>
                  <span>{playerNames[player]}</span> <small>Pts / total</small>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(({ number, slots, lead }) => {
              const leader = lead > 0 ? "you" : lead < 0 ? "opponent" : undefined;
              const magnitude = Math.abs(lead);
              return (
                <tr
                  key={number}
                  data-score-highlighted={highlightedMove !== undefined && slots.some((move) => move?.number === highlightedMove) || undefined}
                  data-score-leader={leader}
                  data-score-lead-side={leader && (leader === opener ? "first" : "second")}
                  aria-description={leader && `${leader === "you" ? "You lead" : "Opponent leads"} by ${magnitude} ${magnitude === 1 ? "point" : "points"}`}
                  style={leader ? { "--score-history-lead-width": `${100 * magnitude / leadScale}%` } as CSSProperties : undefined}
                >
                  {players.map((player, column) => renderMove(slots[column], player))}
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : <p>No tracked moves yet.</p>}
      {onAdd && (
        <button type="button" className="button secondary score-action" onClick={onAdd}>
          <Plus size={14} aria-hidden="true" /> Add missed move
        </button>
      )}
      {scoreTooltip.popup}
    </div>
  );
}
