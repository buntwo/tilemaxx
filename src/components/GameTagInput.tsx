import type { ComponentProps } from "react";
import { gameTagKey, gameTagSuggestions, MAX_GAME_TAG_LENGTH } from "../../shared/game-tags";
import type { Game } from "../../shared/model";
import SuggestionInput from "./SuggestionInput";

export default function GameTagInput({
  games,
  value,
  ...input
}: Omit<ComponentProps<typeof SuggestionInput>, "value" | "suggestions" | "suggestionsLabel"> & {
  games: readonly Pick<Game, "tags">[];
  value: string;
}) {
  const key = gameTagKey(value);
  const suggestions = gameTagSuggestions(games).filter((tag) => gameTagKey(tag).includes(key));
  return (
    <SuggestionInput
      {...input}
      maxLength={MAX_GAME_TAG_LENGTH}
      value={value}
      suggestions={suggestions}
      suggestionsLabel="Game tags"
    />
  );
}
