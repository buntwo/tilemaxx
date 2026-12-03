import { alphabetFor, boardTile } from "./alphabet";
import { extractGlyphs, type Crop, type Pixels } from "./screenshot";
import { readScreenshotPremiums, wordfeudBlank } from "./screenshot-premiums";
import { emptyBoard } from "./model";
import type { Glyph, Recognition } from "./screenshot";

export interface GlyphReading {
  text: string;
  confidence: number;
}

export type GlyphPass = "block" | "character" | "smallCharacter";

export const OCR_TILE_SIZE = 96;

// Scale the binary mask and center it on white. Integer coordinates and
// explicit sampling keep the OCR input independent of canvas interpolation.
export function renderGlyph(
  glyph: Glyph,
  pass: GlyphPass,
): Uint8ClampedArray<ArrayBuffer> {
  const cap = pass === "smallCharacter" ? 40 : 64;
  const scale = Math.min((cap - 4) / glyph.width, cap / glyph.height);
  const width = Math.round(glyph.width * scale);
  const height = Math.round(glyph.height * scale);
  const left = Math.round((OCR_TILE_SIZE - width) / 2);
  const top = Math.round((OCR_TILE_SIZE - height) / 2);
  const data = new Uint8ClampedArray(OCR_TILE_SIZE ** 2 * 4).fill(255);
  for (let y = 0; y < height; y++) {
    const sourceY = Math.max(
      0,
      Math.min(glyph.height - 1, ((y + 0.5) * glyph.height) / height - 0.5),
    );
    const y0 = Math.floor(sourceY);
    const y1 = Math.min(y0 + 1, glyph.height - 1);
    const fy = sourceY - y0;
    for (let x = 0; x < width; x++) {
      const sourceX = Math.max(
        0,
        Math.min(glyph.width - 1, ((x + 0.5) * glyph.width) / width - 0.5),
      );
      const x0 = Math.floor(sourceX);
      const x1 = Math.min(x0 + 1, glyph.width - 1);
      const fx = sourceX - x0;
      const upper =
        glyph.data[(y0 * glyph.width + x0) * 4] * (1 - fx) +
        glyph.data[(y0 * glyph.width + x1) * 4] * fx;
      const lower =
        glyph.data[(y1 * glyph.width + x0) * 4] * (1 - fx) +
        glyph.data[(y1 * glyph.width + x1) * 4] * fx;
      const target = ((top + y) * OCR_TILE_SIZE + left + x) * 4;
      data[target] =
        data[target + 1] =
        data[target + 2] =
          upper * (1 - fy) + lower * fy;
    }
  }
  return data;
}

function normalizeCharacter(text: string, glyph: Glyph): string {
  if (/^[\p{L}]$/u.test(text)) return text.toUpperCase();
  // A single connected ligature is sometimes split into its two components.
  if (glyph.wordfeud && /^ae$/i.test(text) && glyph.width / glyph.height > 0.8) return "Æ";
  if (/^(?:1|\|)$/.test(text) && glyph.width / glyph.height < 0.3) return "I";
  if (
    text === "0" &&
    (glyph.width / glyph.height >= 0.75 ||
      (glyph.wordfeud && glyph.width / glyph.height >= 0.65))
  )
    return "O";
  // OCR can split a wide uppercase letter into repeated cases of itself.
  if (/^([a-z])\1{1,2}$/i.test(text)) return text[0].toUpperCase();
  return "";
}

// Wordfeud's hooked strokes can go unread by the Latin OCR model. Ø has a
// descending ink path from upper right to lower left through the open counter.
function looksLikeSlashedO({ width, height, data }: Glyph) {
  if (width / height < 0.64 || width / height > 1.05) return false;
  let checked = 0;
  let diagonal = 0;
  for (let y = Math.ceil(height * 0.27); y <= height * 0.72; y++) {
    const row = (y * width) * 4;
    const x = Math.round((1 - y / (height - 1)) * (width - 1));
    if (data[row] > 128 || data[row + (width - 1) * 4] > 128) continue;
    if (data[row + x * 4] < 128) diagonal++;
    checked++;
  }
  return checked >= height * 0.3 && diagonal / checked >= 0.8;
}

