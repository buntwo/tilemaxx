import { test } from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { createWorker, PSM } from "tesseract.js";
import { createRequire } from "node:module";
import {
  extractGlyphs,
  hasCustomPremiums,
  importBoard,
  validateCrop,
} from "../shared/screenshot";
import {
  OCR_TILE_SIZE,
  readGlyphs,
  renderGlyph,
} from "../shared/screenshot-ocr";
import { PRESETS } from "../shared/presets";
import {
  archiveGame,
  emptyBoard,
  restoreArchivedGame,
  undo,
  redo,
  type Game,
} from "../shared/model";

const require = createRequire(import.meta.url);
test("crop bounds reject undersized or off-image boards", () => {
  assert.throws(() =>
    validateCrop({ left: -1, top: 0, width: 600, height: 600 }, 600, 600, 15),
  );
  assert.throws(() =>
    validateCrop({ left: 0, top: 0, width: 150, height: 150 }, 600, 600, 15),
  );
  assert.throws(() =>
    validateCrop({ left: 1, top: 0, width: 601, height: 600 }, 600, 600, 15),
  );
  assert.throws(() =>
    validateCrop({ left: NaN, top: 0, width: 600, height: 600 }, 600, 600, 15),
  );
  validateCrop({ left: 0, top: 0, width: 600, height: 600 }, 600, 600, 15);
});

test("screenshot replacement keeps rack and blank identities, supports undo/redo, and invalidates redo", () => {
  const game: Game = {
    id: "g",
    profileId: "p",
    name: "test",
    template: PRESETS[0],
    dictionaryId: "test",
    board: emptyBoard(15),
    rack: "C?T",
    past: [],
    future: [],
    revision: 0,
    updatedAt: "",
    archived: false,
  };
  game.board[112] = "D";
  const board = emptyBoard(15);
  board[112] = "C";
  board[113] = "a";
  board[114] = "T";
  const imported = importBoard(game, board);
  assert.equal(imported.rack, "C?T");
  assert.deepEqual(imported.board, board);
  assert.deepEqual(undo(imported).board, game.board);
  assert.deepEqual(redo(undo(imported)).board, board);
  assert.equal(importBoard(undo(imported), board).future.length, 0);
  assert.equal(game.board[112], "D");
  const premiums = [...game.template.premiums];
  premiums[4] = "TL";
  const withLayout = importBoard(game, board, premiums);
  assert.equal(withLayout.template.premiums[4], "TL");
  assert.deepEqual(withLayout.tags, ["custom-premiums"]);
  assert.deepEqual(importBoard(game, board, premiums, true).tags, ["custom-premiums"]);
  assert.equal(imported.tags, undefined);
  assert.equal(importBoard(game, board, game.template.premiums).tags, undefined);
  assert.deepEqual(undo(withLayout).tags, withLayout.tags);
  assert.equal(hasCustomPremiums(imported), false);
  assert.equal(
    hasCustomPremiums(importBoard(game, board, game.template.premiums)),
    false,
  );
  assert.equal(hasCustomPremiums(withLayout), true);
  assert.equal(hasCustomPremiums(undo(withLayout)), false);
  assert.equal(hasCustomPremiums(redo(undo(withLayout))), true);
  assert.equal(
    hasCustomPremiums(importBoard(withLayout, board, game.template.premiums)),
    false,
  );
  assert.equal(
    hasCustomPremiums({ ...withLayout, originalPremiums: undefined, past: [] }),
    true,
  );
  const houseBoard = {
    ...game,
    template: { ...game.template, id: "house", builtin: false },
  };
  const importedHouseBoard = importBoard(houseBoard, board, premiums);
  assert.equal(hasCustomPremiums(houseBoard), false);
  assert.equal(
    hasCustomPremiums({ ...importedHouseBoard, originalPremiums: undefined }),
    true,
  );
  assert.equal(hasCustomPremiums({ ...importedHouseBoard, past: [] }), true);
  assert.deepEqual(undo(withLayout).template.premiums, game.template.premiums);
  assert.deepEqual(redo(undo(withLayout)).template.premiums, premiums);
  const archived = importBoard(archiveGame(game), board, premiums);
  assert.deepEqual(
    restoreArchivedGame(archived).template.premiums,
    game.template.premiums,
  );
  assert.deepEqual(restoreArchivedGame(archived).board, game.board);
  assert.equal(hasCustomPremiums(restoreArchivedGame(archived)), false);
  assert.throws(() => importBoard(game, ["C"]));
  assert.throws(() =>
    importBoard(
      game,
      board.map(() => "?"),
    ),
  );
});

