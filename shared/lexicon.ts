import { alphabetFor, LATIN_LETTERS, normalizeWord, playableWord } from "./alphabet";
import { languageRule } from "./language-rules";

function unquoteWordListLine(line: string) {
  return line.trim().replace(/^"|"$/g, "");
}

function wordListEntry(trimmed: string, variant?: string) {
  // Legacy lists can contain trailing commentary separated by whitespace.
  return variant ? normalizeWord(trimmed, variant) : trimmed.split(/\s+/, 1)[0].toUpperCase();
}

export function parseWordList(text: string, rules = "scrabble") {
  const words = new Set<string>();
  const examples: number[] = [];
  const variant = languageRule(rules);
  const { code } = alphabetFor(rules);
  let rejected = 0;
  let outOfRange = 0;
  let duplicates = 0;
  for (const [index, line] of text.split(/\r?\n/).entries()) {
    const trimmed = unquoteWordListLine(line);
    if (!trimmed) continue;
    const word = wordListEntry(trimmed, variant && rules);
    if (!(variant ? playableWord(word, rules) : /^[A-Z]{2,25}$/.test(word))) {
      const outsideLengthRange = word.length === 1 || word.length > 25;
      if (outsideLengthRange && (variant ? [...word].every((letter) => code(letter) >= 0) : /^[A-Z]+$/.test(word))) {
        outOfRange++;
      } else {
        rejected++;
        if (examples.length < 5) examples.push(index + 1);
      }
    } else if (words.has(word)) {
      duplicates++;
    } else {
      words.add(word);
    }
  }
  return { words: [...words].sort(), rejected, outOfRange, duplicates, examples };
}

export function parseWords(text: string, rules = "scrabble"): string[] {
  if (languageRule(rules)) return parseWordList(text, rules).words;
  return [...new Set(text.split(/\r?\n/).map((line) =>
    wordListEntry(unquoteWordListLine(line)),
  ).filter((word) => /^[A-Z]{2,25}$/.test(word)))].sort();
}

/** Check one normalized spelling without sorting or retaining a second word list. */
export function wordListContains(text: string, word: string, rules = "scrabble") {
  if (!playableWord(word, rules)) return false;
  const variant = languageRule(rules) && rules;
  let start = 0;
  while (start < text.length) {
    const newline = text.indexOf("\n", start);
    const end = newline === -1 ? text.length : newline;
    if (wordListEntry(unquoteWordListLine(text.slice(start, end)), variant) === word) return true;
    start = end + 1;
  }
  return false;
}

export function edgeOffset(mask: number, letter: number) {
  return letter === 31 ? 0 : popcount(mask >>> (letter + 1));
}