// Æ has the three right-facing crossbars of an E, with its top and bottom
// left edges separated by the slanted stem of the A.
function looksLikeAE({ width, height, data }: Glyph) {
  if (width / height < 0.76) return false;
  const at = (x: number, y: number) =>
    data[(Math.round(y * (height - 1)) * width + Math.round(x * (width - 1))) * 4] < 128;
  return at(0.87, 0.08) && at(0.87, 0.46) && at(0.87, 0.94) &&
    !at(0.87, 0.28) && !at(0.87, 0.68) &&
    !at(0.15, 0.08) && at(0.15, 0.91) && at(0.52, 0.61);
}

// At small sizes the ring can touch the apex of A. Detect the enclosed white
// center near the top of the combined glyph before offering the OCR suggestion.
function looksLikeRingA({ width, height, data }: Glyph) {
  if (height / width < 1.38) return false;
  const center = Math.round((width - 1) / 2);
  for (let y = 1; y < height * 0.26; y++) {
    const row = y * width * 4;
    if (data[row + center * 4] >= 128 &&
      data[row + (center - 2) * 4] < 128 &&
      data[row + (center + 2) * 4] < 128) return true;
  }
  return false;
}

// On Scrabble GO tiles, a Z has broad top and bottom bars and a single
// right-to-left stroke between them. Tesseract can misread the isolated glyph
// at some raster sizes, so check that structure when OCR is unsure.
function looksLikeZ({ width, height, data }: Glyph): boolean {
  if (width < 8 || width / height < 0.62 || width / height > 1.15) return false;
  let topBar = false;
  let bottomBar = false;
  let firstCenter: number | undefined;
  let lastCenter = 0;
  for (let y = 0; y < height; y++) {
    let left = width;
    let right = -1;
    let ink = 0;
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4] >= 128) continue;
      left = Math.min(left, x);
      right = x;
      ink++;
    }
    const row = (y + 0.5) / height;
    if (row < 0.2) topBar ||= ink >= width * 0.78;
    if (row > 0.8) bottomBar ||= ink >= width * 0.78;
    if (row < 0.25 || row > 0.75) continue;
    if (ink !== right - left + 1 || ink < width * 0.12 || ink > width * 0.55)
      return false;
    const center = (left + right + 1) / (2 * width);
    if (firstCenter === undefined) firstCenter = center;
    else if (center > lastCenter + 0.08) return false;
    lastCenter = center;
  }
  return (
    topBar &&
    bottomBar &&
    firstCenter !== undefined &&
    firstCenter - lastCenter >= 0.26
  );
}

function hasInk(glyph: Glyph, x: number, y: number): boolean {
  return glyph.data[(y * glyph.width + x) * 4] < 128;
}

function rowRuns(glyph: Glyph, fraction: number): number {
  const y = Math.floor(glyph.height * fraction);
  let runs = 0;
  let previous = false;
  for (let x = 0; x < glyph.width; x++) {
    const ink = hasInk(glyph, x, y);
    if (ink && !previous) runs++;
    previous = ink;
  }
  return runs;
}

