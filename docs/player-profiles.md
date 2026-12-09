# Playing styles

Choose **Casual**, **Learner**, or **Strong** in the **Playing style** menu in Possible moves to see placements sampled from the moves that profile might notice. Analyze uses the same move-spotting models for opponent replies. The game's selected dictionary determines which moves are legal. The saved game rules select English, French, or Italian wordfreq data. French and Italian spellings fold accents and ligatures to match board tiles.

Both styles compare up to three words while tiles remain in the bag and up to six in the known-rack endgame. **Casual** has a ten-point appeal half-life. **Learner** has a three-point half-life.

In English games, **Casual** knows the hand-picked two- and three-letter Scrabble favorites it shares with Learner, plus legal spellings with a Linguabase familiarity score of at least 90. For the other scored spellings below 90, its chance of knowing a spelling halves every 2.5 familiarity points.

**Learner** knows legal spellings with a familiarity score of at least 80. Below 80, the chance of knowing a spelling halves every five familiarity points. Learner knows its short Scrabble favorites and the legal twos from installed WOW24 and CSW24 lists. If neither list is installed, it knows the active list's twos. Import WOW24 to give its threes the additional 50% study chance. Each style keeps its vocabulary decisions consistent across turns, resamples, main words, and crosses in a game. [Data source](../public/dictionaries/LINGUABASE-NOTICE.md)

Offline setup downloads the compact familiarity table for each English word list used by an offline game. Casual and Learner share the table and are ready to use when the game is **Available offline**.

## Solo playing styles

In solo games, **Casual**, **Learner**, and **Strong**
sample the plays the model spots using points, word familiarity, and rack
leave. The solo versions evaluate your own board and rack.

- **Greedy Bingo** takes a bingo when available and ranks placements by the
  chance of a legal bingo after you refill. The check uses the resulting board,
  including letters you can play through.
- **Score Lookahead** ranks by your score now plus expected points on your next
  two turns. It screens promising scores and leaves, then checks the second
  future turn for up to six finalists. It plays the highest-scoring simulated
  first move, breaking ties by rack leave, before drawing again.
- **Bingo & Triple Words** takes a bingo when available. It ranks placements by
  your current score plus 80 times the chance of a legal bingo next turn,
  with up to 10 points added or subtracted for changes to unused triple-word
  lanes. The lane check favors room for longer plays and accounts for
  restrictive crosses. Using the triple-word square incurs no lane penalty.
  The lane adjustment fades from 28 to 7 tiles left in the bag.

Choose **Run Greedy Bingo**, **Run Score Lookahead**, or
**Run Bingo & Triple Words** to start. All three share sampled refills across
candidates and count every possible draw order with up to two tiles in the bag.
Use **Utility breakdown** for an individual recommendation.
If the search pauses, **Run another 10 seconds** continues it.

## Premium Lookahead

In solo and two-player games, choose **Premium Lookahead** under **Playing style**
and select **Run Premium Lookahead**. It compares high-scoring plays, plays with
different rack leaves, and placements that open a lane through multiple unused
premium squares. It uses the premiums and tile values on the current board.

It ranks setup plays by the average of your highest single-play score across your
next two turns after the setup. In two-player games, it gives equal weight to up
to five first replies per tile deal and picks the strongest modeled reply on
the second opponent turn. It ranks opponent replies by score plus rack leave.
The **Utility breakdown** shows the setup score and the highest future play
found. **Future Best** in the score column shows the same highest score.
Preview a move to see one simulated continuation, including the draws and
replies that lead to the high score. Pin the move and select a turn to preview
its placement and score breakdown. Choose **All moves** to see the
highest scores available now.

## Bingo Mercenary

Choose **Bingo Mercenary** in Possible moves and select **Run Bingo Mercenary** for the current position. This browser remembers your first run for that game, including after reloads and game switches. A fresh **Find moves** search starts the simulation automatically when you open Bingo Mercenary. The progress counter shows the stage number followed by the number of moves checked. Utility adds 75% of the current score for an ordinary play or the full score for a bingo, plus the average score of the best legal bingo on the following turn. The current score already includes any bingo bonus. Each future turn without a bingo contributes zero. Each run has a 10-second budget. **Run another 10 seconds** resumes the same search, keeping completed deals and any provisional rankings.

