import assert from "node:assert/strict";
import { test } from "node:test";
import { alphabetFor, boardTile, rackTile } from "../shared/alphabet";
import { canSpellRack, RackBingoIndex } from "../shared/bingo-odds";
import { pruneEndgameDictionary } from "../shared/endgame-dictionary";
import { createEndgamePositionKeys } from "../shared/endgame-position";
import {
  endgameStreaks,
  finishEndgameLine,
  solveEmptyBag,
} from "../shared/endgame";
import { minimumExchangeBag } from "../shared/exchange";
import { Lexicon, parseWordList, parseWords } from "../shared/lexicon";
import {
  bingoPoints,
  emptyBoard,
  gameWordLanguage,
  tileScore,
  type Move,
} from "../shared/model";
import { placeTiles } from "../shared/move-analysis";
import {
  PRESETS,
  templateForLanguage,
  type GameLanguage,
} from "../shared/presets";
import { enterRack } from "../shared/rack-entry";
import { createSolverFactory, solve } from "../shared/solver";
import { getTileCounts, unseenTiles } from "../shared/tile-pool";

const cases = [
  ["scrabble", "da", 100, "Æ", 4, 2],
  ["wordfeud", "da-WF", 104, "Æ", 4, 2],
  ["scrabble", "de", 100, "Ü", 6, 1],
  ["wordfeud", "de-WF", 102, "Ü", 6, 1],
  ["scrabble", "nl", 102, "P", 3, 2],
  ["wordfeud", "nl-WF", 104, "P", 4, 2],
  ["scrabble", "nb", 100, "Ø", 5, 2],
  ["wordfeud", "nb-WF", 104, "Ø", 4, 2],
  ["wordfeud", "nn-WF", 104, "Ø", 4, 2],
  ["scrabble", "sv", 100, "Ä", 3, 2],
  ["wordfeud", "sv-WF", 104, "Ä", 4, 2],
  ["wordfeud", "sv-WF-strict", 104, "Ä", 4, 2],
] as const;

function template(platform: string, language: GameLanguage) {
  return templateForLanguage(
    PRESETS.find(({ id }) => id === platform)!,
    language,
  );
}

test("each language uses its platform's tile bag, premium, bingo, exchange, and rack-out rules", () => {
  for (const [platform, language, total, letter, points, copies] of cases) {
    const chosen = template(platform, language);
    const rules = chosen.rules;
    const counts = getTileCounts(chosen);
    assert.equal(gameWordLanguage(rules), language);
    assert.equal(
      Object.values(counts).reduce((a, b) => a + b),
      total,
      rules,
    );
    assert.deepEqual(
      Object.keys(counts)
        .filter((tile) => tile !== "?")
        .sort(),
      [...alphabetFor(rules).natural],
    );
    assert.equal(counts["?"], 2);
    assert.equal(counts[letter], copies);
    assert.equal(tileScore(letter, rules), points);
    assert.equal(tileScore(letter.toLowerCase(), rules), 0);
    for (const tile of alphabetFor(rules).natural)
      assert.ok(tileScore(tile, rules) > 0);
    assert.equal(bingoPoints(chosen, 7), platform === "scrabble" ? 50 : 40);
    assert.equal(minimumExchangeBag(chosen, 2), 7);
    const board = emptyBoard(15);
    const lexicon = new Lexicon([letter + "A", "AAAAAAA"], rules);
    const move = solve(lexicon, board, letter + "A", chosen).find(
      (move) => move.tiles[0].index === chosen.start,
    )!;
    assert.equal(move.score, (points + 1) * (platform === "scrabble" ? 2 : 1));
    const result = finishEndgameLine(
      move,
      "",
      letter,
      chosen,
      move.score + 2 * points,
      [],
    );
    assert.deepEqual(
      result.points,
      language === "da"
        ? { you: move.score, opponent: -2 * points }
        : { you: move.score + points, opponent: -points },
    );
    assert.ok(endgameStreaks[rules]?.limit);
  }
});

test("spelling conventions preserve tile identity and report unsupported lines", () => {
  assert.deepEqual(parseWords("Größe\nGROẞ\nBÄR\nBA\u0308R", "scrabble-de"), [
    "BÄR",
    "GROSS",
    "GRÖSSE",
  ]);
  assert.deepEqual(parseWords("mee-eten\nauto’s\nĲS\nreünie", "scrabble-nl"), [
    "AUTOS",
    "IJS",
    "MEEETEN",
    "REUNIE",
  ]);
  assert.deepEqual(
    parseWordList("KLÆ\nCAFÉ\nmüsli\nabc-bok\nx y\n27\n\nCAFE\nÆ", "scrabble-da"),
    {
      words: ["CAFE", "KLÆ", "MÜSLI"],
      rejected: 3,
      outOfRange: 1,
      duplicates: 1,
      examples: [4, 5, 6],
    },
  );
  assert.deepEqual(enterRack("", 0, "ÆÜß", 7, "scrabble-da"), {
    rack: "Æ",
    cursor: 1,
  });
  assert.equal(boardTile("Ü", "scrabble-da"), false);
  assert.equal(boardTile("ü", "scrabble-da"), true);
  assert.equal(rackTile("Ü", "scrabble-da"), false);
  const dutch = template("scrabble", "nl");
  const move = solve(
    new Lexicon(["IJS"], dutch.rules),
    emptyBoard(15),
    "IJS",
    dutch,
  )[0];
  assert.deepEqual(
    move.tiles.map(({ letter }) => letter),
    ["I", "J", "S"],
  );
});

