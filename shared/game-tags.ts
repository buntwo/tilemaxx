import type { Game } from "./model";

export const MAX_GAME_TAGS = 32;
export const MAX_GAME_TAG_LENGTH = 64;
export const CUSTOM_PREMIUMS_TAG = "custom-premiums";

export function gameTagKey(tag: string) {
  return tag.trim().toLowerCase();
}

export function countOtherGameTags(tags: readonly string[] = []) {
  return tags.filter((tag) => gameTagKey(tag) !== CUSTOM_PREMIUMS_TAG).length;
}

export function updateGameTag(game: Game, tag: string, action: "add-tag" | "remove-tag"): Game {
  const tags = game.tags ?? [];
  const key = gameTagKey(tag);
  const exists = tags.some((tag) => gameTagKey(tag) === key);
  if (action === "add-tag") {
    return key && !exists ? { ...game, tags: [...tags, tag.trim()] } : game;
  }
  if (!exists) return game;
  const remaining = tags.filter((tag) => gameTagKey(tag) !== key);
  return { ...game, tags: remaining.length ? remaining : undefined };
}

export function gameTagsMatch(tags: readonly string[] | undefined, query: string) {
  const key = gameTagKey(query);
  return !key || !!tags?.some((tag) => gameTagKey(tag).includes(key));
}

export function gameTagSuggestions(games: readonly Pick<Game, "tags">[]) {
  const choices = new Map<string, string>();
  for (const game of games) {
    for (const tag of game.tags ?? []) {
      const key = gameTagKey(tag);
      if (!choices.has(key)) choices.set(key, tag);
    }
  }
  return [...choices.values()].sort((a, b) => a.localeCompare(b));
}
