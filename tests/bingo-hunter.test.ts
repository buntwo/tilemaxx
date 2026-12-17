import { sampleBingoDeals } from "../shared/bingo-replies";
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  chooseHunterCandidates,
  chooseHunterFinalists,
  createBingoEvaluator,
  createHunterEvaluator,
  exactHunterDeals,
  hunterScreen,
  hunterUtility,
} from "../shared/bingo-hunter";
import { Lexicon } from "../shared/lexicon";
import { emptyBoard, isBingo, type Move } from "../shared/model";
import { placeTiles, randomGenerator } from "../shared/move-analysis";
import { summarizeNextBingoDraws } from "../shared/next-bingo-draws";
import { PRESETS } from "../shared/presets";
import { TILE_SYMBOLS } from "../shared/tile-pool";
import { prepareSolver } from "../shared/solver";
import {
  createBingoHunterSession,
  runBingoHunter,
} from "../src/parallel-bingo-hunter";

test("shared deals conserve tiles and exact deals weight duplicate physical copies", () => {
  const pool = ["A", "A", "E", "T"];
  const exact = exactHunterDeals(pool, 2);
  assert.equal(
    exact.reduce((sum, deal) => sum + deal.weight!, 0),
    12,
  );
  assert.equal(
    exact.find(({ bag, opponent }) => bag === "AE" && opponent === "AT")
      ?.weight,
    2,
  );
  const samples = sampleBingoDeals(pool, 2, 2, 100, randomGenerator(5));
  assert.deepEqual(
    samples,
    sampleBingoDeals(pool, 2, 2, 100, randomGenerator(5)),
  );
  for (const { opponent, bag } of [...exact, ...samples]) {
    assert.equal(opponent.length, 2);
    assert.equal(bag.length, 2);
    assert.deepEqual([...(opponent + bag)].sort(), pool);
  }
  const scores = exact.map(({ bag, opponent }) => {
    if (bag[0] === "A" && !opponent.includes("E")) return 72;
    if (bag[0] === "E") return 88;
    return 0;
  });
  const utility = hunterUtility(setup(1, 50), PRESETS[0], scores, exact, true);
  assert.equal(utility.playPoints, 50);
  assert.equal(utility.weightedPlayPoints, 37.5);
  assert.equal(utility.nextBingoPoints, 34);
  assert.equal(utility.total, 71.5);
  assert.equal(utility.bingoChance, 5 / 12);
  assert.equal(utility.meanBingoScore, 81.6);
});

test("the active board's additional bingo lengths receive full play points", () => {
  const rules = { ...PRESETS[0], additionalBonuses: { 6: 35 } };
  const move = {
    score: 75,
    tiles: [..."READIN"].map((letter, index) => ({ letter, index })),
  };
  const utility = hunterUtility(move, rules, [80], [{ opponent: "", bag: "" }]);
  assert.equal(utility.playWeight, 1);
  assert.equal(utility.total, 155);
});

test("best bingo scoring agrees with full move generation for blanks and different rules", () => {
  const dictionary = new Lexicon([
    "AT",
    "CARE",
    "CARETS",
    "READ",
    "READING",
    "READINGS",
    "TEARING",
    "TEARINGS",
  ]);
  for (const template of PRESETS) {
    const board = emptyBoard(template.size);
    for (const anchor of ["", "S", "a"]) {
      board[template.start] = anchor;
      const solver = prepareSolver(dictionary, board, template);
      for (const rack of ["READING", "READIN?", "READI??", "READINGS"].filter(
        (value) => value.length <= template.rackSize,
      )) {
        const expected =
          solver
            .solve(rack)
            .filter((move) => isBingo(template, move.tiles.length))[0]?.score ??
          0;
        assert.equal(
          solver.bestBingoScore(rack),
          expected,
          `${template.id} ${anchor} ${rack}`,
        );
        assert.equal(solver.bestBingo(rack)?.score ?? 0, expected);
        const placement = solver.bestBingoPlacement(rack);
        assert.equal(placement?.score ?? 0, expected);
        if (placement)
          assert.ok(solver.solve(rack).some(({ word, row, col, direction, tiles }) =>
            word === placement.word && row === placement.row && col === placement.col &&
            direction === placement.direction && JSON.stringify(tiles) === JSON.stringify(placement.tiles),
          ));
      }
    }
  }
});

