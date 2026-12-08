import { dictionaryMatchesRules } from "../../shared/dictionaries";
import { useId, useRef, useState, type ReactNode } from "react";
import { History, Info, Pencil } from "lucide-react";
import { opponentNameMatches } from "../../shared/game-index";
import { defaultEnglishVariant, englishVariants, gameWordLanguage, localDate, MAX_GAME_NOTES, type Dictionary, type EnglishVariant, type Game, type GameScoring, type Player } from "../../shared/model";
import { gameLanguageCode, type GameLanguage } from "../../shared/presets";
import { gamePlatforms } from "../premium-palettes";
import SuggestionInput from "./SuggestionInput";

export function IncompleteMoveHistoryIcon() {
  return (
    <span
      className="incomplete-move-history"
      role="img"
      aria-label="Incomplete move history"
      title="Incomplete move history"
    >
      <History size={14} aria-hidden="true" />
    </span>
  );
}

export function shortGameLanguageCode(language: GameLanguage | undefined, englishVariant?: EnglishVariant) {
  const code = gameLanguageCode(language, englishVariant);
  if (code === "EN-US") return "US";
  if (code === "EN-GB") return "UK";
  return code;
}

const gameDateFormat = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  year: "numeric",
});
const gameTimeFormat = new Intl.DateTimeFormat(undefined, { timeStyle: "short" });

function matchingStartTime(startedOn?: string, startedAt?: string | null) {
  // A game entered later can have a play date before its creation timestamp.
  return startedAt && localDate(new Date(startedAt)) === startedOn ? startedAt : undefined;
}

function GameDate({ date, timestamp, prefix }: {
  date?: string;
  timestamp?: string | null;
  prefix?: string;
}) {
  const dateTime = timestamp ?? date;
  if (!dateTime) return "Date not set";
  const value = new Date(timestamp ? dateTime : `${dateTime}T00:00:00`);
  if (!Number.isFinite(value.getTime())) return "Date not set";
  return (
    <time dateTime={dateTime}>
      {prefix}{gameDateFormat.format(value)}
      {timestamp && <> {gameTimeFormat.format(value)}</>}
    </time>
  );
}

export function GameMetadata({
  game,
  startedAt,
  endedOn,
  endedAt,
  languageCode,
  wordList,
}: {
  game: Pick<Game, "platform" | "startedOn">;
  startedAt?: string | null;
  endedOn?: string;
  endedAt?: string | null;
  languageCode?: string;
  wordList?: string;
}) {
  const wordListLabel = languageCode ? <span title={wordList}>{languageCode}</span> : wordList;
  return (
    <>
      {game.platform && <>{game.platform} · </>}
      {wordListLabel && <>{wordListLabel} · </>}
      <GameDate
        date={endedOn ?? game.startedOn}
        timestamp={endedAt ?? (endedOn ? undefined : matchingStartTime(game.startedOn, startedAt))}
        prefix={endedOn || endedAt ? "Ended " : undefined}
      />
    </>
  );
}

export function FirstPlayerSelect({ id, value, disabled, onChange }: {
  id?: string;
  value?: Player;
  disabled?: boolean;
  onChange: (player: Player | undefined) => void;
}) {
  return (
    <select
      id={id}
      value={value ?? ""}
      disabled={disabled}
      onChange={({ currentTarget: { value } }) =>
        onChange(value === "you" || value === "opponent" ? value : undefined)}
    >
      <option value="">Not set</option>
      <option value="you">You</option>
      <option value="opponent">Opponent</option>
    </select>
  );
}

export type EditableGameDetails = Pick<Game, "name" | "platform" | "startedOn" | "notes">;

