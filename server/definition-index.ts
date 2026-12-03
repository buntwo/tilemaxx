import { existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

// Version 1 has the compact schema. Version 2 has reclaimed the old pages.
const compactVersion = 1;
const currentVersion = 2;

const compactSchema = `
  CREATE TABLE definition_sources (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    word_language TEXT NOT NULL,
    definition_language TEXT NOT NULL,
    format TEXT NOT NULL,
    filename TEXT NOT NULL,
    fingerprint TEXT NOT NULL,
    entry_count INTEGER NOT NULL,
    alias_count INTEGER NOT NULL,
    license TEXT
  );
  CREATE TABLE definition_entries (
    id INTEGER PRIMARY KEY,
    source_id INTEGER NOT NULL REFERENCES definition_sources(id) ON DELETE CASCADE,
    spelling TEXT NOT NULL,
    part_of_speech TEXT NOT NULL,
    glosses TEXT NOT NULL,
    source_url TEXT
  );
  CREATE INDEX definition_entries_sources ON definition_entries(source_id);
  CREATE TABLE definition_words (
    source_id INTEGER NOT NULL REFERENCES definition_sources(id) ON DELETE CASCADE,
    tile_key TEXT NOT NULL,
    spelling_override TEXT NOT NULL,
    definition_id INTEGER NOT NULL,
    PRIMARY KEY (source_id, tile_key, spelling_override, definition_id)
  ) WITHOUT ROWID;
`;

export const importTablesSql = `
  CREATE TEMP TABLE IF NOT EXISTS definition_import_entries (
    id INTEGER PRIMARY KEY,
    source_id TEXT NOT NULL,
    spelling TEXT NOT NULL,
    spelling_key TEXT NOT NULL,
    tile_key TEXT,
    part_of_speech TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS temp.definition_import_spellings ON definition_import_entries(source_id, spelling_key);
  CREATE TEMP TABLE IF NOT EXISTS definition_import_aliases (
    source_id TEXT NOT NULL,
    spelling TEXT NOT NULL,
    spelling_key TEXT NOT NULL,
    tile_key TEXT,
    part_of_speech TEXT NOT NULL,
    target_key TEXT NOT NULL,
    target_part_of_speech TEXT NOT NULL,
    PRIMARY KEY (source_id, spelling, part_of_speech, target_key, target_part_of_speech)
  ) WITHOUT ROWID;
  CREATE INDEX IF NOT EXISTS temp.definition_import_alias_spellings ON definition_import_aliases(source_id, spelling_key);
`;

// Reproduce the legacy lookup's source boundaries, part-of-speech matching,
// spelling and alternate-form chains once per import, including cyclic links.
export function resolveDefinitionWords(
  db: DatabaseSync,
  sourceName: string,
  sourceId: number | bigint,
  input: "legacy" | "import",
) {
  const entries = input === "legacy" ? "main.definitions" : "temp.definition_import_entries";
  const aliases = input === "legacy" ? "main.definition_aliases" : "temp.definition_import_aliases";
  db.prepare(`
    WITH RECURSIVE matches(tile_key, spelling, spelling_key, part_of_speech) AS (
      SELECT tile_key, spelling, spelling_key, part_of_speech
      FROM ${entries} WHERE source_id = :name AND tile_key IS NOT NULL
      UNION
      SELECT tile_key, spelling, target_key, target_part_of_speech
      FROM ${aliases} WHERE source_id = :name AND tile_key IS NOT NULL
      UNION
      SELECT m.tile_key, m.spelling, a.target_key, a.target_part_of_speech
      FROM matches m CROSS JOIN ${aliases} a
        ON a.source_id = :name AND a.spelling_key = m.spelling_key
        AND (m.part_of_speech = '' OR a.part_of_speech = '' OR m.part_of_speech = a.part_of_speech)
    )
    INSERT INTO definition_words (source_id, tile_key, spelling_override, definition_id)
    SELECT DISTINCT :id, m.tile_key,
      CASE WHEN m.spelling = m.tile_key THEN '' ELSE m.spelling END, d.id
    FROM matches m CROSS JOIN ${entries} d
      ON d.source_id = :name AND d.spelling_key = m.spelling_key
      AND (m.part_of_speech = '' OR m.part_of_speech = d.part_of_speech)
    ORDER BY 2, 3, 4
  `).run({ name: sourceName, id: sourceId });
}

function indexVersion(db: DatabaseSync) {
  return Number(db.prepare("PRAGMA user_version").get()?.user_version);
}

export function hasCompactDefinitionIndex(db: DatabaseSync) {
  return indexVersion(db) >= compactVersion;
}

function initializeIndex(db: DatabaseSync, upgradeLegacy: boolean) {
  db.exec("BEGIN IMMEDIATE");
  try {
    // A CLI import or another compaction may have just initialized this file.
    if (!hasCompactDefinitionIndex(db)) {
      const legacy = db.prepare(`
        SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'definition_sources'
      `).get();
      if (legacy && upgradeLegacy) {
        db.exec("ALTER TABLE definition_sources RENAME TO legacy_definition_sources");
        db.exec(compactSchema);
        db.exec(`
          INSERT INTO definition_sources
          SELECT rowid, id, word_language, definition_language, format, filename, fingerprint,
            entry_count, alias_count, license
          FROM legacy_definition_sources;
          INSERT INTO definition_entries
          SELECT d.id, s.id, d.spelling, d.part_of_speech, d.glosses, d.source_url
          FROM definitions d JOIN definition_sources s ON s.name = d.source_id;
        `);
        const sources = db.prepare("SELECT id, name FROM definition_sources").all() as
          { id: number; name: string }[];
        for (const { id, name } of sources) resolveDefinitionWords(db, name, id, "legacy");
        db.exec(`
          DROP TABLE definition_aliases;
          DROP TABLE definitions;
          DROP TABLE legacy_definition_sources;
          PRAGMA user_version = ${compactVersion};
        `);
      } else if (!legacy) {
        if (upgradeLegacy) throw new Error("The file does not contain a Tilemaxx definition index.");
        db.exec(compactSchema);
        db.exec(`PRAGMA user_version = ${currentVersion}`);
      }
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

function openWritableIndex(path: string) {
  const db = new DatabaseSync(path);
  try {
    db.exec("PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
    if (indexVersion(db) > currentVersion)
      throw new Error("The definition index requires a newer Tilemaxx version.");
    db.exec("PRAGMA journal_mode = WAL;");
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

export function openDefinitionIndex(path: string) {
  const db = openWritableIndex(path);
  try {
    if (!hasCompactDefinitionIndex(db)) initializeIndex(db, false);
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

export function compactDefinitionIndex(path: string) {
  if (!existsSync(path)) throw new Error("No installed definition index was found.");
  const db = openWritableIndex(path);
  try {
    if (!hasCompactDefinitionIndex(db)) initializeIndex(db, true);
    const pending = indexVersion(db) === compactVersion;
    const freePages = Number(db.prepare("PRAGMA freelist_count").get()?.freelist_count);
    if (!pending && !freePages) return false;

    // Conversion is committed even if reclaiming the pages has to be retried.
    if (!pending) db.exec(`PRAGMA user_version = ${compactVersion}`);
    db.exec("VACUUM");
    const checkpoint = db.prepare("PRAGMA wal_checkpoint(TRUNCATE)").get();
    if (checkpoint?.busy) {
      throw new Error("The definition index is busy. Run compaction again to reclaim disk space.");
    }
    db.exec(`PRAGMA user_version = ${currentVersion}`);
    return true;
  } finally {
    db.close();
  }
}
