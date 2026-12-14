import { Fragment, useMemo, useState } from "react";
import { Trophy } from "lucide-react";
import type { Game, Player, PlayerScore } from "../../shared/model";
import {
  correctTrackedMove,
  currentScoreStart,
  displayedGameScoring,
  emptyScoring,
  gameScoreTotals,
  isImportedPosition,
  nextPlayerToMove,
  pendingOpponentTurns,
  reviewTurns,
  scoreHistoryMoves,
  tracksScores,
  summarizeGameScore,
} from "../../shared/game-scoring";
import { scoreTone, signedPoints } from "../score-tone";
import Modal from "./Modal";
import MoveWord from "./MoveWord";
import ScoreBreakdown from "./ScoreBreakdown";
import ScoreChart from "./ScoreChart";
import TrackedMoveHistory from "./TrackedMoveHistory";
import { trackedTurnLabel } from "../../shared/notation";
import { gameReplayTimeline } from "../../shared/game-replay";
import {
  insertMissedTurn,
  missedTurnPlayer,
  missedTurnPosition,
} from "../../shared/missed-turn";
import TurnReview from "./TurnReview";

function ScorePlayerMarker({
  player,
  turn,
  winner,
}: {
  player: Player;
  turn?: Player;
  winner?: Player;
}) {
  const won = winner === player;
  if (!won && turn !== player) return null;
  const label = won
    ? player === "you"
      ? "You won"
      : "Opponent won"
    : player === "you"
      ? "Your turn"
      : "Opponent’s turn";
  return (
    <span
      className={won ? "score-player-marker" : "score-player-marker score-turn-chevron"}
      data-status={won ? "winner" : "turn"}
      role="img"
      aria-label={label}
    >
      {won && (
        <span className="bingo-badge score-winner">
          <Trophy size={10} aria-hidden="true" />
        </span>
      )}
    </span>
  );
}