export function GameOptionDetails({
  game,
  end,
  board,
  dictionaries,
  disabled,
  onChooseDictionary,
  onChooseEnglishVariant,
  onChooseFirstPlayer,
  onAboutWordLists,
  onSaveDetails,
}: {
  game: Game;
  end?: GameScoring["end"];
  board: string;
  dictionaries: readonly Dictionary[];
  disabled: boolean;
  onChooseDictionary: (id: string) => void;
  onChooseEnglishVariant: (variant: EnglishVariant) => void;
  onChooseFirstPlayer: (player: Player | undefined) => void;
  onAboutWordLists: () => void;
  onSaveDetails: (changes: Partial<EditableGameDetails>) => void;
}) {
  const { startedOn, startedAt } = game;
  const [editingGame, setEditingGame] = useState<Game | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const headingId = useId();
  const firstPlayerId = useId();
  const languageId = useId();
  const dictionaryId = useId();
  const language = gameWordLanguage(game.template.rules);
  const startTime = matchingStartTime(startedOn, startedAt);
  const selectedDictionary = dictionaries.find(({ id }) => id === game.dictionaryId);

  function closeEditor() {
    setEditingGame(null);
    heading.current?.focus();
  }

  return (
    <section className="game-option-info" aria-labelledby={headingId}>
      <div className="game-option-info-heading">
        <h3 id={headingId} ref={heading} tabIndex={-1}>Game details</h3>
        {!editingGame && (
          <button
            type="button"
            className="game-option-edit"
            aria-label="Edit game details"
            disabled={disabled}
            onClick={() => setEditingGame(game)}
          >
            <Pencil size={14} aria-hidden="true" /> Edit
          </button>
        )}
      </div>
      {editingGame && (
        <form
          className="game-option-editor"
          aria-label="Edit game details"
          onSubmit={(event) => {
            event.preventDefault();
            if (disabled) return;
            const { name, platform, startedOn, notes } = readGameDetails(event.currentTarget, editingGame.solo);
            const changes = {
              ...(name !== editingGame.name && { name }),
              ...(platform !== editingGame.platform && { platform }),
              ...(startedOn !== editingGame.startedOn && { startedOn }),
              ...(notes !== editingGame.notes && { notes }),
            };
            if (Object.keys(changes).length) onSaveDetails(changes);
            closeEditor();
          }}
        >
          <fieldset className="game-option-editor-fields" disabled={disabled}>
            <GameDetailFields game={editingGame} />
          </fieldset>
          <div className="game-option-editor-actions">
            <button type="button" className="button secondary" onClick={closeEditor}>Cancel</button>
            <button type="submit" className="button primary" disabled={disabled}>Save details</button>
          </div>
        </form>
      )}
      <dl className="game-option-details">
        {game.archived && <><dt>Status</dt><dd>Archived</dd></>}
        {!editingGame && game.platform && <><dt>Platform</dt><dd>{game.platform}</dd></>}
        {!editingGame && <><dt>Started</dt><dd><GameDate date={startedOn} timestamp={startTime} /></dd></>}
        {startedAt && !startTime && (
          <><dt>Added</dt><dd><GameDate timestamp={startedAt} /></dd></>
        )}
        {(end?.endedOn || end?.endedAt) && (
          <><dt>Ended</dt><dd><GameDate date={end.endedOn} timestamp={end.endedAt} /></dd></>
        )}
        <dt>Board</dt>
        <dd>{board}</dd>
        {language === "en" ? (
          <>
            <dt><label htmlFor={languageId}>Language</label></dt>
            <dd>
              <select
                id={languageId}
                disabled={disabled}
                value={game.englishVariant ?? defaultEnglishVariant}
                onChange={(event) => onChooseEnglishVariant(event.currentTarget.value as EnglishVariant)}
              >
                {englishVariants.map((variant) => (
                  <option key={variant} value={variant}>{gameLanguageCode(variant)}</option>
                ))}
              </select>
            </dd>
          </>
        ) : <><dt>Language</dt><dd>{gameLanguageCode(language)}</dd></>}
        {!game.solo && (
          <>
            <dt><label htmlFor={firstPlayerId}>Goes first</label></dt>
            <dd>
              <FirstPlayerSelect
                id={firstPlayerId}
                value={game.firstPlayer}
                disabled={disabled}
                onChange={onChooseFirstPlayer}
              />
            </dd>
          </>
        )}
        <dt><label htmlFor={dictionaryId}>Word list</label></dt>
        <dd className="game-word-list">
          <select
            id={dictionaryId}
            aria-label="Game dictionary"
            title={selectedDictionary?.name}
            disabled={disabled}
            value={game.dictionaryId}
            onChange={(event) => onChooseDictionary(event.currentTarget.value)}
          >
            {dictionaries.filter((list) => list.id === game.dictionaryId || dictionaryMatchesRules(list, game.template.rules))
              .map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </select>
          <button
            type="button"
            className="icon-button"
            aria-label="About word lists"
            title="About word lists"
            disabled={disabled}
            onClick={onAboutWordLists}
          >
            <Info size={16} aria-hidden="true" />
          </button>
        </dd>
        {!editingGame && game.notes && <><dt>Notes</dt><dd className="game-option-notes">{game.notes}</dd></>}
      </dl>
    </section>
  );
}

const platforms: string[] = gamePlatforms.map(({ name }) => name);

function OpponentField({
  suggestions,
  initialFocus,
}: {
  suggestions: readonly string[];
  initialFocus?: boolean;
}) {
  const [name, setName] = useState("");
  return (
    <SuggestionInput
      className="opponent-field"
      label="Opponent"
      name="opponent"
      autoFocus
      data-initial-focus={initialFocus || undefined}
      maxLength={80}
      value={name}
      placeholder="Opponent name"
      suggestions={suggestions.filter((option) => opponentNameMatches(option, name))}
      suggestionsLabel="Recent opponents"
      onValueChange={setName}
    />
  );
}

export function GameDetailFields({
  game,
  solo = game?.solo ?? false,
  opponentSuggestions,
  onPlatformChange,
  children,
  collapseDetails = false,
  initialFocus,
}: {
  game?: Game;
  solo?: boolean;
  opponentSuggestions?: readonly string[];
  onPlatformChange?: (platform: string) => void;
  children?: ReactNode;
  collapseDetails?: boolean;
  initialFocus?: boolean;
}) {
  const savedPlatform = game?.platform ?? "";
  const [platform, setPlatform] = useState(() =>
    savedPlatform && !platforms.includes(savedPlatform)
      ? "other"
      : savedPlatform,
  );
  const [customPlatform, setCustomPlatform] = useState(() =>
    platform === "other" ? savedPlatform : "",
  );
  const isOther = platform === "other";
  const details = (
    <>
      <label>
        Date
        <input
          type="date"
          name="startedOn"
          defaultValue={game ? game.startedOn : localDate()}
          required={!game}
        />
      </label>
      <label>
        Notes
        <textarea
          name="notes"
          defaultValue={game?.notes}
          maxLength={MAX_GAME_NOTES}
          rows={3}
        />
      </label>
    </>
  );
  return (
    <>
      {solo ? (
        <label>
          Game name
          <input
            name="gameName"
            autoFocus={!!game}
            maxLength={80}
            defaultValue={game?.name}
            placeholder="Solo practice"
          />
        </label>
      ) : opponentSuggestions ? (
        <OpponentField suggestions={opponentSuggestions} initialFocus={initialFocus} />
      ) : (
        <label>
          Opponent
          <input
            name="opponent"
            autoFocus
            maxLength={80}
            defaultValue={game?.name}
            placeholder="Opponent name"
          />
        </label>
      )}
      <label>
        Platform
        <select
          name={isOther ? undefined : "platform"}
          value={platform}
          onChange={(event) => {
            const value = event.currentTarget.value;
            setPlatform(value);
            onPlatformChange?.(value);
          }}
        >
          <option value="">No platform</option>
          {platforms.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
          <option value="other">Other…</option>
        </select>
      </label>
      {isOther && (
        <label>
          Custom platform
          <input
            name="platform"
            maxLength={80}
            value={customPlatform}
            onChange={(event) => setCustomPlatform(event.currentTarget.value)}
          />
        </label>
      )}
      {children}
      {collapseDetails ? (
        <details
          className="new-game-details"
          onInvalidCapture={(event) => {
            event.currentTarget.open = true;
          }}
        >
          <summary>Game details</summary>
          <div>{details}</div>
        </details>
      ) : details}
    </>
  );
}

export function readGameDetails(
  form: HTMLFormElement,
  solo = false,
): EditableGameDetails {
  const fields = new FormData(form);
  return {
    name:
      String(fields.get(solo ? "gameName" : "opponent") ?? "").trim() ||
      (solo ? "Solo practice" : "Unknown opponent"),
    platform: String(fields.get("platform") ?? "").trim() || undefined,
    startedOn: String(fields.get("startedOn") ?? "") || undefined,
    notes: String(fields.get("notes") ?? "").trim() || undefined,
  };
}
