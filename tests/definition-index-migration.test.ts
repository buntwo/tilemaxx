import assert from "node:assert/strict";
import { mkdtemp, mkdir, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { compactDefinitionIndex, openDefinitionIndex } from "../server/definition-index";
import { importDefinitions } from "../server/definition-import";
import { definitionIndexPath, lookupDefinitions, lookupEnglishGlosses } from "../server/definitions";

function createLegacyIndex(path: string) {
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE definition_sources (
      id TEXT PRIMARY KEY, word_language TEXT NOT NULL, definition_language TEXT NOT NULL,
      format TEXT NOT NULL, filename TEXT NOT NULL, fingerprint TEXT NOT NULL,
      entry_count INTEGER NOT NULL, alias_count INTEGER NOT NULL, license TEXT
    );
    CREATE TABLE definitions (
      id INTEGER PRIMARY KEY, source_id TEXT NOT NULL REFERENCES definition_sources(id) ON DELETE CASCADE,
      spelling TEXT NOT NULL, spelling_key TEXT NOT NULL, tile_key TEXT, part_of_speech TEXT NOT NULL,
      glosses TEXT NOT NULL, source_url TEXT
    );
    CREATE INDEX definitions_tiles ON definitions(source_id, tile_key);
    CREATE INDEX definitions_spellings ON definitions(source_id, spelling_key);
    CREATE TABLE definition_aliases (
      source_id TEXT NOT NULL REFERENCES definition_sources(id) ON DELETE CASCADE,
      spelling TEXT NOT NULL, spelling_key TEXT NOT NULL, tile_key TEXT,
      part_of_speech TEXT NOT NULL, target_key TEXT NOT NULL, target_part_of_speech TEXT NOT NULL,
      PRIMARY KEY (source_id, spelling, part_of_speech, target_key, target_part_of_speech)
    ) WITHOUT ROWID;
    CREATE INDEX definition_alias_tiles ON definition_aliases(source_id, tile_key);
    CREATE INDEX definition_alias_spellings ON definition_aliases(source_id, spelling_key);

    INSERT INTO definition_sources VALUES
      ('fr-en.wiktextract', 'fr', 'en', 'wiktextract', 'fr-en.jsonl', 'original stamp', 2, 3, 'CC BY-SA 4.0'),
      ('fr.wiktextract', 'fr', 'fr', 'wiktextract', 'fr.jsonl', 'native stamp', 1, 0, 'CC BY-SA 4.0');
    INSERT INTO definitions VALUES
      (11, 'fr-en.wiktextract', 'côte', 'côte', 'cote', 'noun', '["coast"]', 'https://example.test/cote'),
      (12, 'fr-en.wiktextract', 'côté', 'côté', 'cote', 'noun', '["side"]', NULL),
      (13, 'fr.wiktextract', 'côte', 'côte', 'cote', 'noun', '["rivage"]', NULL);
    INSERT INTO definition_aliases VALUES
      ('fr-en.wiktextract', 'côtes', 'côtes', 'cotes', 'noun', 'côte', 'noun'),
      ('fr-en.wiktextract', 'cotte', 'cotte', 'cotte', 'noun', 'côtes', ''),
      ('fr-en.wiktextract', 'côtes', 'côtes', 'cotes', 'noun', 'cotte', '');
    WITH RECURSIVE n(i) AS (VALUES (1) UNION ALL SELECT i + 1 FROM n WHERE i < 1000)
    INSERT INTO definition_aliases
    SELECT 'fr-en.wiktextract', 'unused' || i, 'unused' || i, 'unused' || i,
      'noun', 'unresolved', 'noun' FROM n;
  `);
  db.close();
}

test("an installed legacy index upgrades and shrinks without definition export files", async (t) => {
  const data = await mkdtemp(join(tmpdir(), "tilemaxx-definition-upgrade-"));
  t.after(() => rm(data, { recursive: true, force: true }));
  const database = definitionIndexPath(data);
  assert.throws(() => compactDefinitionIndex(database), /No installed definition index/);
  await mkdir(join(data, "definitions"));
  createLegacyIndex(database);

  const words = ["COTE", "COTTE", "COTES", "MISSING"];
  const before = lookupEnglishGlosses(database, "fr", words);
  assert.equal(before.entries[1][0].headword, "côte");
  assert.ok((await readdir(join(data, "definitions"))).every((name) => name.startsWith("definitions.sqlite")));
  const originalSize = (await stat(database)).size;
  openDefinitionIndex(database).close();
  assert.deepEqual(lookupEnglishGlosses(database, "fr", words), before);
  assert.equal(compactDefinitionIndex(database), true);
  const db = openDefinitionIndex(database);
  try {
    assert.equal(db.prepare("PRAGMA user_version").get()?.user_version, 2);
    assert.equal(db.prepare("PRAGMA freelist_count").get()?.freelist_count, 0);
    assert.equal(db.prepare("SELECT fingerprint FROM definition_sources WHERE name = ?").get("fr-en.wiktextract")?.fingerprint, "original stamp");
    assert.equal(db.prepare("SELECT name FROM sqlite_schema WHERE name = 'definition_aliases'").get(), undefined);
    assert.equal(lookupDefinitions(db, "COTE", "fr", "fr")[0].glosses[0], "rivage");
  } finally {
    db.close();
  }
  assert.deepEqual(lookupEnglishGlosses(database, "fr", words), before);
  assert.ok((await stat(database)).size < originalSize / 2);
  assert.equal(compactDefinitionIndex(database), false);
  assert.deepEqual(lookupEnglishGlosses(database, "fr", words), before);
});

test("a failed conversion leaves the legacy index readable", async (t) => {
  const data = await mkdtemp(join(tmpdir(), "tilemaxx-definition-upgrade-failure-"));
  t.after(() => rm(data, { recursive: true, force: true }));
  const database = definitionIndexPath(data);
  await mkdir(join(data, "definitions"));
  createLegacyIndex(database);

  // A conflicting table makes schema creation fail after the legacy source
  // table is renamed. The rename and all other changes must roll back.
  const legacy = new DatabaseSync(database);
  legacy.exec("CREATE TABLE definition_entries (unrelated INTEGER)");
  legacy.close();
  const before = lookupEnglishGlosses(database, "fr", ["COTTE"]);
  assert.equal(before.entries[0][0].headword, "côte");
  assert.throws(() => compactDefinitionIndex(database), /already exists/);
  assert.deepEqual(lookupEnglishGlosses(database, "fr", ["COTTE"]), before);
});

test("an import can refresh a legacy source before manual compaction", async (t) => {
  const data = await mkdtemp(join(tmpdir(), "tilemaxx-definition-legacy-import-"));
  t.after(() => rm(data, { recursive: true, force: true }));
  const directory = join(data, "definitions");
  await mkdir(directory);
  const database = definitionIndexPath(data);
  createLegacyIndex(database);
  await writeFile(join(directory, "fr-en.jsonl"), JSON.stringify({
    word: "île",
    lang_code: "fr",
    pos: "noun",
    senses: [{ glosses: ["island"] }],
    forms: [{ form: "îles", tags: ["plural"] }],
  }));
  assert.equal((await importDefinitions(data)).sources[0].status, "imported");
  const legacy = new DatabaseSync(database, { readOnly: true });
  try {
    assert.equal(legacy.prepare("PRAGMA user_version").get()?.user_version, 0);
  } finally {
    legacy.close();
  }
  const words = ["COTES", "ILES"];
  const before = lookupEnglishGlosses(database, "fr", words);
  assert.deepEqual(before.entries[0], []);
  assert.equal(before.entries[1][0].headword, "île");

  assert.equal(compactDefinitionIndex(database), true);
  assert.deepEqual(lookupEnglishGlosses(database, "fr", words), before);
  assert.equal((await importDefinitions(data)).sources[0].status, "unchanged");
});
