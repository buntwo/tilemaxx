import { useMemo, useState } from "react";
import { isSimulatedStyle, supportsSimulatedStyle } from "../shared/simulated-styles";
import type { MoveStyle } from "../shared/move-results";
import { PLAYER_PROFILES, type PlayerProfile } from "../shared/player-profiles";

type OpeningStyle = MoveStyle | "all";

function readStyle(value: string | undefined, solo: boolean): MoveStyle | undefined {
  return isSimulatedStyle(value)
    ? (supportsSimulatedStyle(value, solo) ? value : undefined)
    : PLAYER_PROFILES.find((profile) => profile === value);
}

export function useGamePlayingStyle(gameId?: string, solo = false) {
  const [selections, setSelections] = useState(
    () => new Map<string, { remembered?: MoveStyle; opening?: OpeningStyle }>(),
  );
  const key = gameId ? `tilemaxx:playing-style:${gameId}` : undefined;
  const openingKey = gameId ? `tilemaxx:played-style:${gameId}` : undefined;
  const stored = useMemo(() => {
    if (!key || !openingKey) return {};
    try {
      const opening = localStorage.getItem(openingKey) ?? undefined;
      return {
        remembered: readStyle(localStorage.getItem(key) ?? undefined, solo),
        opening: opening === "all" ? "all" as const : readStyle(opening, solo),
      };
    } catch {
      return {};
    }
  }, [key, openingKey, solo]);
  const { remembered, opening } = (gameId && selections.get(gameId)) || stored;

  function select(style?: MoveStyle) {
    if (!gameId || !key || !openingKey || (isSimulatedStyle(style) && !supportsSimulatedStyle(style, solo))) return;
    setSelections((current) => new Map(current).set(gameId, { remembered: style }));
    try {
      if (style) localStorage.setItem(key, style);
      else localStorage.removeItem(key);
      localStorage.removeItem(openingKey);
    } catch {
      // Keep the in-memory selection if storage is unavailable.
    }
  }

  function recordPlay(style?: MoveStyle) {
    if (!gameId || !openingKey) return;
    const opening = style ?? "all";
    setSelections((current) => new Map(current).set(gameId, { remembered, opening }));
    try {
      localStorage.setItem(openingKey, opening);
    } catch {
      // Keep the in-memory selection if storage is unavailable.
    }
  }

  return { remembered, opening: opening ?? remembered, select, recordPlay };
}

export function usePlayingStyleSample(positionKey: string, profile?: PlayerProfile) {
  const [samples, setSamples] = useState<{
    positionKey: string;
    draws: Partial<Record<PlayerProfile, number>>;
  }>();
  const sample = samples?.positionKey === positionKey && profile
    ? samples.draws[profile] ?? 0
    : 0;

  function resample() {
    if (!profile) return;
    setSamples((current) => {
      const draws = current?.positionKey === positionKey ? current.draws : {};
      return { positionKey, draws: { ...draws, [profile]: (draws[profile] ?? 0) + 1 } };
    });
  }

  return { sample, resample };
}
