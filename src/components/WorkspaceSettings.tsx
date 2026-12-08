import { useEffect, useId, useState } from "react";
import { Monitor, Moon, Sun } from "lucide-react";
import { defaultDictionary, dictionaryMatchesLanguage, type WordListDefaults } from "../../shared/dictionaries";
import type { Dictionary } from "../../shared/model";
import { wordListLanguageLabels, wordListLanguages, type WordListLanguage } from "../../shared/presets";
import { computeWorkerLimit, isWorkerCount } from "../compute-workers";
import { store } from "../store";
import Modal from "./Modal";

const storageKey = "tilemaxx:workspace-preferences";
const defaults = {
  usePlatformThemes: true,
  colorBlankTileText: false,
  highlightRackPreview: true,
  pulseMovePreviews: true,
  animatePlayedTiles: true,
  skipPlayedTiles: true,
  showBoardLetterButtons: false,
  showBoardZoomPreview: true,
  showMoveHeatmapOutline: true,
  autoUpdate: true,
  limitComputeWorkers: false,
  computeWorkerCap: 1,
};
type Preferences = typeof defaults;

const sections = [
  {
    title: "Move previews",
    options: [
      ["highlightRackPreview", "Highlight rack tiles on move preview"],
      ["pulseMovePreviews", "Pulse move previews"],
    ],
  },
  {
    title: "Gameplay",
    options: [
      ["animatePlayedTiles", "Animate tiles when playing a move"],
      ["skipPlayedTiles", "Skip played tiles during board entry"],
      ["showBoardLetterButtons", "Show board and rack letter buttons (e.g. Æ, Ø, Å, Ü)"],
      ["showBoardZoomPreview", "Show board preview when zoomed in"],
      ["showMoveHeatmapOutline", "Show move heatmap outline"],
    ],
  },
  {
    title: "Updates",
    options: [
      ["autoUpdate", "Automatically reload when an update is available"],
    ],
  },
] as const;

function readPreferences(): Preferences {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? "null");
    return {
      usePlatformThemes: saved?.usePlatformThemes !== false,
      colorBlankTileText: saved?.colorBlankTileText === true,
      highlightRackPreview: saved?.highlightRackPreview !== false,
      pulseMovePreviews: saved?.pulseMovePreviews !== false,
      animatePlayedTiles: saved?.animatePlayedTiles !== false,
      skipPlayedTiles: saved?.skipPlayedTiles !== false,
      showBoardLetterButtons: saved?.showBoardLetterButtons === true,
      showBoardZoomPreview: saved?.showBoardZoomPreview !== false,
      showMoveHeatmapOutline: saved?.showMoveHeatmapOutline !== false,
      autoUpdate: saved?.autoUpdate !== false,
      limitComputeWorkers: (saved?.limitComputeWorkers ?? saved?.singleComputeWorker) === true,
      computeWorkerCap: isWorkerCount(saved?.computeWorkerCap)
        ? saved.computeWorkerCap
        : defaults.computeWorkerCap,
    };
  } catch {
    return defaults;
  }
}

export function useWorkspacePreferences() {
  const [preferences, setPreferences] = useState(readPreferences);
  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(preferences));
    } catch {}
  }, [preferences]);
  return [preferences, setPreferences] as const;
}

