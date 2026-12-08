import { ArrowLeft, Pencil, Play } from "lucide-react";
import { useId, useState, type Ref } from "react";
import {
  prepareOwnPlayRackCorrection,
  type OwnPlayRackCorrection,
} from "../../shared/own-play";
import type { Game, Move } from "../../shared/model";

export default function OwnPlayRackConfirmation({
  inputRef,
  game,
  placement,
  onBack,
  onFixRack,
  onConfirm,
}: {
  inputRef: Ref<HTMLInputElement>;
  game: Game;
  placement: Move;
  onBack: () => void;
  onFixRack: () => void;
  onConfirm: (correction: OwnPlayRackCorrection) => void;
}) {
  const inputId = useId();
  const errorId = useId();
  const [leave, setLeave] = useState(placement.leave);
  const correction = prepareOwnPlayRackCorrection(game, placement, leave);
  const error = "error" in correction ? correction.error : "";

  function confirm() {
    if ("before" in correction) onConfirm(correction);
  }

  return (
    <form
      className="own-play-rack-confirmation"
      aria-labelledby={inputId + "-label"}
      onSubmit={(event) => {
        event.preventDefault();
        confirm();
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && !event.repeat) {
          event.preventDefault();
          onBack();
        }
      }}
    >
      <div className="own-play-rack-field">
        <label htmlFor={inputId} id={inputId + "-label"}>Tiles left before drawing</label>
        <input
          ref={inputRef}
          id={inputId}
          type="text"
          value={leave}
          onChange={(event) => setLeave(event.currentTarget.value.toUpperCase())}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
            event.preventDefault();
            if (!event.repeat) confirm();
          }}
          aria-describedby={error ? errorId : undefined}
          aria-invalid={!!error}
          placeholder="No tiles left"
          title="Use ? for a blank"
          autoFocus
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="characters"
          enterKeyHint="done"
          spellCheck={false}
        />
        <button type="button" className="text-button" aria-label="Back" title="Back" onClick={onBack}>
          <ArrowLeft size={14} aria-hidden="true" /><span>Back</span>
        </button>
        <button type="button" className="text-button" aria-label="Fix rack" title="Fix rack" onClick={onFixRack}>
          <Pencil size={14} aria-hidden="true" /><span>Fix rack</span>
        </button>
        <button type="submit" className="button primary" aria-label="Play anyway" title="Play anyway" disabled={!!error}>
          <Play size={14} aria-hidden="true" /><span>Play anyway</span>
        </button>
      </div>
      {error && <small id={errorId} className="own-play-rack-error" role="status">{error}</small>}
    </form>
  );
}
