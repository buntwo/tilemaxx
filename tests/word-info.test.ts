import assert from "node:assert/strict";
import test from "node:test";
import { parseWords, wordListContains } from "../shared/lexicon";
import { relatedWords, wordTileFacts } from "../shared/word-info";

test("word information distinguishes hooks, edits, anagrams, and shorter rack plays", () => {
  const list = parseWords("RATE\nCRATE\nRATES\nRATHE\nATE\nRAT\nRITE\nRTAE\nTARE\nTEAR\nSTARE\nAT\nRE\n");
  const lookup = new Set(list);
  const results = relatedWords("RATE", list, lookup);
  assert.deepEqual(results.front, [{ word: "CRATE", changed: [0, 1] }]);
  assert.deepEqual(results.back, [{ word: "RATES", changed: [4, 1] }]);
  assert.deepEqual(results.insert, [{ word: "RATHE", changed: [3, 1] }]);
  assert.deepEqual(results.remove, [
    { word: "ATE", tile: { letter: "R", change: "remove" } },
    { word: "RAT", tile: { letter: "E", change: "remove" } },
  ]);
  assert.deepEqual(results.replace, [{ word: "RITE", changed: [1, 1] }]);
  assert.deepEqual(results.swap, [{ word: "RTAE", changed: [1, 2] }]);
  assert.deepEqual(results.anagram.map(({ word }) => word), ["RTAE", "TARE", "TEAR"]);
  assert.deepEqual(results.add.map(({ word, tile }) => [word, tile?.letter]), [
    ["CRATE", "C"], ["RATES", "S"], ["RATHE", "H"], ["STARE", "S"],
  ]);
  assert.deepEqual(results.short.map(({ word }) => word), ["ATE", "RAT", "AT", "RE"]);

  lookup.delete("RTAE");
  const missing = relatedWords("RTAE", list.filter((word) => word !== "RTAE"), lookup);
  assert.deepEqual(missing.swap, [{ word: "RATE", changed: [1, 2] }]);
});

test("word information respects repeated tiles, list alphabets and the 25-tile limit", () => {
  const rules = "scrabble-sv";
  const long = "A".repeat(25);
  const list = parseWords(`AA\nAAA\nAAB\nAB\nÄA\nÄAA\nÅÅ\n${long}\n${long}B`, rules);
  const lookup = new Set(list);
  const doubled = relatedWords("AA", list, lookup, rules);
  assert.deepEqual(doubled.front.map(({ word }) => word), ["AAA", "ÄAA"]);
  assert.deepEqual(doubled.back.map(({ word }) => word), ["AAA", "AAB"]);
  assert.deepEqual(doubled.insert, []);
  assert.deepEqual(doubled.add.map(({ word, tile }) => [word, tile?.letter]), [
    ["AAA", "A"], ["AAB", "B"], ["ÄAA", "Ä"],
  ]);
  assert.deepEqual(relatedWords(long, list, lookup, rules).add, []);
  assert.deepEqual(relatedWords("ÄA", list, lookup, rules).replace.map(({ word }) => word), ["AA"]);
});

test("word-list comparison uses the same language and legacy rules as parsing", () => {
  const source = '  "DOG" legacy note\n" ÉLAN "\r\nRA\r\nÄTA\n';
  for (const rules of [undefined, "scrabble-sv", "scrabble-nl"]) {
    const parsed = parseWords(source, rules);
    for (const word of ["DOG", "ELAN", "RA", "ÄTA", "ATA", "Z"]) {
      assert.equal(wordListContains(source, word, rules), parsed.includes(word), `${word} in ${rules}`);
    }
  }
});

test("tile points use the selected bag and assign required blanks zero points", () => {
  assert.deepEqual(wordTileFacts("PIZZA", { id: "scrabble", rules: "scrabble" }), {
    tiles: ["P", "I", "Z", "z", "A"], points: 15, blanks: 1, availableBlanks: 2,
  });
  assert.equal(wordTileFacts("PIZZAZZ", { id: "scrabble", rules: "scrabble" }).blanks, 3);
  assert.equal(wordTileFacts("PIZZA", { id: "super", rules: "scrabble" }).blanks, 0);
  assert.deepEqual(wordTileFacts("QI", { id: "scrabble-nb", rules: "scrabble-nb" }).tiles, ["q", "I"]);
});
