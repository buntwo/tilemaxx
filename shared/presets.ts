import { languageRuleIds, languageRules, type LanguageRules } from "./language-rules";
import {
  defaultEnglishVariant,
  englishVariants,
  gameWordLanguage,
  RULE_NAMES,
  type BoardTemplate,
  type EnglishVariant,
  type Premium,
  type Rules,
} from "./model";
import { getTileCounts } from "./tile-pool";

export const gameLanguageLabels = {
  en: "English",
  "en-US": "US English",
  "en-GB": "UK English",
  fr: "French",
  it: "Italian",
  da: "Danish (Scrabble)", "da-WF": "Danish (Wordfeud)",
  de: "German (Scrabble)", "de-WF": "German (Wordfeud)",
  nl: "Dutch (Scrabble)", "nl-WF": "Dutch (Wordfeud)",
  nb: "Norwegian Bokmål (Scrabble)", "nb-WF": "Norwegian Bokmål (Wordfeud)",
  nn: "Norwegian Nynorsk", "nn-WF": "Norwegian Nynorsk (Wordfeud)",
  sv: "Tournament Swedish (Scrabble)", "sv-WF": "Swedish All Forms (Wordfeud)",
  "sv-WF-strict": "Swedish Strict (Wordfeud)",
} as const;
export type GameLanguage = keyof typeof gameLanguageLabels;
export const gameLanguages = Object.keys(gameLanguageLabels) as GameLanguage[];

export const wordListLanguageAliases = {
  "da-WF": "da",
  "de-WF": "de",
  "nl-WF": "nl",
  "nb-WF": "nb",
  "nn-WF": "nn",
  "sv-WF": "sv",
  "sv-WF-strict": "sv",
} as const;

type LanguageAlias = keyof typeof wordListLanguageAliases;
export type WordListLanguage = Exclude<GameLanguage, LanguageAlias>;

export function wordListLanguage(language: GameLanguage): WordListLanguage {
  return wordListLanguageAliases[language as LanguageAlias] ?? (language as WordListLanguage);
}

export function gameLanguageVariant(language: GameLanguage, englishVariant?: EnglishVariant): GameLanguage {
  return language === "en" ? englishVariant ?? defaultEnglishVariant : language;
}

export function gameLanguageCode(language: GameLanguage | undefined, englishVariant?: EnglishVariant) {
  if (!language) return;
  if (language === "sv-WF-strict") return "SV-STRICT";
  return wordListLanguage(gameLanguageVariant(language, englishVariant)).toUpperCase();
}

export const wordListLanguageLabels: Record<WordListLanguage, string> = {
  en: gameLanguageLabels.en,
  "en-US": gameLanguageLabels["en-US"],
  "en-GB": gameLanguageLabels["en-GB"],
  fr: gameLanguageLabels.fr,
  it: gameLanguageLabels.it,
  da: "Danish",
  de: "German",
  nl: "Dutch",
  nb: "Norwegian Bokmål",
  nn: "Norwegian Nynorsk",
  sv: "Swedish",
};
export const wordListLanguages = Object.keys(wordListLanguageLabels) as WordListLanguage[];

// Library import accepts spellings understood by any preset for the language.
export const wordListImportRules = {
  en: undefined,
  fr: undefined,
  it: undefined,
  da: "scrabble-da",
  de: "scrabble-de",
  nl: "scrabble-nl",
  nb: "scrabble-nb",
  nn: "wordfeud-nn",
  sv: "scrabble-sv",
} as const satisfies Record<Exclude<WordListLanguage, "en-US" | "en-GB">, LanguageRules | undefined>;

type LanguageOption = { id: GameLanguage; label: string; rules: Rules };

function englishOptions(rules: Rules): LanguageOption[] {
  return englishVariants.map((id) => ({ id, label: gameLanguageLabels[id], rules }));
}

const lexulousLanguages: readonly LanguageOption[] = [
  ...englishOptions("lexulous"),
  { id: "fr", label: gameLanguageLabels.fr, rules: "lexulous-fr" },
  { id: "it", label: gameLanguageLabels.it, rules: "lexulous-it" },
];

function languageOptions(platform: "scrabble" | "wordfeud"): LanguageOption[] {
  return languageRuleIds.filter((rules) => rules.startsWith(platform + "-")).map((rules) => {
    const { label, language: id } = languageRules[rules];
    return { id, label, rules };
  });
}

const boardLanguages: ReadonlyMap<string, readonly LanguageOption[]> =
  new Map([
    ["scrabble", [
      ...englishOptions("scrabble"),
      ...languageOptions("scrabble"),
    ]],
    ["lexulous", lexulousLanguages],
    ["super-lexulous", lexulousLanguages],
    [
      "wordfeud",
      [
        ...englishOptions("wordfeud"),
        { id: "fr", label: gameLanguageLabels.fr, rules: "wordfeud-fr" },
        ...languageOptions("wordfeud"),
      ],
    ],
  ]);

export function boardLanguageOptions(template: BoardTemplate | undefined) {
  if (!template) return;
  return boardLanguages.get(template.id) ??
    (gameWordLanguage(template.rules) === "en" ? englishOptions(template.rules) : undefined);
}

export function boardLanguageOption(template: BoardTemplate, language: GameLanguage) {
  const options = boardLanguageOptions(template);
  return options?.find(({ id }) => id === gameLanguageVariant(language)) ??
    options?.find(({ id }) => wordListLanguage(id) === language);
}

export function templateForLanguage(
  template: BoardTemplate,
  language: GameLanguage,
): BoardTemplate {
  const rules = boardLanguageOption(template, language)?.rules;
  if (!rules || rules === template.rules) return template;
  return {
    ...template,
    rules,
    tileCounts: getTileCounts({ id: template.id, rules }),
  };
}

