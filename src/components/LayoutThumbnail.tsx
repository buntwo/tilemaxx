import { memo } from "react";
import type { Board, BoardTemplate, Move } from "../../shared/model";
import { thumbnailKinds, type GameThumbnail } from "../../shared/game-index";
import { premiumPalette } from "../premium-palettes";

type ThumbnailKind = (typeof thumbnailKinds)[number] | "preview";

function ThumbnailCells({ size, kinds }: { size: number; kinds: readonly ThumbnailKind[] }) {
  const cells = new Map<ThumbnailKind, string>();
  for (const [i, kind] of kinds.entries()) {
    const x = i % size;
    const y = Math.floor(i / size);
    cells.set(
      kind,
      (cells.get(kind) ?? "") + `M${x + 0.08} ${y + 0.08}h0.84v0.84h-0.84z`,
    );
  }
  return [...cells].map(([kind, path]) => (
    <path
      key={kind}
      className={kind === "played" ? "thumbnail-played" : kind ? "thumbnail-premium" : undefined}
      fill={
        kind === "played"
          ? "var(--thumbnail-played, var(--primary))"
          : kind === "preview"
            ? "var(--thumbnail-preview, var(--primary))"
            : `var(--${kind.toLowerCase() || "cell"})`
      }
      d={path}
    />
  ));
}

export const BoardZoomPreview = memo(function BoardZoomPreview({
  template,
  board,
  preview,
}: {
  template: BoardTemplate;
  board: Board;
  preview?: Move["tiles"];
}) {
  const { size, premiums } = template;
  const previewTiles = new Set(preview?.map(({ index }) => index));
  const kinds = premiums.map((premium, i) =>
    board[i] ? "played" : previewTiles.has(i) ? "preview" : premium,
  );

  return (
    <div className="board-zoom-preview" aria-hidden="true">
      <svg viewBox={`0 0 ${size} ${size}`}>
        <ThumbnailCells size={size} kinds={kinds} />
      </svg>
      <div className="board-zoom-preview-area"><span /></div>
    </div>
  );
});

export default function LayoutThumbnail(
  props:
    | { template: BoardTemplate }
    | { thumbnail: GameThumbnail; platform?: string },
) {
  const { size, kinds, start } =
    "template" in props
      ? { ...props.template, kinds: props.template.premiums }
      : {
          size: props.thumbnail.size,
          kinds: [...props.thumbnail.squares].map(
            (code) => thumbnailKinds[Number(code)],
          ),
          start: undefined,
        };
  return (
    <svg
      className={start === undefined ? "board-thumbnail" : "layout-thumbnail"}
      viewBox={`-0.5 -0.5 ${size + 1} ${size + 1}`}
      aria-hidden="true"
      data-premium-palette={premiumPalette(
        "thumbnail" in props ? props.platform : undefined,
      )}
    >
      <ThumbnailCells size={size} kinds={kinds} />
      {start !== undefined && (
        <circle
          cx={(start % size) + 0.5}
          cy={Math.floor(start / size) + 0.5}
          r={0.26}
          fill="var(--text)"
        />
      )}
    </svg>
  );
}