// These checks corroborate a letter OCR already read. They do not infer a
// letter from the shape alone, since other fonts can use similar shapes.
function shapeAgrees(glyph: Glyph, letter: string): boolean {
  const { width, height } = glyph;
  const aspect = width / height;
  if (height < 14) return false;
  switch (letter) {
    case "I": {
      if (aspect > 0.3) return false;
      let ink = 0;
      for (let i = 0; i < glyph.data.length; i += 4)
        if (glyph.data[i] < 128) ink++;
      return ink >= width * height * 0.85;
    }
    case "V":
      return (
        aspect >= 0.73 &&
        aspect <= 1.13 &&
        [0.18, 0.38].every((row) => rowRuns(glyph, row) === 2) &&
        [0.68, 0.85].every((row) => rowRuns(glyph, row) === 1) &&
        hasInk(glyph, Math.floor(width / 2), Math.floor(height * 0.85))
      );
    case "W":
      return (
        aspect >= 1.33 &&
        [0.18, 0.38].every((row) => rowRuns(glyph, row) === 3) &&
        [0.72, 0.87].every((row) => rowRuns(glyph, row) === 2)
      );
    case "O": {
      if (
        aspect < 0.88 ||
        aspect > 1.16 ||
        ![0.32, 0.48, 0.64, 0.72].every((row) => rowRuns(glyph, row) === 2)
      )
        return false;
      let asymmetry = 0;
      for (let y = 0; y < height; y++)
        for (let x = 0; x < width; x++) {
          const ink = hasInk(glyph, x, y);
          if (ink !== hasInk(glyph, width - 1 - x, y)) asymmetry++;
          if (ink !== hasInk(glyph, x, height - 1 - y)) asymmetry++;
        }
      return asymmetry <= width * height * 0.21;
    }
    default:
      return false;
  }
}

function normalizedMask(glyph: Glyph): Uint8Array {
  const side = 16;
  return Uint8Array.from({ length: side ** 2 }, (_, i) =>
    Number(
      hasInk(
        glyph,
        Math.floor((((i % side) + 0.5) * glyph.width) / side),
        Math.floor(((Math.floor(i / side) + 0.5) * glyph.height) / side),
      ),
    ),
  );
}

interface ReadTile {
  glyph: Glyph;
  letter: string;
  confidence: number;
}

interface GlyphReference {
  letter: string;
  aspect: number;
  mask: Uint8Array;
}

// A second copy of the same glyph on this board can corroborate a weak read.
// Require a close match and rule out similarly close reads of another letter.
function matchesBoardReference(
  tile: ReadTile,
  references: readonly GlyphReference[],
): boolean {
  const { glyph, letter } = tile;
  const mask = normalizedMask(glyph);
  let same = Infinity;
  let other = Infinity;
  for (const reference of references) {
    if (Math.abs(glyph.width / glyph.height - reference.aspect) > 0.12)
      continue;
    let differences = 0;
    for (let i = 0; i < mask.length; i++)
      if (mask[i] !== reference.mask[i]) differences++;
    if (reference.letter === letter) same = Math.min(same, differences);
    else other = Math.min(other, differences);
  }
  return same <= 21 && other >= same + 15;
}

