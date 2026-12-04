import assert from "node:assert/strict";
import { test } from "node:test";
import { boardDefinitionOutline, fitBoardDefinitionContent, placeBoardDefinition } from "../src/components/definitionPlacement";

const viewport = { left: 0, top: 0, right: 736, bottom: 500 };
const anchor = { left: 300, top: 200, right: 324, bottom: 224 };
const across = { ...anchor, left: 228, right: 420, direction: "across" as const };
const down = { ...anchor, top: 104, bottom: 320, direction: "down" as const };
const tooltip = { viewport, width: 240, height: 110 };

test("an across definition leaves the whole word visible from the middle and either endpoint", () => {
  const middle = placeBoardDefinition({ ...tooltip, anchor, words: [across] });
  assert.equal(middle?.side, "above");
  assert(middle.top + middle.height < across.top);
  const left = placeBoardDefinition({
    ...tooltip, width: 180, anchor: { ...anchor, left: 228, right: 252 }, words: [across],
  });
  assert.equal(left?.side, "left");
  const right = placeBoardDefinition({
    ...tooltip, anchor: { ...anchor, left: 396, right: 420 }, words: [across],
  });
  assert.equal(right?.side, "right");
});

test("a down definition stays beside the word", () => {
  const placement = placeBoardDefinition({ ...tooltip, anchor, words: [down] });
  assert.equal(placement?.side, "right");
  assert(placement.left > down.right);
});

test("an intersection pointer aims diagonally at the selected tile", () => {
  const placement = placeBoardDefinition({ ...tooltip, anchor, words: [across, down] });
  assert.equal(placement?.side, "above-right");
  assert(placement.left > down.right);
  assert(placement.top + placement.height < across.top);
  const { left, top, pointer } = placement;
  const dx = 312 - left - pointer.x;
  const dy = 212 - top - pointer.y;
  assert(dx < 0 && dy > 0);
  assert(Math.abs(-Math.sin(pointer.angle) * dy - Math.cos(pointer.angle) * dx) < 0.01);
});

test("a tooltip near the top-right edge slides inward below the word", () => {
  const edgeTile = { left: 688, top: 15, right: 712, bottom: 39 };
  const placement = placeBoardDefinition({
    ...tooltip, anchor: edgeTile, words: [{ ...edgeTile, left: 592, right: 736, direction: "across" }],
  });
  assert.equal(placement?.side, "below");
  assert.equal(placement.left + tooltip.width, 728);
  assert(placement.top > edgeTile.bottom);
});

test("a long definition scrolls if it can still point to the selected tile", () => {
  const placement = placeBoardDefinition({
    ...tooltip, height: 400, anchor, words: [across, down], viewport: { ...viewport, bottom: 340 },
  });
  assert(placement);
  assert(placement.height >= 105 && placement.height < 400);
});

test("cramped intersections reject distant placements beyond the defined words", () => {
  const tile = { left: 180, top: 106, right: 204, bottom: 130 };
  assert.equal(placeBoardDefinition({
    width: 220, height: 120, anchor: tile,
    viewport: { left: 0, top: 0, right: 390, bottom: 260 },
    words: [
      { ...tile, left: 18, right: 372, direction: "across" },
      { ...tile, top: 12, bottom: 248, direction: "down" },
    ],
  }), undefined);
});

test("loading and loaded tooltips share the same reservation and arrow", () => {
  for (const words of [[across], [down], [across, down]]) {
    const reserved = placeBoardDefinition({ ...tooltip, height: 362, preferredHeight: 198, anchor, words });
    assert(reserved);
    const loading = fitBoardDefinitionContent(reserved, 42);
    const loaded = fitBoardDefinitionContent(reserved, 450);
    assert.equal(loaded.side, loading.side);
    assert.equal(loaded.left, loading.left);
    assert.equal(loaded.top + loaded.pointer.y, loading.top + loading.pointer.y);
    assert.equal(loaded.pointer.angle, loading.pointer.angle);
    assert.equal(loaded.height, reserved.height);
  }
});

test("a cramped intersection reserves the sheet even when a loading line could float", () => {
  const tile = { left: 300, right: 324, top: 83, bottom: 107 };
  const options = {
    width: 240, anchor: tile, viewport: { left: 0, right: 1024, top: 0, bottom: 190 },
    words: [
      { ...tile, left: 190, right: 420, direction: "across" as const },
      { ...tile, top: 12, bottom: 180, direction: "down" as const },
    ],
  };
  assert(placeBoardDefinition({ ...options, height: 42 }));
  assert.equal(placeBoardDefinition({ ...options, height: 174, preferredHeight: 174 }), undefined);
});

test("the straight pointer interrupts the tooltip edge in one closed outline", () => {
  const outline = boardDefinitionOutline({
    side: "above", left: 0, top: 0, height: 100,
    pointer: { x: 100, y: 98, angle: 0, width: 11, length: 9 },
  }, 200, 100);
  assert.match(outline, /^M[^M]+Z$/);
  assert.match(outline, /L105\.5 99\.5 L100 107 L94\.5 99\.5/);
  assert.equal(outline.match(/Q/g)?.length, 4);
});

test("the diagonal pointer replaces the corner without a border across its base", () => {
  const outline = boardDefinitionOutline({
    side: "above-right", left: 0, top: 0, height: 100,
    pointer: { x: 4, y: 96, angle: Math.PI / 4, width: 14, length: Math.SQRT2 * 8 },
  }, 200, 100);
  assert.match(outline, /^M[^M]+Z$/);
  assert.match(outline, /L8 99\.5 L-4(?:\.\d+)? 104 L0\.5 92/);
  assert.equal(outline.match(/Q/g)?.length, 3);
});
