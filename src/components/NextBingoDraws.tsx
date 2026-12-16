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
  const { draws, bingoChance, exact, samples } = details;
  return (
    <section className="next-bingo-draws" aria-labelledby={heading}>
      <div className="next-bingo-draws-heading">
        <h4 id={heading}>Next-turn bingo draws</h4>
        <span>Any bingo <strong>{percent(bingoChance)}</strong></span>
      </div>
      {draws.length ? (
        <>
          {leave && <p>Leave <strong>{leave}</strong></p>}
          <table aria-labelledby={heading}>
            <thead>
              <tr>
                <th scope="col">Draw</th>
                <th scope="col">Bingo</th>
                <th scope="col">Placement</th>
                <th scope="col" aria-sort="descending">{exact ? "Chance" : "Est. chance"}</th>
              </tr>
            </thead>
            <tbody>
              {draws.map(({ draw, chance, word, notation, location, direction }) => (
                <tr key={draw}>
                  <td>{draw ? <MiniTiles tiles={draw} /> : "No draw"}</td>
                  <td><MoveWord word={word} notation={notation} bingo /></td>
                  <td>
                    <strong>{location}</strong>{" "}
                    <span className="next-bingo-direction">{direction === "across" ? "Across" : "Down"}</span>
                  </td>
                  <td>{percent(chance)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      ) : <p>{exact ? "No legal bingo after the modeled reply." : "No bingo found in the sampled deals."}</p>}
      <p className="next-bingo-draws-sample">
        {samples.toLocaleString()} {exact ? "exact" : "sampled"} {samples === 1 ? "deal" : "deals"} · Includes the opponent’s reply
      </p>
    </section>
  );
}
