import { analysisTemplate } from "../shared/leave-table";
import { dictionaryMatchesRules } from "../shared/dictionaries";
import type { Rules } from "../shared/model";
import { json, Router, type Request, type Response } from "express";
import { z } from "zod";
import { version } from "../version.json";
import { archiveStatistics } from "../shared/archive-stats";
import { correctSuperLexulousCenter, crossplayTurnsRemaining, scoreTotalsAtPosition } from "../shared/game-scoring";
import { ApiError } from "./api-error";
import { createComputationRunner, type Computation } from "./api-computation";
import {
  createGameCommands,
  gameActionRequest,
  newGameRequest,
  opponentRackRequest,
} from "./api-games";
import {
  analysisRequest,
  inferPremiumsRequest,
  screenshotRequest,
  wordCheck,
} from "./api-analysis-request";
import type { createStore } from "./store";
import type { ProfileVocabularySource } from "./profile-vocabulary";
import { gameWordLanguage } from "../shared/model";
import { usesLearnerPolicy } from "../shared/player-profiles";
import {
  gameSchema,
  screenshotExampleSchema,
  templateSchema,
} from "./validation";

const schemas = {
  "POST /analysis": analysisRequest,
  "POST /games/new": newGameRequest,
  "POST /games/:id/actions": gameActionRequest,
  "PUT /games/:id": gameSchema,
  "PUT /games/:id/opponent-racks/:move": opponentRackRequest,
  "POST /screenshots/read": screenshotRequest,
  "POST /screenshots/infer-premiums": inferPremiumsRequest,
  "POST /screenshot-examples": screenshotExampleSchema,
  "POST /templates": templateSchema,
  "POST /word-check": wordCheck,
};
export function createProgrammaticRouter(
  store: ReturnType<typeof createStore>,
  root: string,
  vocabulary: ProfileVocabularySource,
) {
  const router = Router();
  const compute = createComputationRunner();
  const dictionaryFile = (id: string, rules?: Rules) => {
    const file = store.dictionaryFile(id);
    if (!file) throw new ApiError(404, "Word list not found.");
    const list = store.dictionaries().find((dictionary) => dictionary.id === id);
    if (rules && list && !dictionaryMatchesRules(list, rules))
      throw new ApiError(422, "This word list is for a different ruleset.");
    return { file, rules: list?.rules, name: list?.name };
  };
  async function run(res: Response, input: Computation) {
    const controller = new AbortController();
    const cancel = () => controller.abort();
    res.once("close", cancel);
    try {
      if (res.destroyed) return;
      const result = await compute(controller.signal, async () => {
        if (input.kind !== "analysis" || !("file" in input.dictionary) ||
            gameWordLanguage(input.position.template.rules) !== "en") return input;
        const operation = input.operation;
        const needsVocabulary = operation.kind === "compare" ? !!operation.opponent
          : (operation.kind === "moves" || operation.kind === "exchange-advice") && usesLearnerPolicy(operation.style);
        return needsVocabulary
          ? { ...input, profileVocabulary: (await vocabulary(input.dictionary.file)).bytes }
          : input;
      });
      if (!controller.signal.aborted) res.json(result);
    } catch (error) {
      if (!controller.signal.aborted) throw error;
    } finally {
      res.off("close", cancel);
    }
  }

  router.use(json({ limit: "16mb" }));
  router.use(createGameCommands(store));
  router.get("/schema", (_req, res) => {
    res.json(
      Object.fromEntries(
        Object.entries(schemas).map(([route, schema]) => [
          route,
          z.toJSONSchema(schema, { io: "input", reused: "ref" }),
        ]),
      ),
    );
  });
  router.get("/health", (_req, res) => res.json({ ok: true, version }));
  router.get("/archive/statistics", (req, res) => {
    const { profileId } = z
      .object({ profileId: z.string().min(1).max(100) })
      .parse(req.query);
    if (!store.hasProfile(profileId))
      throw new ApiError(404, "Profile not found.");
    res.json(
      archiveStatistics(
        store
          .index()
          .games.filter(
            (game) => game.archived && game.profileId === profileId,
          ),
      ),
    );
  });
  router.post("/word-check", async (req, res) => {
    const { dictionary, words, rules } = wordCheck.parse(req.body);
    const source = "id" in dictionary ? dictionaryFile(dictionary.id, rules) : dictionary;
    await run(res, {
      kind: "word-check",
      words,
      dictionary: source,
      rules: rules ?? ("rules" in source ? source.rules : undefined),
    });
  });
  router.post("/screenshots/read", async (req, res) => {
    await run(res, {
      kind: "screenshot",
      request: screenshotRequest.parse(req.body),
    });
  });
  router.post("/screenshots/infer-premiums", async (req, res) => {
    await run(res, {
      kind: "premium-inference",
      request: inferPremiumsRequest.parse(req.body),
    });
  });
  router.post("/analysis", async (req: Request, res) => {
    const { position, operation } = analysisRequest.parse(req.body);
    if ("gameId" in position) {
      const saved = store.getGame(position.gameId);
      if (!saved) throw new ApiError(404, "Game not found.");
      if (
        position.revision !== undefined &&
        saved.revision !== position.revision
      ) {
        res
          .status(409)
          .json({
            error: "This game was updated on another device.",
            game: saved,
          });
        return;
      }
      res.setHeader("X-Tilemaxx-Revision", String(saved.revision));
      const game = correctSuperLexulousCenter(saved);
      const scores = operation.kind === "moves" && usesLearnerPolicy(operation.style)
        ? scoreTotalsAtPosition(game)
        : undefined;
      const review = [
        "position",
        "review-game",
        "review-turn",
        "policy",
        "policy-timeline",
      ].includes(operation.kind);
      const {
        board,
        rack,
        excludedRackSlots,
        requiredRackSlots,
        dictionaryId,
        solo,
      } = game;
      const dictionary = dictionaryFile(dictionaryId);
      const template = analysisTemplate(game, dictionary.name);
      await run(res, {
        kind: "analysis",
        // Saved games keep their dictionary even if its library language changes.
        dictionary,
        root,
        operation,
        position: {
          template,
          board,
          rack,
          excludedRackSlots,
          requiredRackSlots,
          dictionaryId,
          solo,
        },
        game: review ? { ...game, template } : undefined,
        savedScoreSpread: scores ? scores.you - scores.opponent : undefined,
        savedCrossplayFinalReply: crossplayTurnsRemaining(game) !== 1,
      });
    } else {
      const dictionary = dictionaryFile(position.dictionaryId, position.template.rules);
      await run(res, {
        kind: "analysis",
        dictionary,
        position: { ...position, template: analysisTemplate(position, dictionary.name) },
        operation,
        root,
      });
    }
  });
  return router;
}
