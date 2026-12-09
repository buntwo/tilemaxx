import { moveLocation } from "../../shared/notation";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { definitionLanguageForRules } from "../../shared/definitions";
import { Check, ChevronDown, ChevronUp, LoaderCircle, Swords, X } from "lucide-react";
import type { EndgameLine } from "../../shared/endgame";
import { scoreTotalsAtPosition } from "../../shared/game-scoring";
import { isBingo, type Game, type Move, type Player } from "../../shared/model";
import { rackLetters } from "../../shared/rack-entry";
import type {
  OpponentEndgameProgress,
  OpponentEndgameResult,
} from "../parallel-opponent-endgame";
import type { OpponentEndgameTiming } from "../move-timing";
import { finalMarginLabel, scoreTone, signedPoints } from "../score-tone";
import { endgameLength } from "../endgame-line-format";
import { canHoverWithMouse, shouldPlayMove } from "../move-preview";
import CalculationIndicator from "./CalculationIndicator";
import MoveTimingButton from "./MoveTimingButton";
import { BingoBadge, MoveLetters } from "./MoveWord";
import OptimalReplyDetails from "./OptimalReplyDetails";
import { useMoveDefinitions } from "./useMoveDefinitions";
import { useMoveDefinitionContext } from "./MoveDefinitions";

