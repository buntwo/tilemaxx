import { parentPort } from "node:worker_threads";
import { loadLeaveTable } from "./load-leave-table";
import { Lexicon } from "../shared/lexicon";
import {
  candidateTemplate,
  createCandidateAnalyzer,
  type CandidateRequest,
} from "../src/candidate-analysis-jobs";

let analyze: ReturnType<typeof createCandidateAnalyzer>;
parentPort!.on("message", ({ job, dictionary }: CandidateRequest) => {
  if (dictionary)
    analyze = createCandidateAnalyzer(Lexicon.fromIndex(dictionary));
  try {
    loadLeaveTable(process.cwd(), candidateTemplate(job));
    parentPort!.postMessage(analyze(job));
  } catch (error) {
    parentPort!.postMessage({ kind: "error", message: error instanceof Error ? error.message : "Could not analyze the move." });
  }
});
