import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { analysisTemplate, decodeLeaveTable, installLeaveTable, leaveTableId } from "../shared/leave-table";
import { Lexicon } from "../shared/lexicon";
import { emptyBoard } from "../shared/model";
import { MoveResultIndex } from "../shared/move-results";
import { PRESETS } from "../shared/presets";
import { leaveValue } from "../shared/rack-leave";
import { prepareSolver, solvePosition } from "../shared/solver";

const base = PRESETS.find(({ id }) => id === "scrabble")!;
const us = analysisTemplate({ template: base, englishVariant: "en-US" });
const uk = analysisTemplate({ template: base, englishVariant: "en-GB" });
const bytes = (id: string) => readFileSync(`public/leave-values/${id}.klv2`);
for (const id of ["NWL23", "CSW24"] as const) installLeaveTable(id, bytes(id));

test("selects each game’s English leave table, including legacy US games", () => {
  assert.equal(leaveTableId(us), "NWL23");
  assert.equal(leaveTableId(uk), "CSW24");
  assert.equal(leaveTableId(analysisTemplate({ template: base })), "NWL23");
  assert.equal(leaveTableId(analysisTemplate({ template: base, englishVariant: "en-US" }, "CSW24.txt")), "CSW24");
  assert.equal(leaveTableId(analysisTemplate({ template: base, englishVariant: "en-GB" }, "WOW24 official")), "NWL23");
  assert.equal(leaveTableId({ rules: "scrabble-fr", englishVariant: "en-GB" }), undefined);
  assert.equal(leaveValue("RES", us), 17.42603874206543);
  assert.equal(leaveValue("SER", uk), 18.203235626220703);
  assert.equal(leaveValue("ERS", us), 17.42603874206543);
  assert.equal(leaveValue("AEINRST", uk), leaveValue("AEINRST", base.rules));
  assert.equal(leaveValue("", uk), 0);
  assert.throws(() => decodeLeaveTable(bytes("NWL23").subarray(0, 256)));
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
    assert.equal(page.rows[0].score + page.rows[0].leaveEquity!, expected);
    assert.ok(moves.every((move) => move.leaveEquity === leaveValue(move.leave, template)));
    const held = solvePosition(lexicon, { board, rack: "AEIRST?", excludedRackSlots: [6] }, template);
    assert.ok(held.length > 0 && held.every((move) => move.leaveEquity === leaveValue(move.leave, template)));
  }
});