test("Danish blank-only Ü is searchable and its crossing uses the natural Æ's points", () => {
  const chosen = template("scrabble", "da");
  const board = emptyBoard(15);
  const lexicon = new Lexicon(["ÆA", "AÜ", "ÆÜ"], chosen.rules);
  board[chosen.start] = "Æ";
  board[chosen.start + 15 - 1] = "A";
  const search = createSolverFactory(lexicon, chosen, true);
  const move = search(board)
    .solve("?")
    .find((move) => move.tiles[0].index === chosen.start + 15);
  assert.ok(move);
  assert.deepEqual(move.tiles, [{ index: chosen.start + 15, letter: "ü" }]);
  assert.equal(move.score, 5);
  const invalidCross = new Lexicon(["ÆÜ", "ÆA"], chosen.rules);
  assert.equal(
    solve(invalidCross, board, "?", chosen).some(
      (move) => move.tiles[0].index === chosen.start + 15,
    ),
    false,
  );
  assert.throws(() => solve(lexicon, board, "Ü", chosen), /invalid tiles/);
  const pool = unseenTiles(
    { board: placeTiles(board, move), rack: "" },
    chosen,
  );
  assert.equal(pool.tiles.find(({ symbol }) => symbol === "Æ")?.count, 1);
  assert.equal(pool.tiles.find(({ symbol }) => symbol === "?")?.count, 1);
  assert.equal(pool.excess.length, 0);
});

test("the Norwegian highest code survives serialized DAWG edges, crosses and an endgame key", () => {
  const chosen = template("scrabble", "nb");
  const { letters, code } = alphabetFor(chosen.rules);
  const high = letters[31];
  assert.equal(high, "Ü");
  const lexicon = Lexicon.fromIndex(
    structuredClone(
      new Lexicon(["AA", "AÜ", "ÜA", "ÜØ"], chosen.rules).toIndex(),
    ),
  );
  assert.deepEqual([...lexicon.words()].sort(), ["AA", "AÜ", "ÜA", "ÜØ"]);
  assert.equal(
    lexicon.crossMask("A", ""),
    (1 << code("A")) | (1 << code(high)),
  );
  assert.equal(canSpellRack(lexicon, "A?", 1 << 2, 2, Infinity), true);
  const board = emptyBoard(15);
  board[chosen.start] = "A";
  assert.ok(
    solve(lexicon, board, "?", chosen).some(
      (move) => move.tiles[0].letter === "ü",
    ),
  );
  const keys = createEndgamePositionKeys(625, placeTiles, chosen.rules);
  const root = emptyBoard(25);
  keys.key(root, "?", "Ø", 0);
  const play = { tiles: [{ index: 624, letter: "ü" }] } as Move;
  const placed = keys.place(root, play);
  const key = keys.key(placed, "", "Ø", 0);
  assert.deepEqual(key.delta, Uint16Array.of(624 * 64 + 63));
  assert.deepEqual(keys.key([...placed], "", "Ø", 0), key);
});

test("German exact endgame retains both natural and blank umlaut assignments", () => {
  const chosen = template("scrabble", "de");
  const board = emptyBoard(15);
  board[chosen.start] = "A";
  const lexicon = new Lexicon(["ÖA", "ÄA"], chosen.rules);
  const pruned = pruneEndgameDictionary(lexicon, board, 15, "Ö?Ä");
  const search = createSolverFactory(pruned, chosen, true);
  const natural = search(board)
    .solve("Ö?")
    .find(
      (move) =>
        move.word === "ÖA" &&
        move.tiles.length === 1 &&
        move.tiles[0].letter === "Ö",
    )!;
  const blank = search(board)
    .solve("Ö?")
    .find((move) => move.word === "ÄA" && move.tiles[0].letter === "ä")!;
  assert.ok(natural && blank);
  const continuation = (candidate: Move) =>
    solveEmptyBag(
      board,
      candidate,
      "Ä",
      chosen,
      { scorelessTurns: 0 },
      (position, rack) => search.singleMoves(position, rack),
      search.place,
      { timeLimitMs: 1_000 },
    );
  assert.equal(continuation(natural).line[1]?.word, "ÄA");
  assert.equal(continuation(natural).spread, 2);
  assert.equal(continuation(blank).spread, -22);
  const danish = template("scrabble", "da");
  const word = "ÆAAAAAÜ";
  const bingo = new Lexicon([word], danish.rules);
  const odds = new RackBingoIndex([word]).calculate(
    bingo,
    { board: emptyBoard(15), rack: "ÆAAAAA" },
    danish,
    [{ leave: "ÆAAAAA" }],
    10,
  );
  assert.ok(odds.exact && odds.byLeave["ÆAAAAA"] > 0);
});

test("OCR keeps accented assignments lowercase and flags shape-inferred diacritics for review", async () => {
  const { readGlyphs } = await import("../shared/screenshot-ocr");
  const glyph = {
    width: 12,
    height: 16,
    data: new Uint8ClampedArray(12 * 16 * 4).fill(255),
    warmTile: false,
    assignedBlank: false,
    blueInkFraction: 0,
    wordfeud: true,
  };
  const result = await readGlyphs(
    [
      { ...glyph, index: 0, assignedBlank: true },
      { ...glyph, index: 1, diacritic: "diaeresis" },
    ],
    15,
    async (tile) => ({ text: tile.index === 0 ? "Ö" : "U", confidence: 95 }),
    () => {},
    () => {},
    "wordfeud-de",
  );
  assert.deepEqual(result.board.slice(0, 2), ["ö", "Ü"]);
  assert.deepEqual(result.uncertain, [1]);
});