export default function WorkspaceSettings({
  theme,
  onThemeChange,
  preferences,
  dictionaries,
  wordListDefaults,
  online,
  concurrencyHint,
  workerLimit,
  onChange,
  onClose,
}: {
  theme: string;
  onThemeChange: (theme: string) => void;
  preferences: Preferences;
  dictionaries: readonly Dictionary[];
  wordListDefaults: Readonly<WordListDefaults>;
  online: boolean;
  concurrencyHint: number | undefined;
  workerLimit: number;
  onChange: (preferences: Preferences) => void;
  onClose: () => void;
}) {
  const availableWorkers = computeWorkerLimit(undefined, concurrencyHint);
  const [capDraft, setCapDraft] = useState<string>();
  const [section, setSection] = useState<"Browser" | "Server">("Browser");
  const tabsId = useId();
  const cap = Math.min(preferences.computeWorkerCap, availableWorkers);
  return (
    <Modal
      title="Settings"
      onClose={onClose}
    >
      <div className="theme-switch" role="tablist" aria-label="Settings scope"
        onKeyDown={(event) => {
          const { key } = event;
          if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(key)) return;
          event.preventDefault();
          const next = key === "Home" ? "Browser" : key === "End" ? "Server" :
            section === "Browser" ? "Server" : "Browser";
          setSection(next);
          document.getElementById(`${tabsId}-${next}`)?.focus();
        }}
      >
        {(["Browser", "Server"] as const).map((tab) => (
          <button key={tab} id={`${tabsId}-${tab}`} type="button" role="tab"
            aria-selected={section === tab} aria-controls={`${tabsId}-${tab}-panel`}
            tabIndex={section === tab ? 0 : -1} className={section === tab ? "active" : ""}
            onClick={() => setSection(tab)}
          >
            {tab}
          </button>
        ))}
      </div>
      <div className="workspace-preference-list" role="tabpanel" id={`${tabsId}-Browser-panel`}
        aria-labelledby={`${tabsId}-Browser`} hidden={section !== "Browser"}
      >
        <p className="small muted workspace-settings-scope">Applies to all games in this browser only.</p>
        <fieldset>
          <legend>Appearance</legend>
          <div className="theme-switch" role="group" aria-label="Color theme">
            {([
              ["light", "Light", Sun],
              ["dark", "Dark", Moon],
              ["system", "System", Monitor],
            ] as const).map(([value, label, Icon]) => (
              <button
                key={value}
                type="button"
                aria-label={`${value} theme`}
                aria-pressed={theme === value}
                className={theme === value ? "active" : ""}
                onClick={() => onThemeChange(value)}
              >
                <Icon size={15} aria-hidden="true" />
                {label}
              </button>
            ))}
          </div>
          <label>
            <input
              type="checkbox"
              checked={preferences.usePlatformThemes}
              onChange={(event) =>
                onChange({ ...preferences, usePlatformThemes: event.target.checked })
              }
            />
            Use platform themes
          </label>
          <label>
            <input
              type="checkbox"
              checked={preferences.colorBlankTileText}
              onChange={(event) =>
                onChange({ ...preferences, colorBlankTileText: event.target.checked })
              }
            />
            Color blank tile text instead of the background
          </label>
        </fieldset>
        {sections.map(({ title, options }) => (
          <fieldset key={title}>
            <legend>{title}</legend>
            {options.map(([key, label]) => (
              <label key={key}>
                <input
                  type="checkbox"
                  checked={preferences[key]}
                  onChange={(event) =>
                    onChange({ ...preferences, [key]: event.target.checked })
                  }
                />
                {label}
              </label>
            ))}
          </fieldset>
        ))}
        <fieldset>
          <legend>Hardware info</legend>
          <dl className="workspace-hardware-info">
            <div>
              <dt>Browser concurrency hint</dt>
              <dd>{concurrencyHint ?? "Unavailable"}</dd>
            </div>
            <div>
              <dt>Compute worker limit</dt>
              <dd aria-live="polite">{workerLimit}</dd>
            </div>
          </dl>
          <div className="workspace-worker-limit">
            <label>
              <input
                type="checkbox"
                checked={preferences.limitComputeWorkers}
                aria-describedby="compute-worker-scope"
                onChange={(event) =>
                  onChange({
                    ...preferences,
                    limitComputeWorkers: event.target.checked,
                  })
                }
              />
              Limit compute workers to
            </label>
            <input
              type="number"
              aria-label="Maximum compute workers"
              min={1}
              max={availableWorkers}
              step={1}
              value={capDraft ?? cap}
              disabled={!preferences.limitComputeWorkers}
              onChange={(event) => {
                const { value, valueAsNumber, validity } = event.currentTarget;
                if (validity.valid && isWorkerCount(valueAsNumber)) {
                  setCapDraft(undefined);
                  onChange({ ...preferences, computeWorkerCap: valueAsNumber });
                } else {
                  setCapDraft(value);
                }
              }}
              onBlur={() => setCapDraft(undefined)}
            />
          </div>
          <p className="workspace-hardware-scope" id="compute-worker-scope">
            Applies to reply histograms, exact endgame lines, Solve opponent endgame,
            board-based bingo odds, Optimal exchange, and policy timelines.
          </p>
        </fieldset>
      </div>
      <div className="workspace-preference-list" role="tabpanel" id={`${tabsId}-Server-panel`}
        aria-labelledby={`${tabsId}-Server`} hidden={section !== "Server"}
      >
        <p className="small muted workspace-settings-scope">Applies to all profiles and devices using this server.</p>
        <ServerWordListSettings {...{ dictionaries, wordListDefaults, online }} />
      </div>
    </Modal>
  );
}

function ServerWordListSettings({ dictionaries, wordListDefaults, online }: {
  dictionaries: readonly Dictionary[];
  wordListDefaults: Readonly<WordListDefaults>;
  online: boolean;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function save(language: WordListLanguage, dictionaryId: string | null) {
    setSaving(true);
    setError("");
    try {
      await store.setWordListDefault(language, dictionaryId);
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <fieldset className="workspace-word-list-defaults" disabled={!online || saving}>
      <legend>Default word lists</legend>
      <p className="small muted">Preselects a word list for this language across board layouts.</p>
      {wordListLanguages.filter((language) => language !== "en").map((language) => (
        <label key={language}>
          <span>{wordListLanguageLabels[language]}</span>
          <select
            value={defaultDictionary(dictionaries, language, wordListDefaults)?.id ?? ""}
            onChange={(event) => void save(language, event.currentTarget.value || null)}
          >
            <option value="">No default</option>
            {dictionaries.filter((list) => dictionaryMatchesLanguage(list, language)).map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </select>
        </label>
      ))}
      {!online && <p className="small muted">Connect to the server to change word list defaults.</p>}
      {saving && <p className="small muted" role="status">Saving…</p>}
      {error && <p className="error" role="alert">{error}</p>}
    </fieldset>
  );
}
