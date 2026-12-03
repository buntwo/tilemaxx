import { useState } from "react";
import { BookOpen, Check, Pencil, Trash2, Upload } from "lucide-react";
import type { Dictionary } from "../../shared/model";
import {
  dictionaryWordListLanguage,
  importedWordListLanguages,
  wordListUploadLimitBytes,
  wordListUploadLimitMB,
  type ImportedWordListLanguage,
} from "../../shared/dictionaries";
import { wordListLanguageLabels } from "../../shared/presets";
import { store } from "../store";
import Modal from "./Modal";

export default function WordLists({
  dictionaries,
  selectedId,
  onClose,
  onNotify,
}: {
  dictionaries: Dictionary[];
  selectedId?: string;
  onClose: () => void;
  onNotify: (message: string) => void;
}) {
  const [deleting, setDeleting] = useState<Dictionary>();
  const [editing, setEditing] = useState<Dictionary>();
  const [editLanguage, setEditLanguage] = useState<ImportedWordListLanguage | "">("");
  const [language, setLanguage] = useState<ImportedWordListLanguage | "">("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [importSummary, setImportSummary] =
    useState<Awaited<ReturnType<typeof store.importDictionary>>>();

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const errorNotice = error && (
    <p className="error" role="alert">
      {error}
    </p>
  );

  if (editing) {
    const closeEdit = () => {
      if (busy) return;
      setEditing(undefined);
      setError("");
    };
    const canSave = editLanguage && editLanguage !== dictionaryWordListLanguage(editing);
    return (
      <Modal
        key="edit-language"
        title="Change word list language"
        subtitle={editing.name}
        onClose={closeEdit}
        closeDisabled={busy}
      >
        <form onSubmit={(event) => {
          event.preventDefault();
          if (!canSave || !editLanguage || busy) return;
          void run(async () => {
            await store.setDictionaryLanguage(editing.id, editLanguage);
            setEditing(undefined);
            onNotify(`${editing.name} is now listed under ${wordListLanguageLabels[editLanguage]}.`);
          });
        }}>
          <label>
            Language
            <select
              value={editLanguage}
              disabled={busy}
              data-initial-focus
              onChange={(event) => setEditLanguage(event.currentTarget.value as ImportedWordListLanguage)}
            >
              <option value="" disabled>Choose a language</option>
              {importedWordListLanguages.map((option) => (
                <option key={option} value={option}>{wordListLanguageLabels[option]}</option>
              ))}
            </select>
          </label>
          <p className="small muted">Saved games keep this list. Defaults for other languages that use it will be cleared.</p>
          {errorNotice}
          <footer className="modal-footer">
            <button type="button" className="button secondary" disabled={busy} onClick={closeEdit}>
              Cancel
            </button>
            <button type="submit" className="button primary" disabled={busy || !canSave}>
              {busy ? "Saving…" : "Save language"}
            </button>
          </footer>
        </form>
      </Modal>
    );
  }

  if (deleting) {
    function keepList() {
      if (busy) return;
      setDeleting(undefined);
      setError("");
    }
    return (
      <Modal
        key="remove"
        title="Remove this word list?"
        subtitle={deleting.name}
        onClose={keepList}
      >
        <p>
          This permanently removes the list on all devices. Move review will be
          unavailable for turns recorded with this list.
        </p>
        {errorNotice}
        <footer className="modal-footer">
          <button
            type="button"
            className="button secondary"
            data-initial-focus
            disabled={busy}
            onClick={keepList}
          >
            Keep word list
          </button>
          <button
            type="button"
            className="button danger"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await store.deleteDictionary(deleting.id);
                setDeleting(undefined);
                onNotify(`${deleting.name} removed.`);
              })
            }
          >
            {busy ? "Removing…" : "Remove word list"}
          </button>
        </footer>
      </Modal>
    );
  }

  return (
    <Modal
      key="lists"
      title="Word lists"
      subtitle="Choose a dictionary per game. Imported lists are available on all your devices."
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <div className="dictionary-list">
        {dictionaries.map((dictionary) => {
          const language = dictionaryWordListLanguage(dictionary);
          return (
            <div key={dictionary.id}>
              <span className="dictionary-icon">
                <BookOpen size={20} aria-hidden="true" />
              </span>
              <div>
                <strong>
                  {dictionary.name}
                  <span className="small muted">
                    {dictionary.count.toLocaleString()} words
                  </span>
                </strong>
                <p>{language ? wordListLanguageLabels[language] : dictionary.description}</p>
              </div>
              {selectedId === dictionary.id && (
                <Check size={18} role="img" aria-label="Selected for this game" />
              )}
              {!dictionary.builtin && (
                <div className="dictionary-actions">
                  <button
                    type="button"
                    className="icon-button"
                    title={`Change language for ${dictionary.name}`}
                    aria-label={`Change language for ${dictionary.name}`}
                    disabled={busy}
                    onClick={() => {
                      setError("");
                      setEditLanguage(language ?? "");
                      setEditing(dictionary);
                    }}
                  >
                    <Pencil size={16} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="icon-button"
                    title={`Remove ${dictionary.name}`}
                    aria-label={`Remove ${dictionary.name}`}
                    disabled={busy}
                    onClick={() => {
                      setError("");
                      setDeleting(dictionary);
                    }}
                  >
                    <Trash2 size={16} aria-hidden="true" />
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
      <div className="import-box">
        <h3>Bring your own word list</h3>
        <p>
          Use a UTF-8 .txt file up to {wordListUploadLimitMB} MB with one playable word per line.
        </p>
        <label>
          Language for imported list
          <select disabled={busy} value={language} onChange={(event) => setLanguage(event.target.value as ImportedWordListLanguage | "")}>
            <option value="" disabled>Choose a language</option>
            {importedWordListLanguages.map((language) => (
              <option key={language} value={language}>
                {wordListLanguageLabels[language]}
              </option>
            ))}
          </select>
        </label>
        <label
          className={`button secondary file-button ${busy || !language ? "disabled" : ""}`}
        >
          <Upload size={16} aria-hidden="true" />
          {busy ? "Importing…" : "Import word list"}
          <input
            type="file"
            accept=".txt,text/plain"
            disabled={busy || !language}
            aria-label="Import word list"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (!file || !language) return;
              setImportSummary(undefined);
              void run(async () => {
                if (file.size > wordListUploadLimitBytes)
                  throw new Error(
                    `Word list files must be ${wordListUploadLimitMB} MB or less.`,
                  );
                const result = await store.importDictionary(
                  file.name.replace(/\.txt$/i, ""),
                  await file.text(),
                  language,
                );
                setImportSummary(result);
              });
              event.target.value = "";
            }}
          />
        </label>
        {importSummary && (
          <p role="status">
            Imported {importSummary.count.toLocaleString()}{" "}
            {importSummary.count === 1 ? "word" : "words"} from {importSummary.name}.{" "}
            {(importSummary.rejected ?? 0).toLocaleString()} rejected.{" "}
            {(importSummary.duplicates ?? 0).toLocaleString()}{" "}
            {importSummary.duplicates === 1 ? "duplicate" : "duplicates"} removed.
            {!!importSummary.outOfRange && (
              <> {importSummary.outOfRange.toLocaleString()} outside 2–25 letters skipped.</>
            )}
          </p>
        )}
        {errorNotice}
      </div>
      <p className="small muted">
        ENABLE and Wordnik are open word-game lists. Their contents differ from
        official tournament lists and the current Words With Friends dictionary.
      </p>
    </Modal>
  );
}
