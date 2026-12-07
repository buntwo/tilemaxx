import { useState } from "react";
import type { MoveStyle } from "../shared/move-results";

type AlternateView = "all" | "shortlist";
export type MoveListView = AlternateView | "style";

export function useMoveListNavigation(
  searchId: number | undefined,
  rememberedStyle?: MoveStyle,
  openingStyle: MoveStyle | "all" | undefined = rememberedStyle,
) {
  const [override, setOverride] = useState<{
    searchId: number;
    view: MoveListView;
  }>();
  const overrideView = override?.searchId === searchId ? override?.view : undefined;
  const style = overrideView === "style" ? rememberedStyle
    : overrideView || openingStyle === "all" ? undefined : openingStyle;
  const view: MoveListView = overrideView === "shortlist" ? "shortlist" : style ? "style" : "all";
  const returnView = view !== "style" && rememberedStyle ? "style"
    : view === "shortlist" ? "all" : undefined;

  function toggle(target: AlternateView) {
    const nextView = target === view ? returnView : target;
    if (searchId === undefined || !nextView) return false;
    setOverride({ searchId, view: nextView });
    return true;
  }

  return { view, style, rememberedStyle, returnView, toggle, reset: () => setOverride(undefined) };
}

export type MoveListNavigation = ReturnType<typeof useMoveListNavigation>;
