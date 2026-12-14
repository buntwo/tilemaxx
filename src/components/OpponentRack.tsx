import type { ReactNode } from "react";

export function opponentRackTileRects(panel: HTMLElement | null, slots: number[]) {
  return slots.map((slot) =>
    panel?.querySelector(`[data-opponent-rack-slot="${slot}"]`)?.getBoundingClientRect(),
  );
}

export default function OpponentRack({
  rack,
  flyingSlots,
  children,
}: {
  rack: string;
  flyingSlots?: readonly number[];
  children: ReactNode;
}) {
  const tiles = [...rack];
  return (
    <div className="rack-lane opponent-rack-lane">
      <small className="rack-owner-label" aria-hidden="true">
        Opponent
      </small>
      <div
        className="opponent-rack-tiles"
        role="img"
        aria-label={`Opponent rack: ${tiles.map((tile) => (tile === "?" ? "blank" : tile)).join(", ")}`}
      >
        {tiles.map((tile, index) => (
          <span
            className={tile === "?" ? "blank" : undefined}
            data-opponent-rack-slot={index}
            data-in-flight={flyingSlots?.includes(index) || undefined}
            key={index}
            aria-hidden="true"
          >
            {tile === "?" ? "" : tile}
          </span>
        ))}
      </div>
      {children}
    </div>
  );
}
