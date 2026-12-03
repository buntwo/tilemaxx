import { useId, useRef, useState } from "react";
import { ArrowRight, ImagePlus } from "lucide-react";
import { defaultDictionary, dictionaryMatchesRules, type WordListDefaults } from "../../shared/dictionaries";
import {
  emptyBoard,
  gameWordLanguage,
  getEnglishVariant,
  type BoardTemplate,
  type Dictionary,
  type Game,
  type Player,
  type Premium,
} from "../../shared/model";
import {
  boardLanguageOptions,
  wordListLanguage,
  wordListLanguageLabels,
  templateForLanguage,
  type GameLanguage,
} from "../../shared/presets";
import { defaultPlatformBoard } from "../premium-palettes";
import { importBoard } from "../../shared/screenshot";
import { FirstPlayerSelect, GameDetailFields, readGameDetails } from "./GameDetails";
import Modal from "./Modal";
import ScreenshotImport from "./ScreenshotImport";

type NewGameInput = Omit<Game, "id" | "revision" | "updatedAt">;
type ScreenshotDraft = { board: Game["board"]; premiums?: Premium[]; layoutOnly?: boolean; at: string };

function applyScreenshot(game: NewGameInput, screenshot: ScreenshotDraft): NewGameInput {
  const { id, revision, updatedAt, ...imported } = importBoard(
    { ...game, id: "", revision: 0, updatedAt: "" },
    screenshot.board,
    screenshot.premiums,
    screenshot.layoutOnly,
  );
  // Keep the creation payload stable if the same save needs to be retried.
  imported.past[0].at = screenshot.at;
  return { ...imported, trackScores: game.trackScores };
}

