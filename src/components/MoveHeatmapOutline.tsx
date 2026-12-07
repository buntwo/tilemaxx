import { memo, useMemo } from "react";

const cornerRadius = 0.14;
const playedInset = 0.18;

function roundedContour(corners: readonly number[], stride: number, inset: number) {
  const points = corners.map((vertex) => ({ x: vertex % stride, y: Math.floor(vertex / stride) }));
  return points.map(({ x, y }, index) => {
    const before = points[(index + points.length - 1) % points.length];
    const after = points[(index + 1) % points.length];
    const beforeX = Math.sign(before.x - x);
    const beforeY = Math.sign(before.y - y);
    const afterX = Math.sign(after.x - x);
    const afterY = Math.sign(after.y - y);
    // The filled squares lie to the right of each directed edge.
    const cornerX = x + inset * (beforeY - afterY);
    const cornerY = y + inset * (afterX - beforeX);
    const entry = `${cornerX + cornerRadius * beforeX} ${cornerY + cornerRadius * beforeY}`;
    const exit = `${cornerX + cornerRadius * afterX} ${cornerY + cornerRadius * afterY}`;
    return `${index === 0 ? "M" : "L"}${entry} Q${cornerX} ${cornerY} ${exit}`;
  }).join(" ") + " Z";
}

function outlinePath(cells: Uint32Array | readonly string[], size: number, inset = 0) {
  const stride = size + 1;
  // Each edge is encoded as four directions at its starting vertex, clockwise from east.
  const edges = new Set<number>();
  for (let index = 0; index < cells.length; index++) {
    if (!cells[index]) continue;
    const col = index % size;
    const topLeft = index + Math.floor(index / size);
    if (!cells[index - size]) edges.add(topLeft * 4);
    if (col === size - 1 || !cells[index + 1]) edges.add((topLeft + 1) * 4 + 1);
    if (!cells[index + size]) edges.add((topLeft + stride + 1) * 4 + 2);
    if (!col || !cells[index - 1]) edges.add((topLeft + stride) * 4 + 3);
  }

  const step = [1, stride, -1, -stride];
  const contours: string[] = [];
  for (const first of edges) {
    const corners: number[] = [];
    let edge = first;
    do {
      edges.delete(edge);
      const direction = edge % 4;
      const vertex = Math.floor(edge / 4) + step[direction];
      // Turn right first at a shared corner to keep diagonally touching regions separate.
      const right = vertex * 4 + (direction + 1) % 4;
      const straight = vertex * 4 + direction;
      edge = right === first || edges.has(right) ? right
        : straight === first || edges.has(straight) ? straight
        : vertex * 4 + (direction + 3) % 4;
      if (edge % 4 !== direction) corners.push(vertex);
    } while (edge !== first);
    contours.push(roundedContour(corners, stride, inset));
  }
  return contours.join(" ");
}

export default memo(function MoveHeatmapOutline({ coverage, board, size }: {
  coverage: Uint32Array;
  board?: readonly string[];
  size: number;
}) {
  const path = outlinePath(coverage, size);
  const played = useMemo(() => board && outlinePath(board, size, playedInset), [board, size]);
  if (!path && !played) return null;
  return (
    <svg className="move-heatmap-outline" viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
      {path && <path d={path} vectorEffect="non-scaling-stroke" />}
      {played && (
        <>
          <path className="move-heatmap-played-edge" d={played} vectorEffect="non-scaling-stroke" />
          <path className="move-heatmap-played" d={played} vectorEffect="non-scaling-stroke" />
        </>
      )}
    </svg>
  );
});