The search screens up to 96 placements drawn from high-scoring plays, promising leaves, premium-square lanes, and immediate bingos. The board-first shortlist gets up to 20 slots. A shallow opponent-reply check, premium lanes, and the highest bingos found can add candidates for a total of up to 36. The highest bingos found also earn places in deeper analysis. The reply model picks the highest score plus rack-leave value and passes when there is no legal placement. Finalists receive up to 512 shared deals, with a checkpoint at 256. Exact searches can expand beyond the usual shortlist when they fit the work limit. The utility breakdown shows the number of deals checked, the chance of a bingo after the reply, its average score when available, and the highest bingo found.

Once the sampled ranking is ready, **Run another 10 seconds** checks **High-ceiling setups** without reordering the main results. This pass enumerates small refill pools, looks up words in promising premium lanes for larger pools, and checks reply-created lanes for small pools with one-tile refills. It can show up to six setups for 100-point or higher bingos. Each setup shows the draw and the chance of scoring that bingo after the modeled reply. The opponent's lane and blocking odds are conditional on that draw. A reply that supplies a board letter can open a bingo that was unavailable after your setup alone.

## Bingo Tactician

Select **Bingo Tactician** and choose **Run Bingo Tactician**. It uses the same opponent reply model and current-play weights as Bingo Mercenary. It subtracts the expected opponent reply score and credits 75% of the expected best ordinary follow-up score on deals without a bingo. Deals that end the game earn no follow-up credit. Up to five finalists receive ordinary follow-up analysis.

Bingo Tactician also scores the change in usable bingo lanes across four shared replies. It gives more credit to windows with flexible cross-checks, including plays through existing letters. The lane change is weighted by 8 at a next-turn bingo chance of 10% or lower across the best finalist. The weight tapers to zero at 40%. The lane term applies with at least 12 tiles in the bag and is capped at 10 points in either direction.

Both styles enumerate exact tile deals with up to two tiles in the bag and sample deals with three or more. They run on demand in 10-second slices and keep their rankings separate. After you select **Run** once, the next fresh **Find moves** search starts one slice automatically when you open that style. This applies separately to each game and style in this browser. Use the **Utility breakdown** to see which terms apply to each recommendation.

## Master

Choose **Master** in **Playing style** to start the simulation. The progress counter shows how many candidates it has checked. Returning to Master for the same search reuses its completed result. New **Find moves** searches start Master while it stays selected.

Master starts with score and rack leave to find up to 12 placements worth testing. It samples the opposing rack and bag without replacement and reuses the same deals across candidates. For each deal, it models the opponent’s reply and your following turn. It gives full credit to the current score, subtracts the opponent’s reply and leave, then adds 65% of your follow-up score and leave and 35% of your current leave. Finished deals use the actual points and final rack adjustments.

Master screens with eight shared deals and checks up to four finalists with 40 shared deals. With up to two tiles in the bag it enumerates their possible orders and weights them by multiplicity. With an empty bag and up to ten tiles across the racks, it also searches a shortlist of known-rack endgames, including passing when allowed. The **Utility breakdown** shows the terms and sample count or the exact swing of the checked line. Each run has a 10-second limit and can resume if a sampling phase needs more time.

## How the model works

1. **Look in local areas.** The model groups board connections into small regions. Casual and Learner cover the same number of regions, and Strong covers most of the board. When suggesting plays, Casual and Learner can replace up to two regions with promising rack patterns while keeping the same region count. The patterns look for familiar cross words and require a familiar main word when they complete one that is two to four letters long. When the board is empty, all three look at the center. A placement has to connect to the board in a searched area.
2. **Spot and weigh moves.** The vocabulary rule applies to the main word and each cross word. Long placements have a recall check that includes the difficulty of assigning blanks. Crosses, shorter plays using blanks, and vertical placement affect the visibility weight. Weighted score, visible premiums, rack leave, and any tactical adjustment contribute to a move's utility. Each profile uses the game's leave table when it has a value for the retained tiles, with the rack heuristic as a fallback. Ten more utility points double Casual's appeal. Three more double Learner's. With an empty bag, the rack term accounts for the value of remaining tiles and going out.
3. **Check leading candidates.** In two-player games with tiles in the bag, Casual and Learner check up to three candidates for premium lanes using geometry and unseen tiles. Strong checks up to five for lanes and single-tile premium hooks. With an empty bag and at most seven tiles across both racks, Strong can check up to five known-rack lines. A finished search replaces the static rack projection with the spread from the line. If the shortlist exceeds the 8 ms budget or a candidate reaches 96 searched positions, the static evaluation applies.
4. **Sample suggestions.** Multiply visibility by appeal. A spelling gets the weight of its strongest placement, then a placement is drawn within that spelling. The first rows reuse the same searched areas and favor distinct spellings. The order stays stable for the same position. In two-player games with tiles in the bag, both styles sample up to three distinct words. Casual compares them on eight shared tile deals within one second. Learner compares them on up to 32 shared tile deals within two seconds. Each deal includes the opponent’s reply, our next turn, and any final rack adjustments. The opponent has its own seeded Learner vocabulary and chooses the best of up to three moves it notices. Learner compares every finalist on the same completed draws. It uses the static ranking when the time limit leaves no shared draw. Use **Resample style** next to the picker to try new areas and picks with the same vocabulary. The **Style breakdown** shows the rank, appeal terms, visibility weight, and appeal multiplier.

