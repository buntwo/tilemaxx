import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { ArrowLeft, CircleCheck, CircleX, Upload } from "lucide-react";
import { normalizeWord, playableWord } from "../../shared/alphabet";
import { definitionTileKey } from "../../shared/definitions";
import {
  consolidateWordListDefaults, dictionaryDefinitionLanguage, dictionaryWordListLanguage,
  importedWordListLanguages, wordListImportRules, type ImportedWordListLanguage, type WordListDefaults,
} from "../../shared/dictionaries";
import { gameWordLanguage, RULE_NAMES, type BoardTemplate, type Dictionary, type Rules } from "../../shared/model";
import { wordListLanguage, wordListLanguageLabels } from "../../shared/presets";
import type { WordInfoGroup } from "../../shared/word-info";
import type {
  WordGroupPages, WordListCheckReply, WordListCheckRequest, WordListComparison,
  WordListCompareReply, WordListCompareRequest, WordListSource,
} from "../word-list-checker.worker";
import { DefinitionResults } from "./DefinitionTooltip";
import Modal from "./Modal";
import { WordInfoComparisons, WordInfoOverview, WordInfoTiles } from "./WordInfoOverview";

type Check = {
  source: WordListSource;
  rules?: Rules;
  word: string;
  result: "checking" | "found" | "missing" | { error: string };
  groups?: WordGroupPages;
  comparisons?: WordListComparison[];
};
type WordOrigin = { group: WordInfoGroup; word: string };
type HistoryEntry = { check: Check; origin: WordOrigin };

function checkerWordListLanguage(dictionary: Dictionary, defaults: Readonly<WordListDefaults>) {
  const tagged = dictionaryWordListLanguage(dictionary) ?? dictionaryDefinitionLanguage(dictionary, defaults);
  if (tagged) return tagged;
  const matching = new Set(Object.entries(consolidateWordListDefaults(defaults))
    .filter(([, id]) => id === dictionary.id)
    .map(([language]) => language.startsWith("en") ? "en" : language));
  return matching.size === 1 ? importedWordListLanguages.find((language) => matching.has(language)) : undefined;
}

function tileRuleForLanguage(language?: ImportedWordListLanguage): Rules {
  if (language === "fr") return "scrabble-fr";
  if (language === "it") return "lexulous-it";
  return (language && wordListImportRules[language]) || "scrabble";
}

function createCheckerWorker() {
  return new Worker(new URL("../word-list-checker.worker.ts", import.meta.url), { type: "module" });
}

