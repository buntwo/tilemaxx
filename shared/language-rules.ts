// Counts and face values are transcribed from the platform rules and national
// association rulebooks. Each entry is letter, count, a colon, then face value.
function tiles(spec: string) {
  const counts: Record<string, number> = { "?": 2 };
  const scores: Record<string, number> = {};
  for (const entry of spec.split(" ")) {
    const [count, score] = entry.slice(1).split(":");
    counts[entry[0]] = Number(count);
    scores[entry[0]] = Number(score);
  }
  return { counts, scores };
}

const wordfeudSwedish = tiles(
  "A9:1 B2:3 C1:8 D5:1 E8:1 F2:3 G3:2 H2:3 I5:1 J1:7 K3:3 L5:2 M3:3 N6:1 O6:2 P2:4 R8:1 S8:1 T9:1 U3:4 V2:3 X1:8 Y1:7 Z1:8 Å2:4 Ä2:4 Ö2:4",
);
const wordfeudNorwegian = tiles(
  "A7:1 B3:4 C1:10 D5:1 E9:1 F4:2 G4:4 H3:3 I6:2 J2:4 K4:3 L5:2 M3:2 N6:1 O4:3 P2:4 R7:1 S7:1 T7:1 U3:4 V3:5 W1:10 Y1:8 Æ1:8 Ø2:4 Å2:4",
);

export const languageRules = {
  "scrabble-da": {
    language: "da",
    label: "Danish",
    ...tiles(
      "A7:1 B4:3 C2:8 D5:2 E9:1 F3:3 G3:3 H2:4 I4:3 J2:4 K4:3 L5:2 M3:3 N6:1 O5:2 P2:4 R6:1 S5:2 T5:2 U3:3 V3:3 X1:8 Y2:4 Z1:8 Æ2:4 Ø2:4 Å2:4",
    ),
    blankOnly: "QWÜ",
    fold: "acute-e",
  },
  "wordfeud-da": {
    language: "da-WF",
    label: "Danish",
    ...tiles(
      "A7:1 B4:3 C2:8 D5:2 E9:1 F3:3 G3:3 H2:4 I4:3 J2:4 K4:3 L5:2 M3:4 N7:1 O5:2 P2:4 R7:1 S6:2 T6:2 U3:3 V3:4 X1:8 Y2:4 Z1:9 Æ2:4 Ø2:4 Å2:4",
    ),
    blankOnly: "",
    fold: "none",
  },
  "scrabble-de": {
    language: "de",
    label: "German",
    ...tiles(
      "A5:1 B2:3 C2:4 D4:1 E15:1 F2:4 G3:2 H4:2 I6:1 J1:6 K2:4 L3:2 M4:3 N9:1 O3:2 P1:4 Q1:10 R6:1 S6:1 T5:1 U6:1 V1:6 W1:3 X1:8 Y1:10 Z1:3 Ä1:6 Ö1:8 Ü1:6",
    ),
    blankOnly: "",
    fold: "german",
  },
  "wordfeud-de": {
    language: "de-WF",
    label: "German",
    ...tiles(
      "A5:1 B2:3 C2:4 D5:1 E14:1 F2:4 G3:2 H4:2 I6:1 J1:6 K2:4 L3:2 M4:3 N9:1 O3:2 P1:5 Q1:10 R6:1 S7:1 T6:1 U6:1 V1:6 W1:3 X1:8 Y1:10 Z1:3 Ä1:6 Ö1:8 Ü1:6",
    ),
    blankOnly: "",
    fold: "german",
  },
  "scrabble-nl": {
    language: "nl",
    label: "Dutch",
    ...tiles(
      "A6:1 B2:3 C2:5 D5:2 E18:1 F2:4 G3:3 H2:4 I4:1 J2:4 K3:3 L3:3 M3:3 N10:1 O6:1 P2:3 Q1:10 R5:2 S5:2 T5:2 U3:4 V2:4 W2:5 X1:8 Y1:8 Z2:4",
    ),
    blankOnly: "",
    fold: "dutch",
  },
  "wordfeud-nl": {
    language: "nl-WF",
    label: "Dutch",
    ...tiles(
      "A7:1 B2:4 C2:5 D5:2 E18:1 F2:4 G3:3 H2:4 I4:2 J2:4 K3:3 L3:3 M3:3 N11:1 O6:1 P2:4 Q1:10 R5:2 S5:2 T5:2 U3:2 V2:4 W2:5 X1:8 Y1:8 Z2:5",
    ),
    blankOnly: "",
    fold: "ij",
  },
  "scrabble-nb": {
    language: "nb",
    label: "Norwegian Bokmål",
    ...tiles(
      "A7:1 B3:4 C1:10 D5:1 E9:1 F4:2 G4:2 H3:3 I5:1 J2:4 K4:2 L5:1 M3:2 N6:1 O4:2 P2:4 R6:1 S6:1 T6:1 U3:4 V3:4 W1:8 Y1:6 Æ1:6 Ø2:5 Å2:4",
    ),
    blankOnly: "QXZÄÖÜ",
    fold: "accents",
  },
  "wordfeud-nb": {
    language: "nb-WF",
    label: "Norwegian Bokmål",
    ...wordfeudNorwegian,
    blankOnly: "QXZ",
    fold: "none",
  },
  "wordfeud-nn": {
    language: "nn-WF",
    label: "Norwegian Nynorsk",
    ...wordfeudNorwegian,
    blankOnly: "QXZ",
    fold: "none",
  },
  "scrabble-sv": {
    language: "sv",
    label: "Tournament Swedish",
    ...tiles(
      "A8:1 B2:4 C1:8 D5:1 E7:1 F2:3 G3:2 H2:2 I5:1 J1:7 K3:2 L5:1 M3:2 N6:1 O5:2 P2:4 R8:1 S8:1 T8:1 U3:4 V2:3 X1:8 Y1:7 Z1:10 Å2:4 Ä2:3 Ö2:4",
    ),
    blankOnly: "QWÜÆ",
    fold: "accents",
  },
  "wordfeud-sv": {
    language: "sv-WF",
    label: "Swedish All Forms",
    ...wordfeudSwedish,
    blankOnly: "QW",
    fold: "none",
  },
  "wordfeud-sv-strict": {
    language: "sv-WF-strict",
    label: "Swedish Strict",
    ...wordfeudSwedish,
    blankOnly: "QW",
    fold: "none",
  },
} as const;

export type LanguageRules = keyof typeof languageRules;
export const languageRuleIds = Object.keys(languageRules) as LanguageRules[];

export function languageRule(rules: string) {
  return Object.hasOwn(languageRules, rules)
    ? languageRules[rules as LanguageRules]
    : undefined;
}