test("seven rack tiles can form bingos through up to eight tiles on the board", () => {
  const template = PRESETS[0];
  const fixtures = [
    { word: "TRAINING", anchor: "R", start: 1, rack: "AGIINNT", score: 140 },
    { word: "REPAINTED", anchor: "RE", start: 1, rack: "PAINTED", score: 95 },
    { word: "ANTAGONIZE", anchor: "ANT", start: 108, rack: "AGONIZE", score: 110 },
    { word: "ABSTRACTIONISMS", anchor: "ABSTRACT", start: 0, rack: "IIMNOSS", score: 116 },
  ];
  for (const { word, anchor, start, rack, score } of fixtures) {
    const board = emptyBoard(template.size);
    [...anchor].forEach((letter, offset) => { board[start + offset] = letter; });
    const solver = prepareSolver(new Lexicon([word]), board, template);
    const [move] = solver.solve(rack);
    assert.equal(move.word, word);
    assert.equal(move.tiles.length, 7);
    assert.equal(solver.bestBingoScore(rack), score);
  }
});

test("the same refill can bingo after a reply opens an anchor", () => {
  const template = PRESETS[0];
  const board = emptyBoard(template.size);
  const rack = "ATREADI";
  const dictionary = new Lexicon([
    "AT",
    "AS",
    "SAT",
    "ST",
    "READING",
    "READINGS",
    "TEARING",
    "TEARINGS",
    "DRAINERS",
    "SARDINES",
    "READIEST",
  ]);
  const move = prepareSolver(dictionary, board, template)
    .solve(rack)
    .find(
      (candidate) =>
        candidate.word === "AT" &&
        candidate.direction === "across" &&
        candidate.col + 1 === template.start % template.size,
    )!;
  const position = { template, board, rack, bagSize: 10, scorelessTurns: 0 };
  const deal = { opponent: "SLMOUVY", bag: "NG" };
  const evaluate = createHunterEvaluator(dictionary, position, move);
  assert.equal(evaluate(deal, true, Infinity), 0);
  assert.equal(evaluate(deal, false, Infinity), 64);
  assert.equal(evaluate({ ...deal, opponent: "DLMOUVY" }, false, Infinity), 0);
  const atEnd = createHunterEvaluator(
    dictionary,
    { ...position, bagSize: 2 },
    move,
  );
  assert.equal(atEnd({ ...deal, opponent: "S" }, false, Infinity), 0);

  const capture = createBingoEvaluator(dictionary, position, move, false, false, true);
  const sardines = { ...deal, bag: "NS" };
  const hit = capture(sardines, false, Infinity);
  assert.ok(hit.bingoHit);
  const afterReply = placeTiles(placeTiles(board, move), { tiles: hit.bingoHit.replyTiles });
  const alternatives = prepareSolver(dictionary, afterReply, template).solve(move.leave + "NS");
  const other = alternatives.find(({ row, tiles }) => row !== hit.bingoHit!.placement.row && isBingo(template, tiles.length));
  assert.ok(other);
  const scoredDifferently = { ...hit, bingo: other.score, bingoHit: { ...hit.bingoHit, placement: other } };
  const miss = { ...sardines, opponent: "DLMOUVY", weight: 4 };
  const remaining = [
    miss, { ...deal, weight: 2 }, { ...deal, bag: "NR", weight: 5 }, { ...deal, bag: "ET" },
  ];
  const details = summarizeNextBingoDraws(
    position, move,
    [hit, scoredDifferently, ...remaining.map((deal) => capture(deal, false, Infinity))],
    [{ ...sardines, bag: "NSX", weight: 3 }, { ...sardines, bag: "SNX" }, ...remaining], true,
  );
  assert.equal(details.samples, 6);
  assert.equal(details.exact, true);
  assert.equal(details.bingoChance, 12 / 16);
  assert.deepEqual(details.patterns.map(({ tiles, anyTiles, drawAndBingoChance, bingoIfDrawn, wordCount }) =>
    [tiles, anyTiles, drawAndBingoChance, bingoIfDrawn, wordCount]), [
    ["N", 1, 11 / 16, 11 / 15, 3], ["E", 1, 1 / 16, 1, 1],
  ]);
  assert.equal(details.patterns[0].examples[1].notation, "SARDINE(S)");

  // These four-tile refills contain the same playable racks with two fewer tiles
  // left after our play. The repeated A in the missed draw matches AD only once.
  const paired = summarizeNextBingoDraws(
    position, { ...move, leave: "REI" },
    [capture({ ...deal, bag: "ET" }, false, Infinity), capture(deal, false, Infinity), 0],
    [{ ...deal, bag: "DEAT", weight: 2 }, { ...deal, bag: "DAGN" }, { ...miss, bag: "AADG" }],
    false,
  );
  assert.deepEqual(paired.patterns.map(({ tiles, anyTiles, drawAndBingoChance, bingoIfDrawn, wordCount }) =>
    [tiles, anyTiles, drawAndBingoChance, bingoIfDrawn, wordCount]), [["AD", 2, 3 / 7, 3 / 7, 2]]);
  assert.deepEqual(paired.patterns[0].examples.map(({ draw }) => draw), ["ADET", "ADGN"]);
});

