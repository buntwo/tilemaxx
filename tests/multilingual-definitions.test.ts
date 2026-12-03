import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../server/app";
import { importDefinitions } from "../server/definition-import";
import { createStore } from "../server/store";
import { definitionLanguageForRules, type DefinitionLookup } from "../shared/definitions";
import { languageRuleIds, languageRules } from "../shared/language-rules";
import { wordListLanguage } from "../shared/presets";

test("Scrabble and Wordfeud look up definitions in the right language", () => {
  for (const rules of languageRuleIds) {
    assert.equal(
      definitionLanguageForRules(rules),
      wordListLanguage(languageRules[rules].language),
      rules,
    );
  }
});

test("definition imports find inflections and preserve the board alphabet", async (t) => {
  const data = await mkdtemp(join(tmpdir(), "tilemaxx-multilingual-definitions-"));
  t.after(() => rm(data, { recursive: true, force: true }));
  const directory = join(data, "definitions");
  await mkdir(directory);
  const fixtures = [
    { language: "da", headword: "rød", form: "røde", tiles: "RØDE", gloss: "red", section: "Danish" },
    { language: "de", headword: "Maß", form: "Maße", tiles: "MASSE", gloss: "measure", section: "German" },
    { language: "nl", headword: "reünie", form: "reünies", tiles: "REUNIES", gloss: "reunion", section: "Dutch" },
    { language: "nb", headword: "båt", form: "båtene", tiles: "BÅTENE", gloss: "boat", section: "Norwegian_Bokmål" },
    { language: "nn", headword: "båt", form: "båtane", tiles: "BÅTANE", gloss: "boat (Nynorsk entry)", section: "Norwegian_Nynorsk" },
    { language: "sv", headword: "båt", form: "båtar", tiles: "BÅTAR", gloss: "boat (Swedish entry)", section: "Swedish" },
  ];
  for (const { language, headword, form, gloss } of fixtures) {
    await writeFile(join(directory, `${language}-en.jsonl`), [
      { word: headword, lang_code: language, pos: "noun", senses: [{ glosses: [gloss] }] },
      { word: form, lang_code: language, pos: "noun", senses: [{ form_of: [{ word: headword }] }] },
    ].map((record) => JSON.stringify(record)).join("\n"));
  }
  await writeFile(join(directory, "sv-people-en.jsonl"), JSON.stringify({
    word: "rök",
    lang_code: "sv",
    pos: "noun",
    senses: [{ glosses: ["smoke"] }],
    forms: [{ form: "röken", tags: ["singular", "definite"] }],
  }));

  const imported = await importDefinitions(data);
  assert.equal(imported.sources.length, fixtures.length + 1);
  assert.ok((await importDefinitions(data)).sources.every(({ status }) => status === "unchanged"));

  const store = createStore(data, process.cwd());
  const server = createApp(store).listen(0, "127.0.0.1");
  try {
    await new Promise<void>((resolve, reject) => {
      server.once("listening", resolve);
      server.once("error", reject);
    });
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/definitions`;
    const request = (language: string, word: string) => fetch(`${base}?${new URLSearchParams({ language, word })}`);
    const lookup = async (language: string, spelling: string) => {
      const response = await request(language, spelling);
      assert.equal(response.status, 200);
      const result: DefinitionLookup = await response.json();
      assert.equal(result.available, true);
      return result.entries[0];
    };
    for (const { language, headword, form, tiles, gloss, section } of fixtures) {
      const entries = await lookup(language, tiles.normalize("NFD"));
      assert.equal(entries.length, 1);
      assert.deepEqual(entries[0].glosses, [gloss]);
      assert.equal(entries[0].headword, headword);
      assert.equal(entries[0].spelling, form);
      assert.equal(new URL(entries[0].sourceUrl!).hash, "#" + encodeURIComponent(section));
    }
    assert.deepEqual(await lookup("nb", "BÅTANE"), []);
    assert.deepEqual(await lookup("sv", "BATAR"), []);
    const [supplement] = await lookup("sv", "RÖKEN");
    assert.equal(supplement.headword, "rök");
    assert.equal(supplement.license, "CC BY-SA 2.5");
    assert.match(supplement.sourceUrl ?? "", /^https:\/\/ordbok\.nada\.kth\.se\//);
    assert.equal((await request("de", "MASSE!")).status, 400);
    assert.equal((await request("de", "ΑΘΗΝΑ")).status, 400);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    store.db.close();
  }
});
