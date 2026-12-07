import { memo, useMemo } from "react";

const cornerRadius = 0.14;
type Point = { x: number; y: number };
type StraightRun = { axis: "H" | "V"; line: number; start: number; end: number };

function roundedContour(points: readonly Point[]) {
  return points.map(({ x, y }, index) => {
    const before = points[(index + points.length - 1) % points.length];
    const after = points[(index + 1) % points.length];
    const beforeX = Math.sign(before.x - x);
    const beforeY = Math.sign(before.y - y);
    const afterX = Math.sign(after.x - x);
    const afterY = Math.sign(after.y - y);
    const entry = `${x + cornerRadius * beforeX} ${y + cornerRadius * beforeY}`;
    const exit = `${x + cornerRadius * afterX} ${y + cornerRadius * afterY}`;
    return `${index === 0 ? "M" : "L"}${entry} Q${x} ${y} ${exit}`;
  }).join(" ") + " Z";
}

function outlineContours(cells: Uint32Array | readonly string[], size: number) {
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
  const contours: Point[][] = [];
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
    contours.push(corners.map((vertex) => ({ x: vertex % stride, y: Math.floor(vertex / stride) })));
  }
  return contours;
}

function straightRuns(contours: readonly Point[][]): StraightRun[] {
  return contours.flatMap((points) => points.map((from, index) => {
    const to = points[(index + 1) % points.length];
    const horizontal = from.y === to.y;
    const a = horizontal ? from.x : from.y;
    const b = horizontal ? to.x : to.y;
    return {
      axis: horizontal ? "H" : "V",
      line: horizontal ? from.y : from.x,
      start: Math.min(a, b) + cornerRadius,
      end: Math.max(a, b) - cornerRadius,
    };
  }));
}

function sharedOutlinePath(coverage: readonly Point[][], played: readonly StraightRun[]) {
  const byLine = new Map<string, StraightRun[]>();
  for (const run of played) {
    const key = `${run.axis}${run.line}`;
    const sameLine = byLine.get(key);
    if (sameLine) sameLine.push(run);
    else byLine.set(key, [run]);
  }

  // Only shade overlapping straight spans. Rounded turns retain their base outline colors.
  const shared: string[] = [];
  for (const run of straightRuns(coverage)) {
    for (const other of byLine.get(`${run.axis}${run.line}`) ?? []) {
      const start = Math.max(run.start, other.start);
      const end = Math.min(run.end, other.end);
      if (start >= end) continue;
      shared.push(run.axis === "H" ? `M${start} ${run.line}H${end}` : `M${run.line} ${start}V${end}`);
    }
  }
  return shared.join(" ");
}

export default memo(function MoveHeatmapOutline({ coverage, board, size }: {
  coverage: Uint32Array;
  board?: readonly string[];
  size: number;
}) {
  const contours = outlineContours(coverage, size);
  const path = contours.map(roundedContour).join(" ");
  const played = useMemo(() => {
    const contours = board ? outlineContours(board, size) : [];
    return { path: contours.map(roundedContour).join(" "), runs: straightRuns(contours) };
  }, [board, size]);
  if (!path && !played.path) return null;
  const shared = played.runs.length ? sharedOutlinePath(contours, played.runs) : "";
  return (
    <svg className="move-heatmap-outline" viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
      {/* Place green over the beige casing and under the beige stroke so the arms meet at crossings. */}
      {played.path && <path className="move-heatmap-played-edge" d={played.path} vectorEffect="non-scaling-stroke" />}
      {path && <path className="move-heatmap-coverage" d={path} vectorEffect="non-scaling-stroke" />}
      {played.path && <path className="move-heatmap-played" d={played.path} vectorEffect="non-scaling-stroke" />}
      {shared && <path className="move-heatmap-shared" d={shared} strokeDasharray="10 8" vectorEffect="non-scaling-stroke" />}
    </svg>
  );
});
