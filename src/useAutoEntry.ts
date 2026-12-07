import { useEffect, useMemo, useRef, useState } from "react";
import { boardTile, tileInputLetter } from "../shared/alphabet";
import { projectOpponentEntry } from "../shared/board-entry";
import type { Board, BoardTemplate, Move, Placement } from "../shared/model";
import type {
  WordListBatchReply,
  WordListBatchRequest,
} from "./word-list-checker.worker";

type Direction = Move["direction"];
type EntryMode = Direction | "auto";
type Draft = {
  base: Board;
  rules: BoardTemplate["rules"];
  dictionary: string;
  anchor: number;
  letters: string[];
  mode: EntryMode;
  choice?: Direction;
  previousPreview?: {
    direction?: Direction;
    emphasizedDirection?: Direction;
    tiles: ReadonlyMap<number, AutoEntryTile>;
  };
};
export type AutoEntryTile = Placement & {
  tone: "ghost" | "solid" | "invalid" | "ghost-invalid";
  directions: Direction[];
  invalidWords: string[];
};

const directions: Direction[] = ["across", "down"];

export function useAutoEntry(
  board: Board,
  template: BoardTemplate,
  source: string | undefined,
  skipPlayedTiles: boolean,
) {
  const [draft, setDraft] = useState<Draft>();
  const [attempted, setAttempted] = useState(false);
  const worker = useRef<{ source: string; rules: string; instance: Worker }>(
    null,
  );
  const requestId = useRef(0);
  const [check, setCheck] = useState<{
    key: string;
    reply: WordListBatchReply;
  }>();
  const active =
    draft?.base === board &&
    draft.rules === template.rules &&
    draft.dictionary === source
      ? draft
      : undefined;
  const paths = useMemo(
    () =>
      active?.letters.length
        ? directions.map((direction) =>
            projectOpponentEntry(
              board,
              template,
              active.anchor,
              active.letters,
              direction,
              skipPlayedTiles,
            ),
          )
        : [],
    [active, board, skipPlayedTiles, template],
  );
  const rules = template.rules;
  const wordsKey = JSON.stringify(
    [
      ...new Set(
        paths.flatMap((path) => [
          ...path.crossings.map(({ word }) => word),
          ...(path.mainWord ? [path.mainWord.word] : []),
        ]),
      ),
    ].sort(),
  );
  const prefixesKey = JSON.stringify(
    [
      ...new Set(
        paths.flatMap((path) =>
          path.mainWord && !path.hasPlayedSuffix && path.canExtend
            ? [path.mainWord.word]
            : [],
        ),
      ),
    ].sort(),
  );
  const key = JSON.stringify([source, rules, wordsKey, prefixesKey]);
  const reply = check?.key === key ? check.reply : undefined;
  const checking = wordsKey !== "[]" && !reply;
  const inAuto = active?.mode === "auto";

  useEffect(() => {
    if (draft && !active) {
      setDraft(undefined);
      setAttempted(false);
    }
  }, [active, draft]);

  useEffect(
    () => () => {
      worker.current?.instance.terminate();
      worker.current = null;
    },
    [],
  );

  useEffect(() => {
    if (!source || !inAuto || wordsKey === "[]") return;
    const id = ++requestId.current;
    let instance: Worker | undefined;
    const fail = () => {
      if (instance && worker.current?.instance === instance) {
        instance.terminate();
        worker.current = null;
      }
      if (id === requestId.current)
        setCheck({ key, reply: { id, error: "Word list unavailable" } });
    };
    try {
      if (worker.current?.source !== source || worker.current.rules !== rules) {
        worker.current?.instance.terminate();
        worker.current = null;
        worker.current = {
          source,
          rules,
          instance: new Worker(
            new URL("./word-list-checker.worker.ts", import.meta.url),
            { type: "module" },
          ),
        };
      }
      instance = worker.current.instance;
      instance.onmessage = ({ data }: MessageEvent<WordListBatchReply>) => {
        if (data.id === id && id === requestId.current)
          setCheck({ key, reply: data });
      };
      instance.onerror = fail;
      instance.postMessage({
        id,
        source,
        rules,
        words: JSON.parse(wordsKey),
        prefixes: JSON.parse(prefixesKey),
      } satisfies WordListBatchRequest);
    } catch {
      fail();
    }
    return () => {
      requestId.current++;
    };
  }, [inAuto, key, prefixesKey, rules, source, wordsKey]);

  const unavailable = !!reply && "error" in reply;
  const missing = new Set(
    reply && "missing" in reply ? reply.missing : undefined,
  );
  const continuations = new Set(
    reply && "prefixes" in reply ? reply.prefixes : undefined,
  );
  const evaluated = paths.map((path) => {
    const invalidCrossings = path.crossings.filter(({ word }) =>
      missing.has(word),
    );
    const invalidMain =
      path.mainWord &&
      missing.has(path.mainWord.word) &&
      (path.hasPlayedSuffix ||
        attempted ||
        !continuations.has(path.mainWord.word))
        ? path.mainWord
        : undefined;
    const blocked =
      !!path.issue || invalidCrossings.length > 0 || !!invalidMain;
    return {
      ...path,
      invalidCrossings,
      invalidMain,
      mainMissing: path.mainWord && missing.has(path.mainWord.word),
      blocked,
    };
  });
  const possible = evaluated.filter((path) => !path.blocked);
  const failed = evaluated.length > 0 && !possible.length;
  const legal = possible.filter((path) => path.placement && !path.mainMissing);
  const chosen = evaluated.find((path) => path.direction === active?.choice);
  const inferred = !checking && !unavailable && legal.length === 1 ? legal[0] : undefined;
  const selected = chosen ?? inferred ?? (possible.length === 1 ? possible[0] : undefined);
  const single =
    legal.length > 0 &&
    legal.every(
      (path) =>
        path.tiles.length === 1 &&
        path.tiles[0].index === legal[0].tiles[0].index,
    );
  const target = chosen?.tiles.length
    ? chosen
    : !chosen && !checking && (legal.length === 1 || single)
      ? legal[0]
      : undefined;
  // Keep the visible emphasis while the worker validates the edited placement.
  const previousPreview = checking ? active?.previousPreview : undefined;
  const previewPath = checking
    ? chosen ?? evaluated.find((path) => path.direction === previousPreview?.direction)
    : selected;
  // An unfinished path can own a shared square's warnings without being emphasized.
  const emphasizedDirection = chosen?.direction ??
    (checking ? previousPreview?.emphasizedDirection : inferred?.direction);
  const playableSingleTile = !checking && !unavailable && !chosen && single
    ? legal[0].tiles[0].index
    : undefined;
  const selectedCells = new Set(previewPath?.tiles.map(({ index }) => index));
  const marks = new Map<number, AutoEntryTile>();
  for (const path of evaluated) {
    for (const { index, letter } of path.tiles) {
      const previous = marks.get(index);
      const selectedCell = selectedCells.has(index);
      const emphasized = (selectedCell && previewPath?.direction === emphasizedDirection) ||
        index === playableSingleTile;
      const errors: string[] = [];
      // A shared square reflects the selected path when the directions disagree.
      if (path === previewPath || !selectedCell) {
        for (const crossing of path.invalidCrossings) {
          if (crossing.index === index) errors.push(crossing.word);
        }
        // Specific crossings locate the error more precisely than a whole word.
        if (!path.invalidCrossings.length && path.invalidMain?.cells.includes(index)) {
          errors.push(path.invalidMain.word);
        }
      }
      const previousTile = previousPreview?.tiles.get(index);
      const keepWarnings = previousTile?.letter === letter &&
        (previousTile.directions.length === 1 || previousPreview?.direction === previewPath?.direction);
      const invalidWords = keepWarnings
        ? previousTile.invalidWords
        : [...new Set([...(previous?.invalidWords ?? []), ...errors])];
      const tone = invalidWords.length
        ? emphasized
          ? "invalid"
          : "ghost-invalid"
        : emphasized
          ? "solid"
          : "ghost";
      marks.set(index, {
        index,
        letter,
        tone,
        invalidWords,
        directions: [...(previous?.directions ?? []), path.direction],
      });
    }
  }
  const preview = { direction: previewPath?.direction, emphasizedDirection, tiles: marks };
  const blocked = chosen?.blocked ? [chosen] : failed ? evaluated : [];
  const crossings = blocked.flatMap((path) =>
    path.invalidCrossings.map(({ word }) => word),
  );
  const mainWords = blocked.flatMap((path) =>
    path.invalidMain ? [path.invalidMain.word] : [],
  );
  const invalid = [...new Set([...crossings, ...mainWords])];
  const issueLabel = mainWords.length
    ? blocked.some((path) => path.invalidMain && !path.extension) ||
      crossings.some((word) => !mainWords.includes(word))
      ? "word"
      : "extension"
    : "crossing";
  const issue = invalid.length
    ? `Invalid ${issueLabel}${invalid.length > 1 ? "s" : ""} ${invalid.join(" · ")}`
    : blocked.find((path) => path.issue)?.issue;
  const selectionError =
    attempted && !checking && !target && !issue && !legal.length
      ? "Place one connected word"
      : undefined;

  function begin(anchor: number, mode: EntryMode = "auto") {
    setAttempted(false);
    setDraft(
      source && !board[anchor]
        ? {
            base: board,
            rules,
            dictionary: source,
            anchor,
            letters: [],
            mode,
          }
        : undefined,
    );
  }

  function choose(direction: Direction) {
    if (active?.mode !== "auto") return;
    setAttempted(false);
    setDraft({ ...active, choice: direction });
  }

  function type(text: string, pendingBlank: boolean) {
    if (!active) return pendingBlank;
    const letters = active.letters.slice();
    for (const char of text.normalize("NFC")) {
      if (char === " ") {
        pendingBlank = !pendingBlank;
      } else if (letters.length <= template.size) {
        const letter = char === "." ? char : tileInputLetter(char, rules);
        const tile = pendingBlank ? letter.toLowerCase() : letter;
        if (tile === "." || (tile && boardTile(tile, rules))) {
          letters.push(tile);
          pendingBlank = false;
        }
      }
    }
    setAttempted(false);
    setDraft({ ...active, letters, previousPreview: preview });
    return pendingBlank;
  }

  function erase() {
    if (!active?.letters.length) return;
    setAttempted(false);
    setDraft({ ...active, letters: active.letters.slice(0, -1), previousPreview: preview });
  }

  function clear() {
    setDraft(undefined);
    setAttempted(false);
  }

  function commit() {
    if (!active?.letters.length) return;
    if (!target) {
      setAttempted(true);
      return false;
    }
    clear();
    return target;
  }

  return {
    active,
    marks,
    target: checking && !chosen ? undefined : target,
    selected,
    single,
    checking,
    unavailable,
    error: issue ?? selectionError,
    begin,
    choose,
    type,
    erase,
    clear,
    commit,
  };
}