test("an exhausted bag weights ordinary plays and gives full credit to bingos", async () => {
  const template = {
    ...PRESETS[0],
    tileCounts: Object.fromEntries(
      TILE_SYMBOLS.map((letter) => [
        letter,
        Number("READINGS".includes(letter)),
      ]),
    ),
  };
  const position = {
    template,
    rack: "READING",
    board: emptyBoard(template.size),
    bagSize: 0,
    scorelessTurns: 0,
  };
  const lexicon = new Lexicon(["READ", "READING", "READINGS"]);
  const moves = prepareSolver(lexicon, position.board, template).solve(
    position.rack,
  );
  const ordinary = moves.find(({ word }) => word === "READ")!;
  const selected = [
    moves[0],
    ...Array.from({ length: 100 }, (_, i) => ({
      ...ordinary,
      id: `ordinary-${i}`,
    })),
  ];
  const phases: string[] = [];
  const { ranked, summary } = await runBingoHunter(
    lexicon,
    position,
    selected,
    undefined,
    1,
    new AbortController().signal,
    ({ phase, stage }) => phases.push(`${stage}.${phase}`),
  );
  assert.equal(summary.checked, selected.length);
  assert.equal(ranked[0].move.word, "READING");
  assert.equal(ranked[0].utility.playWeight, 1);
  assert.equal(ranked[0].utility.total, ranked[0].move.score);
  assert.equal(ranked[1].utility.playWeight, 0.75);
  assert.equal(ranked[1].utility.total, ordinary.score * 0.75);
  assert.equal(ranked[1].utility.nextBingoPoints, 0);
  assert.equal(ranked[0].utility.exact, true);
  assert.deepEqual([...new Set(phases)], ["1.exact"]);
});

test("both bingo styles enumerate deals with up to two bag tiles and sample with three", async () => {
  const rack = "ATREADI";
  const lexicon = new Lexicon(["AT", "READ", "READING"]);

  for (const bagSize of [0, 1, 2, 3]) {
    const tiles = rack + "BCFJLOP" + "GNS".slice(0, bagSize);
    const template = {
      ...PRESETS[0],
      tileCounts: Object.fromEntries(
        TILE_SYMBOLS.map((letter) => [
          letter,
          [...tiles].filter((tile) => tile === letter).length,
        ]),
      ),
    };
    const board = emptyBoard(template.size);
    const [move] = prepareSolver(lexicon, board, template).solve(rack);
    const position = { template, rack, board, bagSize, scorelessTurns: 0 };

    for (const style of ["bingo-hunter", "tactician"] as const) {
      const phases: string[] = [];
      const session = createBingoHunterSession(
        lexicon,
        position,
        [move],
        undefined,
        1,
        style,
      );
      const { ranked } = await session.run(
        new AbortController().signal,
        ({ phase }) => phases.push(phase),
      );
      const exact = bagSize <= 2;
      const label = `${style} with ${bagSize} tiles in the bag`;
      assert.equal(phases[0], exact ? "exact" : "sample", label);
      assert.equal(ranked[0]?.utility.exact, exact, label);
    }
  }
});

