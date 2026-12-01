import { useCallback, useLayoutEffect, useRef, useState, type MouseEvent, type PointerEvent } from "react";

type Point = { x: number; y: number };
// Offsets are fractions of the unscaled grid, so they remain bounded on resize.
type View = Point & { scale: number };
type Frame = { left: number; top: number; width: number; height: number };
type ZoomAnchor = {
  start: Point;
  view: View;
  frame: Frame;
};
type TouchGesture = ZoomAnchor & { distance: number };
type SafariGestureEvent = Event & { clientX: number; clientY: number; scale: number };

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

function scaleAt({ start, view, frame }: ZoomAnchor, center: Point, scale: number): View {
  const ratio = scale / view.scale;
  const startX = (start.x - frame.left) / frame.width - view.x;
  const startY = (start.y - frame.top) / frame.height - view.y;
  return {
    scale,
    x: clampOffset((center.x - frame.left) / frame.width - startX * ratio, scale),
    y: clampOffset((center.y - frame.top) / frame.height - startY * ratio, scale),
  };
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

export function useBoardZoom(boardKey: string | undefined, showPreview: boolean) {
  const [zoomed, setZoomed] = useState(false);
  const grid = useRef<HTMLDivElement | null>(null);
  const tiles = useRef<HTMLDivElement | null>(null);
  const view = useRef(FIT);
  const contacts = useRef(new Map<number, Point>());
  const gesture = useRef<TouchGesture | null>(null);
  const safariPinch = useRef<ZoomAnchor | null>(null);
  const suppressClick = useRef(false);
  const enabled = !!boardKey;

  const applyView = useCallback((next: View) => {
    const wasZoomed = view.current.scale > 1;
    const isZoomed = next.scale > 1;
    view.current = next;
    if (grid.current) {
      const { style } = grid.current;
      style.setProperty("--board-zoom", String(next.scale));
      style.setProperty("--board-inverse-zoom", String(1 / next.scale));
      style.setProperty("--board-pan-x", `${next.x * 100}%`);
      style.setProperty("--board-pan-y", `${next.y * 100}%`);
      // Use a wider exit threshold so small movements along the edge don't flicker.
      const travel = next.scale - 1;
      const edge = grid.current.hasAttribute("data-board-preview-faded") ? .42 : .29;
      grid.current.toggleAttribute(
        "data-board-preview-faded",
        isZoomed && -next.x < travel * edge && -next.y > travel * (1 - edge),
      );
    }
    if (wasZoomed !== isZoomed) setZoomed(isZoomed);
  }, []);

  const fit = useCallback(() => {
    contacts.current.clear();
    gesture.current = null;
    safariPinch.current = null;
    applyView(FIT);
  }, [applyView]);

  useLayoutEffect(fit, [boardKey, fit]);

  const attachGrid = useCallback((element: HTMLDivElement | null) => {
    if (!element) return;
    grid.current = element;
    tiles.current = element.querySelector(".board-tiles");
    applyView(view.current);
    const detachScrollGuard = keepPinchOnBoard(element);

    function zoomAnchor({ clientX, clientY }: { clientX: number; clientY: number }): ZoomAnchor | undefined {
      const frame = tiles.current?.parentElement?.getBoundingClientRect();
      if (frame?.width && frame.height) {
        return { start: { x: clientX, y: clientY }, view: view.current, frame };
      }
    }

    function onWheel(event: WheelEvent) {
      if (!event.cancelable || event.defaultPrevented || contacts.current.size || safariPinch.current) return;
      if (!event.ctrlKey && view.current.scale === 1) return;
      const anchor = zoomAnchor(event);
      if (!anchor) return;
      event.preventDefault();
      const { frame, view: current } = anchor;
      const mode = event.deltaMode;
      const dx = event.deltaX * (mode === WheelEvent.DOM_DELTA_PAGE ? frame.width : mode === WheelEvent.DOM_DELTA_LINE ? 16 : 1);
      const dy = event.deltaY * (mode === WheelEvent.DOM_DELTA_PAGE ? frame.height : mode === WheelEvent.DOM_DELTA_LINE ? 16 : 1);
      if (event.ctrlKey) {
        // Chromium encodes a trackpad pinch as a Control-wheel delta of -100 * ln(scale).
        const scale = Math.max(1, Math.min(current.scale * Math.exp(-dy / 100), MAX_SCALE));
        applyView(scaleAt(anchor, anchor.start, scale));
      } else {
        applyView({
          scale: current.scale,
          x: clampOffset(current.x - dx / frame.width, current.scale),
          y: clampOffset(current.y - dy / frame.height, current.scale),
        });
      }
    }

    function onGestureStart(event: Event) {
      if (event.defaultPrevented) return;
      safariPinch.current = zoomAnchor(event as SafariGestureEvent) ?? null;
      if (safariPinch.current) event.preventDefault();
    }

    function onGestureChange(event: Event) {
      const anchor = safariPinch.current;
      if (!anchor) return;
      event.preventDefault();
      const scale = Math.max(1, Math.min(anchor.view.scale * (event as SafariGestureEvent).scale, MAX_SCALE));
      applyView(scaleAt(anchor, anchor.start, scale));
    }

    function onGestureEnd(event: Event) {
      if (safariPinch.current) event.preventDefault();
      safariPinch.current = null;
    }

    element.addEventListener("wheel", onWheel, { passive: false });
    // Safari sends GestureEvents for trackpad pinches. Touchscreen Safari can
    // send them too, so leave those devices on the touch pointer path.
    const useSafariGestures = !navigator.maxTouchPoints && "GestureEvent" in window;
    if (useSafariGestures) {
      element.addEventListener("gesturestart", onGestureStart);
      element.ownerDocument.addEventListener("gesturechange", onGestureChange);
      element.ownerDocument.addEventListener("gestureend", onGestureEnd);
    }
    return () => {
      detachScrollGuard();
      element.removeEventListener("wheel", onWheel);
      if (useSafariGestures) {
        element.removeEventListener("gesturestart", onGestureStart);
        element.ownerDocument.removeEventListener("gesturechange", onGestureChange);
        element.ownerDocument.removeEventListener("gestureend", onGestureEnd);
      }
      grid.current = null;
      tiles.current = null;
      contacts.current.clear();
      gesture.current = null;
      safariPinch.current = null;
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
    const { start } = starting;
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
    applyView(scaleAt(starting, center, scale));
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

  return { enabled, zoomed, showPreview: zoomed && showPreview, attachGrid, fit, pointerDown, pointerMove, pointerUp, pointerCancel, click, reveal };
}
