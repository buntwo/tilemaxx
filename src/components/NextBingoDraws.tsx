import { useId } from "react";
import type { NextBingoDraws as DrawDetails } from "../../shared/next-bingo-draws";
import MiniTiles from "./MiniTiles";
import MoveWord from "./MoveWord";

function percent(chance: number) {
  if (chance > 0 && chance < 0.001) return "<0.1%";
  if (chance < 1 && chance > 0.999) return ">99.9%";
  return `${(chance * 100).toFixed(1)}%`;
}

export default function NextBingoDraws({ details, leave }: {
  details: DrawDetails;
  leave: string;
}) {
  const heading = useId();
  const { patterns, bingoChance, exact, samples } = details;
  return (
    <section className="next-bingo-draws" aria-labelledby={heading}>
      <div className="next-bingo-draws-heading">
        <h4 id={heading}>Next-turn bingo draws</h4>
        <span>Any bingo <strong>{percent(bingoChance)}</strong></span>
      </div>
      {patterns.length ? (
        <>
          {leave && <p>Leave <strong>{leave}</strong></p>}
          <table aria-labelledby={heading}>
            <thead>
              <tr>
                <th scope="col">Draw pattern</th>
                <th scope="col" aria-sort="descending">Draw &amp; bingo</th>
                <th scope="col">Bingo if drawn</th>
              </tr>
            </thead>
            <tbody>
              {patterns.map(({ tiles, anyTiles, drawAndBingoChance, bingoIfDrawn, wordCount, examples }) => (
                <tr key={tiles}>
                  <td>
                    {tiles ? <MiniTiles tiles={tiles} /> : "No draw"}
                    {anyTiles > 0 && <> + {anyTiles} any</>}
                    <details className="next-bingo-examples">
                      <summary>{wordCount} bingo {wordCount === 1 ? "word" : "words"} found</summary>
                      <ul aria-label="Example bingo plays">
                        {examples.map(({ draw, word, notation, location, direction }) => (
                          <li key={word}>
                            {draw && <div>Draw <MiniTiles tiles={draw} /></div>}
                            <MoveWord word={word} notation={notation} bingo />
                            {" "}<span className="next-bingo-location">{location} {direction === "across" ? "Across" : "Down"}</span>
                          </li>
                        ))}
                      </ul>
                    </details>
                  </td>
                  <td>{percent(drawAndBingoChance)}</td>
                  <td>{percent(bingoIfDrawn)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      ) : <p>{exact ? "No legal bingo after the modeled reply." : "No bingo found in the sampled deals."}</p>}
      <p className="next-bingo-draws-sample">
        {samples.toLocaleString()} {exact ? "exact" : "sampled"} {samples === 1 ? "deal" : "deals"} · Includes the opponent’s reply
        {patterns.length > 1 && patterns[0].anyTiles > 0 && " · Patterns can overlap"}
      </p>
    </section>
  );
}
