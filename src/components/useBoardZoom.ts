import { useCallback, useLayoutEffect, useRef, useState, type MouseEvent, type PointerEvent } from "react";

type Point = { x: number; y: number };
// Offsets are fractions of the unscaled grid, so they remain bounded on resize.
type View = Point & { scale: number };
type Frame = { left: number; top: number; width: number; height: number };
type Gesture = {
  start: Point;
  distance: number;
  view: View;
  frame: Frame;
};

const FIT: View = { x: 0, y: 0, scale: 1 };
const MAX_SCALE = 3;
const PAN_THRESHOLD = 8;

function measure(contacts: Map<number, Point>) {
  const [first, second] = contacts.values();
  if (!second) return { center: first, distance: 0 };
  return {
    center: { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 },
    distance: Math.hypot(second.x - first.x, second.y - first.y),
  };
}

function clampOffset(offset: number, scale: number) {
  return Math.max(1 - scale, Math.min(0, offset));
}

function keepPinchOnBoard(board: HTMLElement) {
  let pinching = false;
  const startedOnBoard = ({ target }: Touch) => target instanceof Node && board.contains(target);

  function onTouch(event: TouchEvent) {
    // Touch targets stay where their contacts started, even beyond the grid.
    if (!pinching && event.touches.length >= 2) {
      pinching = Array.from(event.touches).filter(startedOnBoard).length >= 2;
    }
    if (pinching && event.cancelable) event.preventDefault();
  }

  function onRelease(event: TouchEvent) {
    if (pinching && !Array.from(event.touches).some(startedOnBoard)) pinching = false;
  }

  // At full-board size, pan-y lets a single finger scroll the page. Claim
  // two-finger input before the browser turns its first movement into a scroll.
  board.addEventListener("touchstart", onTouch, { passive: false });
  board.addEventListener("touchmove", onTouch, { passive: false });
  board.addEventListener("touchend", onRelease);
  board.addEventListener("touchcancel", onRelease);
  return () => {
    board.removeEventListener("touchstart", onTouch);
    board.removeEventListener("touchmove", onTouch);
    board.removeEventListener("touchend", onRelease);
    board.removeEventListener("touchcancel", onRelease);
  };
}

export type BoardZoom = ReturnType<typeof useBoardZoom>;

