import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { analysisTemplate, decodeLeaveTable, installLeaveTable, learnedLeave, leaveTableId } from "../shared/leave-table";
import { leaveTableLayout, reorderLeaveTableValues } from "../shared/leave-table-format";
import { Lexicon } from "../shared/lexicon";
import { emptyBoard } from "../shared/model";
import { MoveResultIndex } from "../shared/move-results";
import { PRESETS, templateForLanguage } from "../shared/presets";
import { leaveValue } from "../shared/rack-leave";
import { prepareSolver, solvePosition } from "../shared/solver";

const base = PRESETS.find(({ id }) => id === "scrabble")!;
const us = analysisTemplate({ template: base, englishVariant: "en-US" });
const uk = analysisTemplate({ template: base, englishVariant: "en-GB" });
const bytes = (id: string) => readFileSync(`public/leave-values/${id}.klv2`);
for (const id of ["NWL23", "CSW24"] as const) installLeaveTable(id, bytes(id));

test("shuffles score bytes without changing the graph and restores the full table", () => {
  const raw = bytes("NWL23");
  const { values, count } = leaveTableLayout(raw);
  const shuffled = reorderLeaveTableValues(raw, "shuffle");
  assert.deepEqual(shuffled.subarray(0, values), new Uint8Array(raw.subarray(0, values)));
  for (let byte = 0; byte < 4; byte++) {
    assert.equal(shuffled[values + byte * count + 1], raw[values + 4 + byte]);
  }
  assert.ok(raw.equals(reorderLeaveTableValues(shuffled, "restore")));
  assert.throws(() => reorderLeaveTableValues(shuffled.subarray(0, -1), "restore"), /Invalid leave table/);
});

test("selects each game’s English leave table, including legacy US games", () => {
  assert.equal(leaveTableId(us), "NWL23");
  assert.equal(leaveTableId(uk), "CSW24");
  assert.equal(leaveTableId(analysisTemplate({ template: base })), "NWL23");
  assert.equal(leaveTableId(analysisTemplate({ template: base, englishVariant: "en-US" }, "CSW24.txt")), "CSW24");
  assert.equal(leaveTableId(analysisTemplate({ template: base, englishVariant: "en-GB" }, "WOW24 official")), "NWL23");
  assert.equal(leaveValue("RES", us), 17.42603874206543);
  assert.equal(leaveValue("SER", uk), 18.203235626220703);
  assert.equal(leaveValue("ERS", us), 17.42603874206543);
  assert.equal(leaveValue("AEINRST", uk), leaveValue("AEINRST", base.rules));
  assert.equal(leaveValue("", uk), 0);
  assert.throws(() => decodeLeaveTable(bytes("NWL23").subarray(0, 256)));
});

test("loads non-English leaves for the game's rules and standard tile bag", () => {
  const wordfeud = PRESETS.find(({ id }) => id === "wordfeud")!;
  const cases = [
    [templateForLanguage(base, "de"), "RD29", "AÄ"],
    [templateForLanguage(base, "nb"), "NSF26", "ÅØ?"],
    [templateForLanguage(wordfeud, "nn-WF"), "NSF26", "ÅØ?"],
    [templateForLanguage(base, "da"), "Tilemaxx-scrabble-da", "ÆØÅ"],
    [templateForLanguage(wordfeud, "da-WF"), "Tilemaxx-wordfeud-da", "ÆØÅ"],
    [templateForLanguage(base, "sv"), "Tilemaxx-scrabble-sv", "ÅÄÖ"],
    [templateForLanguage(wordfeud, "sv-WF"), "Tilemaxx-wordfeud-sv", "ÅÄÖ"],
    [templateForLanguage(wordfeud, "sv-WF-strict"), "Tilemaxx-wordfeud-sv-strict", "ÅÄÖ"],
  ] as const;
  for (const [template, id, leave] of cases) {
    assert.equal(leaveTableId(analysisTemplate({ template, englishVariant: "en-GB" })), id);
    assert.equal(leaveTableId({ ...template, rackSize: template.rackSize + 1 }), undefined);
    assert.equal(leaveTableId({ ...template, tileCounts: { ...template.tileCounts, "?": 3 } }), undefined);
    installLeaveTable(id, bytes(id));
    const evaluate = learnedLeave(template)!;
    const value = evaluate(leave);
    assert.ok(Number.isFinite(value));
    assert.equal(value, evaluate([...leave].reverse().join("")));
  }
  assert.equal(learnedLeave(cases[0][0])?.("ÄA"), -4.495999813079834);
  assert.equal(learnedLeave(cases[1][0])?.("Ø?Å"), 25.12424087524414);
  assert.equal(leaveTableId({ rules: "wordfeud-fr", englishVariant: "en-GB" }), "FRA24");
  assert.equal(leaveTableId({ rules: "lexulous-fr", id: "super-lexulous" }), undefined);
});

test("uses seven-tile Lexulous leaves", () => {
  const base = PRESETS.find(({ id }) => id === "lexulous")!;
  for (const language of ["fr", "it"] as const) {
    const template = templateForLanguage(base, language);
    const id = `Tilemaxx-lexulous-${language}` as const;
    assert.equal(leaveTableId(template), id);
    installLeaveTable(id, bytes(id));
    const lookup = learnedLeave(template)!;
    assert.ok(Number.isFinite(lookup("AEILNRS")));
    assert.equal(lookup("AEILNRSS"), undefined);
  }
});

test("equity pages and blank-rack reply search use the selected game table", () => {
  const lexicon = new Lexicon(["AE", "AI", "AT", "ATE", "EAT", "ER", "RE", "SEAT", "TEA"]);
  const board = emptyBoard(base.size);
  for (const template of [us, uk, us]) {
    const solver = prepareSolver(lexicon, board, template);
    const moves = solver.solve("AEIRST?");
    const page = new MoveResultIndex(moves, template).page({ sort: "equity", filter: "", offset: 0 });
    const expected = Math.max(...moves.map(({ score, leave }) => score + leaveValue(leave, template)));
    const reply = solver.bestReply("AEIRST?", true)!;
    assert.equal(reply.score + reply.leaveEquity!, expected);
    assert.deepEqual(solver.bestScoreAndEquity("AEIRST?"), {
      score: Math.max(...moves.map(({ score }) => score)),
      equity: expected,
    });
    assert.equal(page.rows[0].score + page.rows[0].leaveEquity!, expected);
    assert.ok(moves.every((move) => move.leaveEquity === leaveValue(move.leave, template)));
    const held = solvePosition(lexicon, { board, rack: "AEIRST?", excludedRackSlots: [6] }, template);
    assert.ok(held.length > 0 && held.every((move) => move.leaveEquity === leaveValue(move.leave, template)));
  }
});