export async function readGlyphs(
  glyphs: readonly Glyph[],
  size: number,
  read: (glyph: Glyph, pass: GlyphPass) => Promise<GlyphReading>,
  progress: (completed: number, total: number) => void,
  check: () => void,
  rules = "scrabble",
): Promise<Recognition> {
  const board = emptyBoard(size);
  const { letters, code } = alphabetFor(rules);
  const accented = /[^A-Z]/.test(letters);
  const uncertain: number[] = [];
  const tiles: ReadTile[] = [];
  for (const [i, glyph] of glyphs.entries()) {
    check();
    progress(i + 1, glyphs.length);
    const primary = await read(glyph, "block");
    check();
    const text = primary.text.trim().normalize("NFC");
    let letter = code(text) >= 0 ? text : "";
    let confidence = primary.confidence;
    if ((glyph.warmTile || accented) && (!letter || confidence < 65)) {
      const fallback = await read(glyph, "character");
      check();
      const fallbackText = fallback.text.trim();
      const candidate = normalizeCharacter(fallbackText, glyph);
      // A plain vertical I can score poorly even when OCR sees a vertical bar.
      const minConfidence =
        fallbackText === "|" && candidate === "I" && !letter ? 40 : 55;
      if (
        code(candidate) >= 0 &&
        fallback.confidence >= minConfidence &&
        (!letter || fallback.confidence > confidence)
      ) {
        letter = candidate;
        confidence = fallback.confidence;
      }
    }
    if ((glyph.warmTile || accented) && !letter) {
      const smaller = await read(glyph, "smallCharacter");
      check();
      if (smaller.confidence >= 60) {
        const candidate = normalizeCharacter(smaller.text.trim(), glyph);
        if (code(candidate) >= 0) letter = candidate;
        // A reading only visible at this scale needs corroboration.
        confidence = Math.min(smaller.confidence, 74);
      }
    }
    if (glyph.warmTile && (!letter || confidence < 75) && looksLikeZ(glyph)) {
      letter = "Z";
      // Keep the review mark for shape-based readings.
      confidence = Math.min(confidence, 74);
    }
    // A slightly clipped V can produce a zero-confidence J. A real J
    // has just one stroke across the upper rows.
    const correctedV =
      glyph.warmTile &&
      letter === "J" &&
      confidence < 40 &&
      shapeAgrees(glyph, "V");
    if (correctedV) letter = "V";
    if (glyph.wordfeud) {
      if (code("Ø") >= 0 && confidence < 85 && (!letter || letter === "O") && looksLikeSlashedO(glyph)) {
        letter = "Ø";
        confidence = Math.min(confidence, 74);
      } else if (letter !== "Æ" && code("Æ") >= 0 && looksLikeAE(glyph)) {
        letter = "Æ";
        confidence = Math.min(confidence, 74);
      }
    }
    const marked = letter === "A" && (glyph.diacritic === "ring" || looksLikeRingA(glyph)) ? "Å"
      : glyph.diacritic === "diaeresis" && /^[AOU]$/.test(letter)
        ? letter.normalize("NFD").concat("\u0308").normalize("NFC")
        : "";
    if (marked && code(marked) >= 0) {
      letter = marked;
      confidence = Math.min(confidence, 74);
    }
    // Wordfeud/Scrabble GO distinguish blanks by appearance. A letter permitted
    // only on blanks also has an unambiguous tile type when recognized.
    if (letter) {
      const blank = glyph.assignedBlank || !boardTile(letter, rules);
      const placed = blank ? letter.toLowerCase() : letter;
      if (boardTile(placed, rules)) board[glyph.index] = placed;
    }
    tiles.push({ glyph, letter, confidence });
  }
  const references = tiles
    .filter(
      ({ glyph, letter, confidence }) =>
        glyph.warmTile && letter && confidence >= 85,
    )
    .map(({ glyph, letter }) => ({
      letter,
      aspect: glyph.width / glyph.height,
      mask: normalizedMask(glyph),
    }));
  for (const tile of tiles) {
    const { glyph, letter, confidence } = tile;
    const mixedInk =
      glyph.blueInkFraction > 0.15 && glyph.blueInkFraction < 0.85;
    if (
      !board[glyph.index] ||
      (accented && (glyph.diacritic || "AEOU".includes(letter))) ||
      mixedInk ||
      (confidence < 75 &&
        !(
          glyph.warmTile &&
          ((confidence >= 40 && shapeAgrees(glyph, letter)) ||
            matchesBoardReference(tile, references))
        ))
    )
      uncertain.push(glyph.index);
  }
  return { board, uncertain, candidates: glyphs.length };
}

export function prepareScreenshotRecognition(pixels: Pixels, crop: Crop, size: number, rules?: string) {
  const glyphs = extractGlyphs(pixels, crop, size, /[ÄÅÖÜ]/.test(alphabetFor(rules).letters));
  const premiums = readScreenshotPremiums(pixels, crop, size, new Set(glyphs.map(({ index }) => index)));
  if (premiums?.style === "wordfeud") {
    for (const glyph of glyphs) {
      glyph.wordfeud = true;
      glyph.assignedBlank = wordfeudBlank(pixels, crop, size, glyph.index);
    }
  }
  return { glyphs, premiums };
}