The seeded [word familiarity](../shared/word-familiarity.ts) model starts from exact wordfreq spellings with a Zipf 3 cutoff. Spellings absent from wordfreq use capped edit distance from up to 10,000 common legal spellings. The [profile weights](../shared/player-profiles.ts) reduce that difficulty for studied words based on length and the tile combinations available in the starting distribution. Each spelling gets its own vocabulary roll, even when two words are anagrams. In Analyze, the same simulated opponent has consistent vocabulary across compared boards.

### Research behind the model

- Novice–expert studies find differences in Scrabble-specific anagramming, board-pattern recognition and vertical word recognition. The studies support modeling these skills separately from general English familiarity. The model's exact coefficients come from testing, since these studies did not measure move-discovery probabilities. [Halpern and Wai](https://cdn2.psychologytoday.com/assets/attachments/56143/the-world-competitive-scrabble.pdf), [Hargreaves et al.](https://link.springer.com/article/10.3758/s13421-011-0137-5), [Tuffiash et al.](https://pubmed.ncbi.nlm.nih.gov/17924798/)
- NASPA introduces beginners to twos and threes. Scrabble New Zealand's training guide also recommends studying hooks and high-probability bingo racks, balancing the rack, and spending more thought on the endgame. [NASPA director manual](https://scrabbleplayers.org/dirman/dirman-20130721.pdf), [Scrabble New Zealand](https://scrabble.org.nz/resources/16-tips-to-boost-your-scrabble-game/)
- Scrabble AI research motivates adding score and rack quality before more expensive search and using unseen tiles to screen defense. [Richards and Amir](https://ijcai.org/proceedings/2007/239), [Agarwal](https://arxiv.org/abs/1901.08728), [Tibshirani](https://arxiv.org/abs/1107.2456)

## Empty-bag rack-outs

Casual and Learner check for a finish across the board when the unseen tiles establish the opponent’s rack. The current style’s vocabulary applies to both players’ rack-outs, including cross words. A move that uses the whole rack gains twice the opponent’s remaining tile value in spread. With a tracked score, the style takes an available winning finish or checks up to six sampled alternatives for an opponent rack-out that wins after the rack adjustment. It favors an alternative that avoids that immediate loss.

## Premium threats

The lane adjustment uses the largest increase in two-premium risk. Strong weights that change three times as much as Learner. The lane check uses rack capacity, perpendicular word constraints, unseen tiles, and the value of letters a reply would play through. Triple- and quadruple-word squares count as major premiums. Strong also checks one-tile hooks onto major word and letter premiums and discounts threats when the needed tile is scarce.

## Exchange suggestions

When a style chooses to exchange, **Swap** in Possible moves marks those tiles and opens **Simulate exchange**. The profiles use the game's leave table to screen swaps, with the rack heuristic as a fallback. When a swap is plausible, Casual and Learner compare it with the best placement from their first eight deals, using 32 shared deals in total within the style’s lookahead budget. Each deal includes the opponent’s reply, the follow-up, and any final rack adjustments. Learner also credits the tiles it keeps after the simulated follow-up. The swap must lead by more than two points after subtracting 1.3 times the paired standard error. With a spotted play and an incomplete comparison, the style keeps the placement ranking. Strong checks close calls against 16 shared draws and modeled opponent replies, with an estimate in the panel when the full comparison favors swapping. If Strong’s comparison hits a search limit, the preliminary screen supplies its advice. Held tiles stay on the rack. **No style** uses the general exchange suggestion.
