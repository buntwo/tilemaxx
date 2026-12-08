import { memo, useLayoutEffect, useMemo, useRef, useState } from "react";

const cornerRadius = 0.14;
type Point = { x: number; y: number };

function roundedContour(points: readonly Point[], inset: number) {
  return points.map(({ x, y }, index) => {
    const before = points[(index + points.length - 1) % points.length];
    const after = points[(index + 1) % points.length];
    const beforeX = Math.sign(before.x - x);
    const beforeY = Math.sign(before.y - y);
    const afterX = Math.sign(after.x - x);
    const afterY = Math.sign(after.y - y);
    // The shaded squares lie to the right of both directed edges, including around holes.
    const cornerX = x + inset * (beforeY - afterY);
    const cornerY = y + inset * (afterX - beforeX);
    const entry = `${cornerX + cornerRadius * beforeX} ${cornerY + cornerRadius * beforeY}`;
    const exit = `${cornerX + cornerRadius * afterX} ${cornerY + cornerRadius * afterY}`;
    return `${index === 0 ? "M" : "L"}${entry} Q${cornerX} ${cornerY} ${exit}`;
  }).join(" ") + " Z";
}

function outlineContours(cells: Uint32Array, size: number) {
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

export default memo(function MoveHeatmapOutline({ coverage, size }: {
  coverage: Uint32Array;
  size: number;
}) {
  const svg = useRef<SVGSVGElement>(null);
  const contours = useMemo(() => outlineContours(coverage, size), [coverage, size]);
  const hasOutline = contours.length > 0;
  const [inset, setInset] = useState(0);
  useLayoutEffect(() => {
    const element = svg.current;
    const grid = element?.parentElement;
    if (!element || !grid) return;
    const measure = () => {
      const gap = parseFloat(getComputedStyle(grid).columnGap);
      const style = getComputedStyle(element);
      const width = parseFloat(style.width);
      const stroke = parseFloat(style.strokeWidth) || 0;
      // Place the stroke's inside edge against the tile. The path runs half a stroke farther out.
      setInset(gap > 0 && width > 0 ? (gap - stroke) * size / (2 * width) : 0);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [hasOutline, size]);
  if (!hasOutline) return null;
  const path = contours.map((contour) => roundedContour(contour, inset)).join(" ");
  return (
    <svg ref={svg} className="move-heatmap-outline" viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
      <path d={path} vectorEffect="non-scaling-stroke" />
    </svg>
  );
});
