import { useEffect, useId, useRef, useState, type ComponentProps } from "react";

export default function SuggestionInput({
  className,
  label,
  suggestions,
  suggestionsLabel,
  onValueChange,
  ...inputProps
}: Omit<ComponentProps<"input">, "onChange"> & {
  label?: string;
  suggestions: readonly string[];
  suggestionsLabel: string;
  onValueChange: (value: string) => void;
}) {
  const field = useRef<HTMLDivElement>(null);
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(-1);
  const expanded = open && !inputProps.disabled && suggestions.length > 0;
  const active = expanded ? suggestions[highlight] : undefined;
  const activeId = active ? `${listId}-${highlight}` : undefined;

  useEffect(() => {
    if (activeId)
      document.getElementById(activeId)?.scrollIntoView?.({ block: "nearest" });
  }, [activeId]);

  function dismiss() {
    setOpen(false);
    setHighlight(-1);
  }

  useEffect(() => {
    if (!open) return;
    // A tap can blur the input before the suggestion receives its click.
    const dismissOutside = (event: Event) => {
      if (!field.current?.contains(event.target as Node)) dismiss();
    };
    document.addEventListener("pointerdown", dismissOutside);
    document.addEventListener("focusin", dismissOutside);
    return () => {
      document.removeEventListener("pointerdown", dismissOutside);
      document.removeEventListener("focusin", dismissOutside);
    };
  }, [open]);

  function choose(option: string) {
    onValueChange(option);
    dismiss();
  }

  const input = (
    <input
      {...inputProps}
      autoComplete="off"
      role="combobox"
      aria-autocomplete="list"
      aria-expanded={expanded}
      aria-controls={expanded ? listId : undefined}
      aria-activedescendant={activeId}
      onChange={(event) => {
        onValueChange(event.currentTarget.value);
        setHighlight(-1);
        setOpen(true);
      }}
      onClick={() => setOpen(true)}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Escape" && expanded) {
          event.preventDefault();
          dismiss();
        } else if (event.key === "Enter") {
          if (active) {
            event.preventDefault();
            choose(active);
          } else {
            dismiss();
          }
        } else if (suggestions.length && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
          event.preventDefault();
          setOpen(true);
          setHighlight(
            event.key === "ArrowDown"
              ? (highlight + 1) % suggestions.length
              : (highlight > 0 ? highlight : suggestions.length) - 1,
          );
        }
      }}
    />
  );

  return (
    <div ref={field} className={className ? `suggestion-field ${className}` : "suggestion-field"}>
      {label ? <label>{label}{input}</label> : input}
      {expanded && (
        <div className="suggestion-results" id={listId} role="listbox" aria-label={suggestionsLabel}>
          {suggestions.map((option, index) => (
            <button
              key={option}
              id={`${listId}-${index}`}
              type="button"
              tabIndex={-1}
              role="option"
              aria-selected={index === highlight}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => choose(option)}
            >
              {option}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
