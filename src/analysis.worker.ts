import { loadLeaveTable } from "./load-leave-table";
import { loadWordList } from "./word-list-cache";
import { Lexicon, parseWords } from "../shared/lexicon";
import { analyzeMoves, type AnalysisRequest } from "../shared/move-analysis";
import { createPlayerProfiles } from "../shared/player-profiles";
import { loadProfileVocabulary } from "./word-frequencies";
import {
  createEndgamePrecompute,
  ENDGAME_SLICE_MS,
  type EndgamePrecomputeMessage,
  type EndgamePrecomputeRequest,
} from "./endgame-precompute";
import {
  createExactEndgameSearch,
  type ExactEndgameContinuation,
  type ExactEndgameResume,
  type ExactEndgameRequest,
  type OpponentEndgameMessage,
} from "./parallel-opponent-endgame";

let dictionary: { id: string; rules: string; lexicon: Lexicon; words: string[] } | undefined;
let endgames:
  | { key: string; pool: ReturnType<typeof createEndgamePrecompute> }
  | undefined;
let exactEndgame: ReturnType<typeof createExactEndgameSearch> | undefined;

async function words(url: string, rules: string) {
  return parseWords((await loadWordList(url)).text, rules);
}

async function loadDictionary(id: string, rules: string) {
  if (dictionary?.id !== id || dictionary.rules !== rules) {
    const list = await words(`/api/dictionaries/${encodeURIComponent(id)}`, rules);
    dictionary = { id, rules, lexicon: new Lexicon(list, rules), words: list };
  }
  return dictionary;
}

async function precomputeEndgames(request: EndgamePrecomputeRequest) {
  const post = (message: EndgamePrecomputeMessage) => self.postMessage(message);
  try {
    const { dictionaryId, moves, workerLimit, kind, id, ...position } = request;
    const key = JSON.stringify([dictionaryId, position]);
    if (kind !== "continue-endgames") {
      endgames?.pool.close();
      const { lexicon } = await loadDictionary(dictionaryId, position.template.rules);
      endgames = {
        key,
        pool: createEndgamePrecompute(lexicon, position, moves, workerLimit, undefined, kind === "solve-endgame-lines"),
      };
    }
    if (!endgames || endgames.key !== key)
      throw new Error("This endgame position is no longer active.");
    await endgames.pool.run(
      moves,
      kind === "precompute-endgames" ? 5_000 : ENDGAME_SLICE_MS,
      (move, result) => {
        const { id: moveId } = move;
        if (result.kind === "endgame")
          post({ id, moveId, line: result.line, elapsed: result.elapsed });
        else if (result.kind === "limit")
          post({ id, moveId, limit: result.message, elapsed: result.elapsed });
        else
          throw new Error(
            result.kind === "error"
              ? result.message
              : "Unexpected endgame result.",
          );
      },
    );
    post({ id: request.id, done: true });
  } catch (error) {
    endgames?.pool.close();
    endgames = undefined;
    post({
      id: request.id,
      done: true,
      error:
        error instanceof Error
          ? error.message
          : "Background endgame search stopped unexpectedly.",
    });
  }
}

self.onmessage = async (
  event: MessageEvent<
    | EndgamePrecomputeRequest
    | ExactEndgameRequest
    | ExactEndgameContinuation
    | ExactEndgameResume
    | (AnalysisRequest & { dictionaryId: string })
  >,
) => {
  const request = event.data;
  if ("kind" in request) {
    if (
      request.kind === "precompute-endgames" ||
      request.kind === "solve-endgame-lines" ||
      request.kind === "continue-endgames"
    ) {
      await precomputeEndgames(request);
    } else {
      const post = (message: OpponentEndgameMessage) =>
        self.postMessage(message);
      try {
        if (request.kind !== "continue-exact-endgame") {
          const resume = request.kind === "resume-exact-endgame" ? request : undefined;
          const initial = request.kind === "resume-exact-endgame" ? request.request : request;
          const { dictionaryId, workerLimit, kind, ...position } = initial;
          const { lexicon } = await loadDictionary(dictionaryId, position.template.rules);
          exactEndgame = createExactEndgameSearch(
            lexicon,
            { ...position, firstPlayer: kind === "solve-own-endgame" ? "you" : "opponent" },
            workerLimit,
            undefined,
            resume?.checkpoint,
          );
        }
        if (!exactEndgame) throw new Error("This endgame search is no longer active.");
        const result = await exactEndgame.run((progress) => post({ progress }));
        const checkpoint = result.checked === result.total ? undefined : exactEndgame.checkpoint();
        if (!checkpoint) exactEndgame = undefined;
        post({ result, checkpoint });
      } catch (error) {
        exactEndgame = undefined;
        post({
          error:
            error instanceof Error
              ? error.message
              : "The endgame search stopped unexpectedly.",
        });
      }
    }
    return;
  }
  try {
    await loadLeaveTable(request.template);
    const dictionary = await loadDictionary(request.dictionaryId, request.template.rules);
    const { lexicon } = dictionary;
    const [frequencies, vocabulary] = await loadProfileVocabulary(request.template.rules, dictionary);
    const profiles = createPlayerProfiles(lexicon, request.template, frequencies, undefined, vocabulary);
    const result = analyzeMoves(lexicon, request, profiles, (progress) => {
      self.postMessage({ progress });
    });
    self.postMessage({ result });
  } catch (error) {
    self.postMessage({
      error:
        error instanceof Error
          ? error.message
          : "The analysis stopped unexpectedly.",
    });
  }
};