export default function OpponentEndgameResults({
  game,
  opponentRack,
  result,
  timing,
  firstPlayer,
  recorded = false,
  phoneLayout,
  onClose,
  onPreview,
  onPlay,
  onContinueSearch,
}: {
  game: Game;
  opponentRack: string;
  result: OpponentEndgameResult;
  timing: OpponentEndgameTiming;
  firstPlayer: Player;
  recorded?: boolean;
  phoneLayout: boolean;
  onClose: () => void;
  onPreview: (move: Move | null) => void;
  onPlay?: (move: Move) => void;
  onContinueSearch: () => void;
}) {
  const [selection, setSelected] = useState<EndgameLine>();
  const selected = recorded ? result.lines[0] : selection;
  const pointer = useRef("mouse");
  const detailId = useId();
  const definitionPosition = useMemo(() => ({ result, selected }), [result, selected]);
  const sharedDefinitions = useMoveDefinitionContext();
  const localDefinitions = useMoveDefinitions(
    !sharedDefinitions && result.lines.some((line) => line.line[0])
      ? definitionLanguageForRules(game.template.rules)
      : undefined,
    definitionPosition,
    phoneLayout,
  );
  const definitions = sharedDefinitions ?? localDefinitions;
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    const firstMove =
      panel.current?.querySelector<HTMLButtonElement>(".result-row");
    (
      firstMove ??
      panel.current?.querySelector<HTMLButtonElement>(".opponent-endgame-close")
    )?.focus({ preventScroll: true });
  }, []);
  function toggleSelection(line: EndgameLine) {
    const next = selected === line ? undefined : line;
    setSelected(next);
    onPreview(next?.line[0] ?? null);
  }
  const totals = scoreTotalsAtPosition(game);
  const complete = result.checked === result.total;
  const yourTurn = firstPlayer === "you";
  const title = recorded ? "Recorded endgame line" : yourTurn ? "Your endgame" : "Opponent endgame";
  const sortDirection = yourTurn ? "descending" : "ascending";
  return (
    <section
      className="results-panel panel with-reply-column with-endgame-estimates opponent-endgame"
      aria-label={title}
      ref={panel}
    >
      <header className="results-title possible-moves-title">
        <div className="heading-with-icon">
          <CalculationIndicator active={false} idleIcon={<Swords />} />
          <h2>{title}</h2>
          {!recorded && !!result.lines.length && (
            <span className="count-badge">{result.lines.length}</span>
          )}
        </div>
        <button
          className="icon-button results-close opponent-endgame-close"
          type="button"
          aria-label={recorded ? "Close recorded endgame line" : yourTurn ? "Close your endgame" : "Close opponent endgame"}
          onClick={onClose}
        >
          <X size={16} aria-hidden="true" />
        </button>
      </header>
      <p className="opponent-endgame-note">{yourTurn ? "You play next" : "Opponent plays next"}</p>
      {!complete && (
        <div className="endgame-search-limit">
          <p className="opponent-endgame-note" role="status">
            {recorded ? "Search limit reached before the line was solved." : (
              <>Search limit reached. Checked {result.checked.toLocaleString()} of {result.total.toLocaleString()} options.</>
            )}
          </p>
          <button type="button" className="button secondary" onClick={onContinueSearch}>
            Continue search
          </button>
        </div>
      )}
      {!recorded && (result.lines.length > 0 ? (
        <>
          <div className="result-columns" aria-hidden="true">
            <span className="result-word-heading">WORD</span>
            <span className="result-points-heading">PTS</span>
            <span className="result-reply-heading opponent-swing-heading" data-sort-direction={sortDirection}>
              SWING {yourTurn ? <ChevronDown size={10} /> : <ChevronUp size={10} />}
            </span>
            <span className="result-leave-heading">LEAVE</span>
            <span className="result-position-heading">POS</span>
          </div>
          <ol
            className="opponent-endgame-moves"
            aria-label={`${yourTurn ? "Your moves" : "Opponent moves"} sorted by swing for you, ${sortDirection}`}
          >
            {result.lines.map((line, index) => {
              const move = line.line[0];
              const length = endgameLength(line);
              const leave = move?.leave ?? (yourTurn ? rackLetters(game.rack) : opponentRack);
              const bingo = !!move && isBingo(game.template, move.tiles.length);
              const margin =
                totals && totals.you - totals.opponent + line.spread;
              return (
                <li key={move?.id ?? "pass"}>
                  <button
                    className={`result-row${selected === line ? " pinned" : ""}${bingo ? " bingo" : ""}`}
                    type="button"
                    aria-expanded={selected === line}
                    aria-describedby={move ? definitions.descriptionId(move.id) : undefined}
                    aria-controls={selected === line ? detailId : undefined}
                    onPointerEnter={(event) => {
                      if (move && !selected && canHoverWithMouse(event.pointerType))
                        onPreview(move);
                    }}
                    onPointerLeave={(event) => {
                      if (move && !selected && canHoverWithMouse(event.pointerType))
                        onPreview(null);
                    }}
                    onPointerDown={(event) => { pointer.current = event.pointerType; }}
                    onClick={(event) => {
                      if (move && onPlay && shouldPlayMove(event.detail, pointer.current, selected === line)) {
                        onPlay(move);
                      } else {
                        toggleSelection(line);
                      }
                    }}
                    onContextMenu={(event) => {
                      event.preventDefault();
                      if (!definitions.ownsContextMenu(event.target))
                        toggleSelection(line);
                    }}
                  >
                    <span className="result-word result-stack">
                      <span className="result-rank">{index + 1}</span>
                      {move ? (
                        <span className="result-letters" {...definitions.wordProps(move.word, move.id)}>
                          <MoveLetters
                            move={move}
                            size={game.template.size}
                            board={game.board}
                            showTileTitles={!definitions.available}
                          />
                        </span>
                      ) : (
                        <span className="result-letters">Pass</span>
                      )}
                      <small className="result-word-detail">
                        {bingo && <BingoBadge />}
                        <span className="result-word-note">
                          {move
                            ? `${move.tiles.length} ${move.tiles.length === 1 ? "tile" : "tiles"}`
                            : "No tiles played"}
                        </span>
                      </small>
                    </span>
                    <span className="result-score">
                      <strong>{move?.score ?? 0}</strong>
                    </span>
                    <span className="result-reply-metric reply-cell endgame-estimate">
                      <strong className={scoreTone(line.spread)}>
                        {signedPoints(line.spread)}
                      </strong>
                      {margin !== undefined && (
                        <small className={scoreTone(margin)}>
                          {finalMarginLabel(margin)}
                        </small>
                      )}
                      <small
                        className="reply-neutral endgame-ply-count"
                        title={length.expanded}
                      >
                        {length.compact}
                      </small>
                    </span>
                    <span className="result-leave">{leave || "—"}</span>
                    <span className="result-coordinate">
                      {move
                        ? moveLocation(move)
                        : "—"}
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
        </>
      ) : (
        <div className="results-empty">
          <h3>No complete lines found</h3>
        </div>
      ))}
      <footer className="results-foot">
        {!recorded && result.lines.length > 0 && (onPlay ? (
          <>
            <span className="hover-hint">Hover to preview · right-click to pin/unpin · click to play</span>
            <span className="tap-hint">
              Tap to preview · tap again to play
              {definitions.touch && " · hold the word to define"}
            </span>
          </>
        ) : (
          <span>
            {yourTurn ? "Select a move to preview its line" : "Select an opponent move to preview its line"}
            {definitions.touch
              ? " · hold a word to define"
              : definitions.mouse
                ? " · hover over a word to define"
                : ""}
          </span>
        ))}
        <MoveTimingButton timing={timing} />
      </footer>
      {selected && (
        <section
          className="inline-reply"
          id={detailId}
          aria-label={yourTurn ? "Your reply details" : "Opponent reply details"}
          data-move-preview-action
        >
          <h3 className="optimal-reply-title">
            <span>Reply details</span>
            <span className="optimal-reply-badge">
              <Check size={13} aria-hidden="true" /> Exact line
            </span>
          </h3>
          <OptimalReplyDetails
            game={game}
            line={selected}
            opponentRack={opponentRack}
            firstPlayer={firstPlayer}
            definitions={definitions}
          />
        </section>
      )}
      {localDefinitions.popup}
    </section>
  );
}

export function OpponentEndgamePending({
  progress,
  onCancel,
  firstPlayer,
  recorded = false,
}: {
  progress?: OpponentEndgameProgress;
  onCancel: () => void;
  firstPlayer: Player;
  recorded?: boolean;
}) {
  return (
    <div className="results-empty">
      <LoaderCircle className="spin" size={30} aria-hidden="true" />
      <h3 role="status">{recorded ? "Solving the recorded move…" : firstPlayer === "you" ? "Solving your endgame…" : "Solving opponent endgame…"}</h3>
      {progress && !recorded && (
        <p>
          {progress.checked.toLocaleString()} /{" "}
          {progress.total.toLocaleString()} options checked
        </p>
      )}
      <button className="button secondary" type="button" onClick={onCancel}>
        Cancel search
      </button>
    </div>
  );
}
