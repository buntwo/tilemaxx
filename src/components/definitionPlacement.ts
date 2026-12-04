type Side = "above" | "below" | "left" | "right";
type PlacementSide = Side | `${"above" | "below"}-${"left" | "right"}`;

type Rect = { left: number; top: number; right: number; bottom: number };
type WordRect = Rect & { direction: "across" | "down" };
type Pointer = { x: number; y: number; angle: number; length: number; width: number };
type Placement = { side: PlacementSide; left: number; top: number; height: number; pointer: Pointer };

export const definitionViewportInset = 8;
const gap = 9;
const minScrollableHeight = 105;
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));

function preferredSides(anchor: Rect, words: readonly WordRect[]): PlacementSide[] {
  if (words.length > 1)
    return ["above-right", "below-right", "above-left", "below-left", "right", "left", "above", "below"];
  const [word] = words;
  if (word?.direction === "down") return ["right", "left", "below", "above"];
  if (word && anchor.left <= word.left) return ["left", "above", "below", "right"];
  if (word && anchor.right >= word.right) return ["right", "above", "below", "left"];
  return ["above", "below", "right", "left"];
}

export function placeBoardDefinition({
  anchor, words, viewport, width, height, preferredHeight = height,
}: {
  anchor: Rect;
  words: readonly WordRect[];
  viewport: Rect;
  width: number;
  height: number;
  preferredHeight?: number;
}): Placement | undefined {
  const cx = (anchor.left + anchor.right) / 2;
  const cy = (anchor.top + anchor.bottom) / 2;
  const edge = definitionViewportInset;
  const bounds = {
    left: viewport.left + edge, top: viewport.top + edge,
    right: viewport.right - edge, bottom: viewport.bottom - edge,
  };
  const protectedWords = words.map(word => ({
    left: word.left - edge, top: word.top - edge,
    right: word.right + edge, bottom: word.bottom + edge,
  }));

  function fitsHorizontally(left: number, word: Rect) {
    return left + width > word.left && left < word.right;
  }

  function candidate(side: PlacementSide, left: number, top: number, height: number): Placement | undefined {
    if ((side.endsWith("right") && left < anchor.right + gap) ||
        (side.endsWith("left") && left + width > anchor.left - gap) ||
        (side.startsWith("below") && top < anchor.bottom + gap) ||
        (side.startsWith("above") && top + height > anchor.top - gap)) return;
    const [vertical, horizontal] = side.split("-");
    const diagonal = horizontal !== undefined;
    let x = clamp(cx - left, 9, width - 9);
    let y = clamp(cy - top, 9, height - 9);
    if (diagonal) {
      x = horizontal === "right" ? 4 : width - 4;
      y = vertical === "above" ? height - 4 : 4;
    } else if (side === "above" || side === "below") {
      y = side === "above" ? height - 2 : 2;
    } else {
      x = side === "right" ? 2 : width - 2;
    }

    const dx = cx - left - x;
    const dy = cy - top - y;
    const distance = Math.hypot(dx, dy);
    const tileEdge = distance * Math.min(
      (anchor.right - cx) / Math.abs(dx), (anchor.bottom - cy) / Math.abs(dy),
    );
    const length = diagonal ? 16 : 9;
    // The pointer must reach the selected tile across a short gap.
    if (distance - tileEdge > length + gap) return;
    return { side, left, top, height, pointer: { x, y, angle: Math.atan2(-dx, dy), length, width: diagonal ? 14 : 11 } };
  }

  let compact: Placement | undefined;
  for (const side of preferredSides(anchor, words)) {
    const minX = side.endsWith("right") ? Math.max(bounds.left, anchor.right + gap) : bounds.left;
    const maxX = side.endsWith("left") ? Math.min(bounds.right, anchor.left - gap) : bounds.right;
    const minY = side.startsWith("below") ? Math.max(bounds.top, anchor.bottom + gap) : bounds.top;
    const maxY = side.startsWith("above") ? Math.min(bounds.bottom, anchor.top - gap) : bounds.bottom;
    if (maxX - minX < width || maxY - minY < Math.min(height, minScrollableHeight)) continue;
    const centerX = clamp(cx - width / 2, minX, maxX - width);
    const lefts = new Set([centerX, minX, maxX - width]);
    for (const word of protectedWords) {
      lefts.add(clamp(word.left - width, minX, maxX - width));
      lefts.add(clamp(word.right, minX, maxX - width));
    }

    let full: Placement | undefined;
    let bestDistance = Infinity;
    for (const left of lefts) {
      let slots = [[minY, maxY]];
      for (const word of protectedWords) {
        if (!fitsHorizontally(left, word)) continue;
        slots = slots.flatMap(([start, stop]) => {
          if (word.bottom <= start || word.top >= stop) return [[start, stop]];
          return [[start, word.top], [word.bottom, stop]].filter(([a, b]) => b > a);
        });
      }
      for (const [start, stop] of slots) {
        const fittedHeight = Math.min(height, Math.floor(stop - start));
        if (fittedHeight < Math.min(height, minScrollableHeight)) continue;
        const top = clamp(cy - fittedHeight / 2, start, stop - fittedHeight);
        const placement = candidate(side, left, top, fittedHeight);
        if (!placement) continue;
        if (fittedHeight >= preferredHeight) {
          const distance = Math.hypot(cx - left - placement.pointer.x, cy - top - placement.pointer.y);
          if (distance < bestDistance) {
            full = placement;
            bestDistance = distance;
          }
        } else if (!compact || fittedHeight > compact.height) {
          compact = placement;
        }
      }
    }
    if (full) return full;
  }
  return compact;
}