function board(
  id: string,
  name: string,
  size: number,
  placements: Partial<Record<Premium, number[][]>>,
  {
    rules = "scrabble",
    rackSize = 7,
    bingo = 50,
    additionalBonuses,
  }: Partial<
    Pick<BoardTemplate, "rules" | "rackSize" | "bingo" | "additionalBonuses">
  > = {},
): BoardTemplate {
  const premiums: Premium[] = Array(size * size).fill("");
  for (const [premium, coordinates] of Object.entries(placements))
    for (const [r, c] of coordinates!)
      premiums[r * size + c] = premium as Premium;
  return {
    id,
    name,
    size,
    premiums,
    start: Math.floor(size / 2) * size + Math.floor(size / 2),
    rackSize,
    bingo,
    ...(additionalBonuses && { additionalBonuses }),
    rules,
    tileCounts: getTileCounts({ id, rules }),
    builtin: true,
  };
}
function reflect(size: number, points: number[][]): number[][] {
  const unique = new Map<string, number[]>();
  for (const [r, c] of points)
    for (const [a, b] of [
      [r, c],
      [c, r],
    ])
      for (const x of [a, size - 1 - a])
        for (const y of [b, size - 1 - b]) unique.set(`${x},${y}`, [x, y]);
  return [...unique.values()];
}
const scrabblePremiums = {
  TW: reflect(15, [
    [0, 0],
    [0, 7],
  ]),
  DW: reflect(15, [
    [1, 1],
    [2, 2],
    [3, 3],
    [4, 4],
    [7, 7],
  ]),
  TL: reflect(15, [
    [1, 5],
    [5, 5],
  ]),
  DL: reflect(15, [
    [0, 3],
    [2, 6],
    [3, 7],
    [6, 6],
  ]),
};

export const PRESETS: BoardTemplate[] = [
  board("scrabble", RULE_NAMES.scrabble, 15, scrabblePremiums),
  board(
    "wwf",
    RULE_NAMES.wwf,
    15,
    {
      TW: reflect(15, [[0, 3]]),
      DW: reflect(15, [
        [1, 7],
        [4, 4],
      ]),
      TL: reflect(15, [
        [0, 6],
        [3, 5],
      ]),
      DL: reflect(15, [
        [1, 2],
        [2, 6],
        [6, 6],
        [5, 7],
      ]),
    },
    { rules: "wwf", bingo: 35 },
  ),
  board("super", "Super Scrabble", 21, {
    QW: reflect(21, [[0, 0]]),
    TW: reflect(21, [
      [0, 7],
      [3, 3],
      [3, 10],
    ]),
    DW: reflect(21, [
      [1, 1],
      [1, 8],
      [2, 2],
      [2, 9],
      [4, 4],
      [5, 5],
      [6, 6],
      [7, 7],
      [10, 10],
    ]),
    QL: reflect(21, [[2, 5]]),
    TL: reflect(21, [
      [1, 4],
      [4, 8],
      [8, 8],
    ]),
    DL: reflect(21, [
      [0, 3],
      [0, 10],
      [3, 6],
      [5, 9],
      [6, 10],
      [9, 9],
    ]),
  }),
  board(
    "wordfeud",
    RULE_NAMES.wordfeud,
    15,
    {
      TW: reflect(15, [[0, 4]]),
      DW: reflect(15, [
        [2, 2],
        [3, 7],
        [4, 4],
      ]),
      TL: reflect(15, [
        [0, 0],
        [1, 5],
        [3, 3],
        [5, 5],
      ]),
      DL: reflect(15, [
        [0, 7],
        [1, 1],
        [2, 6],
        [4, 6],
      ]),
    },
    { rules: "wordfeud", bingo: 40 },
  ),
  board(
    "crossplay",
    RULE_NAMES.crossplay,
    15,
    {
      TW: reflect(15, [[0, 3]]),
      DW: reflect(15, [
        [1, 1],
        [3, 7],
      ]),
      TL: reflect(15, [
        [0, 0],
        [1, 6],
        [4, 5],
      ]),
      DL: reflect(15, [
        [0, 7],
        [2, 4],
        [3, 3],
        [5, 7],
      ]),
    },
    { rules: "crossplay", bingo: 40 },
  ),
  board(
    "lexulous",
    RULE_NAMES.lexulous,
    15,
    {
      TW: reflect(15, [
        [0, 0],
        [0, 7],
      ]),
      DW: reflect(15, [
        [1, 2],
        [3, 4],
        [7, 7],
      ]),
      TL: reflect(15, [[2, 5]]),
      DL: reflect(15, [
        [0, 3],
        [1, 6],
        [5, 6],
      ]),
    },
    { rules: "lexulous", rackSize: 8, additionalBonuses: { 7: 40 } },
  ),
  // Premium positions and tile bag verified from the user's 2026-11-17 screenshots.
  board(
    "super-lexulous",
    "Super Lexulous",
    21,
    {
      QW: reflect(21, [[0, 0]]),
      TW: reflect(21, [
        [0, 7],
        [3, 3],
        [3, 10],
      ]),
      DW: reflect(21, [
        [1, 1],
        [1, 8],
        [2, 2],
        [2, 9],
        [4, 5],
        [6, 7],
        [10, 10],
      ]),
      QL: reflect(21, [[2, 5]]),
      TL: reflect(21, [
        [1, 4],
        [5, 8],
      ]),
      DL: reflect(21, [
        [0, 3],
        [0, 10],
        [3, 6],
        [4, 9],
        [8, 9],
      ]),
    },
    { rules: "lexulous", rackSize: 8, additionalBonuses: { 7: 40 } },
  ),
];
