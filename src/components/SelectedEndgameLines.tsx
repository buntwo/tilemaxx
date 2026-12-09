import { useEffect, useRef, useState } from "react";
import { LoaderCircle, Swords, X } from "lucide-react";
import type { EndgameLine } from "../../shared/endgame";
import type { Game, Move } from "../../shared/model";
import { moveLocation } from "../../shared/notation";
import type { ReplyPosition } from "../../shared/reply-analysis";
import type { EndgamePrecomputeMessage, EndgamePrecomputeRequest } from "../endgame-precompute";
import { scoreTone, signedPoints } from "../score-tone";
import MoveWord from "./MoveWord";
import OptimalReplyDetails from "./OptimalReplyDetails";

export default function SelectedEndgameLines({
  game,
  position,
  opponentRack,
  opponentOpening = false,
  candidates,
  workerLimit,
  cachedLines,
  onSolved,
  onRemove,
  onClose,
}: {
  game: Game;
  position: ReplyPosition;
  opponentRack: string;
  opponentOpening?: boolean;
  candidates: Move[];
  workerLimit: number;
  cachedLines?: ReadonlyMap<string, EndgameLine>;
  onSolved: (moveId: string, line: EndgameLine) => void;
  onRemove: (move: Move) => void;
  onClose: () => void;
}) {
  const workerRef = useRef<Worker>(null);
  const requestId = useRef(0);
  const [expanded, setExpanded] = useState<string>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const getLine = (id: string) => cachedLines?.get(id);
  const remaining = candidates.filter((move) => !getLine(move.id));
  const ready = candidates.length - remaining.length;
  const openLine = expanded && candidates.some((move) => move.id === expanded) && getLine(expanded);

  useEffect(() => () => {
    workerRef.current?.terminate();
    workerRef.current = null;
  }, []);

  function run() {
    if (pending || !remaining.length) return;
    const previous = workerRef.current;
    const id = ++requestId.current;
    const reportError = (message: string) => {
      workerRef.current?.terminate();
      workerRef.current = null;
      setPending(false);
      setError(message);
    };
    try {
      const worker = previous ?? new Worker(new URL("../analysis.worker.ts", import.meta.url), { type: "module" });
      workerRef.current = worker;
      worker.onerror = worker.onmessageerror = () => {
        if (workerRef.current === worker) reportError("The endgame search stopped unexpectedly.");
      };
      worker.onmessage = ({ data }: MessageEvent<EndgamePrecomputeMessage>) => {
        if (workerRef.current !== worker || data.id !== id) return;
        if ("done" in data) {
          if (data.error) reportError(data.error);
          else setPending(false);
        } else if ("line" in data) {
          onSolved(data.moveId, data.line);
        }
      };
      setPending(true);
      setError(undefined);
      worker.postMessage({
        ...position,
        id,
        kind: previous ? "continue-endgames" : "solve-endgame-lines",
        dictionaryId: game.dictionaryId,
        moves: remaining,
        workerLimit,
      } satisfies EndgamePrecomputeRequest);
    } catch (cause) {
      reportError(cause instanceof Error ? cause.message : "Couldn’t start the endgame search.");
    }
  }

  return (
    <section className="move-analysis selected-endgames" aria-label="Solve endgame lines" data-move-preview-action>
      <div className="selected-endgames-heading">
        <h3>Solve endgame lines</h3>
        <button type="button" className="icon-button" aria-label="Close endgame lines" onClick={onClose}>
          <X size={16} aria-hidden="true" />
        </button>
      </div>
      <p>Select moves from the list below.</p>
      {!!candidates.length && (
        <ul className="analysis-picks" aria-label="Selected moves">
          {candidates.map((move) => {
            const location = moveLocation(move);
            const line = getLine(move.id);
            const swing = line && (opponentOpening ? -line.spread : line.spread);
            const title = <><MoveWord move={move} rules={game.template} /> {location}</>;
            return (
              <li key={move.id}>
                {line ? (
                  <button
                    type="button"
                    className="button secondary"
                    aria-expanded={expanded === move.id}
                    onClick={() => setExpanded(expanded === move.id ? undefined : move.id)}
                  >
                    {title} <strong className={scoreTone(swing)}>{signedPoints(swing ?? 0)}</strong>
                  </button>
                ) : <span className="selected-endgame-move">{title}</span>}
                <button
                  type="button"
                  className="button secondary"
                  aria-label={`Remove ${move.word} at ${location}`}
                  onClick={() => {
                    if (expanded === move.id) setExpanded(undefined);
                    onRemove(move);
                  }}
                >
                  <X size={12} aria-hidden="true" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <div className="analysis-controls">
        {(pending || !!remaining.length || !candidates.length) && (
          <button type="button" className="button primary" disabled={pending || !remaining.length} onClick={run}>
            {pending ? <LoaderCircle size={15} className="spin" aria-hidden="true" /> : <Swords size={15} aria-hidden="true" />}
            {pending ? "Solving…" : error ? "Try again" : requestId.current ? "Run another 10 seconds" : "Solve selected moves"}
          </button>
        )}
        {!!candidates.length && <span className="analysis-counter" role="status">{ready} of {candidates.length} solved</span>}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {openLine && <OptimalReplyDetails key={expanded} game={game} line={openLine} opponentRack={opponentRack} opponentOpening={opponentOpening} />}
    </section>
  );
}