export function fitBoardDefinitionContent(placement: Placement, contentHeight: number) {
  const height = Math.min(contentHeight, placement.height);
  const bottom = placement.top + placement.height;
  const pointerTop = placement.top + placement.pointer.y;
  const top = placement.side.startsWith("above") ? bottom - height
    : placement.side.startsWith("below") ? placement.top
      : clamp(pointerTop - Math.min(24, height - 9), placement.top, bottom - height);
  return {
    ...placement,
    top,
    height,
    pointer: { ...placement.pointer, y: pointerTop - top },
  };
}

export function boardDefinitionOutline({ side, pointer, height }: Placement, width: number, renderedHeight: number) {
  const left = 0.5;
  const top = 0.5;
  const right = width - 0.5;
  const bottom = renderedHeight - 0.5;
  const radius = Math.min(7.5, (right - left) / 2, (bottom - top) / 2);
  const pointerY = pointer.y + (side.startsWith("above") ? renderedHeight - height : 0);
  const tipX = pointer.x - Math.sin(pointer.angle) * pointer.length;
  const tipY = pointerY + Math.cos(pointer.angle) * pointer.length;
  const tip = `L${tipX} ${tipY}`;

  function tailOnEdge(edge: number, start: number, end: number, horizontal: boolean) {
    const direction = Math.sign(end - start);
    const normal = horizontal ? pointerY : pointer.x;
    const tangent = horizontal ? pointer.x : pointerY;
    const tipNormal = horizontal ? tipY : tipX;
    const tipTangent = horizontal ? tipX : tipY;
    const center = tangent + (tipTangent - tangent) * (edge - normal) / (tipNormal - normal);
    const base = (offset: number) => clamp(center + offset, Math.min(start, end), Math.max(start, end));
    const first = base(-direction * pointer.width / 2);
    const last = base(direction * pointer.width / 2);
    return horizontal ? `L${first} ${edge} ${tip} L${last} ${edge}` : `L${edge} ${first} ${tip} L${edge} ${last}`;
  }

  return [
    `M${left + radius} ${top}`,
    side === "below" ? tailOnEdge(top, left + radius, right - radius, true) : "",
    `L${right - radius} ${top}`,
    side === "below-left" ? `${tip} L${right} ${top + radius}` : `Q${right} ${top} ${right} ${top + radius}`,
    side === "left" ? tailOnEdge(right, top + radius, bottom - radius, false) : "",
    `L${right} ${bottom - radius}`,
    side === "above-left" ? `${tip} L${right - radius} ${bottom}` : `Q${right} ${bottom} ${right - radius} ${bottom}`,
    side === "above" ? tailOnEdge(bottom, right - radius, left + radius, true) : "",
    `L${left + radius} ${bottom}`,
    side === "above-right" ? `${tip} L${left} ${bottom - radius}` : `Q${left} ${bottom} ${left} ${bottom - radius}`,
    side === "right" ? tailOnEdge(left, bottom - radius, top + radius, false) : "",
    `L${left} ${top + radius}`,
    side === "below-right" ? `${tip} L${left + radius} ${top}` : `Q${left} ${top} ${left + radius} ${top}`,
    "Z",
  ].filter(Boolean).join(" ");
}
