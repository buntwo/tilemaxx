import { useState } from "react";
import { scorePlacement } from "../../shared/game-scoring";
import type { Game } from "../../shared/model";
import { placeTiles } from "../../shared/move-analysis";
import { moveLocation } from "../../shared/notation";
import type { PremiumLookaheadTurn } from "../../shared/premium-lookahead";
import { scoreTone } from "../score-tone";
import Board from "./Board";
import MiniTiles from "./MiniTiles";
import MoveWord from "./MoveWord";
import ScoreBreakdown from "./ScoreBreakdown";
import "./premium-lookahead-details.css";

const spokenTiles = (tiles: string) =>
  Array.from(tiles, (tile) => tile === "?" ? "blank" : tile).join(", ");

export default function PremiumLookaheadDetails({ game, line }: {
  game: Game;
  line: readonly PremiumLookaheadTurn[];
}) {
  const [selected, setSelected] = useState(line.length - 1);
  let board = game.board;
  const steps = line.map((turn) => {
    const before = board;
    if (turn.move) board = placeTiles(board, turn.move);
    return { ...turn, board: before };
  });
  const step = steps[selected];
  const breakdown = step.move && scorePlacement(
    step.board, placeTiles(step.board, step.move), game.template, step.move.direction,
  );

  return (
    <>
      <p className="premium-line-note">One modeled continuation. Select a turn to see its placement.</p>
      <div className="premium-line-layout">
        <ol className="premium-line-turns">
          {steps.map(({ player, move, draw }, index) => (
            <li key={index}>
              <button type="button" aria-pressed={index === selected} onClick={() => setSelected(index)}>
                <span className="premium-line-turn">
                  <small>{index === 0 ? "Setup" : player === "opponent" ? "Opponent" : "You"}</small>
                  <strong>{move ? <MoveWord move={move} rules={game.template} /> : "Pass"}</strong>
                  {move && <small>{moveLocation(move)} {move.direction}</small>}
                </span>
                {move && <strong className={scoreTone(player === "you" ? move.score : -move.score)}>{move.score} pts</strong>}
              </button>
              {draw && index < steps.length - 1 && (
                <div className="premium-line-draw">
                  <span>{player === "you" ? "You draw" : "Opponent draws"}</span>
                  <span role="img" aria-label={spokenTiles(draw)}>
                    <MiniTiles tiles={draw} opponent={player === "opponent"} />
                  </span>
                </div>
              )}
            </li>
          ))}
        </ol>
        <figure className="optimal-reply-board">
          <figcaption>
            <span>{step.player === "you" ? "Your rack" : "Modeled opponent rack"}</span>
            {step.rack ? (
              <span role="img" aria-label={spokenTiles(step.rack)}>
                <MiniTiles tiles={step.rack} opponent={step.player === "opponent"} />
              </span>
            ) : " · empty"}
          </figcaption>
          <Board compact template={game.template} board={step.board} preview={step.move} previewPlayer={step.player} />
          {breakdown && <ScoreBreakdown breakdown={breakdown} />}
        </figure>
      </div>
    </>
  );
}