export function popcount(bits: number): number {
  bits -= (bits >>> 1) & 0x55555555;
  bits = (bits & 0x33333333) + ((bits >>> 2) & 0x33333333);
  return (((bits + (bits >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

export type LexiconIndex = Pick<Lexicon, "first" | "mask" | "terminal" | "maxTail" | "count"> & { rules?: string };

/** A DAWG with shared outgoing blocks, in descending letter order.
 * Each array entry describes an incoming edge's target; index zero is the root.
 * Terminal flags stay on entries so otherwise identical continuations can share.
 */
export class Lexicon {
  readonly first: Int32Array;
  readonly mask: Int32Array;
  readonly terminal: Uint8Array;
  readonly maxTail: Uint8Array;
  readonly count: number;

  readonly rules: string;
  declare readonly alphabet: ReturnType<typeof alphabetFor>;

  static fromIndex(index: LexiconIndex): Lexicon {
    const lexicon = Object.assign(Object.create(Lexicon.prototype) as Lexicon, index, {
      rules: index.rules ?? "scrabble",
    });
    Object.defineProperty(lexicon, "alphabet", { value: alphabetFor(lexicon.rules) });
    return lexicon;
  }

  constructor(words: string[], rules = "scrabble") {
    Object.defineProperty(this, "alphabet", { value: alphabetFor(rules) });
    this.rules = this.alphabet.rules;
    const { codeAt, letters: alphabetLetters } = this.alphabet;
    const latin = alphabetLetters === LATIN_LETTERS;
    const capacity = 1 + words.reduce((n, w) => n + w.length, 0);
    const first = new Int32Array(capacity),
      next = new Int32Array(capacity);
    const letters = new Uint8Array(capacity),
      terminal = new Uint8Array(capacity);
    let used = 1,
      previous = "";
    const path = [0];
    // Sorted words let construction append only the part after the shared prefix.
    for (const word of [...words].sort()) {
      let prefix = 0;
      while (prefix < word.length && previous[prefix] === word[prefix])
        prefix++;
      path.length = prefix + 1;
      for (let i = prefix; i < word.length; i++) {
        const parent = path[i],
          node = used++;
        const code = latin ? word.charCodeAt(i) - 65 : codeAt(word, i);
        if (code < 0 || code >= alphabetLetters.length) throw new Error("Word contains a tile outside the lexicon alphabet.");
        letters[node] = code;
        next[node] = first[parent];
        first[parent] = node;
        path.push(node);
      }
      terminal[path[word.length]] = 1;
      previous = word;
    }
    // Intern identical suffix states, from leaves toward the root. Terminal
    // status belongs to the incoming edge, so accepting/nonaccepting states
    // can share the same outgoing block (Appel & Jacobson, 1988).
    const groups = new Map<string, number>();
    const canonical = new Int32Array(used);
    const representatives: number[] = [];
    const tails: number[] = [];
    const offsets: number[] = [];
    let edges = 1; // Reserve index zero for the root / missing-child sentinel.
    for (let node = used - 1; node >= 0; node--) {
      let signature = "",
        tail = 0,
        count = 0;
      for (let child = first[node]; child; child = next[child]) {
        signature += `${letters[child]}:${terminal[child]}:${canonical[child]},`;
        tail = Math.max(tail, 1 + tails[canonical[child]]);
        count++;
      }
      let group = groups.get(signature);
      if (group === undefined) {
        group = representatives.length;
        groups.set(signature, group);
        representatives.push(node);
        tails.push(tail);
        offsets.push(edges);
        edges += count;
      }
      canonical[node] = group;
    }
    this.first = new Int32Array(edges);
    this.mask = new Int32Array(edges);
    this.terminal = new Uint8Array(edges);
    this.maxTail = new Uint8Array(edges);
    this.count = words.length;
    const masks = new Int32Array(representatives.length);
    for (let group = 0; group < representatives.length; group++) {
      for (
        let child = first[representatives[group]];
        child;
        child = next[child]
      )
        masks[group] |= 1 << letters[child];
    }
    const write = (index: number, node: number) => {
      const group = canonical[node];
      this.first[index] = offsets[group];
      this.mask[index] = masks[group];
      this.terminal[index] = terminal[node];
      this.maxTail[index] = tails[group];
    };
    write(0, 0);
    for (let group = 0; group < representatives.length; group++) {
      let index = offsets[group];
      for (
        let child = first[representatives[group]];
        child;
        child = next[child]
      )
        write(index++, child);
    }
  }

  toIndex(): LexiconIndex {
    const { first, mask, terminal, maxTail, count, rules } = this;
    return { first, mask, terminal, maxTail, count, rules };
  }

  /** Enumerate the indexed words without retaining a second full word list. */
  *words(): Generator<string> {
    const { first, mask, terminal, alphabet: { letters } } = this;
    function* visit(node: number, prefix: string): Generator<string> {
      if (terminal[node]) yield prefix;
      let child = first[node];
      for (let bits = mask[node]; bits; child++) {
        const code = 31 - Math.clz32(bits);
        bits ^= 1 << code;
        yield* visit(child, prefix + letters[code]);
      }
    }
    yield* visit(0, "");
  }

  child(node: number, letter: number): number {
    if (letter < 0 || letter >= this.alphabet.count) return 0;
    const mask = this.mask[node];
    return mask & (1 << letter)
      ? this.first[node] + edgeOffset(mask, letter)
      : 0;
  }

  private follow(node: number, text: string): number {
    for (let i = 0; i < text.length; i++) {
      node = this.child(node, this.alphabet.codeAt(text, i));
      if (!node) break;
    }
    return node;
  }

  has(word: string): boolean {
    const node = this.follow(0, this.rules === "scrabble" ? word.toUpperCase() : normalizeWord(word, this.rules));
    return (node !== 0 || word.length === 0) && !!this.terminal[node];
  }

  /** Letters that make a word when inserted between two fixed strings. */
  crossMask(prefix: string, suffix: string): number {
    const node = this.follow(0, prefix);
    if (prefix && !node) return 0;
    let allowed = 0,
      child = this.first[node];
    for (let bits = this.mask[node]; bits; child++) {
      const bit = 1 << (31 - Math.clz32(bits));
      const end = this.follow(child, suffix);
      if (end && this.terminal[end]) allowed |= bit;
      bits ^= bit;
    }
    return allowed;
  }
}
