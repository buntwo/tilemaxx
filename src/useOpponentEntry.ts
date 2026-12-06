import { useEffect, useMemo, useRef, useState } from "react";
import { boardTile, tileInputLetter } from "../shared/alphabet";
import { projectOpponentEntry } from "../shared/board-entry";
import type { Board, BoardTemplate, Move, Placement } from "../shared/model";
import type {
  WordListBatchReply,
  WordListBatchRequest,
} from "./word-list-checker.worker";

type Direction = Move["direction"];
type Draft = {
  base: Board;
  rules: BoardTemplate["rules"];
  dictionary: string;
  anchor: number;
  letters: string[];
  direction?: Direction;
};
export type OpponentEntryTile = Placement & {
  tone: "ghost" | "solid" | "invalid";
  directions: Direction[];
  invalidWords: string[];
};

const directions: Direction[] = ["across", "down"];

export function useOpponentEntry(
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
          ...(path.placement?.words.map(({ word }) => word) ?? []),
        ]),
      ),
    ].sort(),
  );
  const key = JSON.stringify([source, rules, wordsKey]);
  const reply = check?.key === key ? check.reply : undefined;
  const checking = wordsKey !== "[]" && !reply;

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
    if (!source) return;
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
      } satisfies WordListBatchRequest);
    } catch {
      fail();
    }
    return () => {
      requestId.current++;
    };
  }, [key, rules, source, wordsKey]);

  const unavailable = !!reply && "error" in reply;
  const missing = new Set(
    reply && "missing" in reply ? reply.missing : undefined,
  );
  const evaluated = paths.map((path) => {
    const invalidCrossings = path.crossings.filter(({ word }) =>
      missing.has(word),
    );
    const invalidExtension =
      path.extension && missing.has(path.extension.word)
        ? path.extension
        : undefined;
    const invalidWords = [
      ...new Set(
        path.placement?.words
          .map(({ word }) => word)
          .filter((word) => missing.has(word)),
      ),
    ];
    const blocked =
      !!path.issue || invalidCrossings.length > 0 || !!invalidExtension;
    return {
      ...path,
      invalidCrossings,
      invalidExtension,
      invalidWords,
      blocked,
    };
  });
  const possible = evaluated.filter((path) => !path.blocked);
  const failed = evaluated.length > 0 && !possible.length;
  const legal = possible.filter(
    (path) => path.placement && !path.invalidWords.length,
  );
  const manual = evaluated.find((path) => path.direction === active?.direction);
  const selected = manual ?? (possible.length === 1 ? possible[0] : undefined);
  const single =
    legal.length > 0 &&
    legal.every(
      (path) =>
        path.tiles.length === 1 &&
        path.tiles[0].index === legal[0].tiles[0].index,
    );
  // A chosen path can be recorded even if the word list rejects it.
  // Auto still needs a single unambiguous legal placement.
  const target = manual?.tiles.length
    ? manual
    : !manual && !checking && (legal.length === 1 || single)
      ? legal[0]
      : undefined;
  const visible = selected ? [selected] : failed ? evaluated : possible;
  const marks = new Map<number, OpponentEntryTile>();
  for (const path of visible) {
    for (const { index, letter } of path.tiles) {
      const previous = marks.get(index);
      const errors = path.invalidCrossings
        .filter((tile) => tile.index === index)
        .map(({ word }) => word);
      if (path.invalidExtension?.cells.includes(index))
        errors.push(path.invalidExtension.word);
      const invalidWords = [
        ...new Set([...(previous?.invalidWords ?? []), ...errors]),
      ];
      const tone = invalidWords.length
        ? "invalid"
        : failed || path.blocked
          ? "ghost"
          : selected || (single && !checking && !unavailable)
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
  const blocked = (manual ? [manual] : failed ? evaluated : []).filter(
    (path) => path.blocked,
  );
  const crossings = blocked.flatMap((path) =>
    path.invalidCrossings.map(({ word }) => word),
  );
  const extensions = blocked.flatMap((path) =>
    path.invalidExtension ? [path.invalidExtension.word] : [],
  );
  const invalid = [...new Set([...crossings, ...extensions])];
  const issueLabel = extensions.length
    ? crossings.some((word) => !extensions.includes(word))
      ? "word"
      : "extension"
    : "crossing";
  const issue = invalid.length
    ? `Invalid ${issueLabel}${invalid.length > 1 ? "s" : ""} ${invalid.join(" · ")}`
    : blocked.find((path) => path.issue)?.issue;
  const invalidWords = [
    ...new Set(
      (manual ? [manual] : evaluated).flatMap((path) => path.invalidWords),
    ),
  ];
  const selectionError =
    attempted && !checking && !target && !issue && (manual || !legal.length)
      ? invalidWords.length
        ? `Not in word list ${invalidWords.join(" · ")}`
        : "Place one connected word"
      : undefined;

  function begin(anchor: number) {
    setAttempted(false);
    setDraft(
      source && !board[anchor]
        ? { base: board, rules, dictionary: source, anchor, letters: [] }
        : undefined,
    );
  }

  function choose(direction: Direction | undefined) {
    if (!active) return;
    setAttempted(false);
    setDraft({ ...active, direction });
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
    setDraft({ ...active, letters });
    return pendingBlank;
  }

  function erase() {
    if (!active?.letters.length) return;
    setAttempted(false);
    setDraft({ ...active, letters: active.letters.slice(0, -1) });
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
    return target.board;
  }

  return {
    active,
    marks,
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
