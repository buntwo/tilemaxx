import { analysisTemplate } from "../shared/leave-table";
import type { Game } from "../shared/model";
import { store } from "./store";

export function gameAnalysisTemplate(game: Pick<Game, "template" | "englishVariant" | "dictionaryId">) {
  const wordList = store.getSnapshot().data?.dictionaries.find(({ id }) => id === game.dictionaryId);
  return analysisTemplate(game, wordList?.name);
}
