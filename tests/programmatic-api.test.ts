import { createGameExport } from "../shared/game-export";
import { gameSchema } from "../server/validation";
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { version } from "../version.json";
import { createApp } from "../server/app";
import { CandidateWorker, limitedCandidateWorker } from "../server/api-worker-adapter";
import { createStore } from "../server/store";
import { emptyBoard, remember, type BoardTemplate, type Game } from "../shared/model";
import { CUSTOM_PREMIUMS_TAG, MAX_GAME_TAGS } from "../shared/game-tags";
import { emptyScoring } from "../shared/game-scoring";
import { archiveForReview } from "../shared/archive-history";
import { Lexicon, parseWords } from "../shared/lexicon";
import { gameLanguageCode, PRESETS } from "../shared/presets";
import { TILE_SYMBOLS } from "../shared/tile-pool";
import { crossplayAfterFirstFinalTurn, crossplayAfterLastDraw, opponentEndgameWords } from "./opponent-endgame-fixture";
import {
  decodeProfileVocabulary, learnerWordProbability,
  profileDictionaryRevision, profileVocabularyUrl,
} from "../shared/profile-vocabulary";

const credentials = {
  token: "a".repeat(64),
  browserPassword: "b".repeat(64),
};

async function fixture(
  t: TestContext,
  secured = true,
  browserPassword = credentials.browserPassword,
  analysisThreads?: number,
) {
  const dir = mkdtempSync(join(tmpdir(), "tilemaxx-api-"));
  const store = createStore(dir, process.cwd());
  const priorThreads = process.env.TILEMAXX_ANALYSIS_THREADS;
  if (analysisThreads !== undefined)
    process.env.TILEMAXX_ANALYSIS_THREADS = String(analysisThreads);
  let app: ReturnType<typeof createApp>;
  try {
    app = createApp(store, {
      credentials: secured ? { ...credentials, browserPassword } : undefined,
    });
  } finally {
    if (priorThreads === undefined) delete process.env.TILEMAXX_ANALYSIS_THREADS;
    else process.env.TILEMAXX_ANALYSIS_THREADS = priorThreads;
  }
  app.get("/", (_req, res) =>
    res.send("<!doctype html><title>Tilemaxx</title>"),
  );
  const server = app.listen(0, "127.0.0.1");
  t.after(async () => {
    try {
      if (server.listening)
        await new Promise<void>((done) => server.close(() => done()));
    } finally {
      store.db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
  await once(server, "listening");
  const address = server.address();
  assert(address && typeof address !== "string");
  const url = `http://127.0.0.1:${address.port}`;
  const bearer = `Bearer ${credentials.token}`;
  const basic = `Basic ${Buffer.from(`tilemaxx:${browserPassword}`).toString("base64")}`;
  const auth = { bearer, basic };
  const endpoint = (
    path: string,
    body?: unknown,
    options?: { method?: string; authorization?: string; origin?: string },
  ) =>
    fetch(url + "/api/v1" + path, {
      method: options?.method ?? (body === undefined ? "GET" : "POST"),
      headers: {
        "Content-Type": "application/json",
        Authorization: options?.authorization ?? bearer,
        ...(options?.origin && { Origin: options.origin }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  return { url, endpoint, auth, store };
}

test("programmatic access is disabled until configured", async (t) => {
  const { url, endpoint } = await fixture(t, false);
  assert.equal((await endpoint("/state/index")).status, 404);
  assert.equal((await fetch(url + "/api/state/index")).status, 200);
});

for (const archived of [false, true]) {
  test(`opponent rack submissions validate both modes and preserve position history (archived=${archived})`, async (t) => {
    const { store, endpoint, url, auth } = await fixture(t);
    const { id: _id, revision: _revision, updatedAt: _updatedAt, ...base } = store.state().games[0];
    const { dictionaryId, template } = base;
    const board = emptyBoard(template.size);
    const first = [{ index: 111, letter: "C" }, { index: 112, letter: "A" }, { index: 113, letter: "T" }];
    const second = [{ index: 83, letter: "a" }, { index: 98, letter: "R" }];
    const third = [{ index: 84, letter: "X" }];
    const after = (before: string[], tiles: typeof first) => {
      const next = before.slice();
      for (const { index, letter } of tiles) next[index] = letter;
      return next;
    };
    const beforeSecond = after(board, first);
    const beforeThird = after(beforeSecond, second);
    const owner = "EINSOUA";
    const source: Game = {
      ...base, id: "opponent-rack-fixture", revision: 0, updatedAt: "", board: after(beforeThird, third), rack: owner,
      trackedMoves: [
        { player: "you", word: "CAT", score: 10, at: "1", review: { board, dictionaryId, tiles: first, rack: "CATEINS" } },
        { player: "opponent", word: "ART", score: 3, at: "2", review: { board: beforeSecond, dictionaryId, tiles: second, observerRack: owner } },
        { player: "you", word: "PASS", score: 0, at: "3", action: { kind: "pass" }, review: { board: beforeThird, dictionaryId, tiles: [], rack: owner } },
        { player: "opponent", word: "AX", score: 8, at: "4", review: { board: beforeThird, dictionaryId, tiles: third, observerRack: owner } },
      ],
    };
    const saved = archived ? archiveForReview(source) : source;
    // Archived replay follows the saved original turn log even if the current
    // archive position and its replayable history have diverged.
    store.createGame(archived ? { ...saved, trackedMoves: [] } : saved, source.id);
    const game = store.getGame(source.id)!;
    const path = `/games/${game.id}/opponent-racks`;
    const put = (move: number | string, tiles: string, mode = "full", revision = game.revision) =>
      endpoint(`${path}/${move}`, { revision, mode, tiles }, { method: "PUT" });

    assert.equal((await put(0, "AR")).status, 400);
    assert.equal((await put(2, "AR", "other")).status, 400);
    assert.equal((await put(5, "AR")).status, 404);
    assert.equal((await put(1, "CATEINS")).status, 422);
    const missingBlank = await put(2, "ARBDFHZ");
    assert.equal(missingBlank.status, 422);
    assert.match((await missingBlank.json()).error, /missing tiles the opponent placed/);
    assert.equal((await put(2, "BDFHZZ", "unseen")).status, 422);
    const overdraw = await put(2, "BDFZZ", "unseen");
    assert.equal(overdraw.status, 422);
    assert.match((await overdraw.json()).error, /more Z/);
    assert.equal((await put(2, "BD", "unseen")).status, 422);
    assert.equal(store.getGame(game.id)?.revision, game.revision);

    const full = await put(2, "HB?RFZD");
    assert.equal(full.status, 200, await full.clone().text());
    const firstResult = await full.json();
    assert.deepEqual(firstResult, { revision: game.revision + 1, move: 2, opponentRack: { tiles: "?RBDFHZ", complete: true } });
    assert.equal((await put(2, "BDFHZ", "unseen")).status, 409);
    const same = await put(2, "ZHFDB", "unseen", firstResult.revision);
    assert.equal(same.status, 200);
    assert.deepEqual(await same.json(), firstResult);

    const missingLeave = await put(4, "ABDFHY", "unseen", firstResult.revision);
    assert.equal(missingLeave.status, 422);
    assert.match((await missingLeave.json()).error, /missing the Z they kept on move 2/);
    const unseen = await put(4, "ZBDFHA", "unseen", firstResult.revision);
    assert.equal(unseen.status, 200, await unseen.clone().text());
    assert.deepEqual(await unseen.json(), {
      revision: firstResult.revision + 1, move: 4, opponentRack: { tiles: "XABDFHZ", complete: true },
    });
    const updated = await (await endpoint(`/games/${game.id}`)).json() as Game;
    assert.deepEqual(updated.trackedMoves, game.trackedMoves);
    assert.deepEqual(updated.archivedBoard, game.archivedBoard);
    assert.deepEqual(updated.archivedState, game.archivedState);
    assert.deepEqual(updated.board, game.board);
    assert.deepEqual(Object.values(updated.opponentRacks ?? {}), [firstResult.opponentRack, { tiles: "XABDFHZ", complete: true }]);

    const debug = await fetch(`${url}/api/debug/games/${game.id}`, { headers: { Authorization: auth.basic } });
    assert.equal(debug.status, 200);
    const { game: debugGame } = await debug.json() as { game: Game };
    const moves = debugGame.archivedState?.trackedMoves ?? debugGame.trackedMoves;
    assert.equal(moves?.length, 4);
    assert.equal(moves?.[1].player, "opponent");
    assert.equal(moves?.[1].word, "ART");
    assert.deepEqual(debugGame.opponentRacks, updated.opponentRacks);
  });
}

test("the rack API accepts confirmed short racks and an empty unseen payload for a bingo", async (t) => {
  const { store, endpoint } = await fixture(t);
  const { template, dictionaryId, profileId } = store.state().games[0];
  const board = emptyBoard(template.size);
  const owner = "EINSOUA";
  const schema = await (await endpoint("/schema")).json();
  assert.deepEqual(schema["PUT /games/:id/opponent-racks/:move"].properties.mode.enum, ["full", "unseen"]);

  for (const { word, placed, unseen, whole, tinyBag } of [
    { word: "CAT", placed: "CaT", unseen: "R", whole: "?CRT", tinyBag: true },
    { word: "CARTELS", placed: "CARTELS", unseen: "", whole: "ACELRST", tinyBag: false },
  ]) {
    const tiles = [...placed].map((letter, i) => ({ index: template.start + i, letter }));
    const finalBoard = board.slice();
    for (const { index, letter } of tiles) finalBoard[index] = letter;
    const tileCounts = Object.fromEntries(TILE_SYMBOLS.map((tile) => [tile, [...owner + whole].filter((copy) => copy === tile).length]));
    const game = store.createGame({
      name: word, profileId, dictionaryId, template: tinyBag ? { ...template, tileCounts } : template,
      board: finalBoard, rack: owner, past: [], future: [], archived: false, trackedMoves: [
        { player: "opponent", word, score: 20, at: "1", review: { board, dictionaryId, tiles, observerRack: owner } },
      ],
    });
    const response = await endpoint(`/games/${game.id}/opponent-racks/1`, {
      revision: game.revision, mode: "unseen", tiles: unseen,
    }, { method: "PUT" });
    assert.equal(response.status, 200, await response.clone().text());
    const { opponentRack } = await response.json();
    assert.equal(opponentRack.complete, true);
    assert.equal([...opponentRack.tiles].sort().join(""), whole);
  }
});

test("analysis uses the selected English word list’s leave table", async (t) => {
  const { store, endpoint } = await fixture(t);
  const template = PRESETS.find(({ id }) => id === "scrabble")!;
  const board = emptyBoard(template.size);
  const cases = [
    { name: "WOW24.txt", englishVariant: "en-GB", value: 17.42603874206543 },
    { name: "CSW24.txt", englishVariant: "en-US", value: 18.203235626220703 },
    { name: "Practice words", englishVariant: "en-GB", value: 18.203235626220703 },
  ];
  for (const { name, englishVariant, value } of cases) {
    const { id: dictionaryId } = store.importDictionary(name, "CAT\n");
    const response = await endpoint("/analysis", {
      position: { board, template, dictionaryId, englishVariant, rack: "ACERST" },
      operation: { kind: "moves", sort: "equity" },
    });
    assert.equal(response.status, 200, await response.clone().text());
    const { rows } = await response.json();
    assert.ok(rows.length);
    assert.ok(rows.every(({ leave, leaveEquity }: { leave: string; leaveEquity: number }) =>
      leave === "ERS" && leaveEquity === value));
  }
});

test("server candidate workers run directly from source", { timeout: 5000 }, async (t) => {
  const worker = new CandidateWorker();
  t.after(() => worker.terminate());
  const template = PRESETS[0];
  const result = await new Promise((resolve, reject) => {
    worker.onmessage = (event) => resolve(event.data);
    worker.onerror = (event) => reject(event.error);
    worker.postMessage({
      dictionary: new Lexicon(["CAT"]),
      job: { kind: "policy-turn", key: "expired", deadline: 0,
        input: { template, position: { board: emptyBoard(template.size), tiles: [] }, word: "CAT" },
      },
    });
  });
  assert.deepEqual(result, { kind: "policy-turn", policy: undefined });
});

test("server candidate workers enforce their thread allowance", (t) => {
  const LimitedWorker = limitedCandidateWorker(1);
  const worker = new LimitedWorker();
  t.after(() => worker.terminate());
  assert.throws(() => new LimitedWorker(), /No analysis threads are available/);
  const NoHelpers = limitedCandidateWorker(0);
  assert.throws(() => new NoHelpers(), /No analysis threads are available/);
});

test("parallel and serial API Learner produce the same complete shared forecast", async (t) => {
  async function forecast(threads: number) {
    const { store, endpoint } = await fixture(t, true, credentials.browserPassword, threads);
    const list = store.importDictionary("WOW24",
      "ACT\nART\nAT\nCARE\nCAR\nCART\nCARTS\nCAT\nCATS\nRATE\nRAT\nSTAR\nTAR\n");
    const template = PRESETS[0];
    const response = await endpoint("/analysis", {
      position: {
        template, board: emptyBoard(template.size), rack: "CARTELS",
        requiredRackSlots: [0], dictionaryId: list.id,
      },
      operation: { kind: "moves", style: "learner" },
    });
    const result = await response.json();
    assert.equal(response.status, 200, JSON.stringify(result));
    const finalists = result.rows.filter(({ utility }: { utility?: { lookaheadDeals?: number } }) =>
      utility?.lookaheadDeals !== undefined);
    assert.equal(finalists.length, 3);
    for (const { utility } of finalists) assert.equal(utility.lookaheadDeals, 32);
    return result;
  }
  const serial = await forecast(1);
  assert.deepEqual(await forecast(3), serial);
  assert.deepEqual(await forecast(4), serial);
});

test("shared analysis indexes refresh after vocabulary and dictionary changes", async (t) => {
  const { store, endpoint } = await fixture(t);
  const list = store.importDictionary("CSW24", "AT\nQAT\nTUI\nZA\n");
  const template = PRESETS[0];
  async function suggested() {
    const response = await endpoint("/analysis", {
      position: { template, board: emptyBoard(template.size), rack: "QATUIZ",
        dictionaryId: list.id, solo: true },
      operation: { kind: "moves", style: "learner", seed: 1 },
    });
    const result = await response.json();
    assert.equal(response.status, 200, JSON.stringify(result));
    return new Set<string>(result.rows.map(({ word }: { word: string }) => word));
  }
  assert.deepEqual(await suggested(), new Set(["AT", "QAT", "ZA"]));
  assert.deepEqual(await suggested(), new Set(["AT", "QAT", "ZA"]));
  store.importDictionary("WOW24", "TUI\n");
  assert.deepEqual(await suggested(), new Set(["AT", "QAT", "TUI", "ZA"]));

  writeFileSync(store.dictionaryFile(list.id)!, "AT\nZA\n");
  assert.deepEqual(await suggested(), new Set(["AT", "ZA"]));
});

test("profile analysis explanations persist through play, undo, redo and archive", async (t) => {
  const { store, endpoint } = await fixture(t);
  const list = store.importDictionary("WOW24", "AT\nCAT\nCATS\nACT\n");
  const [initial] = store.state().games;
  const game = store.saveGame({ ...initial, rack: "CATS", dictionaryId: list.id })!;
  const response = await endpoint("/analysis", {
    position: { gameId: game.id, revision: game.revision },
    operation: { kind: "moves", style: "learner" },
  });
  const result = await response.json();
  assert.equal(response.status, 200, JSON.stringify(result));
  const { tiles, direction, styleExplanation } = result.rows[0];
  assert.equal(styleExplanation.kind, "play");
  assert.equal(styleExplanation.recommended, true);
  assert.ok(styleExplanation.alternative.move.tiles.length);
  const play = { action: "play", tiles, direction, styleExplanation };
  const action = (position: Game, command: object) =>
    endpoint(`/games/${game.id}/actions`, { revision: position.revision, command });
  const invalid = await action(game, {
    ...play, styleExplanation: { ...styleExplanation, played: styleExplanation.alternative },
  });
  assert.equal(invalid.status, 422);
  async function apply(position: Game, command: object): Promise<Game> {
    const result = await action(position, command);
    const body = await result.json();
    assert.equal(result.status, 200, JSON.stringify(body));
    return body;
  }
  const played = await apply(game, play);
  assert.deepEqual(played.trackedMoves?.at(-1)?.styleExplanation, styleExplanation);
  const undone = await apply(played, { action: "undo" });
  assert.equal(undone.trackedMoves?.length, 0);
  const redone = await apply(undone, { action: "redo" });
  assert.deepEqual(redone.trackedMoves?.at(-1)?.styleExplanation, styleExplanation);
  const correction = remember(redone, "Confirmed board correction");
  correction.past[correction.past.length - 1].at = "9999-12-31T00:00:00.000Z";
  const corrected = store.saveGame({ ...redone, ...correction })!;
  const archived = await apply(corrected, { action: "archive" });
  assert.deepEqual(archived.archivedState?.trackedMoves?.at(-1)?.styleExplanation, styleExplanation);
  assert.equal(archived.archivedState?.replayRecovery?.[0]?.correctionAfter, true);
  const unarchived = await apply(archived, { action: "unarchive" });
  assert.equal(unarchived.replayRecovery?.[0]?.correctionAfter, true);
  assert.equal(unarchived.past[0]?.rack, game.rack);
  const restored = await apply(unarchived, { action: "undo" });
  assert.deepEqual(restored.board, game.board);
  assert.equal(restored.rack, game.rack);
  assert.deepEqual(restored.trackedMoves, []);
  const replayed = await apply(restored, { action: "redo" });
  const rearchived = await apply(replayed, { action: "archive" });
  assert.deepEqual(rearchived.archivedBoard, archived.archivedBoard);
  assert.deepEqual(rearchived.archivedState, archived.archivedState);
});

test("game tag commands update live and archived summaries with revision checking", async (t) => {
  const { endpoint, store } = await fixture(t);
  const [original] = store.index().games;
  const game = store.getGame(original.id)!;
  const version = store.db.prepare("PRAGMA user_version").get();
  assert.equal(original.tags, undefined);
  assert.equal(game.tags, undefined);

  const send = (revision: number, command: object) =>
    endpoint(`/games/${game.id}/actions`, { revision, command });
  async function apply(game: Game, command: object): Promise<Game> {
    const response = await send(game.revision, command);
    const body = await response.json();
    assert.equal(response.status, 200, JSON.stringify(body));
    return body;
  }

  const tagged = await apply(game, { action: "add-tag", tag: "  Club Night  " });
  assert.deepEqual(tagged.tags, ["Club Night"]);
  assert.deepEqual(store.index().games[0].tags, tagged.tags);
  assert.equal((await apply(tagged, { action: "add-tag", tag: "club night" })).revision, tagged.revision);

  const conflict = await send(game.revision, { action: "add-tag", tag: "Practice" });
  assert.equal(conflict.status, 409);
  assert.equal((await conflict.json()).game.revision, tagged.revision);
  assert.equal((await send(tagged.revision, { action: "add-tag", tag: "   " })).status, 400);

  const archived = await apply(tagged, { action: "archive" });
  const updated = await apply(archived, { action: "add-tag", tag: "Practice" });
  assert.deepEqual(updated.tags, ["Club Night", "Practice"]);
  assert.deepEqual(updated.archivedState, archived.archivedState);
  const removed = await apply(updated, { action: "remove-tag", tag: "club night" });
  assert.deepEqual(store.index().games[0].tags, ["Practice"]);
  assert.deepEqual(store.debugIndex().games[0].tags, ["Practice"]);
  const cleared = await apply(removed, { action: "remove-tag", tag: "Practice" });
  assert.equal(cleared.archived, true);
  assert.equal(cleared.tags, undefined);
  assert.equal(store.index().games[0].tags, undefined);
  assert.equal((await apply(cleared, { action: "remove-tag", tag: "Practice" })).revision, cleared.revision);
  assert.deepEqual(store.db.prepare("PRAGMA user_version").get(), version);
});

test("an API layout import adds custom-premiums even when the other tag slots are full", async (t) => {
  const { endpoint, store } = await fixture(t);
  const [initial] = store.state().games;
  const tags = Array.from({ length: MAX_GAME_TAGS }, (_, index) => `Tag ${index}`);
  const game = store.saveGame({ ...initial, tags })!;
  const premiums = [...game.template.premiums];
  premiums[0] = "QL";

  const response = await endpoint(`/games/${game.id}/actions`, {
    revision: game.revision,
    command: { action: "import-board", board: game.board, premiums, layoutOnly: true },
  });
  const tagged = await response.json();
  assert.equal(response.status, 200, JSON.stringify(tagged));
  assert.deepEqual(tagged.tags, [...tags, CUSTOM_PREMIUMS_TAG]);
  assert.deepEqual(store.index().games[0].tags, tagged.tags);

  const rejected = await endpoint(`/games/${game.id}/actions`, {
    revision: tagged.revision,
    command: { action: "add-tag", tag: "One too many" },
  });
  assert.equal(rejected.status, 422);
});

test("the API creates games using a saved server default or an explicit override", async (t) => {
  const { endpoint, store } = await fixture(t);
  const profile = store.createProfile("French game test");
  const list = store.importDictionary("Wordfeud French", "ET\nKIWI\n");
  const defaultList = store.importDictionary("Custom word list", "ET\nKIWI\n");
  const input = { profileId: profile.id, name: "French game", templateId: "wordfeud", language: "fr" };
  const setDefault = (dictionaryId: string | null) =>
    endpoint("/settings/word-list-defaults/fr", { dictionaryId }, { method: "PUT" });

  assert.equal((await endpoint("/games/new", input)).status, 422);
  assert.equal((await setDefault("unknown")).status, 422);
  assert.equal((await setDefault(defaultList.id)).status, 200);
  assert.equal((await (await endpoint("/state/index")).json()).wordListDefaults.fr, defaultList.id);
  const response = await endpoint("/games/new", input);
  assert.equal(response.status, 201);
  const saved: Game = await response.json();
  assert.equal(saved.dictionaryId, defaultList.id);
  assert.equal(saved.template.rules, "wordfeud-fr");
  const override = await endpoint("/games/new", { ...input, dictionaryId: list.id });
  assert.equal(override.status, 201);
  assert.equal((await override.json()).dictionaryId, list.id);
  assert.equal((await setDefault(null)).status, 200);
  assert.equal((await endpoint("/games/new", input)).status, 422);
});

test("tagged uploads are scoped by language while legacy lists still work", async (t) => {
  const { endpoint, store } = await fixture(t);
  const profile = store.createProfile("Uploaded list fixture");
  const upload = async (name: string, text: string, language?: string) => {
    const response = await endpoint("/dictionaries", { name, text, language });
    assert.equal(response.status, 201);
    return response.json();
  };
  const english = await upload("English fixture", "CAT", "en");
  const french = await upload("French fixture", "CHAT", "fr");
  const italian = await upload("Italian fixture", "GATTO", "it");
  const legacy = await upload("Legacy fixture", "ET");
  assert.deepEqual(store.index().dictionaries.filter(({ builtin }) => !builtin).map(({ language }) => language),
    ["en", "fr", "it", undefined]);

  const cases = [
    ["scrabble", "en", english, french],
    ["scrabble", "en-GB", english, french],
    ["wwf", "en-GB", english, french],
    ["crossplay", "en-US", english, french],
    ["wordfeud", "en-GB", english, french],
    ["wordfeud", "fr", french, english],
    ["lexulous", "en-US", english, italian],
    ["lexulous", "en-GB", english, french],
    ["lexulous", "fr", french, italian],
    ["lexulous", "it", italian, french],
  ] as const;
  for (const [templateId, language, correct, other] of cases) {
    const input = { profileId: profile.id, name: "Tagged upload game", templateId, language };
    const setDefault = (dictionaryId: string) =>
      endpoint(`/settings/word-list-defaults/${language}`, { dictionaryId }, { method: "PUT" });
    assert.equal((await setDefault(other.id)).status, 422);
    assert.equal((await setDefault(correct.id)).status, 200);
    const created = await endpoint("/games/new", input);
    assert.equal(created.status, 201);
    const game: Game = await created.json();
    const englishVariant = language === "en" ? "en-US"
      : language === "en-US" || language === "en-GB" ? language : undefined;
    assert.equal(game.dictionaryId, correct.id);
    assert.equal(game.englishVariant, englishVariant);
    assert.equal(store.index().games.find(({ id }) => id === game.id)?.englishVariant, englishVariant);
    if (englishVariant) {
      const rematch = await endpoint(`/games/${game.id}/rematch`, { startedOn: "2026-12-03" });
      assert.equal(rematch.status, 201);
      assert.equal((await rematch.json()).englishVariant, englishVariant);
    }
    assert.equal((await endpoint("/games/new", { ...input, dictionaryId: other.id })).status, 422);
    const legacyGame = await endpoint("/games/new", { ...input, dictionaryId: legacy.id });
    assert.equal(legacyGame.status, 201);
    assert.equal((await legacyGame.json()).dictionaryId, legacy.id);
  }

  assert.equal((await endpoint("/dictionaries", {
    name: "Mismatched upload", text: "CAT", language: "en", rules: "scrabble-da",
  })).status, 422);
  const danish = await upload("Danish fixture", "ÆB", "da");
  assert.equal(danish.language, "da");
  assert.equal(danish.rules, "scrabble-da");
});

test("dictionary uploads report filtered and duplicate entries", async (t) => {
  const { endpoint, store } = await fixture(t);
  const upload = (name: string, text: string, language: string) =>
    endpoint("/dictionaries", { name, text, language });

  const french = await upload("French counts", "CHAT\nchat\n123\n\nCHIEN", "fr");
  assert.equal(french.status, 201);
  const { id, count, rejected, duplicates } = await french.json();
  assert.deepEqual({ count, rejected, duplicates }, { count: 2, rejected: 1, duplicates: 1 });
  assert.equal(store.dictionaryText(id), "CHAT\nCHIEN\n");

  const danish = await upload("Danish counts", "CAFÉ\nCAFE\nÅR", "da");
  assert.equal(danish.status, 201);
  const result = await danish.json();
  assert.equal(result.count, 2);
  assert.equal(result.duplicates, 1);
  assert.equal(store.dictionaryText(result.id), "CAFE\nÅR\n");

  const longest = "A".repeat(25);
  const norwegian = await upload("Norwegian lengths", `a\n${longest}A\n${longest}\nBÅT`, "nb");
  assert.equal(norwegian.status, 201);
  const saved = await norwegian.json();
  assert.equal(saved.count, 2);
  assert.equal(saved.outOfRange, 2);
  assert.equal(saved.rejected, undefined);
  assert.equal(store.dictionaryText(saved.id), `${longest}\nBÅT\n`);

  for (const [name, text, language, message] of [
    ["Danish rejected", "ÅR\nX-Y\n27", "da", /2 unsupported.*No words were imported.*lines 2, 3/],
    ["French rejected", "123", "fr", /1 unsupported.*No words were imported.*line 1/],
    ["Norwegian invalid", `a\n${longest}!\nBÅT`, "nb", /1 unsupported.*No words were imported.*line 2/],
    ["Norwegian lengths only", `a\n${longest}A`, "nb", /No words were imported.*2 entries were outside the 2–25 letter range/],
  ] as const) {
    const invalid = await upload(name, text, language);
    assert.equal(invalid.status, 422);
    assert.match((await invalid.json()).error, message);
    assert.ok(!store.index().dictionaries.some((dictionary) => dictionary.name === name));
  }
});

test("word list uploads allow 25 MB of UTF-8 text without raising other request limits", async (t) => {
  const { endpoint, store } = await fixture(t);
  const word = "Å".repeat(24);
  const text = (word + "\r\n").repeat(500_000);
  assert.equal(Buffer.byteLength(text), 25_000_000);

  const imported = await endpoint("/dictionaries", { name: "At upload limit", language: "nb", text });
  assert.equal(imported.status, 201);
  const { id, count } = await imported.json();
  assert.equal(count, 1);
  assert.equal(store.dictionaryText(id), word + "\n");

  const tooLarge = await endpoint("/dictionaries", { name: "Over upload limit", language: "nb", text: text + "A" });
  assert.equal(tooLarge.status, 413);
  assert.match((await tooLarge.json()).error, /25 MB or less/);
  assert.ok(!store.index().dictionaries.some(({ name }) => name === "Over upload limit"));

  const unrelated = await endpoint("/profiles", { name: "Large request", text });
  assert.equal(unrelated.status, 413);
  assert.match((await unrelated.json()).error, /16 MB limit/);
});

test("changing a word list language clears incompatible defaults but preserves saved play", async (t) => {
  const { endpoint, store } = await fixture(t);
  const imported = store.importDictionary("Club words", "CAT\nACT");
  assert.equal(store.setWordListDefault("fr", imported.id), true);
  assert.equal(store.setWordListDefault("en-GB", imported.id), true);
  assert.equal(store.setWordListDefault("en", imported.id), true);
  const [profile] = store.index().profiles;
  const gameInput = {
    profileId: profile.id, templateId: "scrabble", language: "en",
    name: "Club fixture", solo: true,
  };
  const response = await endpoint("/games/new", gameInput);
  assert.equal(response.status, 201);
  const game: Game = await response.json();
  assert.equal(game.dictionaryId, imported.id);

  const changeLanguage = (id: string, language: string) =>
    endpoint(`/dictionaries/${id}/language`, { language }, { method: "PUT" });
  assert.equal((await changeLanguage("missing", "fr")).status, 404);
  assert.equal((await changeLanguage("wordnik", "fr")).status, 403);
  assert.ok(!(await changeLanguage(imported.id, "unknown")).ok);
  const changed = await changeLanguage(imported.id, "fr");
  assert.equal(changed.status, 200);
  const { dictionary, clearedDefaults } = await changed.json();
  assert.deepEqual(dictionary, { ...imported, language: "fr" });
  assert.deepEqual(clearedDefaults, ["en", "en-GB"]);
  assert.equal(store.dictionaryText(imported.id), "ACT\nCAT\n");
  assert.equal(store.index().wordListDefaults?.fr, imported.id);
  assert.equal(store.index().wordListDefaults?.en, null);
  assert.equal(store.index().wordListDefaults?.["en-GB"], null);

  assert.equal((await endpoint("/games/new", { ...gameInput, dictionaryId: imported.id })).status, 422);
  assert.equal((await endpoint("/games/new", {
    ...gameInput, templateId: "wordfeud", language: "fr",
  })).status, 201);
  const saved = await endpoint(`/games/${game.id}`, { ...game, rack: "CAT" }, { method: "PUT" });
  assert.equal(saved.status, 200);
  assert.equal((await saved.json()).dictionaryId, imported.id);
  const analysis = await endpoint("/analysis", { position: { gameId: game.id }, operation: { kind: "moves" } });
  assert.equal(analysis.status, 200);
  assert.ok((await analysis.json()).rows.some(({ word }: { word: string }) => word === "CAT"));

  const changedAgain = await changeLanguage(imported.id, "da");
  assert.equal(changedAgain.status, 200);
  assert.equal((await changedAgain.json()).dictionary.rules, "scrabble-da");
  assert.equal(store.index().wordListDefaults?.fr, null);
  assert.equal(store.dictionaryText(imported.id), "ACT\nCAT\n");
  assert.deepEqual((await (await changeLanguage(imported.id, "da")).json()).clearedDefaults, []);
});

test("the API records passes and exchanges and undoes them with the original rack", async (t) => {
  const { endpoint, store } = await fixture(t);
  const profile = store.createProfile("Turn recording test");
  const created = await endpoint("/games/new", {
    profileId: profile.id,
    templateId: "scrabble",
    name: "Turn recording test",
    firstPlayer: "opponent",
  });
  assert.equal(created.status, 201);
  const game: Game = await created.json();
  assert.equal(store.getGame(game.id)?.firstPlayer, "opponent");
  const path = `/games/${game.id}/actions`;
  const request = (position: Game, command: object) =>
    endpoint(path, { revision: position.revision, command });
  async function apply(position: Game, command: object): Promise<Game> {
    const response = await request(position, command);
    const body = await response.json();
    assert.equal(response.status, 200, JSON.stringify(body));
    return body;
  }

  const rack = await apply(game, {
    action: "rack",
    rack: "J.I?ARC",
    excludedRackSlots: [5],
    requiredRackSlots: [3],
  });
  const pass = { action: "record-pass", player: "opponent" };
  assert.equal((await request(rack, { ...pass, player: "you" })).status, 422);
  const passed = await apply(rack, pass);
  assert.equal(passed.trackedMoves?.at(-1)?.serverVersion, version);
  assert.deepEqual(passed.trackedMoves?.map(({ player, action, score }) =>
    ({ player, action, score })), [{ player: "opponent", action: { kind: "pass" }, score: 0 }]);
  assert.equal(passed.rack, rack.rack);
  const retry = await request(rack, pass);
  assert.equal(retry.status, 409);
  assert.equal((await retry.json()).game.revision, passed.revision);
  assert.equal((await request(passed, pass)).status, 422);

  const ownExchange = { action: "record-exchange", player: "you" };
  assert.equal((await request(passed, ownExchange)).status, 400);
  assert.equal((await request(passed, { ...ownExchange, slots: [1] })).status, 422);
  assert.equal((await request(passed, { ...ownExchange, slots: [0, 0] })).status, 422);
  const exchanged = await apply(passed, { ...ownExchange, slots: [0, 3] });
  assert.equal(exchanged.trackedMoves?.at(-1)?.serverVersion, version);
  assert.deepEqual(exchanged.trackedMoves?.at(-1)?.action, { kind: "exchange", slots: [0, 3] });
  assert.equal(exchanged.rack, "IARC");
  assert.deepEqual(exchanged.excludedRackSlots, [2]);
  assert.equal(exchanged.requiredRackSlots, undefined);

  const filled = await apply(exchanged, { action: "rack", rack: "IARCTO", excludedRackSlots: [2] });
  const opponentExchange = { action: "record-exchange", player: "opponent" };
  assert.equal((await request(filled, { ...opponentExchange, slots: [0] })).status, 400);
  assert.equal((await request(filled, { ...opponentExchange, count: 8 })).status, 422);
  const opponent = await apply(filled, { ...opponentExchange, count: 2 });
  assert.deepEqual(opponent.trackedMoves?.at(-1)?.action, { kind: "exchange", count: 2 });
  assert.equal(opponent.rack, filled.rack);
  const undoOpponent = await apply(opponent, { action: "undo" });
  assert.deepEqual(undoOpponent.trackedMoves, filled.trackedMoves);
  assert.equal(undoOpponent.rack, filled.rack);
  const unknown = await apply(undoOpponent, opponentExchange);
  assert.deepEqual(unknown.trackedMoves?.at(-1)?.action, { kind: "exchange" });
  const undoUnknown = await apply(unknown, { action: "undo" });
  const undoOwn = await apply(undoUnknown, { action: "undo" });
  assert.deepEqual(undoOwn.trackedMoves, passed.trackedMoves);
  assert.equal(undoOwn.rack, rack.rack);
  assert.deepEqual(undoOwn.excludedRackSlots, rack.excludedRackSlots);
  assert.deepEqual(undoOwn.requiredRackSlots, rack.requiredRackSlots);
  const undoPass = await apply(undoOwn, { action: "undo" });
  assert.equal(undoPass.trackedMoves?.length, 0);
  assert.deepEqual(undoPass.board, game.board);
  const corrected = await apply(undoPass, { action: "edit-details", firstPlayer: "you" });
  assert.equal(corrected.firstPlayer, "you");
  assert.equal((await request(corrected, pass)).status, 422);
  const cleared = await apply(corrected, { action: "edit-details", firstPlayer: null });
  assert.equal(store.getGame(cleared.id)?.firstPlayer, undefined);

  const schemas = await (await endpoint("/schema")).json();
  const actionSchema = JSON.stringify(schemas["POST /games/:id/actions"]);
  assert.match(actionSchema, /"record-pass"/);
  assert.match(actionSchema, /"record-exchange"/);
});

test("packed vocabulary is compressed, checks dictionary content, and revalidates study rules", async (t) => {
  const { url, auth, store } = await fixture(t);
  const listing = "TUI\nEWW\nABASE\nQIS\n";
  const list = store.importDictionary("CSW24", listing);
  const words = parseWords(listing);
  const revision = profileDictionaryRevision(words);
  const path = profileVocabularyUrl(list.id, revision);
  const load = (etag?: string) => fetch(url + path, {
    headers: { Authorization: auth.basic, ...(etag && { "If-None-Match": etag }) },
  });
  const original = await load();
  assert.equal(original.status, 200);
  assert.equal(original.headers.get("content-encoding"), "gzip");
  const firstTag = original.headers.get("etag")!;
  assert.ok(firstTag);
  const originalScores = decodeProfileVocabulary(new Uint8Array(await original.arrayBuffer()), words);
  assert.equal(learnerWordProbability("EWW", originalScores.get("EWW")), 1);
  assert.equal(learnerWordProbability("QIS", originalScores.get("QIS")), 1);
  assert.ok(learnerWordProbability("TUI", originalScores.get("TUI")) < 0.01);
  assert.equal((await load(firstTag)).status, 304);

  store.importDictionary("WOW24", "TUI\n");
  const refreshed = await load(firstTag);
  assert.equal(refreshed.status, 200);
  const secondTag = refreshed.headers.get("etag")!;
  assert.notEqual(secondTag, firstTag);
  const updated = decodeProfileVocabulary(new Uint8Array(await refreshed.arrayBuffer()), words);
  assert.ok(learnerWordProbability("TUI", updated.get("TUI")) > 0.5);
  assert.equal((await load(secondTag)).status, 304);
  const mismatch = await fetch(url + profileVocabularyUrl(list.id, profileDictionaryRevision(["CAT", "DOG"])), {
    headers: { Authorization: auth.basic },
  });
  assert.equal(mismatch.status, 409);
});

test("server-side Casual shares short favorites without inheriting Learner's study vocabulary", async (t) => {
  const { store, endpoint } = await fixture(t);
  const profile = store.createProfile("Vocabulary test");
  const list = store.importDictionary("WOW24", "AT\nQAT\nTUI\nZA\n");
  const created = await endpoint("/games/new", {
    profileId: profile.id,
    templateId: "scrabble",
    dictionaryId: list.id,
    name: "Vocabulary test",
    solo: true,
  });
  const game: Game = await created.json();
  assert.equal(created.status, 201, JSON.stringify(game));
  const updated = await endpoint(`/games/${game.id}/actions`, {
    revision: game.revision,
    command: { action: "rack", rack: "QATUIZ" },
  });
  assert.equal(updated.status, 200);
  const edited: Game = await updated.json();
  async function words(style: "casual" | "learner") {
    const result = await endpoint("/analysis", {
      position: { gameId: edited.id, revision: edited.revision },
      operation: { kind: "moves", style, seed: 1 },
    });
    const payload = await result.json();
    assert.equal(result.status, 200, JSON.stringify(payload));
    return new Set<string>(payload.rows.map((row: { word: string }) => row.word));
  }
  assert.deepEqual(await words("casual"), new Set(["AT", "QAT", "ZA"]));
  assert.deepEqual(await words("learner"), new Set(["AT", "QAT", "TUI", "ZA"]));
});

test("empty-bag Learner rankings use the saved score or an explicit score spread", async (t) => {
  const { store, endpoint } = await fixture(t);
  const list = store.importDictionary("WOW24", "AN\nAX\nOX\nTAN\nTO\nVA\n");
  const [game] = store.state().games;
  const template: BoardTemplate = {
    ...PRESETS[0], size: 5, start: 12, rackSize: 3, premiums: Array(25).fill(""),
    tileCounts: Object.fromEntries(TILE_SYMBOLS.map((letter) => [letter, Number("ANOQTVX".includes(letter))])),
  };
  template.premiums[7] = "TW";
  template.premiums[11] = "TL";
  const board = emptyBoard(5);
  board[8] = "O";
  board[12] = "A";
  board[17] = "N";
  const scoring = emptyScoring();
  scoring.you.points = 22;
  const rack = "VTQ";
  const saved = store.saveGame({ ...game, template, board, rack, scoring, dictionaryId: list.id });
  assert(saved);
  async function best(position: object, scoreSpread?: number) {
    const response = await endpoint("/analysis", {
      position,
      operation: { kind: "moves", style: "learner", sort: "playing-style", bagSize: 0, scoreSpread },
    });
    const result = await response.json();
    assert.equal(response.status, 200, JSON.stringify(result));
    return result.rows[0]?.word;
  }
  assert.equal(await best({ gameId: saved.id }), "VA");
  assert.equal(await best({ gameId: saved.id }, 60), "TO");
  assert.equal(await best({ template, board, rack, dictionaryId: list.id }, 22), "VA");
});

test("saved Crossplay endgame analysis uses the recorded final-round progress", async (t) => {
  const { store, endpoint } = await fixture(t);
  const list = store.importDictionary("Crossplay example", opponentEndgameWords.join("\n"));
  const [game] = store.state().games;
  for (const [position, turns] of [[crossplayAfterLastDraw(), 2], [crossplayAfterFirstFinalTurn(), 1]] as const) {
    const saved = store.saveGame({
      ...position, id: game.id, profileId: game.profileId, dictionaryId: list.id,
      revision: store.state().games[0].revision,
    });
    assert.ok(saved);
    const response = await endpoint("/analysis", {
      position: { gameId: game.id },
      operation: { kind: "opponent-endgame" },
    });
    const result = await response.json();
    assert.equal(response.status, 200, JSON.stringify(result));
    assert.equal(result.checked, result.total);
    assert.ok(result.lines.length);
    for (const line of result.lines) {
      assert.equal(line.line.length, turns);
      if (turns === 1) {
        assert.equal(line.points.you, 0);
        assert.equal(line.points.opponent, line.line[0]?.score ?? 0);
      }
    }
  }
});

test("move rankings and exchange advice use each style's known options", async (t) => {
  const { store, endpoint } = await fixture(t);
  const list = store.importDictionary(
    "WOW24",
    "OU FA GO HE IF NO OR OX PA RE TO UH US WE AX ON IS YE HA HI LO AL AG MA PI PE NU SI QI"
      .replaceAll(" ", "\n"),
  );
  const position = {
    dictionaryId: list.id,
    template: PRESETS[0],
    board: emptyBoard(PRESETS[0].size),
    rack: "EIOOOUU",
  };
  async function analyze(style: "casual" | "learner", kind: string, move?: string) {
    const result = await endpoint("/analysis", {
      position,
      operation: { kind, style, seed: 0, ...(move && { move }) },
    });
    const payload = await result.json();
    assert.equal(result.status, 200, JSON.stringify(payload));
    return payload;
  }
  const learner = await analyze("learner", "moves");
  assert.equal(learner.styleChoice.word, "OU");
  assert.equal(learner.exchangeAdvice.profile, "learner");
  assert.deepEqual(learner.exchangeAdvice.comparedWith, { word: "OU", score: 4 });
  assert.deepEqual(learner.exchangeAdvice.slots, [1, 2, 3, 4, 5, 6]);
  assert.deepEqual((await analyze("learner", "exchange-advice")).advice, learner.exchangeAdvice);
  assert.deepEqual(
    (await analyze("learner", "exchange-advice", learner.styleChoice.id)).advice,
    learner.exchangeAdvice,
  );

  const casual = await analyze("casual", "moves");
  assert.equal(casual.styleChoice, undefined);
  assert.equal(casual.exchangeAdvice.profile, "casual");
  assert.equal(casual.exchangeAdvice.comparedWith, undefined);
  assert.deepEqual((await analyze("casual", "exchange-advice")).advice, casual.exchangeAdvice);
});

test("bearer and browser credentials protect both API surfaces", async (t) => {
  const { url, endpoint, auth, store } = await fixture(t);
  assert.throws(
    () =>
      createApp(store, {
        credentials: { ...credentials, browserPassword: "" },
      }),
    /distinct/,
  );
  for (const path of [
    "/",
    "/api/state",
    "/api/debug/games",
    "/api/dictionaries/wordnik",
  ]) {
    const response = await fetch(url + path);
    assert.equal(response.status, 401, path);
    assert.match(response.headers.get("www-authenticate") ?? "", /^Basic /);
    assert.equal(
      (await fetch(url + path, { headers: { Authorization: auth.basic } }))
        .status,
      200,
    );
  }
  assert.equal((await fetch(url + "/api/health")).status, 200);
  assert.equal(
    (
      await fetch(url + "/api/state", {
        headers: { Authorization: auth.bearer },
      })
    ).status,
    401,
  );
  for (const authorization of ["", "Bearer wrong", auth.basic]) {
    const response = await endpoint("/state/index", undefined, {
      authorization,
    });
    assert.equal(response.status, 401);
    assert.match(response.headers.get("www-authenticate") ?? "", /^Bearer /);
  }
  const valid = await endpoint("/state/index");
  assert.equal(valid.status, 200);
  assert.equal(valid.headers.get("cache-control"), "no-store");
  const schema = await endpoint("/schema");
  assert.equal(schema.status, 200);
  assert((await schema.json())["POST /games/:id/actions"]);
  assert.equal(
    (
      await endpoint(
        "/profiles",
        { name: "Cross origin" },
        { origin: "https://elsewhere.example" },
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await fetch(url + "/api/v1/profiles", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{",
      })
    ).status,
    401,
  );
});

test("a browser session persists without Basic credentials and has a fixed lifetime", async (t) => {
  const { url, auth } = await fixture(t);
  const restarted = await fixture(t);
  const rotated = await fixture(t, true, "c".repeat(64));
  const now = Date.now();
  const lifetime = 30 * 24 * 60 * 60 * 1000;
  t.mock.timers.enable({ apis: ["Date"], now });

  const login = await fetch(url, { headers: { Authorization: auth.basic } });
  assert.equal(login.status, 200);
  const setCookie = login.headers.get("set-cookie");
  assert(setCookie);
  assert.match(setCookie, /^__Host-tilemaxx-session=/);
  assert.match(setCookie, /; Max-Age=2592000\b/);
  assert.match(setCookie, /; Path=\/;/);
  assert.match(setCookie, /; HttpOnly\b/);
  assert.match(setCookie, /; Secure\b/);
  assert.match(setCookie, /; SameSite=Lax\b/);
  assert.doesNotMatch(setCookie, /; Domain=/i);
  const cookie = setCookie.split(";", 1)[0];
  const headers = { Cookie: `other=1; ${cookie}` };

  for (const path of ["/", "/api/state/index", "/api/debug/games"]) {
    const response = await fetch(restarted.url + path, { headers });
    assert.equal(response.status, 200, path);
    assert.equal(response.headers.get("set-cookie"), null, path);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
  }
  const crossOrigin = await fetch(url + "/api/profiles", {
    method: "POST",
    headers: {
      ...headers,
      Origin: "https://elsewhere.example",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ name: "Cross origin" }),
  });
  assert.equal(crossOrigin.status, 403);

  const bearerOnly = await fetch(url + "/api/v1/state/index", { headers });
  assert.equal(bearerOnly.status, 401);
  assert.match(bearerOnly.headers.get("www-authenticate") ?? "", /^Bearer /);

  const tampered = cookie.slice(0, -1) + (cookie.endsWith("0") ? "1" : "0");
  const rejected = await fetch(url, { headers: { Cookie: tampered } });
  assert.equal(rejected.status, 401);
  assert.equal(rejected.headers.get("set-cookie"), null);
  assert.equal((await fetch(rotated.url, { headers })).status, 401);

  t.mock.timers.setTime(now + lifetime - 1);
  assert.equal((await fetch(url, { headers })).status, 200);
  t.mock.timers.setTime(now + lifetime);
  const expired = await fetch(url, { headers });
  assert.equal(expired.status, 401);
  assert.match(expired.headers.get("www-authenticate") ?? "", /^Basic /);
  const signedInAgain = await fetch(url, {
    headers: { ...headers, Authorization: auth.basic },
  });
  assert.equal(signedInAgain.status, 200);
  assert(signedInAgain.headers.get("set-cookie"));
});

test("the API and browser share games, revisions and tracked play", async (t) => {
  const { url, endpoint, auth } = await fixture(t);
  const profile = await (
    await endpoint("/profiles", { name: "API test" })
  ).json();
  const list = await (
    await endpoint("/dictionaries", {
      name: "Small dictionary",
      text: "AT\nCAT\nACT\n",
    })
  ).json();
  const input = {
    profileId: profile.id,
    templateId: "scrabble",
    dictionaryId: list.id,
    name: "Test game",
    solo: true,
    creationToken: "c".repeat(32),
  };
  const creation = await endpoint("/games/new", input);
  assert.equal(creation.status, 201);
  let game: Game = await creation.json();
  assert.equal(game.startedAt, game.updatedAt);
  const startedAt = game.startedAt;
  assert.equal(
    (await (await endpoint("/games/new", input)).json()).id,
    game.id,
  );

  const command = (command: unknown, revision = game.revision) =>
    endpoint(`/games/${game.id}/actions`, { revision, command });
  const analysis = (operation: unknown) =>
    endpoint("/analysis", {
      position: { gameId: game.id, revision: game.revision },
      operation,
    });
  const rackEdit = await command({ action: "rack", rack: "CAT" });
  assert.equal(rackEdit.status, 200);
  game = await rackEdit.json();
  const revision = game.revision;

  const search = await analysis({ kind: "moves", word: "CAT" });
  const page = await search.json();
  assert.equal(search.status, 200, JSON.stringify(page));
  assert.equal(search.headers.get("x-tilemaxx-revision"), String(revision));
  const move = page.rows.find((row: { word: string }) => row.word === "CAT");
  assert(move);
  assert.equal(move.breakdown.score, move.score);
  const style = await analysis({
    kind: "moves",
    style: "greedy-bingo",
    budgetMs: 1_000,
  });
  const ranked = await style.json();
  assert.equal(style.status, 200, JSON.stringify(ranked));
  assert(ranked.rows.length > 0);
  assert(ranked.rows[0].utility);

  const played = await command({
    action: "play",
    tiles: move.tiles,
    direction: move.direction,
  });
  assert.equal(played.status, 200);
  game = await played.json();
  assert.equal(game.scoring?.you.points, move.score);
  const stale = await command({ action: "clear-board" }, revision);
  assert.equal(stale.status, 409);
  assert.equal((await stale.json()).game.revision, game.revision);
  const browserGame = await fetch(url + `/api/games/${game.id}`, {
    headers: { Authorization: auth.basic },
  });
  assert.deepEqual(await browserGame.json(), game);

  const review = await analysis({ kind: "review-turn", index: 0 });
  assert.equal(review.status, 200);
  assert.equal((await review.json()).move.word, "CAT");

  game = await (await command({ action: "undo" })).json();
  assert.equal(game.rack, "CAT");
  assert(game.board.every((cell) => !cell));
  game = await (await command({ action: "redo" })).json();
  assert.equal(game.scoring?.you.points, move.score);
  game = await (
    await command({
      action: "end",
      scores: { you: 30, opponent: 0 },
      archive: true,
    })
  ).json();
  assert.equal(game.archived, true);
  assert.equal(game.startedAt, startedAt);
  assert.deepEqual(game.archivedBoard, game.board);
  const endedAt = game.scoring?.end?.endedAt;
  assert(endedAt && Number.isFinite(Date.parse(endedAt)));
  assert.equal(game.archivedState?.scoring?.end?.endedAt, endedAt);
  const stats = await endpoint(`/archive/statistics?profileId=${profile.id}`);
  assert.equal(stats.status, 200);
  const words = await endpoint("/word-check", {
    dictionary: { id: list.id },
    words: ["cat", "dog"],
  });
  assert.deepEqual(await words.json(), [
    { word: "CAT", found: true },
    { word: "DOG", found: false },
  ]);
});

test("OCR runs in a server worker and leaves the game unchanged", async (t) => {
  const { endpoint } = await fixture(t);
  const response = await endpoint("/screenshots/read", {
    format: "png",
    image: readFileSync("tests/fixtures/board.png").toString("base64"),
    size: 15,
    crop: { left: 0, top: 0, width: 750, height: 750 },
  });
  const result = await response.json();
  assert.equal(response.status, 200, JSON.stringify(result));
  assert.equal(result.board.length, 225);
  assert.equal(result.sourceWidth, 750);
  assert(result.board.some(Boolean));
});

test("Premium Lookahead returns a single-play estimate for head-to-head analysis", async (t) => {
  const { store, endpoint } = await fixture(t);
  const words = store.importDictionary("Premium test", "AT\nCAT\nCATS\nQAT\nQATS\nART\nRAT\n");
  const template: BoardTemplate = { ...PRESETS[0], premiums: PRESETS[0].premiums.map(() => "") };
  const board = emptyBoard(template.size);
  board[template.start] = "A";
  template.premiums[template.start - 1] = "TL";
  template.premiums[template.start + 1] = "TW";
  const response = await endpoint("/analysis", {
    position: { template, board, rack: "CQSTNER", dictionaryId: words.id },
    operation: { kind: "moves", style: "premium-lookahead" },
  });
  const result = await response.json();
  assert.equal(response.status, 200, JSON.stringify(result));
  const top = result.rows[0];
  assert.equal(top.utility.kind, "premium-lookahead");
  assert.equal(top.utility.opponentPoints >= 0, true);
  assert.ok(top.utility.total >= Math.max(...top.utility.future));
  assert.ok(top.utility.total <= top.utility.highest);
  assert.ok(result.rows.some((row: { utility: { total: number }; score: number }) => row.utility.total < row.score));
  assert.equal(top.styleExplanation.style, "premium-lookahead");
  assert.equal(top.styleExplanation.played.evaluation.factors["Highest future play found"], top.utility.highest);
});

test("multilingual defaults apply across boards and a Danish play survives save and replay", async (t) => {
  const { endpoint, store } = await fixture(t);
  const profile = store.createProfile("Language fixture");
  const danish = store.importDictionary("Danish fixture", "ÆA\nÆÜ\nAÜ", "scrabble-da");
  const allForms = store.importDictionary("All forms fixture", "ÅR\nÅREN", "wordfeud-sv");
  const strict = store.importDictionary("Strict fixture", "ÅR", "wordfeud-sv-strict");
  const bokmal = store.importDictionary("Bokmål fixture", "BÅT\nBÅTENE", "wordfeud-nb");
  const nynorsk = store.importDictionary("Nynorsk fixture", "BÅT\nBÅTANE", "wordfeud-nn");
  assert.throws(() => store.importDictionary("Invalid Danish fixture", "ÆA\nABC-BOK", "scrabble-da"), /1 unsupported.*line 2/);
  const defaults = [
    ["da", danish],
    ["sv-WF", allForms],
    ["nb", bokmal],
    ["nn-WF", nynorsk],
  ] as const;
  for (const [language, dictionary] of defaults) {
    const response = await endpoint(
      `/settings/word-list-defaults/${language}`,
      { dictionaryId: dictionary.id },
      { method: "PUT" },
    );
    assert.equal(response.status, 200);
  }
  assert.equal(store.setWordListDefault("nb", nynorsk.id), false);
  assert.equal(store.index().wordListDefaults?.sv, allForms.id);
  assert.equal(store.index().wordListDefaults?.["sv-WF"], undefined);
  const cases = [
    ["da", "scrabble", "scrabble-da", danish, "DA"],
    ["da", "wordfeud", "wordfeud-da", danish, "DA"],
    ["sv", "scrabble", "scrabble-sv", allForms, "SV"],
    ["sv", "wordfeud", "wordfeud-sv", allForms, "SV"],
    ["sv-WF-strict", "wordfeud", "wordfeud-sv-strict", allForms, "SV-STRICT"],
    ["nb", "scrabble", "scrabble-nb", bokmal, "NB"],
    ["nb-WF", "wordfeud", "wordfeud-nb", bokmal, "NB"],
    ["nn", "wordfeud", "wordfeud-nn", nynorsk, "NN"],
  ] as const;
  const games: Game[] = [];
  for (const [language, templateId, rules, dictionary, code] of cases) {
    const response = await endpoint("/games/new", {
      name: language, templateId, language, profileId: profile.id, solo: true,
    });
    assert.equal(response.status, 201);
    const game: Game = await response.json();
    assert.equal(game.template.rules, rules);
    assert.equal(game.template.bingo, templateId === "scrabble" ? 50 : 40);
    assert.equal(game.dictionaryId, dictionary.id);
    const summary = store.index().games.find(({ id }) => id === game.id);
    assert.equal(gameLanguageCode(summary?.language), code);
    games.push(game);
  }
  const selectedStrict = await endpoint("/games/new", {
    name: "Strict with a selected list", templateId: "wordfeud",
    language: "sv-WF-strict", profileId: profile.id, dictionaryId: strict.id,
  });
  assert.equal(selectedStrict.status, 201);
  assert.equal((await selectedStrict.json()).dictionaryId, strict.id);

  const wordfeud = games[1];
  const wordfeudMoves = await endpoint("/analysis", {
    position: {
      template: wordfeud.template, board: wordfeud.board, rack: "Æ?",
      dictionaryId: danish.id,
    },
    operation: { kind: "moves" },
  });
  assert.equal(wordfeudMoves.status, 200);
  const wordfeudRows: { word: string }[] = (await wordfeudMoves.json()).rows;
  assert.ok(wordfeudRows.some(({ word }) => word === "ÆA"));
  assert.ok(wordfeudRows.every(({ word }) => !word.includes("Ü")));
  for (const [dictionary, word, found] of [
    [allForms, "åren", true], [strict, "åren", false],
    [bokmal, "båtene", true], [nynorsk, "båtene", false],
  ] as const) {
    const response = await endpoint("/word-check", { words: [word], dictionary: { id: dictionary.id } });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), [{ word: word.toUpperCase(), found }]);
  }

  const [game] = games;
  const rackResponse = await endpoint(`/games/${game.id}/actions`, {
    revision: game.revision,
    command: { action: "rack", rack: "Æ?" },
  });
  assert.equal(rackResponse.status, 200);
  const entered: Game = await rackResponse.json();
  const response = await endpoint("/analysis", {
    position: { gameId: entered.id, revision: entered.revision },
    operation: { kind: "moves" },
  });
  assert.equal(response.status, 200);
  const { rows } = await response.json();
  const move = rows.find(({ word }: { word: string }) => word === "ÆÜ");
  assert.ok(move);
  const styled = await endpoint("/analysis", {
    position: { gameId: entered.id, revision: entered.revision },
    operation: { kind: "moves", style: "learner" },
  });
  assert.equal(styled.status, 200);
  assert.ok((await styled.json()).rows.some(({ word }: { word: string }) => word === "ÆÜ"));
  const result = await endpoint(`/games/${game.id}/actions`, {
    revision: entered.revision,
    command: { action: "play", tiles: move.tiles, direction: move.direction },
  });
  assert.equal(result.status, 200);
  const played: Game = await result.json();
  assert.ok(played.board.includes("Æ") && played.board.includes("ü"));
  assert.equal(played.scoring?.you.points, 8);
  const exported = JSON.parse(JSON.stringify(createGameExport(played, store.dictionaries())));
  assert.equal(exported.game.template.rules, "scrabble-da");
  assert.equal(exported.wordLists[0].rules, "scrabble-da");
  assert.deepEqual(gameSchema.parse({ ...played, ...exported.game }).board, played.board);
  const review = await endpoint("/analysis", {
    position: { gameId: played.id, revision: played.revision },
    operation: { kind: "review-turn", index: 0 },
  });
  assert.equal(review.status, 200);
  assert.match(JSON.stringify(await review.json()), /ÆÜ/);
});
