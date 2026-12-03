import { alphabetFor } from "../shared/alphabet";
import type { Worker } from "tesseract.js";
import { emptyBoard } from "../shared/model";
import {
  OCR_TILE_SIZE,
  prepareScreenshotRecognition,
  readGlyphs,
  renderGlyph,
  type GlyphPass,
} from "../shared/screenshot-ocr";
import {
  type Crop,
  type Recognition,
} from "../shared/screenshot";

export async function recognizeBoard(
  image: HTMLImageElement,
  crop: Crop,
  size: number,
  progress: (text: string) => void,
  signal: AbortSignal,
  rules?: string,
): Promise<Recognition> {
  const check = () => {
    if (signal.aborted) throw new DOMException("Cancelled", "AbortError");
  };
  check();
  const canvas = document.createElement("canvas");
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(image, 0, 0);
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const { glyphs, premiums } = prepareScreenshotRecognition(pixels, crop, size, rules);
  if (!glyphs.length)
    return { board: emptyBoard(size), uncertain: [], candidates: 0, premiums };
  progress("Loading letter recognition…");
  const { createWorker, PSM } = await import("tesseract.js");
  check();
  let worker: Worker | undefined;
  const cancel = () => {
    void worker?.terminate();
  };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    const engine = (worker = await createWorker("eng", 1, {
      workerPath: "/ocr/worker.min.js",
      corePath: "/ocr",
      langPath: "/ocr",
      logger: (m) => {
        if (!signal.aborted && m.status === "loading language traineddata")
          progress("Loading letter recognition…");
      },
    }));
    check();
    let mode: GlyphPass | undefined;
    const tile = document.createElement("canvas");
    tile.width = tile.height = OCR_TILE_SIZE;
    const tc = tile.getContext("2d")!;
    const result = await readGlyphs(
      glyphs,
      size,
      async (g, pass) => {
        const nextMode = pass === "block" ? "block" : "character";
        if (mode !== nextMode) {
          await engine.setParameters({
            user_defined_dpi: "300",
            tessedit_char_whitelist:
              pass === "block" ? alphabetFor(rules).letters : "",
            tessedit_pageseg_mode:
              pass === "block" ? PSM.SINGLE_BLOCK : PSM.SINGLE_CHAR,
          });
          mode = nextMode;
        }
        tc.putImageData(
          new ImageData(renderGlyph(g, pass), OCR_TILE_SIZE, OCR_TILE_SIZE),
          0,
          0,
        );
        const { data } = await engine.recognize(tile);
        return data;
      },
      (completed, total) => progress(`Reading tile ${completed} of ${total}…`),
      check,
      rules,
    );
    return { ...result, premiums };
  } finally {
    signal.removeEventListener("abort", cancel);
    await worker?.terminate();
  }
}