test("both live bingo styles report ranked draws from their completed deals", async () => {
  const rack = "ATREADI";
  const tiles = rack + "SLMOUVYGNS";
  const template = {
    ...PRESETS[0],
    tileCounts: Object.fromEntries(TILE_SYMBOLS.map((letter) => [
      letter, [...tiles].filter((tile) => tile === letter).length,
    ])),
  };
  const board = emptyBoard(template.size);
  const lexicon = new Lexicon(["AT", "AS", "SAT", "ST", "READINGS", "TEARINGS"]);
  const move = prepareSolver(lexicon, board, template).solve(rack)
    .find((play) => play.word === "AT" && play.direction === "across" &&
      play.col + 1 === template.start % template.size)!;
  const position = { template, rack, board, bagSize: 3, scorelessTurns: 0 };
  for (const style of ["bingo-hunter", "tactician"] as const) {
    const signal = new AbortController().signal;
    const scored = await createBingoHunterSession(lexicon, position, [move], undefined, 1, style)
      .run(signal, () => {});
    const captured = await createBingoHunterSession(lexicon, position, [move], undefined, 1, style, true)
      .run(signal, () => {});
    assert.deepEqual(scored.ranked, captured.ranked);
    assert.equal(scored.summary.nextBingoDraws, undefined);
    const details = captured.summary.nextBingoDraws?.[move.id];
    assert.ok(details);
    assert.equal(details.patterns.length, 1);
    assert.equal(details.samples, captured.ranked[0].utility.samples);
    assert.equal(details.bingoChance, captured.ranked[0].utility.bingoChance);
    assert.ok("GN".includes(details.patterns[0].tiles));
    assert.equal(details.patterns[0].anyTiles, 1);
    assert.equal(details.patterns[0].examples[0].draw, "GN");
    assert.match(details.patterns[0].examples[0].notation, /\(S\)/);
  }
});

function setup(index: number, score: number, leave = "AGIINN"): Move {
  return {
    id: String(index),
    direction: "down",
    word: "RA",
    row: Math.floor(index / 15),
    col: index % 15,
    score,
    leave,
    tiles: [{ index, letter: "R" }],
    blanks: 0,
    crosses: [],
  };
}

test("a lower-scoring setup survives by leaving a two-triple bingo lane", () => {
  const template = PRESETS[0];
  const board = emptyBoard(template.size);
  board[16] = "A";
  const position = {
    template,
    board,
    rack: "AGIINNR",
    bagSize: 60,
    scorelessTurns: 0,
  };
  const lane = setup(1, 4);
  const moves = Array.from({ length: 120 }, (_, i) => ({
    ...setup((4 + (i % 7)) * 15 + 4 + (Math.floor(i / 7) % 7), 99 - i),
    id: `interior-${i}`,
  }));
  const { screen, laneOrder } = hunterScreen([...moves, lane], position);
  assert.equal(screen.length, 96);
  assert.ok(screen.includes(lane));
  assert.equal(laneOrder[0], lane);
  const dictionary = new Lexicon(["RA", "TRAINING"]);
  const evaluate = createHunterEvaluator(dictionary, position, lane);
  assert.equal(evaluate({ opponent: "", bag: "T" }, true, Infinity), 140);
});

test("score, board and reply leaders and rare high scores earn more samples", () => {
  const before = Array.from({ length: 36 }, (_, i) => setup(i, 1));
  const after = Array.from({ length: 36 }, (_, i) => setup(i + 40, 1));
  const lane = setup(100, 1),
    peak = setup(101, 1),
    scoreLeader = setup(102, 50);
  const candidates = chooseHunterCandidates(
    before,
    before,
    after,
    [peak],
    [lane],
    [scoreLeader],
  );
  assert.equal(candidates.length, 36);
  assert.deepEqual(candidates.slice(0, 20), [scoreLeader, ...before.slice(0, 19)]);
  for (const expected of [before[0], after[0], lane, peak])
    assert.ok(candidates.includes(expected));

  const deals = Array.from({ length: 20 }, () => ({ opponent: "", bag: "" }));
  const ranked = before.map((move) => ({
    move,
    utility: hunterUtility(move, PRESETS[0], Array(20).fill(60), deals),
  }));
  const rare = {
    move: peak,
    utility: hunterUtility(peak, PRESETS[0], [140, ...Array(19).fill(0)], deals),
  };
  const finalists = chooseHunterFinalists([...ranked, rare]);
  assert.equal(finalists.length, 12);
  assert.ok(finalists.includes(rare));
  assert.equal(rare.utility.total, 7.75);
  assert.equal(rare.utility.highestBingo, 140);
});

