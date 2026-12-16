import { ApiError } from "./api-error";
import { languageRuleIds, languageRules, type LanguageRules } from "../shared/language-rules";
import { DatabaseSync } from "node:sqlite";
import {
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
  existsSync,
  renameSync,
  rmSync,
} from "node:fs";
import { join, basename } from "node:path";
import { randomUUID } from "node:crypto";
import { version } from "../version.json";
import { compactArchivedHistory, saveArchiveReplay } from "../shared/archive-history";
import type { DefinitionLanguage } from "../shared/definitions";
import {
  definitionIndexPath,
  lookupEnglishGlosses,
} from "./definitions";
import { createDefinitionScoreLookup } from "./definition-scores";
import {
  type AppState,
  type Dictionary,
  type Game,
  type OpponentRack,
  type Profile,
  type BoardTemplate,
  archiveGame,
  defaultEnglishVariant,
  emptyBoard,
  gameWordLanguage,
  localDate,
  newGameFromSettings,
} from "../shared/model";
import {
  summarizeGame,
  type GameIndex,
  type GameSummary,
} from "../shared/game-index";
import {
  backfillGameResult,
  correctSuperLexulousCenter,
} from "../shared/game-scoring";
import { PRESETS, wordListLanguage, wordListLanguageAliases, wordListLanguages, type GameLanguage } from "../shared/presets";
import { tagCustomPremiums } from "../shared/screenshot";
import { parseWordList } from "../shared/lexicon";
import {
  builtInWordListDefaults,
  consolidateWordListDefaults,
  dictionaryMatchesLanguage,
  dictionaryWordListLanguage,
  defaultDictionary,
  grammalecteDownloadName,
  isGrammalecte,
  wordListImportRules,
  type ImportedWordListLanguage,
  type WordListDefaults,
} from "../shared/dictionaries";
import { type z } from "zod";
import { type screenshotExampleSchema } from "./validation";
import { mapMoveServerVersions, moveServerVersions } from "../shared/move-server-versions";

const removingSuffix = ".tilemaxx-removing";

function prepareNewArchive(game: Game): Game {
  if (!game.archived) return game;
  const snapshot = game.archivedBoard && game.archivedState;
  const frozen = saveArchiveReplay(correctSuperLexulousCenter(snapshot ? game : archiveGame(game)));
  // An offline client may have edited the archived board before the first sync.
  return !snapshot || snapshot.past.length || snapshot.future.length
    ? compactArchivedHistory(frozen)
    : frozen;
}

function cleanRemovedDictionary(path: string) {
  try {
    rmSync(path, { force: true });
  } catch (error) {
    console.warn("Could not clean up a removed word list.", error);
  }
}

