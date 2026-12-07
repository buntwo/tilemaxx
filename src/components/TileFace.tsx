import { tileScore, type Premium, type Rules } from "../../shared/model";

function tileLetter(tile: string) {
  return tile === "?" ? "" : tile.toUpperCase();
}

export default function TileFace({ tile, rules, hidePoints = false, premium, mini = false }: {
  tile: string;
  rules: Rules;
  hidePoints?: boolean;
  premium?: Premium;
  mini?: boolean;
}) {
  const letter = tileLetter(tile);
  const points = hidePoints ? undefined : tileScore(tile, rules);
  const glyph = (
    <>
      <span className="tile-letter">{letter}</span>
      {points !== undefined && (
        <span className="tile-points" data-double-digit={points >= 10 ? "" : undefined}>{points}</span>
      )}
    </>
  );
  return (
    <span className="tile-face-content" data-letter={letter}>
      {premium ? (
        <>
          <span className="tile-premium" aria-hidden="true">{premium}</span>
          <span className="premium-tile-glyph">{glyph}</span>
        </>
      ) : mini ? <span className="heatmap-mini-tile">{glyph}</span> : glyph}
    </span>
  );
}

export function RackTileFace({ tile, rules, unknown }: {
  tile?: string;
  rules: Rules;
  unknown?: boolean;
}) {
  return (
    <span className={`rack-face${unknown ? " unknown" : !tile ? " empty" : tile === "?" ? " tile-face blank" : " tile-face"}`}>
      {unknown ? "?" : tile ? <TileFace tile={tile} rules={rules} /> : "·"}
    </span>
  );
}

export function createTileFaceContent(tile: string, rules: Rules) {
  const glyph = tileLetter(tile);
  const content = document.createElement("span");
  content.className = "tile-face-content";
  content.dataset.letter = glyph;
  const letter = document.createElement("span");
  letter.className = "tile-letter";
  letter.textContent = glyph;
  const points = document.createElement("span");
  points.className = "tile-points";
  const value = tileScore(tile, rules);
  points.textContent = String(value);
  if (value >= 10) points.dataset.doubleDigit = "";
  content.append(letter, points);
  return content;
}
