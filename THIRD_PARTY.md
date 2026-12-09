# Data and references

## Wordnik

Bundled `public/dictionaries/wordnik.txt` is the 2021-07-29 word list from https://github.com/wordnik/wordlist, downloaded 2026-11-12. Copyright (c) 2020 Wordnik; MIT license. The complete license is included in `public/dictionaries/WORDNIK-LICENSE.txt`. The application strips quote delimiters and normalizes case when loading the unmodified source file.

## wordfreq

The playing styles use the unmodified English, French, and Italian frequency assets from Robyn Speer's [wordfreq 3.1.1](https://pypi.org/project/wordfreq/3.1.1/). The data is distributed under CC BY-SA 4.0. See the [license and source attributions](public/dictionaries/WORDFREQ-NOTICE.md). The [MessagePack decoder](https://github.com/msgpack/msgpack-javascript) is ISC licensed.

The definition tooltip uses the bundled English and French Wordfreq data and [frequency data for Danish, Dutch, German, Norwegian Bokmål, Norwegian Nynorsk, and Swedish](server/assets/definition-scores/NOTICE.md).

## Linguabase

The shared familiarity table for English Casual and Learner uses the full [Linguabase vocabulary](https://www.linguabase.org/download.html), published under CC0 1.0. See the [normalization and data notice](public/dictionaries/LINGUABASE-NOTICE.md).

## Moby Words II

The bundled public-domain Moby Words II frequency list by Grady Ward (`freq.txt`) comes from [Moby Words II](https://github.com/fordsfords/moby_words_2).

## ENABLE

Bundled `public/dictionaries/enable.txt` is ENABLE1 from https://github.com/dolph/dictionary/blob/master/enable1.txt, downloaded 2026-11-12. ENABLE (Enhanced North American Benchmark Lexicon), originally compiled by M. Cooper and A. Beale, is a public-domain word list. It is not an official current WWF or tournament dictionary.

## Rack leave values

The bundled KLV2 files contain tile combinations and their estimated point values. Woogles’ 2026 tables cover leaves of one to six tiles. See [Woogles’ training methodology and data credits](https://blog.woogles.io/posts/2025-06-02-new-leaves/).

| Source | SHA-256 |
| --- | --- |
| Woogles [NWL23](https://woogles.io/wasm/2026/NWL23.klv2) | `c9526d6e2e4bd7735e9542dc257a337064ee776048c81773625c4bbfb18cb02a` |
| Woogles [CSW24](https://woogles.io/wasm/2026/CSW24.klv2) | `9f3266615444d35bc9fe65f0b456fbbcff96c9dd6018f6361b9d860aaef8290d` |
| Woogles [FRA24](https://woogles.io/wasm/2026/FRA24.klv2) | `193a134f8578d2ba52b4c3febe0e674ceafbbce666e1e329d57e3d5ef4350ff8` |
| Woogles [RD29](https://woogles.io/wasm/2026/RD29.klv2) | `e68134f698b829cffe838cc3c2d434acf51e9c8f1072ff63e3144e5ecbf08136` |
| Woogles [NSF26](https://woogles.io/wasm/2026/NSF26.klv2) | `2f1033be7798fe6ff4a414b235b52e551b2809c26b05d04e90eb44846f3eed0d` |
| Macondo [DSW25](https://github.com/domino14/macondo/blob/ebcd684c632016cded6d4a465f7604f6a3da662d/data/strategy/DSW25/leaves.klv2) | `0685a21db091a9d7d539c44158a2c462ec1b9a01335eb976245eb16c5b2b1c57` |

The DSW25 file is bundled unchanged from Macondo. [Macondo’s GPL-3.0 license](public/licenses/MACONDO-LICENSE.txt).

The `Tilemaxx-*.klv2` tables for Danish, Swedish, and French and Italian Lexulous were generated from sampled moves on Tilemaxx self-play boards. They estimate the point value of keeping a leave and filling the rack from the game’s standard tile distribution. The Lexulous tables cover leaves of up to seven tiles.

Tilemaxx selects NWL23 for US English and CSW24 for UK English from the selected word list when its name identifies the family. Other English lists use the game’s English variant, with US as the default for older saves. Other languages select by ruleset and use the heuristic when the rack size or tile bag differs from the corresponding standard, or when the table has no entry for a leave.

## Private dictionaries

User-provided word lists are stored in `data/dictionaries`, excluded from Git and Docker build context. They retain their original terms. No WOW, CSW, or NWL list is bundled with the source or image.

The optional French list is based on the **Grammalecte 7.7** French spelling dictionary by Olivier R. and contributors. [LetterUnmix's expanded, accent-folded text list and source notices](https://letterunmix.com/sources/) are distributed under the [Mozilla Public License 2.0](https://www.mozilla.org/MPL/2.0/). The list may be imported manually and is stored in `data/dictionaries`.

## Gameplay references

- Scrabble rules: https://instructions.hasbro.com/en-gb/instruction/scrabble-game
- French Scrabble rules and distribution: [FFSc international classic rules](https://www.ffsc.fr/classique.php?page=reglements) and [Michel Duguet's French tile table](https://media.electre-ng.com/extraits/extrait-id/59c90a35e79d158ea169362b8b318a1cd38688f4d670cd257fea4acc80df3ea4.pdf).
- Wordfeud French tile distribution and scoring: [Wordfeud Help](https://wordfeud.com/wfweb/help/).
- Lexulous language choices and English tile bags: [Lexulous dictionary choices](https://forum.lexulous.com/topic/13/dictionary-word-list-choices?page=2) and [Lexulous tile distribution](https://buzz.lexulous.com/posts/tile-distribution). Classic French and Italian tile values and the Italian tile bag are based on the published [Scrabulizer Lexulous designs](https://www.scrabulizer.com/design/lexulous/cheat). The 102-tile French bag was counted from a completed game with the opponent out, including the three tiles in the remaining rack.
- Words With Friends scoring and 35-point bonus: https://zyngasupport.helpshift.com/hc/en/63-words-with-friends-2/faq/10552-words-with-friends-rule-book/
- Super Scrabble rules: https://winning-moves.com/images/SuperScrabbleRulesSheet2.pdf
- Layout reference: https://scrabble-solver.org/ and its published board configurations. No implementation code or artwork was copied from that project. Tilemaxx has its own solver and UI.

Scrabble and Words With Friends names belong to their respective owners. Tilemaxx is an independent personal companion and is not affiliated with them.

## Screenshot recognition

[Tesseract.js](https://github.com/naptha/tesseract.js) and [Tesseract.js-core](https://github.com/naptha/tesseract.js-core) are Apache-2.0 licensed. The English model is supplied by the MIT-licensed [`@tesseract.js-data/eng`](https://github.com/naptha/tessdata) package. `npm run prepare:ocr` copies their browser assets into `public/ocr`; all OCR requests stay on the local server. The screenshot itself stays in the browser. Generated OCR assets are excluded from Git and rebuilt from locked npm dependencies.

`tests/fixtures/board.png` is original synthetic test artwork, generated with `scripts/create-ocr-fixture.ts`. It is not a screenshot from Scrabble GO. Real app screenshots, tile skins and physical iPhone keyboard behavior still need device testing.

## HEIF import

[libheif-js](https://github.com/catdad-experiments/libheif-js) 1.23.5 supplies the local HEIF decoder (LGPL-3.0). Its unmodified WebAssembly build loads only for conversion; no image is sent to a conversion service. Upstream source and build scripts are available in that repository. Package and decoder license notices are copied to `public/ocr/`. `tests/fixtures/board.heic` was generated from our original `board.png` fixture using macOS `sips`.

## Word search

The word filter uses RE2JS for regular expression matching under the MIT license. [Source](https://github.com/le0pard/re2js) · [License and copyright notice](public/licenses/RE2JS-LICENSE.txt).
