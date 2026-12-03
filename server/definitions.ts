import { existsSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  definitionTileKey,
  type DefinitionLanguage,
  type DefinitionLookup,
  type WordDefinition,
} from "../shared/definitions";
import { hasCompactDefinitionIndex } from "./definition-index";

export function definitionIndexPath(dataDir: string) {
  return join(dataDir, "definitions", "definitions.sqlite");
}

export const definitionLookupSql = `
    SELECT DISTINCT s.name AS source,
      CASE WHEN w.spelling_override = '' THEN w.tile_key ELSE w.spelling_override END AS spelling,
      d.spelling AS headword, d.part_of_speech AS partOfSpeech, d.glosses, d.source_url AS sourceUrl, s.license
    FROM definition_sources s
    CROSS JOIN definition_words w ON w.source_id = s.id
    CROSS JOIN definition_entries d ON d.id = w.definition_id
    WHERE s.word_language = ? AND s.definition_language = ? AND w.tile_key = ?
    ORDER BY spelling, headword, partOfSpeech, source
  `;

// Older installed indexes remain readable before and during manual compaction.
// Keep the small source and match sets on the outside of the indexed joins.
// SQLite otherwise may scan the large dictionary tables before applying the keys.
const legacyDefinitionLookupSql = `
    WITH RECURSIVE sources AS (
      SELECT id, license FROM definition_sources
      WHERE word_language = ? AND definition_language = ?
    ),
    matches(source_id, spelling, spelling_key, part_of_speech) AS (
      SELECT d.source_id, d.spelling, d.spelling_key, d.part_of_speech
      FROM sources s CROSS JOIN definitions d ON d.source_id = s.id
      WHERE d.tile_key = ?
      UNION
      SELECT a.source_id, a.spelling, a.target_key, a.target_part_of_speech
      FROM sources s CROSS JOIN definition_aliases a ON a.source_id = s.id
      WHERE a.tile_key = ?
      UNION
      SELECT m.source_id, m.spelling, a.target_key, a.target_part_of_speech
      FROM matches m CROSS JOIN definition_aliases a
        ON a.source_id = m.source_id AND a.spelling_key = m.spelling_key
        AND (m.part_of_speech = '' OR a.part_of_speech = '' OR m.part_of_speech = a.part_of_speech)
    )
    SELECT DISTINCT d.source_id AS source, m.spelling, d.spelling AS headword,
      d.part_of_speech AS partOfSpeech, d.glosses, d.source_url AS sourceUrl, s.license
    FROM matches m
    CROSS JOIN definitions d ON d.source_id = m.source_id AND d.spelling_key = m.spelling_key
      AND (m.part_of_speech = '' OR m.part_of_speech = d.part_of_speech)
    JOIN sources s ON s.id = d.source_id
    ORDER BY m.spelling, d.spelling, d.part_of_speech, d.source_id
  `;

export function lookupDefinitions(
  db: DatabaseSync,
  word: string,
  wordLanguage: DefinitionLanguage,
  definitionLanguage: DefinitionLanguage,
): WordDefinition[] {
  const key = definitionTileKey(word, wordLanguage);
  if (!key) return [];
  const rows = hasCompactDefinitionIndex(db)
    ? db.prepare(definitionLookupSql).all(wordLanguage, definitionLanguage, key)
    : db.prepare(legacyDefinitionLookupSql).all(wordLanguage, definitionLanguage, key, key);
  return (
    rows as unknown as Array<
      Omit<WordDefinition, "glosses"> & { glosses: string }
    >
  ).map((row) => ({ ...row, glosses: JSON.parse(row.glosses) as string[] }));
}

export function lookupEnglishGlosses(
  path: string,
  language: DefinitionLanguage,
  words: string[],
): DefinitionLookup {
  if (!existsSync(path)) return { available: false, entries: [] };
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    // The source check and lookups see the same schema if the upgrade commits
    // while a tooltip request is in flight.
    db.exec("BEGIN");
    const source = db
      .prepare(
        `
      SELECT 1 FROM definition_sources
      WHERE word_language = ? AND definition_language = 'en' LIMIT 1
    `,
      )
      .get(language);
    return source
      ? {
          available: true,
          entries: words.map((word) =>
            lookupDefinitions(db, word, language, "en"),
          ),
        }
      : { available: false, entries: [] };
  } finally {
    db.close();
  }
}
