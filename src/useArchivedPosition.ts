import { useEffect, useMemo, useState } from "react";
import { archiveForReview } from "../shared/archive-history";
import { restoreArchivedGame, type Game } from "../shared/model";

export function useArchivedPosition(game: Game | undefined) {
  const [edited, setEdited] = useState<Game>();
  const final = useMemo(() => {
    if (!game?.archived) return;
    const restored = restoreArchivedGame(game);
    // Older archives may have only a board snapshot. Keep their recorded
    // replay and start local editing with a fresh undo history.
    return game.archivedState && game.archivedBoard
      ? restored
      : archiveForReview({ ...restored, past: game.past, future: game.future });
  }, [game]);
  const id = final?.id;
  useEffect(() => {
    setEdited(undefined);
  }, [id]);
  const position = useMemo(() => {
    if (!final || edited?.id !== final.id) return final;
    // Library metadata can be updated while this position is open.
    return {
      ...final,
      board: edited.board,
      rack: edited.rack,
      excludedRackSlots: edited.excludedRackSlots,
      requiredRackSlots: edited.requiredRackSlots,
      scoring: edited.scoring,
      trackScores: edited.trackScores,
      trackedMoves: edited.trackedMoves,
      past: edited.past,
      future: edited.future,
      template: { ...final.template, premiums: edited.template.premiums },
      savedBoardWordScores: edited.savedBoardWordScores,
    };
  }, [final, edited]);
  return { final, position, setEdited };
}
