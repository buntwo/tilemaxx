import {
  letterBonuses, tileScore, wordBonuses,
  type Board, type BoardTemplate, type Move,
} from "./model";

type Lane = {
  targets: number[];
  before: number;
  after: number;
  gaps: number;
  anchors: number;
  value: number;
  letterStack: boolean;
};

/** Find new anchors for unused premiums in a single word. Actual spelling,
 * crosswords, draws, and opponent replies are checked by the rollout solver. */
export function createPremiumSetupScorer(board: Board, template: BoardTemplate) {
  const { size, premiums, rackSize, rules } = template;
  const lanes: Lane[][] = board.map(() => []);
  for (const step of [1, size]) {
    for (let line = 0; line < size; line++) {
      const origin = step === 1 ? line * size : line;
      for (let start = 0; start < size - 1; start++) {
        const before = start ? origin + (start - 1) * step : -1;
        if (board[before]) continue;
        let wordFactor = 1, letterFactor = 1, gaps = 0, anchors = 0;
        const targets: number[] = [];
        for (let end = start; end < size; end++) {
          const cell = origin + end * step;
          if (board[cell]) anchors++;
          else {
            if (++gaps > rackSize + 1) break;
            const word = wordBonuses[premiums[cell]] ?? 1;
            const letter = letterBonuses[premiums[cell]] ?? 1;
            wordFactor *= word;
            letterFactor = Math.max(letterFactor, letter);
            if (word > 1 || letter > 1) targets.push(cell);
          }
          const after = end + 1 < size ? cell + step : -1;
          if (gaps < 3 || wordFactor < 2 || targets.length < 2 || board[after]) continue;
          const letterStack = letterFactor > 1;
          const value = (wordFactor - 1) * 4 + wordFactor * (letterFactor - 1) * 3;
          const lane = { targets: [...targets], before, after, gaps, anchors, value, letterStack };
          for (let offset = start; offset <= end; offset++) {
            const anchor = origin + offset * step;
            if (!board[anchor] && !targets.includes(anchor)) lanes[anchor].push(lane);
          }
        }
      }
    }
  }
  return (move: Move) => {
    let value = 0;
    const added = new Set(move.tiles.map(({ index }) => index));
    const rackPoints = Math.max(0, ...[...move.leave].map((letter) => tileScore(letter, rules)));
    for (const { index } of move.tiles) {
      for (const lane of lanes[index]) {
        if (added.has(lane.before) || added.has(lane.after) || lane.targets.some((cell) => added.has(cell))) continue;
        const distance = lane.gaps - 1;
        const reach = distance <= rackSize ? 1.5 / (distance + 1) : 0;
        const anchorGain = lane.anchors ? 0.45 : 1;
        const tileValue = lane.letterStack ? 1 + Math.max(0, rackPoints - 2) / 12 : 1;
        value = Math.max(value, lane.value * reach * anchorGain * tileValue);
      }
    }
    return value;
  };
}