test("sampled rankings account for the play's score across different sample depths", async (t) => {
  const high = setup(1, 30);
  const rare = setup(2, 3);
  const moves = [high, ...Array.from({ length: 12 }, (_, i) => setup(i + 3, 20)), rare];
  const original = globalThis.Worker;
  const advanced = new Set<string>();
  class SimulatedHunterWorker {
    onmessage?: (event: { data: { kind: string; outcomes: number[] } }) => void;
    terminate() {}
    postMessage({ job }: { job: { move: Move; deals: unknown[] } }) {
      const { id } = job.move;
      const hits = advanced.has(id) || id === high.id ? 0 : id === rare.id ? 3 : 11;
      advanced.add(id);
      const outcomes = job.deals.map((_, i) => i < hits ? 100 : 0);
      queueMicrotask(() => this.onmessage?.({ data: { kind: "bingo-hunter", outcomes } }));
    }
  }
  globalThis.Worker = SimulatedHunterWorker as unknown as typeof Worker;
  t.after(() => { globalThis.Worker = original; });

  const template = PRESETS[0];
  const position = { template, board: emptyBoard(template.size), rack: "AGIINNR", bagSize: 86, scorelessTurns: 0 };
  const { ranked, summary } = await runBingoHunter(new Lexicon(["RA"]), position, moves, undefined, 1,
    new AbortController().signal, () => {});
  assert.equal(summary.finalistsRefined, true);
  assert.equal(ranked[0].move, high);
  assert.equal(ranked[0].utility.total, 22.5);
  assert.equal(ranked[0].utility.samples, 80);
  const longShot = ranked.find(({ move }) => move === rare)!;
  assert.equal(longShot.utility.playPoints, 3);
  assert.equal(longShot.utility.nextBingoPoints, 3.75);
  assert.equal(longShot.utility.total, 6);
});

test("another slice resumes the exact deal sequence without replaying completed deals", async (t) => {
  const template = {
    ...PRESETS[0],
    tileCounts: Object.fromEntries(
      TILE_SYMBOLS.map((letter) => [
        letter,
        Number("READINGST".includes(letter)),
      ]),
    ),
  };
  const position = {
    template,
    rack: "READING",
    board: emptyBoard(template.size),
    bagSize: 1,
    scorelessTurns: 0,
  };
  const lexicon = new Lexicon(["READING"]);
  const [move] = prepareSolver(lexicon, position.board, template).solve(
    position.rack,
  );
  const batches: string[][] = [];
  const original = globalThis.Worker;
  class PausingWorker {
    onmessage?: (event: { data: { kind: string; outcomes: number[] } }) => void;
    terminate() {}
    postMessage({ job }: { job: { deals: { bag: string }[] } }) {
      batches.push(job.deals.map(({ bag }) => bag));
      const outcomes = batches.length === 1 ? [0] : job.deals.map(() => 0);
      queueMicrotask(() =>
        this.onmessage?.({ data: { kind: "bingo-hunter", outcomes } }),
      );
    }
  }
  t.after(() => {
    globalThis.Worker = original;
  });
  globalThis.Worker = PausingWorker as unknown as typeof Worker;

  const session = createBingoHunterSession(
    lexicon,
    position,
    [move],
    undefined,
    1,
  );
  const first = await session.run(new AbortController().signal, () => {});
  assert.equal(first.summary.canContinue, true);
  assert.equal(first.summary.checked, 0);

  const second = await session.run(new AbortController().signal, () => {});
  assert.equal(second.summary.canContinue, false);
  assert.equal(second.ranked[0].utility.exact, true);
  assert.equal(second.ranked[0].utility.total, move.score);
  assert.deepEqual(batches, [["S", "T"], ["T"]]);
});
