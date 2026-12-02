import { useMemo, useState } from "react";
import { isSimulatedStyle, supportsSimulatedStyle } from "../shared/simulated-styles";
import type { MoveStyle } from "../shared/move-results";
import { PLAYER_PROFILES, type PlayerProfile } from "../shared/player-profiles";

export function useGamePlayingStyle(gameId?: string, solo = false) {
  const [selections, setSelections] = useState(
    () => new Map<string, MoveStyle | undefined>(),
  );
  const key = gameId ? `tilemaxx:playing-style:${gameId}` : undefined;
  const stored = useMemo(() => {
    if (!key) return;
    try {
      const value = localStorage.getItem(key) ?? undefined;
      return isSimulatedStyle(value)
        ? (supportsSimulatedStyle(value, solo) ? value : undefined)
        : PLAYER_PROFILES.find((profile) => profile === value);
    } catch {
      return undefined;
    }
  }, [key, solo]);

  function select(style?: MoveStyle) {
    if (!gameId || !key || (isSimulatedStyle(style) && !supportsSimulatedStyle(style, solo))) return;
    setSelections((current) => new Map(current).set(gameId, style));
    try {
      if (style) localStorage.setItem(key, style);
      else localStorage.removeItem(key);
    } catch {
      // Keep the in-memory selection if storage is unavailable.
    }
  }

  const style =
    gameId && selections.has(gameId) ? selections.get(gameId) : stored;
  return [style, select] as const;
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
