import { useLayoutEffect, useRef, useState } from "react";

export default function GameTagBadges({ tags, compact = false }: {
  tags?: readonly string[];
  compact?: boolean;
}) {
  const row = useRef<HTMLSpanElement>(null);
  const measures = useRef<HTMLSpanElement>(null);
  const [shown, setShown] = useState<number>();

  useLayoutEffect(() => {
    const available = row.current;
    const ruler = measures.current;
    if (!compact || !tags?.length || !available || !ruler) return;

    const fit = () => {
      const width = available.getBoundingClientRect().width;
      if (!width) return;
      const gap = Number.parseFloat(getComputedStyle(ruler).columnGap) || 0;
      const widths = Array.from(ruler.children, (badge) => badge.getBoundingClientRect().width);
      const overflowWidth = widths.pop() ?? 0;
      const all = widths.reduce((sum, badgeWidth) => sum + badgeWidth, gap * (widths.length - 1));
      if (all <= width) {
        setShown(widths.length);
        return;
      }
      // Leave room for the widest possible +N badge as tags are hidden.
      let used = overflowWidth;
      let count = 0;
      for (const badgeWidth of widths) {
        used += gap + badgeWidth;
        if (used > width) break;
        count++;
      }
      setShown(count);
    };

    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(available);
    observer.observe(ruler);
    return () => observer.disconnect();
  }, [compact, tags]);

  if (!tags?.length) return null;
  const visible = compact ? tags.slice(0, shown ?? tags.length) : tags;
  const hidden = tags.slice(visible.length);
  return (
    <span className={`game-tags${compact ? " game-tags-compact" : ""}`} ref={row}>
      {visible.map((tag) => <span className="game-tag" key={tag} title={compact ? tag : undefined}>{tag}</span>)}
      {!!hidden.length && (
        <span className="game-tag game-tag-overflow" title={hidden.join(", ")}>+{hidden.length}</span>
      )}
      {compact && (
        <span className="game-tags game-tag-measure" ref={measures} aria-hidden="true">
          {tags.map((tag) => <span className="game-tag" key={tag}>{tag}</span>)}
          <span className="game-tag game-tag-overflow">+{tags.length}</span>
        </span>
      )}
    </span>
  );
}