test("Scrabble GO ink detection keeps blue assigned blanks and rejects bonus text and point values", async () => {
  const svg =
    Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="192" height="192">
    <rect width="192" height="192" fill="#4979b0"/>
    <rect width="64" height="64" fill="#f6e7c3"/>
    <rect x="64" width="64" height="64" fill="#f6e7c3"/>
    <path d="M14 15 L29 46 L44 15" fill="none" stroke="#76b1f8" stroke-width="6"/>
    <rect x="92" y="15" width="7" height="32" fill="#503f30"/>
    <rect x="115" y="42" width="4" height="10" fill="#503f30"/>
    <path d="M143 16 v28 h9 c14 0 14 -28 0 -28 z M172 16 v28 h15"
          fill="none" stroke="#fff" stroke-width="4"/>
  </svg>`);
  const { data, info } = await sharp(svg)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const glyphs = extractGlyphs(
    { data, width: info.width, height: info.height },
    { left: 0, top: 0, width: 192, height: 192 },
    3,
  );
  assert.deepEqual(
    glyphs.map(({ index, assignedBlank }) => [index, assignedBlank]),
    [
      [0, true],
      [1, false],
    ],
  );
  const result = await readGlyphs(
    glyphs,
    3,
    async (glyph, pass) => {
      if (glyph.index === 0 && pass === "smallCharacter")
        return { text: "Vv", confidence: 82 };
      if (glyph.index === 1 && pass === "character")
        return { text: "|", confidence: 44 };
      return { text: "", confidence: 0 };
    },
    () => {},
    () => {},
  );
  assert.deepEqual(result, {
    board: ["v", "I", "", "", "", "", "", "", ""],
    uncertain: [],
    candidates: 2,
  });
});

test("review marks account for repeat glyphs, conflicting reads and mixed blue ink", async () => {
  const svg =
    Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120">
    <rect width="120" height="120" fill="#f6e7c3"/>
    <defs><path id="letter" d="M12 29V10H22A5 5 0 0 1 22 20H12" fill="none" stroke-width="4"/></defs>
    <use href="#letter" stroke="#22170f"/>
    <use href="#letter" x="40" stroke="#22170f"/>
    <use href="#letter" x="80" stroke="#22170f"/>
    <use href="#letter" x="40" y="40" stroke="#22170f"/>
    <path d="M52 50V69" stroke="#68a8ee" stroke-width="4"/>
  </svg>`);
  const { data, info } = await sharp(svg)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const glyphs = extractGlyphs(
    { data, width: info.width, height: info.height },
    { left: 0, top: 0, width: 120, height: 120 },
    3,
  );
  assert.deepEqual(
    glyphs.map((glyph) => glyph.index),
    [0, 1, 2, 4],
  );
  for (const conflicting of [false, true]) {
    const result = await readGlyphs(
      glyphs,
      3,
      async ({ index }) => ({
        text: index === 2 && conflicting ? "F" : "P",
        confidence: index === 0 ? 70 : 94,
      }),
      () => {},
      () => {},
    );
    assert.deepEqual(result.uncertain, conflicting ? [0, 4] : [4]);
  }
});

