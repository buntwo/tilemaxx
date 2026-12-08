import { moveLetters } from "../../shared/notation";
import { Trophy } from "lucide-react";
import { DefinitionWord } from "./MoveDefinitions";
import {
  isBingo,
  type BingoRules,
  type Move,
  type Board,
} from "../../shared/model";

export function BingoBadge({
  title = "Bingo",
  className = "",
  heatmap = false,
}: {
  title?: string;
  className?: string;
  heatmap?: boolean;
}) {
  return (
    <span
      className={`bingo-badge${heatmap ? " heatmap-bingo-end" : ""} ${className}`}
      role="img"
      aria-label="Bingo"
      title={title}
    >
      {heatmap && <Trophy className="heatmap-bingo-rim" aria-hidden="true" />}
      <Trophy size={10} aria-hidden="true" />
    </span>
  );
}

export function MoveLetters({
  move,
  size,
  board,
  showTileTitles = true,
}: {
  move: Move;
  size: number;
  board?: Board;
  showTileTitles?: boolean;
}) {
  const letters = moveLetters(move, size, board);
  return letters.map((tile, index) => (
    <span
      key={index}
      className={`result-letter ${tile.existing ? "existing" : "played"}${tile.blank ? " assigned-blank" : ""}`}
      title={
        !showTileTitles ? undefined : tile.existing
          ? "Already on board"
          : tile.blank
            ? "Play a blank"
            : "Play from rack"
      }
    >
      {tile.letter.toUpperCase()}
    </span>
  ));
}

type MoveWordProps =
  | {
      word: string;
      notation?: string;
      bingo?: boolean;
    }
  | {
      move: { word: string; tiles: readonly unknown[] };
      rules: BingoRules;
    };

export default function MoveWord(props: MoveWordProps) {
  const word = "move" in props ? props.move.word : props.word;
  const notation = "notation" in props ? props.notation : undefined;
  const bingo =
    "move" in props
      ? isBingo(props.rules, props.move.tiles.length)
      : props.bingo;
  return (
    <DefinitionWord word={word} className={bingo ? "bingo-move-word" : undefined}>
      {notation === undefined ? word : <span className="move-notation">{notation}</span>}
      {bingo && <> <BingoBadge /></>}
    </DefinitionWord>
  );
}