export function createStore(directory: string, root: string) {
  const lookupScores = createDefinitionScoreLookup(root, directory);
  const dictionaryDirectory = join(directory, "dictionaries");
  mkdirSync(dictionaryDirectory, { recursive: true });
  const db = new DatabaseSync(join(directory, "tilewise.sqlite"));
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS profiles (id TEXT PRIMARY KEY,name TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS games (id TEXT PRIMARY KEY,revision INTEGER NOT NULL,data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS deleted_games (id TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS game_creation_requests (
      profile_id TEXT NOT NULL, token TEXT NOT NULL, game_id TEXT NOT NULL,
      PRIMARY KEY (profile_id, token)
    );
    CREATE TRIGGER IF NOT EXISTS remember_deleted_game AFTER DELETE ON games
      BEGIN INSERT OR IGNORE INTO deleted_games VALUES (OLD.id); END;
    CREATE TABLE IF NOT EXISTS game_summaries (id TEXT PRIMARY KEY,revision INTEGER NOT NULL,data TEXT NOT NULL);
    CREATE TRIGGER IF NOT EXISTS delete_game_summary AFTER DELETE ON games
      BEGIN DELETE FROM game_summaries WHERE id=OLD.id; END;
    CREATE TABLE IF NOT EXISTS profile_game_order (profile_id TEXT PRIMARY KEY,game_ids TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS templates (id TEXT PRIMARY KEY,data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS dictionaries (id TEXT PRIMARY KEY,data TEXT NOT NULL,file TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS word_list_defaults (language TEXT PRIMARY KEY,dictionary_id TEXT);`);
  function registerDictionary(
    id: string,
    name: string,
    file: string,
    description: string,
    { builtin = false, language, rules, count }: Partial<Pick<Dictionary, "builtin" | "language" | "rules" | "count">> = {},
  ) {
    if (db.prepare("SELECT id FROM dictionaries WHERE id=?").get(id)) {
      db.prepare("UPDATE dictionaries SET file=? WHERE id=?").run(file, id);
      return;
    }
    const metadata: Dictionary = {
      id,
      name: name === grammalecteDownloadName ? "Grammalecte 7.7" : name,
      count: count ?? parseWordList(readFileSync(file, "utf8"), rules).words.length,
      description: isGrammalecte(name)
        ? "Open French word list for casual play."
        : description,
      builtin,
      ...(language && { language }),
      ...(rules && { rules }),
    };
    db.prepare("INSERT INTO dictionaries VALUES (?,?,?)").run(
      id,
      JSON.stringify(metadata),
      file,
    );
  }
  for (const [id, name, description] of [
    [
      "enable",
      "ENABLE",
      "Classic open word-game list. Not the current official WWF dictionary.",
    ],
    [
      "wordnik",
      "Wordnik",
      "Open English word-game list (2021). Not a tournament lexicon.",
    ],
  ]) {
    const path = join(root, "public", "dictionaries", `${id}.txt`);
    if (existsSync(path)) registerDictionary(id, name, path, description, { builtin: true });
  }
  const dictionaryFiles = db.prepare("SELECT id,file FROM dictionaries");
  // A rename stages removal until SQLite commits. On restart, a row that
  // still exists means the interrupted removal must be rolled back.
  const registeredFiles = new Set(
    dictionaryFiles.all().map((row) => basename(row.file as string)),
  );
  for (const file of readdirSync(dictionaryDirectory)) {
    if (!file.endsWith(`.txt${removingSuffix}`)) continue;
    const original = file.slice(0, -removingSuffix.length);
    const path = join(dictionaryDirectory, original);
    const staged = join(dictionaryDirectory, file);
    if (registeredFiles.has(original) && !existsSync(path))
      renameSync(staged, path);
    else cleanRemovedDictionary(staged);
  }
  for (const file of readdirSync(dictionaryDirectory).filter((f) =>
    f.endsWith(".txt"),
  )) {
    const path = join(dictionaryDirectory, file);
    const existing = dictionaryFiles
      .all()
      .find((row) => basename(row.file as string) === file);
    if (existing) {
      db.prepare("UPDATE dictionaries SET file=? WHERE id=?").run(
        path,
        existing.id as string,
      );
      continue;
    }
    const id = basename(file, ".txt")
      .toLowerCase()
      .replace(/[^a-z0-9-]/g, "-");
    const name = basename(file, ".txt");
    const rules = languageRuleIds.find((rule) => name.startsWith(rule + "--"));
    registerDictionary(id, name, path, "Imported word list", { rules });
  }
  const games = () =>
    db
      .prepare("SELECT data FROM games")
      .all()
      .map((row) => JSON.parse(row.data as string) as Game);
  const writeSummary = db.prepare(`
    INSERT INTO game_summaries VALUES (?,?,?)
    ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,data=excluded.data
  `);
  function saveSummary(game: Game) {
    writeSummary.run(
      game.id,
      game.revision,
      JSON.stringify(summarizeGame(game)),
    );
  }
  const staleSummary = `summaries.id IS NULL OR json_type(summaries.data, '$.fullMoveHistory') IS NULL
      OR json_type(summaries.data, '$.score') IS NULL
      OR json_type(summaries.data, '$.dictionaryId') IS NULL
      OR json_type(summaries.data, '$.language') IS NULL
      OR json_type(summaries.data, '$.endedAt') IS NULL
      OR (json_extract(summaries.data, '$.archived') = 0
          AND (json_type(summaries.data, '$.startedAt') IS NULL
            OR json_type(summaries.data, '$.turnStatus') IS NULL
            OR json_type(summaries.data, '$.moveNumber') IS NULL
            OR json_type(summaries.data, '$.completedMoves') IS NULL
            OR json_type(summaries.data, '$.unplayed') IS NULL
            OR json_type(summaries.data, '$.lastMoveAt') IS NULL))
      OR (json_extract(summaries.data, '$.archived') = 1
          AND (json_type(summaries.data, '$.archiveStats') IS NULL
            OR json_type(summaries.data, '$.archiveMoves') IS NULL
            OR json_type(summaries.data, '$.archiveRackHistoryComplete') IS NULL
            OR json_type(summaries.data, '$.lastMoveAt') IS NOT NULL
            OR json_type(summaries.data, '$.archiveSortTime') IS NULL))`;
  const staleSummaryJoin = `
    FROM games LEFT JOIN game_summaries AS summaries
      ON summaries.id=games.id AND summaries.revision=games.revision
    WHERE ${staleSummary}
  `;
  const hasStaleSummary = db.prepare(`SELECT 1 ${staleSummaryJoin} LIMIT 1`);
  const missingSummaries = db.prepare(`SELECT games.data ${staleSummaryJoin}`);
  const summaries = db.prepare(`
    SELECT summaries.data FROM games
    JOIN game_summaries AS summaries
      ON summaries.id=games.id AND summaries.revision=games.revision
    ORDER BY games.rowid
  `);
  const debugSummaries = db.prepare(`
    SELECT CASE WHEN ${staleSummary} THEN games.data END AS game,
      summaries.data AS summary
    FROM games LEFT JOIN game_summaries AS summaries
      ON summaries.id=games.id AND summaries.revision=games.revision
    ORDER BY games.rowid
  `);
  function transaction<T>(run: () => T): T {
    db.exec("BEGIN IMMEDIATE");
    try {
      const result = run();
      db.exec("COMMIT");
      return result;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
  function gameIndex() {
    // Older databases and saves made by an older server have no current summary.
    if (hasStaleSummary.get()) {
      transaction(() => {
        for (const row of missingSummaries.all())
          saveSummary(JSON.parse(row.data as string) as Game);
      });
    }
    return summaries
      .all()
      .map((row) => JSON.parse(row.data as string) as GameSummary);
  }
  const dictionaries = () =>
    db
      .prepare("SELECT data FROM dictionaries")
      .all()
      .map((row) => JSON.parse(row.data as string) as Dictionary);
  const readWordListDefaults = (): WordListDefaults => Object.fromEntries(
    db.prepare("SELECT language,dictionary_id FROM word_list_defaults").all()
      .map(({ language, dictionary_id }) => [language as string, dictionary_id]),
  );
  const writeWordListDefault = db.prepare(`INSERT INTO word_list_defaults VALUES (?, ?)
    ON CONFLICT(language) DO UPDATE SET dictionary_id=excluded.dictionary_id`);
  transaction(() => {
    const previous = readWordListDefaults();
    const aliases = Object.keys(wordListLanguageAliases) as (keyof typeof wordListLanguageAliases)[];
    const obsolete = aliases.filter((alias) => Object.hasOwn(previous, alias));
    if (!obsolete.length) return;
    const shared = consolidateWordListDefaults(previous);
    const remove = db.prepare("DELETE FROM word_list_defaults WHERE language=?");
    for (const language of new Set(obsolete.map(wordListLanguage)))
      writeWordListDefault.run(language, shared[language] ?? null);
    for (const alias of obsolete) remove.run(alias);
  });
  const wordListDefaults = (): WordListDefaults => ({
    ...builtInWordListDefaults,
    ...consolidateWordListDefaults(readWordListDefaults()),
  });
  const getGame = (id: string) => {
    const row = db.prepare("SELECT data FROM games WHERE id=?").get(id);
    return row ? (JSON.parse(row.data as string) as Game) : undefined;
  };
  const profiles = (): Profile[] =>
    db
      .prepare(
        `SELECT id,name,game_ids FROM profiles
      LEFT JOIN profile_game_order ON profile_id=id`,
      )
      .all()
      .map((row) => ({
        id: row.id as string,
        name: row.name as string,
        ...(typeof row.game_ids === "string" && {
          gameOrder: JSON.parse(row.game_ids) as string[],
        }),
      }));
  function dictionaryFile(id: string): string | undefined {
    const row = db.prepare("SELECT file FROM dictionaries WHERE id=?").get(id);
    return row?.file as string | undefined;
  }
  const workspace = () => ({
    profiles: profiles(),
    templates: [
      ...PRESETS,
      ...db
        .prepare("SELECT data FROM templates")
        .all()
        .map((row) => JSON.parse(row.data as string) as BoardTemplate),
    ],
    dictionaries: dictionaries(),
    wordListDefaults: wordListDefaults(),
  });
  function insertGame(
    input: Omit<Game, "id" | "revision" | "updatedAt">,
    id: string = randomUUID(),
  ): Game {
    const now = new Date();
    const timestamp = now.toISOString();
    const normalized = correctSuperLexulousCenter(
      prepareNewArchive({
        ...input,
        ...(gameWordLanguage(input.template.rules) === "en" && {
          englishVariant: input.englishVariant ?? defaultEnglishVariant,
        }),
        startedOn: input.startedOn ?? localDate(now),
        startedAt: input.startedAt ?? timestamp,
        trackScores: input.trackScores ?? true,
        id,
        revision: 0,
        updatedAt: timestamp,
      }),
    );
    const game = tagCustomPremiums(normalized);
    db.prepare("INSERT INTO games VALUES (?,?,?)").run(
      game.id,
      game.revision,
      JSON.stringify(game),
    );
    saveSummary(game);
    return game;
  }
  function createGame(input: Parameters<typeof insertGame>[0], id?: string) {
    return transaction(() => insertGame(input, id));
  }
  function createGameOnce(input: Parameters<typeof insertGame>[0], token: string) {
    return transaction(() => {
      const previous = db.prepare(
        "SELECT game_id FROM game_creation_requests WHERE profile_id=? AND token=?",
      ).get(input.profileId, token);
      if (previous) return getGame(previous.game_id as string);
      const game = insertGame(input);
      db.prepare("INSERT INTO game_creation_requests VALUES (?,?,?)")
        .run(input.profileId, token, game.id);
      return game;
    });
  }
  function writeGame(
    game: Game,
    { updatedAt = new Date().toISOString(), stampMoves = false }:
      { updatedAt?: string; stampMoves?: boolean } = {},
  ): Game | undefined {
    const previous = getGame(game.id);
    if (!previous || previous.revision !== game.revision) return undefined;
    const versions = stampMoves ? moveServerVersions(previous) : undefined;
    const recorded = versions
      ? mapMoveServerVersions(game, ({ at }) => versions.has(at) ? versions.get(at) : version)
      : game;
    const normalized = correctSuperLexulousCenter(recorded.archived && !previous.archived ? prepareNewArchive(recorded) : recorded);
    return writeRevision(normalized, updatedAt);
  }
  function writeRevision(game: Game, updatedAt: string) {
    const saved = { ...game, revision: game.revision + 1, updatedAt };
    const result = db
      .prepare("UPDATE games SET revision=?,data=? WHERE id=? AND revision=?")
      .run(saved.revision, JSON.stringify(saved), game.id, game.revision);
    if (!result.changes) return undefined;
    saveSummary(saved);
    return saved;
  }
  if (db.prepare("PRAGMA user_version").get()?.user_version === 0) {
    if (!profiles().length) {
      const id = randomUUID();
      db.prepare("INSERT INTO profiles VALUES (?,?)").run(id, "My profile");
      createGame({
        profileId: id,
        name: "First game",
        template: PRESETS[0],
        dictionaryId: defaultDictionary(dictionaries(), "en")?.id ?? "wordnik",
        board: emptyBoard(15),
        rack: "",
        past: [],
        future: [],
        archived: false,
      });
    }
    db.exec("PRAGMA user_version=1");
  }
  if (db.prepare("PRAGMA user_version").get()?.user_version === 1) {
    transaction(() => {
      if (db.prepare("PRAGMA user_version").get()?.user_version !== 1) return;
      for (const game of games()) {
        const updated = backfillGameResult(game);
        if (updated !== game) writeGame(updated, { updatedAt: game.updatedAt });
      }
      db.exec("PRAGMA user_version=2");
    });
  }
  if (db.prepare("PRAGMA user_version").get()?.user_version === 2) {
    transaction(() => {
      if (db.prepare("PRAGMA user_version").get()?.user_version !== 2) return;
      const superLexulousSaves = db.prepare(
        "SELECT data FROM games WHERE json_extract(data, '$.template.id') = 'super-lexulous'",
      );
      for (const row of superLexulousSaves.all()) {
        const game = JSON.parse(row.data as string) as Game;
        const updated = correctSuperLexulousCenter(game);
        if (updated !== game) writeGame(updated, { updatedAt: game.updatedAt });
      }
      db.exec("PRAGMA user_version=3");
    });
  }
  if (db.prepare("PRAGMA user_version").get()?.user_version === 3) {
    transaction(() => {
      if (db.prepare("PRAGMA user_version").get()?.user_version !== 3) return;
      // Earlier active summaries omitted the score even for tracked games.
      db.exec(`DELETE FROM game_summaries WHERE json_extract(data, '$.archived') = 0;
        PRAGMA user_version=4;`);
    });
  }
  if (db.prepare("PRAGMA user_version").get()?.user_version === 4) {
    transaction(() => {
      if (db.prepare("PRAGMA user_version").get()?.user_version !== 4) return;
      // Earlier summaries marked empty tracked games as having incomplete history.
      db.exec(`DELETE FROM game_summaries WHERE json_extract(data, '$.fullMoveHistory') = 0;
        PRAGMA user_version=5;`);
    });
  }
  if (db.prepare("PRAGMA user_version").get()?.user_version === 5) {
    transaction(() => {
      if (db.prepare("PRAGMA user_version").get()?.user_version !== 5) return;
      // Earlier summaries counted pending opponent tiles as missing history.
      db.exec(`DELETE FROM game_summaries
        WHERE json_extract(data, '$.archived') = 0
          AND json_extract(data, '$.fullMoveHistory') = 0;
        PRAGMA user_version=6;`);
    });
  }
  if (db.prepare("PRAGMA user_version").get()?.user_version === 6) {
    try {
      transaction(() => {
        if (db.prepare("PRAGMA user_version").get()?.user_version !== 6) return;
        const archivedGames = db.prepare(
          "SELECT id FROM games WHERE json_extract(data, '$.archived') = 1",
        ).all();
        for (const { id } of archivedGames) {
          const game = getGame(id as string)!;
          const hasUndo = game.past.length || game.archivedState?.past.length;
          const compacted = compactArchivedHistory(hasUndo ? saveArchiveReplay(game) : game);
          if (compacted !== game && !writeGame(compacted, { updatedAt: game.updatedAt })) {
            throw new Error("Could not update archived game history.");
          }
        }
        db.exec("PRAGMA user_version=7");
      });
    } catch (error) {
      db.close();
      throw error;
    }
  }
  if (db.prepare("PRAGMA user_version").get()?.user_version === 7) {
    transaction(() => {
      if (db.prepare("PRAGMA user_version").get()?.user_version !== 7) return;
      // Archived summaries previously counted passes and exchanges as plays.
      db.exec(`DELETE FROM game_summaries WHERE json_extract(data, '$.archived') = 1;
        PRAGMA user_version=8;`);
    });
  }
  if (db.prepare("PRAGMA user_version").get()?.user_version === 8) {
    try {
      transaction(() => {
        if (db.prepare("PRAGMA user_version").get()?.user_version !== 8) return;
        for (const { id } of db.prepare("SELECT id FROM games").all()) {
          const game = getGame(id as string)!;
          const tagged = tagCustomPremiums(game);
          if (tagged !== game && !writeGame(tagged, { updatedAt: game.updatedAt })) {
            throw new Error("Could not backfill the custom-premiums tag.");
          }
        }
        db.exec("PRAGMA user_version=9");
      });
    } catch (error) {
      db.close();
      throw error;
    }
  }
  return {
    db,
    async definitions(language: DefinitionLanguage, words: string[]) {
      const glosses = lookupEnglishGlosses(definitionIndexPath(directory), language, words);
      return { ...glosses, ...(await lookupScores(language, words)) };
    },
    saveScreenshotExample({
      croppedPng,
      ...example
    }: z.infer<typeof screenshotExampleSchema>) {
      const id = randomUUID();
      const folder = join(directory, "screenshot-examples", id);
      mkdirSync(folder, { recursive: true });
      writeFileSync(
        join(folder, "board.png"),
        Buffer.from(croppedPng, "base64"),
      );
      writeFileSync(
        join(folder, "labels.json"),
        JSON.stringify({ ...example, id, version: 1 }, null, 2),
      );
      return { id };
    },
    getGame,
    createGame,
    createGameOnce,
    dictionaries,
    setWordListDefault(language: GameLanguage, dictionaryId: string | null) {
      return transaction(() => {
        if (dictionaryId !== null && !dictionaries().some((list) =>
          list.id === dictionaryId && dictionaryMatchesLanguage(list, language))) return false;
        writeWordListDefault.run(wordListLanguage(language), dictionaryId);
        return true;
      });
    },
    hasProfile(id: string) {
      return !!db.prepare("SELECT 1 FROM profiles WHERE id=?").get(id);
    },
    state(): AppState {
      return { ...workspace(), games: games() };
    },
    index(): GameIndex {
      return { ...workspace(), games: gameIndex() };
    },
    debugIndex(): GameIndex {
      // Debug reads must not repair or write the summary cache, even on old saves.
      return {
        ...workspace(),
        games: debugSummaries
          .all()
          .map((row) =>
            row.game
              ? summarizeGame(JSON.parse(row.game as string) as Game)
              : (JSON.parse(row.summary as string) as GameSummary),
          ),
      };
    },
    createProfile(name: string) {
      const profile = { id: randomUUID(), name };
      db.prepare("INSERT INTO profiles VALUES (?,?)").run(
        profile.id,
        profile.name,
      );
      return profile;
    },
    renameProfile(id: string, name: string) {
      const result = db
        .prepare("UPDATE profiles SET name=? WHERE id=?")
        .run(name, id);
      return result.changes
        ? profiles().find((profile) => profile.id === id)
        : undefined;
    },
    reorderGames(profileId: string, gameIds: string[]) {
      const profile = profiles().find((item) => item.id === profileId);
      if (!profile) return "missing";
      const active = new Set(
        gameIndex()
          .filter((g) => g.profileId === profileId && !g.archived)
          .map((g) => g.id),
      );
      if (
        gameIds.length !== active.size ||
        !gameIds.every((id) => active.delete(id))
      )
        return "changed";
      db.prepare(
        `INSERT INTO profile_game_order VALUES (?,?)
        ON CONFLICT(profile_id) DO UPDATE SET game_ids=excluded.game_ids`,
      ).run(profileId, JSON.stringify(gameIds));
      return "saved";
    },
    deleteProfile(id: string, name: string) {
      const profile = db
        .prepare("SELECT name FROM profiles WHERE id=?")
        .get(id);
      if (!profile) return { status: "missing" } as const;
      if (profile.name !== name) return { status: "mismatch" } as const;
      return transaction(() => {
        const deleted = db
          .prepare(
            "DELETE FROM games WHERE json_extract(data, '$.profileId')=? RETURNING id",
          )
          .all(id);
        db.prepare("DELETE FROM profiles WHERE id=?").run(id);
        db.prepare("DELETE FROM profile_game_order WHERE profile_id=?").run(id);
        return {
          status: "deleted",
          gameIds: deleted.map((game) => game.id as string),
        } as const;
      });
    },
    wasGameDeleted(id: string) {
      return !!db.prepare("SELECT id FROM deleted_games WHERE id=?").get(id);
    },
    deleteGame(id: string) {
      transaction(() => {
        // Also cover a DELETE that arrives before an in-flight creation.
        db.prepare("INSERT OR IGNORE INTO deleted_games VALUES (?)").run(id);
        db.prepare("DELETE FROM games WHERE id=?").run(id);
      });
    },
    saveGame(game: Game): Game | undefined {
      return transaction(() => writeGame(game, { stampMoves: true }));
    },
    saveOpponentRack(id: string, revision: number, turnKey: string, rack: OpponentRack): Game | undefined {
      return transaction(() => {
        const current = getGame(id);
        if (!current || current.revision !== revision) return undefined;
        const previous = current.opponentRacks?.[turnKey];
        if (previous?.tiles === rack.tiles && previous.complete === rack.complete) return current;
        // Rack annotations never run position normalization on the saved archive.
        return writeRevision({
          ...current,
          opponentRacks: { ...current.opponentRacks, [turnKey]: rack },
        }, new Date().toISOString());
      });
    },
    archiveAndStartNewGame(id: string, revision: number, startedOn: string) {
      return transaction(() => {
        const game = getGame(id);
        if (!game) return { status: "missing" } as const;
        if (game.archived || game.revision !== revision)
          return { status: "conflict", game } as const;
        const archived = writeGame(archiveGame(game));
        if (!archived) return { status: "conflict", game } as const;
        const created = insertGame(newGameFromSettings(game, startedOn));
        return { status: "created", archived, created } as const;
      });
    },
    saveTemplate(template: BoardTemplate) {
      const saved = { ...template, id: randomUUID(), builtin: false };
      db.prepare("INSERT INTO templates VALUES (?,?)").run(
        saved.id,
        JSON.stringify(saved),
      );
      return saved;
    },
    updateTemplate(template: BoardTemplate) {
      if (PRESETS.some((preset) => preset.id === template.id)) return undefined;
      const saved = { ...template, builtin: false };
      const result = db
        .prepare("UPDATE templates SET data=? WHERE id=?")
        .run(JSON.stringify(saved), saved.id);
      return result.changes ? saved : undefined;
    },
    deleteTemplate(id: string) {
      if (PRESETS.some((preset) => preset.id === id)) return false;
      db.prepare("DELETE FROM templates WHERE id=?").run(id);
      return true;
    },
    dictionaryFile,
    dictionaryText(id: string) {
      const file = dictionaryFile(id);
      return file === undefined ? undefined : readFileSync(file, "utf8");
    },
    importDictionary(name: string, text: string, rules?: LanguageRules, language?: ImportedWordListLanguage) {
      if (language && rules && language !== wordListLanguage(languageRules[rules].language))
        throw new ApiError(422, "The word list language does not match its spelling rules.");
      const importRules = rules ?? (language ? wordListImportRules[language] : undefined);
      const { words, rejected, outOfRange, duplicates, examples } = parseWordList(text, importRules);
      if (rejected && (importRules || !words.length))
        throw new ApiError(422, `${rejected.toLocaleString()} unsupported word list ${rejected === 1 ? "entry" : "entries"}. No words were imported. Check line${examples.length === 1 ? "" : "s"} ${examples.join(", ")} and use one playable word per line.`);
      if (words.length < 1)
        throw new ApiError(422,
          outOfRange
            ? `No words were imported. ${outOfRange.toLocaleString()} ${outOfRange === 1 ? "entry was" : "entries were"} outside the 2–25 letter range.`
            : "No words found. Use one playable word per line.",
        );
      const id = randomUUID(),
        file = join(dictionaryDirectory, `${id}.txt`);
      writeFileSync(file, words.join("\n") + "\n");
      try {
        registerDictionary(id, name, file, "Imported word list", {
          language, rules: importRules, count: words.length,
        });
      } catch (error) {
        cleanRemovedDictionary(file);
        throw error;
      }
      return {
        ...dictionaries().find((d) => d.id === id)!,
        ...(rejected > 0 && { rejected }),
        ...(outOfRange > 0 && { outOfRange }),
        ...(duplicates > 0 && { duplicates }),
      };
    },
    setDictionaryLanguage(id: string, language: ImportedWordListLanguage) {
      return transaction(() => {
        const row = db.prepare("SELECT data FROM dictionaries WHERE id=?").get(id);
        if (!row) throw new ApiError(404, "Word list not found.");
        const previous = JSON.parse(row.data as string) as Dictionary;
        if (previous.builtin)
          throw new ApiError(403, "Built-in word lists are part of Tilemaxx.");
        const dictionary: Dictionary = {
          ...previous,
          language,
          rules: dictionaryWordListLanguage(previous) === language
            ? previous.rules
            : wordListImportRules[language],
        };
        db.prepare("UPDATE dictionaries SET data=? WHERE id=?").run(JSON.stringify(dictionary), id);
        const defaults = readWordListDefaults();
        const clearedDefaults = wordListLanguages.filter(
          (key) => defaults[key] === id && !dictionaryMatchesLanguage(dictionary, key),
        );
        for (const key of clearedDefaults) writeWordListDefault.run(key, null);
        return { dictionary, clearedDefaults };
      });
    },
    deleteDictionary(id: string) {
      let staged: { from: string; to: string } | undefined;
      let result;
      try {
        result = transaction(() => {
          const row = db
            .prepare("SELECT data,file FROM dictionaries WHERE id=?")
            .get(id);
          if (!row) return { status: "missing" } as const;
          if ((JSON.parse(row.data as string) as Dictionary).builtin)
            return { status: "builtin" } as const;

          const usage = db
            .prepare(
              `SELECT count(*) AS count, min(json_extract(data, '$.name')) AS name
               FROM games WHERE json_extract(data, '$.dictionaryId')=?`,
            )
            .get(id)!;
          const count = usage.count as number;
          if (count)
            return {
              status: "in-use",
              count,
              name: usage.name as string,
            } as const;

          const path = join(dictionaryDirectory, basename(row.file as string));
          if (existsSync(path)) {
            const next = path + removingSuffix;
            renameSync(path, next);
            staged = { from: path, to: next };
          }
          db.prepare("DELETE FROM dictionaries WHERE id=?").run(id);
          db.prepare("UPDATE word_list_defaults SET dictionary_id=NULL WHERE dictionary_id=?").run(id);
          return { status: "deleted" } as const;
        });
      } catch (error) {
        if (staged) renameSync(staged.to, staged.from);
        throw error;
      }
      if (staged) cleanRemovedDictionary(staged.to);
      return result;
    },
  };
}