test("a low-confidence A reading can recover a Z without changing other letters", async () => {
  const svg =
    Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120">
    <rect width="120" height="120" fill="#f6e7c3"/>
    <path d="M11 8H28V12L17 24H28V28H11V24L22 12H11Z" fill="#22170f"/>
    <path d="M54 26L61 9H63L70 26M56 21H68" fill="none" stroke="#22170f" stroke-width="4"/>
    <path d="M91 8H108V12L97 24H108V28H91V24L102 12H91Z" fill="#68a8ee"/>
    <path d="M11 49L29 66M29 49L11 66" fill="none" stroke="#22170f" stroke-width="4"/>
  </svg>`);
  const { data, info } = await sharp(svg)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const glyphs = extractGlyphs(
    { data, width: info.width, height: info.height },
    { left: 0, top: 0, width: 120, height: 120 },
    3,
  );
  const result = await readGlyphs(
    glyphs,
    3,
    async (glyph, pass) => {
      if (glyph.index === 3 && pass === "character")
        return { text: "X", confidence: 83 };
      return { text: "A", confidence: glyph.index === 1 ? 70 : 0 };
    },
    () => {},
    () => {},
  );
  assert.deepEqual(result, {
    board: ["Z", "A", "z", "X", "", "", "", "", ""],
    uncertain: [0, 1, 2],
    candidates: 4,
  });
});

test("a weak J read can recover a V while a real J stays put", async () => {
  const svg =
    Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80">
    <rect width="80" height="80" fill="#f6e7c3"/>
    <path d="M9 8H15L20 21L25 8H31L24 30H16Z" fill="#22170f"/>
    <path d="M66 8H71V22C71 34 56 35 53 24L58 22C59 28 66 28 66 22Z" fill="#22170f"/>
  </svg>`);
  const { data, info } = await sharp(svg)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const glyphs = extractGlyphs(
    { data, width: info.width, height: info.height },
    { left: 0, top: 0, width: 80, height: 80 },
    2,
  );
  const result = await readGlyphs(
    glyphs,
    2,
    async () => ({ text: "J", confidence: 0 }),
    () => {},
    () => {},
  );
  assert.deepEqual(result.board, ["V", "J", "", ""]);
  assert.deepEqual(result.uncertain, [0, 1]);
});

test(
  "local OCR recognizes a fixture and rejects premium labels and point values",
  { timeout: 60000 },
  async () => {
    // Original, generated test art, not a screenshot copied from a game app.
    const { data, info } = await sharp("tests/fixtures/board.png")
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const glyphs = extractGlyphs(
      { data, width: info.width, height: info.height },
      { left: 0, top: 0, width: 750, height: 750 },
      15,
    );
    const expected = new Map([
      [112, "C"],
      [113, "A"],
      [114, "T"],
      [98, "R"],
      [128, "E"],
      [143, "S"],
    ]);
    assert.deepEqual(
      glyphs.map((g) => g.index),
      [...expected.keys()].sort((a, b) => a - b),
    );
    const worker = await createWorker("eng", 1, {
      langPath: require("@tesseract.js-data/eng").langPath,
      cacheMethod: "none",
    });
    try {
      await worker.setParameters({
        user_defined_dpi: "300",
        tessedit_char_whitelist: "ABCDEFGHIJKLMNOPQRSTUVWXYZ",
        tessedit_pageseg_mode: PSM.SINGLE_BLOCK,
      });
      const result = await readGlyphs(
        glyphs,
        15,
        async (glyph, pass) => {
          await worker.setParameters({
            tessedit_char_whitelist:
              pass === "block" ? "ABCDEFGHIJKLMNOPQRSTUVWXYZ" : "",
            tessedit_pageseg_mode:
              pass === "block" ? PSM.SINGLE_BLOCK : PSM.SINGLE_CHAR,
          });
          const tile = await sharp(renderGlyph(glyph, pass), {
            raw: { width: OCR_TILE_SIZE, height: OCR_TILE_SIZE, channels: 4 },
          })
            .png()
            .toBuffer();
          return (await worker.recognize(tile)).data;
        },
        () => {},
        () => {},
      );
      const expectedBoard = emptyBoard(15);
      for (const [index, letter] of expected) expectedBoard[index] = letter;
      assert.deepEqual(result.board, expectedBoard);
    } finally {
      await worker.terminate();
    }
  },
);
