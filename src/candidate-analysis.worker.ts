import { loadLeaveTable } from "./load-leave-table";
import { Lexicon } from "../shared/lexicon";
import {
  candidateTemplate,
  createCandidateAnalyzer,
  type CandidateRequest,
} from "./candidate-analysis-jobs";

let analyze: ReturnType<typeof createCandidateAnalyzer>;
self.onmessage = async ({
  data: { job, dictionary },
}: MessageEvent<CandidateRequest>) => {
  if (dictionary)
    analyze = createCandidateAnalyzer(Lexicon.fromIndex(dictionary));
  try {
    if (job.kind !== "review-draw" || job.input.refill?.size)
      await loadLeaveTable(candidateTemplate(job));
    self.postMessage(analyze(job));
  } catch (error) {
    self.postMessage({ kind: "error", message: error instanceof Error ? error.message : "Could not analyze the move." });
  }
};