export function useBoardZoom(boardKey: string | undefined) {
  const [zoomed, setZoomed] = useState(false);
  const grid = useRef<HTMLDivElement | null>(null);
  const tiles = useRef<HTMLDivElement | null>(null);
  const view = useRef(FIT);
  const contacts = useRef(new Map<number, Point>());
  const gesture = useRef<Gesture | null>(null);
  const suppressClick = useRef(false);
  const enabled = !!boardKey && navigator.maxTouchPoints > 0;

  const applyView = useCallback((next: View) => {
    const wasZoomed = view.current.scale > 1;
    const isZoomed = next.scale > 1;
    view.current = next;
    if (grid.current) {
      const style = grid.current.style;
      style.setProperty("--board-zoom", String(next.scale));
      style.setProperty("--board-label-scale", String(1 / next.scale));
      style.setProperty("--board-pan-x", `${next.x * 100}%`);
      style.setProperty("--board-pan-y", `${next.y * 100}%`);
    }
    if (wasZoomed !== isZoomed) setZoomed(isZoomed);
  }, []);

  const fit = useCallback(() => {
    contacts.current.clear();
    gesture.current = null;
    applyView(FIT);
  }, [applyView]);

  useLayoutEffect(fit, [boardKey, fit]);

  const attachGrid = useCallback((element: HTMLDivElement | null) => {
    if (!element) return;
    grid.current = element;
    tiles.current = element.querySelector(".board-tiles");
    applyView(view.current);
    const detachScrollGuard = keepPinchOnBoard(element);
    return () => {
      detachScrollGuard();
      grid.current = null;
      tiles.current = null;
      contacts.current.clear();
      gesture.current = null;
    };
  }, [applyView]);

  function startGesture() {
    const rect = tiles.current?.parentElement?.getBoundingClientRect();
    if (!rect?.width || !rect.height) return;
    const { center, distance } = measure(contacts.current);
    gesture.current = { start: center, distance, view: view.current, frame: rect };
  }

  function pointerDown(event: PointerEvent<HTMLDivElement>) {
    if (!contacts.current.size) suppressClick.current = false;
    if (event.pointerType !== "touch" || (!event.isPrimary && !contacts.current.size)) return false;
    if (!(event.target instanceof Node) || !grid.current?.contains(event.target)) return false;
    contacts.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    startGesture();
    if (contacts.current.size < 2) return false;
    suppressClick.current = true;
    // Keep both contacts routed to the board after either crosses its edge.
    for (const id of contacts.current.keys()) {
      event.currentTarget.setPointerCapture?.(id);
    }
    return true;
  }

  function pointerMove(event: PointerEvent<HTMLDivElement>) {
    const starting = gesture.current;
    if (!starting || !contacts.current.has(event.pointerId)) return false;
    contacts.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const { center, distance } = measure(contacts.current);
    const { frame, start } = starting;
    const dx = center.x - start.x;
    const dy = center.y - start.y;
    const pinching = contacts.current.size >= 2;
    if (!pinching && !suppressClick.current && Math.hypot(dx, dy) < PAN_THRESHOLD) return false;
    suppressClick.current = true;
    if (!pinching && starting.view.scale === 1) return true;

    const targetScale = pinching && starting.distance
      ? starting.view.scale * distance / starting.distance
      : starting.view.scale;
    const scale = targetScale < 1.025 ? 1 : Math.min(targetScale, MAX_SCALE);
    const ratio = scale / starting.view.scale;
    const startX = (start.x - frame.left) / frame.width - starting.view.x;
    const startY = (start.y - frame.top) / frame.height - starting.view.y;
    applyView({
      scale,
      x: clampOffset((center.x - frame.left) / frame.width - startX * ratio, scale),
      y: clampOffset((center.y - frame.top) / frame.height - startY * ratio, scale),
    });
    return true;
  }

  function pointerUp(event: PointerEvent<HTMLDivElement>) {
    if (!contacts.current.delete(event.pointerId)) return;
    gesture.current = null;
    if (contacts.current.size) startGesture();
  }

  function pointerCancel(event: PointerEvent<HTMLDivElement>) {
    if (!contacts.current.has(event.pointerId)) return false;
    contacts.current.clear();
    gesture.current = null;
    suppressClick.current = true;
    return true;
  }

  function click(event: MouseEvent<HTMLDivElement>) {
    if (!suppressClick.current || event.detail === 0) return;
    event.preventDefault();
    event.stopPropagation();
  }

  const reveal = useCallback((indices: readonly number[]) => {
    const element = tiles.current;
    const current = view.current;
    if (!element || current.scale === 1 || contacts.current.size || !indices.length) return;
    const rect = element.getBoundingClientRect();
    if (!rect.width || !rect.height) return;

    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    for (const index of indices) {
      const square = element.querySelector(`[data-cell="${index}"]`)?.getBoundingClientRect();
      if (!square) continue;
      left = Math.min(left, (square.left - rect.left) / rect.width);
      top = Math.min(top, (square.top - rect.top) / rect.height);
      right = Math.max(right, (square.right - rect.left) / rect.width);
      bottom = Math.max(bottom, (square.bottom - rect.top) / rect.height);
    }
    if (left === Infinity) return;
    const scale = Math.max(1, Math.min(current.scale, 1 / (right - left), 1 / (bottom - top)));
    const x = Math.max(-left * scale, Math.min(1 - right * scale, current.x));
    const y = Math.max(-top * scale, Math.min(1 - bottom * scale, current.y));
    applyView({ scale, x: clampOffset(x, scale), y: clampOffset(y, scale) });
  }, [applyView]);

  return { enabled, zoomed, attachGrid, fit, pointerDown, pointerMove, pointerUp, pointerCancel, click, reveal };
}
