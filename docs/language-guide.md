# Tile alphabets for Scrabble and Wordfeud

In Tilemaxx, choose **Scrabble** or **Wordfeud** under **Board layout**, then choose the **Language** for your game. These settings determine the tiles, their values, and the bingo bonus. The selected **Word list** determines which words are playable.

## Tiles and blanks by language

Each row gives the printed letters shared by the two Tilemaxx presets. The extra letters in the blank columns can be played only with a blank in that preset. A blank can also stand for any printed letter and always scores zero. Bag totals include two blanks.

| Language | Printed letters on both platforms | Scrabble blank-only letters | Wordfeud blank-only letters | Bag size, Scrabble / Wordfeud |
| --- | --- | --- | --- | --- |
| Danish | A–P, R–V, X–Z, Æ Ø Å | Q W Ü | None | 100 / 104 |
| Dutch | A–Z | None | None | 102 / 104 |
| German | A–Z, Ä Ö Ü | None | None | 100 / 102 |
| Norwegian | A–P, R–W, Y, Æ Ø Å | Q X Z Ä Ö Ü | Q X Z | 100 / 104 |
| Swedish | A–P, R–V, X–Z, Å Ä Ö | Q W Ü Æ | Q W | 100 / 104 |

Scrabble awards 50 points for placing all seven tiles in one turn. Wordfeud awards 40 points. Individual tile values can differ even when the printed alphabets match. [Wordfeud rules and tile distributions](https://wordfeud.com/wfweb/help/)

## Danish

**Scrabble.** Play `café` as `CAFE`. The E tile can represent É even when that same tile is an ordinary E in a crossing word. Q, W, and Ü each use a blank. If one player goes out with an empty bag, the other player loses twice the value of their remaining rack. [Dansk Scrabbleforening rules](https://scrabbleforening.wordpress.com/wp-content/uploads/2024/10/scrabbleregler-161024.pdf)

**Wordfeud.** Tilemaxx uses the printed alphabet for blank assignments. A shared Danish list can contain words with Q, W, or Ü for use in Scrabble. The M tile is worth 4 points in Wordfeud and 3 in Scrabble. When a player goes out, Wordfeud deducts the remaining rack’s value from the other player and adds that value to the player who went out. [Wordfeud rules and tile distributions](https://wordfeud.com/wfweb/help/)

## Dutch

**IJ takes two squares in both current games.** Play `IJS` as I–J–S. Y has its own tile and spelling. Some older Dutch Scrabble sets included a single IJ tile. The I and J together score 5 points in current tournament Scrabble and 6 in Wordfeud before premiums. [Scrabblebond Nederland on older sets](https://www.scrabblebond.nl/over-wedstrijdscrabble) · [Dutch tournament rules](https://irp.cdn-website.com/d39209a7/files/uploaded/WEDSTRIJD_PUNTENSCRABBLE_REGLEMENT_3.5.pdf#page=1) · [Wordfeud Dutch tile distribution](https://wordfeud.com/wfweb/help/)

**Spelling in Tilemaxx.** Dutch imports through **Word lists** drop accents and internal apostrophes or hyphens. For example, `reünie` becomes `REUNIE`, `auto’s` becomes `AUTOS`, and `mee-eten` becomes `MEEETEN`. Both presets expand the ligature `Ĳ` to `IJ` in whole words. Type I and J separately when entering the rack or board. [Scrabblebond Nederland spelling rules](https://www.scrabblebond.nl/taalreglement)

## German

**Ä, Ö, and Ü each occupy one square** in both presets. During word-list import and lookup, Tilemaxx converts ß and ẞ to two S letters and keeps the umlauts, so `Größe` becomes `GRÖSSE`. Type both S tiles separately on the rack or board. A blank may represent an umlaut, as in an Ö played for zero points. [Scrabble Deutschland spelling rules](https://scrabble-info.de/wp-content/uploads/2026/03/ORZ-20260315.pdf#page=4) · [Wordfeud German tile distribution](https://wordfeud.com/wfweb/help/)

## Norwegian

**Scrabble uses Bokmål.** Æ, Ø, and Å have printed tiles. Q, X, Z, Ä, Ö, and Ü use blanks in Tilemaxx. The app folds accents such as É to an ordinary E, so `moské` becomes `MOSKE`. It keeps Ä, Ö, and Ü as separate letters, including in words such as `SALONGFÄHIG`. [Norsk Scrabbleforbund spelling rules](https://www2.scrabbleforbundet.no/wp-content/uploads/2011/03/regler.pdf#page=2) · [Tournament word rules](https://www2.scrabbleforbundet.no/?page_id=25)

**Wordfeud offers Bokmål and Nynorsk as separate word lists.** The Tilemaxx presets share a bag and scoring, with Q, X, and Z as blank-only additions. Use the playable tile spellings for the selected list. Ø is worth 4 points in Wordfeud and 5 in Scrabble. [Wordfeud manual](https://wordfeud.com/wfweb/help/ios/) · [Norsk Scrabbleforbund tile distributions](https://www2.scrabbleforbundet.no/?page_id=891)

## Swedish

**Tournament Scrabble.** Å, Ä, and Ö have printed tiles. Æ and Ü are separate letters that require blanks, along with Q and W. Play `allé` as `ALLE` and `müsli` as `MÜSLI` with a blank for Ü. Tournament word eligibility follows the Swedish federation’s SAOL rules and supplements. [Svenska Scrabbleförbundet rules](https://scrabbleforbundet.se/regler/)

**Wordfeud Swedish All Forms and Swedish Strict** share a tile bag and scoring. Strict focuses on base forms, and All Forms includes inflections. Choose the list for the variant you’re playing. Both Tilemaxx presets accept Q and W as blanks. [Wordfeud manual](https://wordfeud.com/wfweb/help/ios/) · [Wordfeud dictionaries](https://wordfeud.com/dictionaries/)

## Enter letters and choose a list in Tilemaxx

- Enter each tile separately. On a rack, type `?` for a blank. On a board, select a square and use **Blank** or press **Space** before typing the assigned letter. Enable **Show board and rack letter buttons (e.g. Æ, Ø, Å, Ü)** under **Settings → Browser → Gameplay** to show language-specific letter buttons during board or rack entry and blank assignment buttons during board entry. The setting is off by default.
- Choose **Language for imported list** and upload a UTF-8 file with one playable word per line. A list can be used by either board layout for that language. The active board’s alphabet determines which words can be played with its tiles.
- Set a shared default under **Settings → Server → Default word lists**. Bokmål and Nynorsk each have their own default. For Swedish Strict or All Forms, choose the matching list in **New game** if it differs from your Swedish default. Use the **Word list checker** to check a spelling against an installed list.