export default function WordListChecker({ dictionaries, wordListDefaults, selectedId, gameTemplate, gameDictionaryId, onSelectList, onClose }: {
  dictionaries: Dictionary[];
  wordListDefaults: Readonly<WordListDefaults>;
  selectedId?: string;
  gameTemplate?: BoardTemplate;
  gameDictionaryId?: string;
  onSelectList: (id: string) => void;
  onClose: () => void;
}) {
  const [fileLanguage, setFileLanguage] = useState<ImportedWordListLanguage>("en");
  const [usingFile, setUsingFile] = useState(false);
  const [file, setFile] = useState<File>();
  const [input, setInput] = useState("");
  const [check, setCheck] = useState<Check>();
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [pagePending, setPagePending] = useState<WordInfoGroup>();
  const [pageError, setPageError] = useState<WordInfoGroup>();
  const [comparePending, setComparePending] = useState(false);
  const [compareError, setCompareError] = useState(false);
  const worker = useRef<{ source: WordListSource; rules?: string; instance: Worker }>(null);
  const comparisonWorker = useRef<Worker>(null);
  const requestId = useRef(0);
  const resultRef = useRef<HTMLDivElement>(null);
  const requestedFocus = useRef<"back" | WordOrigin>(undefined);

  const dictionary = dictionaries.find(({ id }) => id === selectedId) ?? dictionaries[0];
  const local = usingFile ? file : undefined;
  const rules = local ? wordListImportRules[fileLanguage] : dictionary?.rules;
  const source = local ?? dictionary?.id;
  const listName = local?.name ?? dictionary?.name;
  const current = check?.source === source && check?.rules === rules ? check : undefined;
  const result = current?.result;
  const definitionLanguage = !local && dictionary ? dictionaryDefinitionLanguage(dictionary, wordListDefaults) : undefined;
  const listLanguage = local ? fileLanguage : dictionary && checkerWordListLanguage(dictionary, wordListDefaults);
  const otherLists = listLanguage ? dictionaries.filter((list) =>
    list.id !== source && checkerWordListLanguage(list, wordListDefaults) === listLanguage,
  ) : [];
  const tileRules = rules ?? tileRuleForLanguage(listLanguage);
  const matchingGame = gameTemplate && (listLanguage
    ? wordListLanguage(gameWordLanguage(gameTemplate.rules)) === listLanguage
    : source === gameDictionaryId);
  const useGameTiles = matchingGame && current && playableWord(current.word, gameTemplate.rules);
  const tileTemplate = useGameTiles ? gameTemplate : { id: tileRules, rules: tileRules };

  const definitionWords = useMemo(() => {
    if (result === "found" && current?.word) return [{ word: current.word }];
  }, [result, current?.word]);

  useEffect(() => {
    setUsingFile(false);
    clearCheck();
  }, [selectedId]);
  useEffect(() => () => {
    requestId.current++;
    worker.current?.instance.terminate();
    comparisonWorker.current?.terminate();
  }, []);

  useLayoutEffect(() => {
    const target = requestedFocus.current;
    const container = resultRef.current;
    if (!target || !container) return;
    requestedFocus.current = undefined;
    const button = target === "back"
      ? container.querySelector<HTMLButtonElement>(".word-info-back")
      : container.querySelector<HTMLButtonElement>(`[data-word-info-group="${target.group}"] [data-word="${target.word}"]`);
    (button ?? container).focus({ preventScroll: true });
    (button ?? container).scrollIntoView?.({ block: "nearest" });
  }, [check]);

  function stopPending() {
    requestId.current++;
    comparisonWorker.current?.terminate();
    comparisonWorker.current = null;
    setComparePending(false);
    setCompareError(false);
    setPagePending(undefined);
    setPageError(undefined);
  }

  function clearCheck() {
    stopPending();
    requestedFocus.current = undefined;
    setCheck(undefined);
    setHistory([]);
  }

  function askWorker(
    request: Omit<WordListCheckRequest, "id">,
    receive: (data: WordListCheckReply) => void,
    fail: (message: string) => void,
  ) {
    const id = ++requestId.current;
    let instance: Worker | undefined;
    function workerFailed() {
      if (instance && worker.current?.instance === instance) {
        instance.terminate();
        worker.current = null;
      }
      if (id === requestId.current) fail("Could not start the word list checker. Try again.");
    }
    try {
      let session = worker.current;
      if (!session || session.source !== request.source || session.rules !== request.rules) {
        session?.instance.terminate();
        worker.current = null;
        session = { source: request.source, rules: request.rules, instance: createCheckerWorker() };
        worker.current = session;
      }
      instance = session.instance;
      instance.onmessage = ({ data }: MessageEvent<WordListCheckReply>) => {
        if (id !== requestId.current || data.id !== id) return;
        if ("error" in data) fail(data.error);
        else receive(data);
      };
      instance.onerror = workerFailed;
      instance.postMessage({ id, ...request } satisfies WordListCheckRequest);
    } catch {
      workerFailed();
    }
  }

  function checkWord(word: string) {
    if (!source) return;
    stopPending();
    const entry = { source, rules, word };
    if (!playableWord(word, rules)) {
      setCheck({
        ...entry,
        result: { error: rules || definitionLanguage ? "Enter one word with 2–25 letters." : "Enter one word with 2–25 letters from A to Z." },
      });
      return;
    }
    setCheck({ ...entry, result: "checking" });
    askWorker(entry, (data) => {
      if ("found" in data)
        setCheck({ ...entry, result: data.found ? "found" : "missing", groups: data.groups });
    }, (error) => setCheck({ ...entry, result: { error } }));
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!source || result === "checking") return;
    const word = rules ? normalizeWord(input, rules)
      : (definitionLanguage ? definitionTileKey(input, definitionLanguage) ?? "" : input.trim()).toUpperCase();
    checkWord(word);
  }

  function followWord(group: WordInfoGroup, word: string) {
    if (!current?.groups) return;
    setHistory((entries) => [...entries, { check: current, origin: { group, word } }]);
    requestedFocus.current = "back";
    setInput(word);
    checkWord(word);
  }

  function goBack() {
    const previous = history.at(-1);
    if (!previous) return;
    stopPending();
    setHistory((entries) => entries.slice(0, -1));
    setInput(previous.check.word);
    requestedFocus.current = previous.origin;
    setCheck(previous.check);
  }

  function showMore(group: WordInfoGroup) {
    if (!current?.groups || pagePending) return;
    const { source, rules, word, groups } = current;
    const previous = groups[group];
    setPagePending(group);
    setPageError(undefined);
    askWorker({ source, rules, word, page: { group, offset: previous.items.length } }, (data) => {
      setPagePending(undefined);
      if (!("page" in data)) return;
      const { items, total } = data.page;
      if (items.length) requestedFocus.current = { group, word: items[0].word };
      setCheck((entry) => entry?.groups && ({
        ...entry,
        groups: { ...entry.groups, [group]: { items: [...previous.items, ...items], total } },
      }));
    }, () => {
      setPagePending(undefined);
      setPageError(group);
    });
  }

  function compareLists() {
    if (!current?.groups || comparePending) return;
    if (current.comparisons) {
      setCheck({ ...current, comparisons: undefined });
      return;
    }
    if (!otherLists.length) return;
    setComparePending(true);
    setCompareError(false);
    let instance: Worker | undefined;
    function handleFailure() {
      instance?.terminate();
      comparisonWorker.current = null;
      setComparePending(false);
      setCompareError(true);
    }
    try {
      instance = createCheckerWorker();
      comparisonWorker.current = instance;
      const id = 1;
      instance.onmessage = ({ data }: MessageEvent<WordListCompareReply>) => {
        if (comparisonWorker.current !== instance || data.id !== id) return;
        instance?.terminate();
        comparisonWorker.current = null;
        setComparePending(false);
        setCheck((entry) => entry && ({ ...entry, comparisons: data.comparisons }));
      };
      instance.onerror = () => {
        if (comparisonWorker.current === instance) handleFailure();
      };
      instance.postMessage({
        id,
        comparisons: otherLists.map((list) => ({
          source: list.id,
          rules: list.rules,
          word: normalizeWord(current.word, list.rules),
        })),
      } satisfies WordListCompareRequest);
    } catch {
      handleFailure();
    }
  }

  const previous = history.at(-1);
  const settled = result === "found" || result === "missing";
  return (
    <Modal title="Word list checker" className="word-list-checker" onClose={onClose}>
      <form onSubmit={submit}>
        <div className="word-list-checker-fields">
          <label>
            Word list
            <select
              value={local ? "" : (dictionary?.id ?? "")}
              disabled={!source}
              onChange={(event) => {
                const id = event.target.value;
                setUsingFile(!id);
                if (id) onSelectList(id);
                clearCheck();
              }}
            >
              {!source && <option value="">No word lists available</option>}
              {dictionaries.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
              {file && <option value="">{file.name} (local file)</option>}
            </select>
          </label>
          <label>
            Word
            <input
              type="text"
              value={input}
              data-initial-focus
              autoCapitalize="characters"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="search"
              onChange={(event) => {
                setInput(event.target.value);
                clearCheck();
              }}
            />
          </label>
          <button className="button primary" type="submit" disabled={!source || !input.trim() || result === "checking"}>
            Check word
          </button>
        </div>
        <div className="word-list-checker-tools">
          {local && <label>
            Language for local list
            <select value={fileLanguage} onChange={(event) => {
              clearCheck();
              setFileLanguage(event.target.value as ImportedWordListLanguage);
            }}>
              {importedWordListLanguages.map((language) => (
                <option key={language} value={language}>{wordListLanguageLabels[language]}</option>
              ))}
            </select>
          </label>}
          <label className="button secondary file-button">
            <Upload size={16} aria-hidden="true" /> Open text file
            <input
              type="file"
              accept=".txt,text/plain"
              aria-label="Open word list file"
              onChange={(event) => {
                const next = event.currentTarget.files?.[0];
                if (!next) return;
                setFile(next);
                setUsingFile(true);
                clearCheck();
                event.currentTarget.value = "";
              }}
            />
          </label>
        </div>
      </form>
      <div className="word-info-output" ref={resultRef} tabIndex={-1}>
        <div className={`word-info-summary${current ? " has-result" : ""}`}>
          {previous && current && (
            <button type="button" className="text-button word-info-back" onClick={goBack}>
              <ArrowLeft size={15} aria-hidden="true" /> <span>Back to <strong>{previous.check.word}</strong></span>
            </button>
          )}
          <div className={`word-info-summary-layout${settled ? " has-tiles" : ""}`}>
            <div className="word-list-checker-result" role="status">
              {result === "checking" && <span className="muted">Checking {listName}…</span>}
              {current && settled && (
                <span className={result === "found" ? "value-good" : "value-bad"}>
                  {result === "found" ? <CircleCheck size={17} aria-hidden="true" /> : <CircleX size={17} aria-hidden="true" />}{" "}
                  <strong>{current.word}</strong> {result === "found" ? "is in" : "is absent from"} {listName}.
                </span>
              )}
              {typeof result === "object" && <span className="error">{result.error}</span>}
            </div>
            {current && settled && (
              <WordInfoTiles word={current.word} rulesLabel={useGameTiles ? gameTemplate.name : RULE_NAMES[tileRules]} template={tileTemplate} />
            )}
          </div>
          {definitionLanguage && (
            <div className="word-definition-result" aria-live="polite">
              <DefinitionResults language={definitionLanguage} words={definitionWords} onlyAvailable />
            </div>
          )}
        </div>
        {current?.groups && (
          <WordInfoOverview
            groups={current.groups}
            onWord={followWord}
            onMore={showMore}
            pagePending={pagePending}
            pageError={pageError}
            comparisons={<WordInfoComparisons
              lists={otherLists}
              results={current.comparisons}
              pending={comparePending}
              error={compareError}
              onCompare={compareLists}
            />}
          />
        )}
      </div>
    </Modal>
  );
}