export function ScorePlayers({
  stats,
  totals,
  solo,
  turn,
  winner,
  baseline,
  onBaselineChange,
}: {
  stats: Record<Player, PlayerScore>;
  totals: Record<Player, number>;
  solo?: Game["solo"];
  turn?: Player;
  winner?: Player;
  baseline?: Player;
  onBaselineChange?: (player: Player | undefined) => void;
}) {
  const players = solo ? (["you"] as const) : (["you", "opponent"] as const);
  return (
    <dl className="score-players" data-solo={solo}>
      {players.map((player) => {
        const { points, moves, best, bingos } = stats[player];
        const selected = baseline === player;
        const label = `Show scores relative to ${player === "you" ? "you" : "the opponent"}`;
        return (
          <div key={player} data-player={player}>
            <dt>
              {player === "you" ? "You" : "Opponent"}
              {!solo && onBaselineChange && (
                <button
                  type="button"
                  className="score-player-baseline"
                  aria-label={label}
                  aria-pressed={selected}
                  title={selected ? "Show cumulative scores" : label}
                  onClick={() => onBaselineChange(selected ? undefined : player)}
                />
              )}
            </dt>
            <dd className="score-total">
              {totals[player]} <small>pts</small>
              <ScorePlayerMarker player={player} turn={turn} winner={winner} />
            </dd>
            <dd className="score-detail">
              {moves} {moves === 1 ? "move" : "moves"} · Avg{" "}
              {moves ? (points / moves).toFixed(1) : "—"}
            </dd>
            <dd className="score-detail">
              Best {moves ? best : "—"} · {bingos}{" "}
              {bingos === 1 ? "bingo" : "bingos"}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

export function ScoreReviewButton({ onReview }: { onReview: () => void }) {
  return (
    <button type="button" className="button secondary score-review-button" onClick={onReview}>
      Review game
    </button>
  );
}

export default function GameScores({
  game,
  onToggle,
  onRecord,
  onCorrection,
  onEditLastOpponentMove,
  onReplay,
  onChange,
  onInsertTurn,
  onReview,
}: {
  game: Game;
  onToggle: (enabled: boolean) => void;
  onRecord: () => void;
  onCorrection: () => void;
  onEditLastOpponentMove?: () => void;
  onReplay?: (returnFocus: HTMLButtonElement) => void;
  onChange: (game: Game) => void;
  onInsertTurn?: (game: Game, index: number) => void;
  onReview?: (index: number | null) => void;
}) {
  const { solo } = game;
  const tracking = tracksScores(game);
  const pending = pendingOpponentTurns(game);
  const multiplePending = pending.length > 1;
  const scoring = displayedGameScoring(game) ?? emptyScoring();
  const end = scoring.end;
  const rackOut = end && "out" in end ? end : undefined;
  const manual = end && "manual" in end ? end : undefined;
  const turn = nextPlayerToMove(game);
  const outcome = manual?.outcome ?? summarizeGameScore(game, scoring)?.outcome;
  const winner =
    outcome === "win" ? "you" : outcome === "loss" ? "opponent" : undefined;
  const adjusted = gameScoreTotals(scoring);
  const margin = adjusted.you - adjusted.opponent;
  const tone = scoreTone(margin);
  const turns = useMemo(() => reviewTurns(game), [game]);
  const history = turns.map((turn) => turn.move);
  const historyKey = JSON.stringify(history);
  const [editor, setEditor] = useState<{
    insert: boolean;
    index: number;
    kind: "word" | "pass" | "exchange";
    word: string;
    score: string;
    player: Player;
    bingo?: boolean;
    historyKey: string;
    source: Game;
    beforeRack?: string;
    exchangeSlots: number[];
    count: string;
    drawnTiles: string;
    currentRackIncludesDraw: boolean;
  }>();
  const [error, setError] = useState("");
  const [review, setReview] = useState<number | null>();
  const [baseline, setBaseline] = useState<Player>();
  const [inspectedMove, setInspectedMove] = useState<number>();
  const openReview = onReview ?? setReview;
  function openEditor(index?: number) {
    const move = index === undefined ? undefined : history[index];
    setEditor({
      insert: index === undefined,
      index: index ?? history.length,
      kind: "word",
      word: move?.word ?? "",
      score: move ? String(move.score) : "",
      player:
        move?.player ??
        missedTurnPlayer(game, history, history.length) ??
        "opponent",
      bingo: move ? move.bingo : false,
      historyKey,
      source: game,
      exchangeSlots: [],
      count: "",
      drawnTiles: "",
      currentRackIncludesDraw: false,
    });
    setError("");
  }
  const moves = useMemo(() => scoreHistoryMoves(turns, game), [turns, game]);
  const newestMoves = useMemo(() => [...moves].reverse(), [moves]);
  const scoreStart = currentScoreStart(game, history);
  const chartMoves = useMemo(
    () => moves.slice(scoreStart),
    [moves, scoreStart],
  );
  const ownExchange = editor?.kind === "exchange" && editor.player === "you";
  const exchangeTimeline = useMemo(
    () => (ownExchange ? gameReplayTimeline(game) : undefined),
    [game, ownExchange],
  );
  const exchangePosition =
    editor &&
    exchangeTimeline &&
    missedTurnPosition(game, editor.index, exchangeTimeline);
  const latest = editor?.index === history.length;
  const rackBeforeExchange =
    editor?.beforeRack ??
    (latest && !editor?.currentRackIncludesDraw
      ? game.rack
      : exchangePosition?.beforeRack) ??
    "";
  const rackAfterExchange =
    latest && !editor?.currentRackIncludesDraw
      ? undefined
      : exchangePosition?.afterRack;
  return (
    <section className="panel score-panel" aria-label="Game scores">
      <div className="score-header">
        <h2>Game scores</h2>
        {!!moves.length && (
          <ScoreReviewButton onReview={() => openReview(null)} />
        )}
        <label>
          <input
            type="checkbox"
            checked={tracking}
            onChange={(event) => onToggle(event.target.checked)}
          />{" "}
          Track scores
        </label>
      </div>
      {tracking || manual?.scores ? (
        <>
          <ScorePlayers
            stats={scoring}
            totals={adjusted}
            solo={solo}
            turn={turn}
            winner={winner}
            baseline={baseline}
            onBaselineChange={chartMoves.length ? setBaseline : undefined}
          />
          {scoring.incomplete && !manual?.scores ? (
            <p className="score-detail">
              Partial scores. Some plays are missing from the saved history.
            </p>
          ) : manual && !manual.scores ? (
            <p className="score-detail">
              Game ended. Showing points from saved moves.
            </p>
          ) : solo ? (
            end && <p className="score-detail">Game complete.</p>
          ) : (
            <p className={`score-margin ${tone ?? ""}`}>
              {signedPoints(margin)} pts
            </p>
          )}
          {rackOut && (
            <p className="score-detail">
              {rackOut.out === "you" ? "You went out." : "Opponent went out."}{" "}
              {rackOut.rackPoints > 0 && (
                <>
                  <span className={scoreTone(rackOut.out === "you" ? 1 : -1)}>
                    {rackOut.rackPoints} rack points
                  </span>{" "}
                  transferred to{" "}
                  {rackOut.out === "you" ? "you" : "the opponent"}.
                </>
              )}
            </p>
          )}
          {scoring.pendingBase && (
            <div className="score-pending">
              {pending.length ? (
                pending.map(({ base, play }, index) => (
                  <Fragment key={base.filter(Boolean).length}>
                    <p>
                      Opponent move{multiplePending ? ` ${index + 1}` : ""} ·{" "}
                      <strong>
                        <MoveWord word={play.word} bingo={play.bingo} /> ·{" "}
                        {play.score} pts
                      </strong>
                    </p>
                    <ScoreBreakdown breakdown={play} />
                  </Fragment>
                ))
              ) : solo ? (
                <p>
                  Keep these edits as a board correction, or undo them and use
                  Enter your play to record a scored move.
                </p>
              ) : (
                <p>
                  Board edits pending. For multiple opponent plays, undo to the
                  first and record it before entering the next. You can also fix
                  the entry or keep it as a correction.
                </p>
              )}
              <div>
                {!!pending.length && (
                  <button className="button secondary" onClick={onRecord}>
                    Record opponent {multiplePending ? "moves" : "move"}
                  </button>
                )}
                <button className="button secondary" onClick={onCorrection}>
                  Keep as correction
                </button>
              </div>
            </div>
          )}
        </>
      ) : manual ? (
        <p className="score-detail">Game ended.</p>
      ) : isImportedPosition(game) ? (
        <p className="score-detail">
          Screenshot imported. Turn tracking on to recover scores from saved
          moves and count future plays.
        </p>
      ) : null}
      {!!moves.length && onEditLastOpponentMove && (
        <button
          type="button"
          className="button secondary score-action"
          onClick={onEditLastOpponentMove}
        >
          Edit last opponent move
        </button>
      )}
      {!!chartMoves.length && (
        <ScoreChart
          moves={chartMoves}
          solo={solo}
          baseline={tracking || manual?.scores ? baseline : undefined}
          onInspectMove={setInspectedMove}
        />
      )}
      <TrackedMoveHistory
        game={game}
        moves={moves}
        template={game.template}
        solo={solo}
        highlightedMove={chartMoves.length ? inspectedMove : undefined}
        onSelect={(number) => openReview(number - 1)}
        onEdit={(number) => openEditor(number - 1)}
        onAdd={() => openEditor()}
        onStartReplay={onReplay}
      />
      {review !== undefined && (
        <TurnReview
          game={game}
          index={review}
          onSelect={setReview}
          onClose={() => setReview(undefined)}
        />
      )}
      {editor && (
        <Modal
          title={
            editor.insert ? "Add missed move" : `Edit move ${editor.index + 1}`
          }
          subtitle={
            editor.kind === "word" ? "Updates score history only." : undefined
          }
          onClose={() => setEditor(undefined)}
        >
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (
                editor.historyKey !== historyKey ||
                (editor.kind !== "word" && editor.source !== game)
              ) {
                setError(
                  "The move history changed. Close this dialog and open it again.",
                );
                return;
              }
              try {
                if (editor.kind === "word") {
                  onChange(
                    correctTrackedMove(
                      game,
                      editor.index,
                      {
                        word: editor.word.trim().toUpperCase(),
                        score: Number(editor.score),
                        player: editor.player,
                        bingo: editor.bingo,
                      },
                      editor.insert,
                    ),
                  );
                } else {
                  const action =
                    editor.kind === "pass"
                      ? { kind: "pass" as const }
                      : editor.player === "you"
                        ? {
                            kind: "exchange" as const,
                            slots: [...editor.exchangeSlots].sort((a, b) => a - b),
                          }
                        : {
                            kind: "exchange" as const,
                            count:
                              editor.count === ""
                                ? undefined
                                : Number(editor.count),
                          };
                  const repaired = insertMissedTurn(game, editor.index, {
                    player: editor.player,
                    action,
                    beforeRack: rackBeforeExchange,
                    drawnTiles: editor.drawnTiles,
                    currentRackIncludesDraw: editor.currentRackIncludesDraw,
                  });
                  if (onInsertTurn) onInsertTurn(repaired, editor.index);
                  else onChange(repaired);
                  setInspectedMove(undefined);
                  if (typeof review === "number" && review >= editor.index)
                    setReview(review + 1);
                }
                setEditor(undefined);
              } catch (error) {
                setError((error as Error).message);
              }
            }}
          >
            {editor.insert && history.length > 0 && (
              <label>
                Insert move
                <select
                  value={editor.index}
                  onChange={(event) => {
                    const index = Number(event.target.value);
                    setEditor({
                      ...editor,
                      index,
                      player:
                        missedTurnPlayer(game, history, index) ?? editor.player,
                      beforeRack: undefined,
                      exchangeSlots: [],
                      drawnTiles: "",
                      currentRackIncludesDraw: false,
                    });
                    setError("");
                  }}
                >
                  <option value={history.length}>After the latest move</option>
                  {newestMoves.map((move) => (
                    <option key={move.number} value={move.number - 1}>
                      Before #{move.number} {trackedTurnLabel(move)}
                      {move.bingo ? " · 🏆" : ""}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {editor.insert && !game.archived && (
              <label>
                Move type
                <select
                  value={editor.kind}
                  onChange={(event) => {
                    const value = event.target.value;
                    setEditor({
                      ...editor,
                      kind:
                        value === "pass" || value === "exchange"
                          ? value
                          : "word",
                    });
                    setError("");
                  }}
                >
                  <option value="word">Word play</option>
                  <option value="pass">Pass</option>
                  <option value="exchange">Exchange</option>
                </select>
              </label>
            )}
            {!solo && (
              <label>
                Player
                <select
                  value={editor.player}
                  onChange={(event) =>
                    setEditor({
                      ...editor,
                      player: event.target.value === "you" ? "you" : "opponent",
                    })
                  }
                >
                  <option value="you">You</option>
                  <option value="opponent">Opponent</option>
                </select>
              </label>
            )}
            {editor.kind === "word" && (
              <>
                <label>
                  Word
                  <input
                    required
                    maxLength={25}
                    autoCapitalize="characters"
                    spellCheck={false}
                    value={editor.word}
                    onChange={(event) =>
                      setEditor({ ...editor, word: event.target.value })
                    }
                  />
                </label>
                <label>
                  Points
                  <input
                    required
                    type="number"
                    min="0"
                    step="1"
                    inputMode="numeric"
                    value={editor.score}
                    onChange={(event) =>
                      setEditor({ ...editor, score: event.target.value })
                    }
                  />
                </label>
                <label className="score-edit-bingo">
                  <input
                    type="checkbox"
                    checked={editor.bingo === true}
                    onChange={(event) =>
                      setEditor({ ...editor, bingo: event.target.checked })
                    }
                  />{" "}
                  Bingo
                </label>
              </>
            )}
            {editor.kind === "exchange" && !ownExchange && (
              <label>
                Tiles exchanged (optional)
                <input
                  type="number"
                  min="1"
                  max={game.template.rackSize}
                  step="1"
                  inputMode="numeric"
                  value={editor.count}
                  onChange={(event) =>
                    setEditor({ ...editor, count: event.target.value })
                  }
                />
              </label>
            )}
            {ownExchange && (
              <>
                {latest && (
                  <label className="score-edit-bingo">
                    <input
                      type="checkbox"
                      checked={editor.currentRackIncludesDraw}
                      onChange={(event) =>
                        setEditor({
                          ...editor,
                          currentRackIncludesDraw: event.target.checked,
                          beforeRack: undefined,
                          exchangeSlots: [],
                        })
                      }
                    />
                    Current rack already includes the draw
                  </label>
                )}
                <label>
                  Rack before exchange
                  <input
                    required
                    maxLength={game.template.rackSize}
                    value={rackBeforeExchange}
                    autoCapitalize="characters"
                    spellCheck={false}
                    onChange={(event) =>
                      setEditor({
                        ...editor,
                        beforeRack: event.target.value.toUpperCase(),
                        exchangeSlots: [],
                      })
                    }
                  />
                </label>
                {!!rackBeforeExchange && (
                  <fieldset className="score-exchange-slots">
                    <legend>Tiles returned</legend>
                    {[...rackBeforeExchange].map((tile, slot) =>
                      tile === "." ? null : (
                        <button
                          key={slot}
                          type="button"
                          className="button secondary"
                          aria-label={`${tile === "?" ? "Blank" : tile}, slot ${slot + 1}`}
                          aria-pressed={editor.exchangeSlots.includes(slot)}
                          onClick={() =>
                            setEditor({
                              ...editor,
                              exchangeSlots: editor.exchangeSlots.includes(slot)
                                ? editor.exchangeSlots.filter(
                                    (selected) => selected !== slot,
                                  )
                                : [...editor.exchangeSlots, slot],
                            })
                          }
                        >
                          {tile}
                        </button>
                      ),
                    )}
                  </fieldset>
                )}
                {rackAfterExchange !== undefined && (
                  <label>
                    Rack after exchange
                    <input readOnly value={rackAfterExchange} />
                  </label>
                )}
                {(!rackAfterExchange ||
                  [...rackAfterExchange].filter((tile) => tile !== ".").length <
                    game.template.rackSize) && (
                  <label>
                    Replacement tiles (optional)
                    <input
                      maxLength={game.template.rackSize}
                      value={editor.drawnTiles}
                      autoCapitalize="characters"
                      spellCheck={false}
                      onChange={(event) =>
                        setEditor({
                          ...editor,
                          drawnTiles: event.target.value.toUpperCase(),
                        })
                      }
                    />
                  </label>
                )}
              </>
            )}
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
            <footer className="modal-footer">
              <button
                type="button"
                className="button secondary"
                onClick={() => setEditor(undefined)}
              >
                Cancel
              </button>
              <button className="button primary">
                {editor.insert ? "Add move" : "Save correction"}
              </button>
            </footer>
          </form>
        </Modal>
      )}
    </section>
  );
}