export default function NewGameDialog({
  profileId,
  profileName,
  templates,
  dictionaries,
  wordListDefaults,
  opponentSuggestions,
  phoneLayout,
  online,
  onCreate,
  onClose,
}: {
  profileId: string;
  profileName?: string;
  templates: readonly BoardTemplate[];
  dictionaries: readonly Dictionary[];
  wordListDefaults: Readonly<WordListDefaults>;
  opponentSuggestions: readonly string[];
  phoneLayout: boolean;
  online: boolean;
  onCreate: (game: NewGameInput) => Promise<void>;
  onClose: () => void;
}) {
  const [templateId, setTemplateId] = useState("scrabble");
  const [languageChoices, setLanguageChoices] = useState<
    Partial<Record<string, GameLanguage>>
  >({});
  const [dictionaryChoices, setDictionaryChoices] = useState<
    Partial<Record<string, string>>
  >({});
  const [solo, setSolo] = useState(false);
  const [firstPlayer, setFirstPlayer] = useState<Player>();
  const [trackScores, setTrackScores] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [screenshotTemplate, setScreenshotTemplate] = useState<BoardTemplate>();
  const [screenshot, setScreenshot] = useState<ScreenshotDraft>();
  const templateChosen = useRef(false);
  const submitting = useRef(false);
  const layoutLabelId = useId();
  const layoutHelpId = useId();
  const dictionaryLabelId = useId();
  const dictionaryHelpId = useId();
  const boardLayout = templates.find(({ id }) => id === templateId);
  const languages = boardLanguageOptions(boardLayout);
  const language = languageChoices[templateId] ?? languages?.[0].id;
  const template =
    boardLayout && language
      ? templateForLanguage(boardLayout, language)
      : boardLayout;
  const wordListForGame = language ?? (template ? gameWordLanguage(template.rules) : "en");
  const englishVariant = getEnglishVariant(language);
  const dictionaryGroup = language
    ? `${templateId}:${language}`
    : wordListForGame;
  const lists = template ? dictionaries.filter((list) => dictionaryMatchesRules(list, template.rules)) : [];
  const preferred = defaultDictionary(lists, wordListForGame, wordListDefaults);
  const chosen = dictionaryChoices[dictionaryGroup];
  const dictionaryId =
    lists.find(({ id }) => id === chosen)?.id ?? preferred?.id ?? "";
  const mismatchedScreenshot = !!screenshot && screenshot.board.length !== (template?.size ?? 0) ** 2;
  const importingPosition = !!screenshot && !screenshot.layoutOnly;

  const setup = (
    <Modal
      title="New game"
      className="new-game-modal"
      onClose={onClose}
      closeDisabled={busy}
    >
      <form
        aria-busy={busy}
        onSubmit={async (event) => {
          event.preventDefault();
          if (submitting.current || !online) return;
          const details = readGameDetails(event.currentTarget, solo);
          if (!template) {
            setError("That board template was deleted. Choose another board.");
            return;
          }
          if (!dictionaryId || mismatchedScreenshot) return;
          submitting.current = true;
          setBusy(true);
          setError("");
          try {
            const input: NewGameInput = {
              profileId,
              ...details,
              ...(solo && { solo: true }),
              firstPlayer: solo ? undefined : firstPlayer,
              template,
              dictionaryId,
              ...(englishVariant && { englishVariant }),
              board: emptyBoard(template.size),
              rack: "",
              past: [],
              future: [],
              archived: false,
              trackScores,
            };
            await onCreate(screenshot ? applyScreenshot(input, screenshot) : input);
          } catch (error) {
            setError((error as Error).message);
          } finally {
            submitting.current = false;
            setBusy(false);
          }
        }}
      >
        <div className="new-game-fields">
          <label>
            Players
            <select
              value={solo ? "1" : "2"}
              onChange={(event) => setSolo(event.currentTarget.value === "1")}
            >
              <option value="2">2 players</option>
              <option value="1">1 player · Solo</option>
            </select>
          </label>
          <GameDetailFields
            solo={solo}
            opponentSuggestions={opponentSuggestions}
            initialFocus={!phoneLayout}
            collapseDetails
            onPlatformChange={(platform) => {
              const board = defaultPlatformBoard(platform);
              if (
                !templateChosen.current &&
                board &&
                templates.some(({ id }) => id === board)
              )
                setTemplateId(board);
            }}
          >
            {!solo && (
              <label>
                Goes first
                <FirstPlayerSelect value={firstPlayer} onChange={setFirstPlayer} />
              </label>
            )}
            <label>
              <span id={layoutLabelId}>Board layout</span>
              <small id={layoutHelpId} className="muted">
                Sets the game rules, board and rack sizes, tile bag counts, and
                scoring bonuses.
              </small>
              <select
                aria-labelledby={layoutLabelId}
                aria-describedby={layoutHelpId}
                value={templateId}
                onChange={(event) => {
                  templateChosen.current = true;
                  setTemplateId(event.currentTarget.value);
                }}
              >
                {templates.map((template) => (
                  <option key={template.id} value={template.id}>
                    {template.name} · {template.size} × {template.size}
                  </option>
                ))}
              </select>
            </label>
            {languages && (
              <label>
                Language
                <select
                  aria-label="Language"
                  value={language}
                  onChange={(event) =>
                    setLanguageChoices({
                      ...languageChoices,
                      [templateId]: event.currentTarget.value as GameLanguage,
                    })
                  }
                >
                  {languages.map(({ id, label }) => (
                    <option key={id} value={id}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <div className="new-game-import">
              <button type="button" className="button secondary" aria-haspopup="dialog"
                disabled={busy || !template} onClick={() => setScreenshotTemplate(template)}>
                <ImagePlus size={16} aria-hidden="true" />
                {screenshot ? "Replace screenshot" : "Import screenshot"}
              </button>
              {screenshot && (
                <>
                  <button type="button" className="text-button" disabled={busy} onClick={() => setScreenshot(undefined)}>
                    Remove screenshot
                  </button>
                  <p className="muted" role="status">
                    {mismatchedScreenshot ? "Replace or remove the screenshot to use this board size." :
                      screenshot.layoutOnly ? "Screenshot layout ready." : "Screenshot board ready. Scores start untracked."}
                  </p>
                </>
              )}
            </div>
            <label>
              <span id={dictionaryLabelId}>Word list</span>
              <select
                aria-labelledby={dictionaryLabelId}
                aria-describedby={
                  !dictionaryId ? dictionaryHelpId : undefined
                }
                required
                value={dictionaryId}
                onChange={(event) =>
                  setDictionaryChoices({
                    ...dictionaryChoices,
                    [dictionaryGroup]: event.currentTarget.value,
                  })
                }
              >
                {!dictionaryId && (
                  <option value="" disabled>
                    Choose a word list
                  </option>
                )}
                {lists.map((dictionary) => (
                  <option key={dictionary.id} value={dictionary.id}>
                    {dictionary.name} · {dictionary.count.toLocaleString()}{" "}
                    words
                  </option>
                ))}
              </select>
              {!dictionaryId && (
                <small id={dictionaryHelpId} className="muted">
                  Choose a list for this game or set a {wordListLanguageLabels[wordListLanguage(wordListForGame)]} default under Settings → Server.
                </small>
              )}
            </label>
            <label className="score-checkbox">
              <input
                type="checkbox"
                checked={trackScores && !importingPosition}
                disabled={importingPosition}
                onChange={(event) =>
                  setTrackScores(event.currentTarget.checked)
                }
              />
              Track scores
            </label>
          </GameDetailFields>
          <p className="small muted">
            Saved under {profileName}. Custom layouts are available in Board
            studio.
          </p>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          {!online && <p className="small muted">Connect to the server to create a game.</p>}
        </div>
        <footer className="modal-footer">
          <button
            type="button"
            className="button secondary"
            disabled={busy}
            onClick={onClose}
          >
            Cancel
          </button>
          <button className="button primary" disabled={busy || !online || !dictionaryId || mismatchedScreenshot}>
            {busy ? "Creating…" : "Create game"}
            <ArrowRight size={16} />
          </button>
        </footer>
      </form>
    </Modal>
  );
  return (
    <>
      {setup}
      {screenshotTemplate && (
        <ScreenshotImport
          template={screenshotTemplate}
          forNewGame
          onClose={() => setScreenshotTemplate(undefined)}
          onApply={(board, premiums, layoutOnly) => {
            setScreenshot({ board, premiums, layoutOnly, at: new Date().toISOString() });
            setScreenshotTemplate(undefined);
          }}
        />
      )}
    </>
  );
}
