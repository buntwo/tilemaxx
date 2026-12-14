import { useState } from "react";
import {
  Archive,
  Check,
  CircleHelp,
  Copy,
  Download,
  Eraser,
  History,
  ImagePlus,
  Plus,
  Play,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import { archiveForReview, moveToActiveGames } from "../../shared/archive-history";
import { countOtherGameTags, CUSTOM_PREMIUMS_TAG, gameTagKey, MAX_GAME_TAGS, updateGameTag } from "../../shared/game-tags";
import {
  emptyBoard,
  localDate,
  newGameFromSettings,
  remember,
  restoreArchivedGame,
  type Dictionary,
  type Game,
} from "../../shared/model";
import { resetGameScoring } from "../../shared/game-scoring";
import { CLEARED_BOARD } from "../../shared/score-recovery";
import { downloadGame } from "../game-export";
import { store } from "../store";
import { GameOptionDetails, type EditableGameDetails } from "./GameDetails";
import GameTagInput from "./GameTagInput";
import Modal from "./Modal";

type GameOptionDialog =
  | "screenshot"
  | "history"
  | "board-help"
  | "dictionaries"
  | "end-game"
  | "delete";

export default function GameOptions({
  game,
  position,
  board,
  dictionaries,
  online,
  boardLocked,
  onUpdate,
  onUpdatePosition,
  profileGames,
  onUpdateMetadata,
  onSaveDetails,
  onChooseGame,
  onResume,
  onArchived,
  onOpen,
  onReplay,
  onClose,
  notify,
}: {
  game: Game;
  position: Game;
  board: string;
  dictionaries: readonly Dictionary[];
  online: boolean;
  boardLocked: boolean;
  onUpdate: (game: Game) => void;
  onUpdatePosition: (game: Game) => void;
  profileGames: readonly Pick<Game, "tags">[];
  onUpdateMetadata: (game: Game) => void;
  onSaveDetails: (changes: Partial<EditableGameDetails>) => void;
  onChooseGame: (id: string) => void;
  onResume: () => void;
  onArchived: () => void;
  onOpen: (dialog: GameOptionDialog) => void;
  onReplay?: () => void;
  onClose: () => void;
  notify: (message: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [tag, setTag] = useState("");
  const [confirmRestore, setConfirmRestore] = useState(false);
  const atTagLimit = countOtherGameTags(game.tags) >= MAX_GAME_TAGS;
  const cannotAddTag = atTagLimit && gameTagKey(tag) !== CUSTOM_PREMIUMS_TAG;
  const connectionRequired = online ? undefined : "A server connection is required";
  const archivedPosition = game.archived ? restoreArchivedGame(position) : game;
  const savedOpponentRackCount = Object.keys(game.opponentRacks ?? {}).length;

  async function openCreatedGame(create: () => Promise<Game>, message?: string) {
    setBusy(true);
    setError("");
    try {
      const created = await create();
      onChooseGame(created.id);
      onClose();
      if (message) notify(message);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function startNewGame() {
    return openCreatedGame(
      () => store.createGame(newGameFromSettings(game, localDate())),
      "New game started.",
    );
  }

  function archiveAndStartNewGame() {
    return openCreatedGame(
      () => store.archiveAndStartNewGame(game.id, localDate()),
      "Game archived. New game started.",
    );
  }

  function toggleArchive() {
    onUpdate(game.archived ? moveToActiveGames(game) : archiveForReview(game));
    if (!game.archived) onArchived();
    onClose();
    notify(game.archived ? "Game moved to Active games." : "Game archived.");
  }

  function restoreGame() {
    onUpdatePosition(archivedPosition);
    if (savedOpponentRackCount) onUpdateMetadata({ ...game, opponentRacks: undefined });
    onClose();
    notify(game.archivedState ? "Archived position restored." : "Archived board restored.");
  }

  function exportGame() {
    setError("");
    try {
      downloadGame(game, dictionaries);
      onClose();
      notify("Game export started.");
    } catch {
      setError("The game export could not be downloaded. Try again.");
    }
  }

  if (confirmRestore) {
    return (
      <Modal key="restore" title="Restore game?" subtitle={game.name} onClose={() => setConfirmRestore(false)}>
        <p>
          This restores the original archived position.
          {savedOpponentRackCount > 0 && (
            <> It permanently removes {savedOpponentRackCount === 1 ? "1 saved opponent rack" : `all ${savedOpponentRackCount} saved opponent racks`}.</>
          )}
        </p>
        <footer className="modal-footer">
          <button className="button secondary" data-initial-focus onClick={() => setConfirmRestore(false)}>
            Cancel
          </button>
          <button className="button danger" disabled={boardLocked || !game.archived} onClick={restoreGame}>
            Restore game
          </button>
        </footer>
      </Modal>
    );
  }

  return (
    <Modal
      title="Game options"
      subtitle={game.name}
      className="game-options-modal"
      focusTitle
      onClose={onClose}
      closeDisabled={busy}
    >
      <div aria-busy={busy}>
        <div className="game-option-groups">
          <section aria-labelledby="game-option-board">
            <h3 id="game-option-board">Board tools</h3>
            <div className="game-option-list">
              {!game.archived && (
                <>
                  <button
                    disabled={busy || boardLocked}
                    onClick={() => onOpen("screenshot")}
                  >
                    <ImagePlus size={17} aria-hidden="true" /> Import screenshot
                  </button>
                  <button disabled={busy} onClick={() => onOpen("history")}>
                    <History size={17} aria-hidden="true" /> Move history
                  </button>
                </>
              )}
              {game.archived && (
                <button
                  disabled={busy || boardLocked}
                  onClick={() => {
                    if (savedOpponentRackCount) setConfirmRestore(true);
                    else restoreGame();
                  }}
                >
                  <Undo2 size={17} aria-hidden="true" /> Restore game
                </button>
              )}
              <button disabled={busy || !onReplay} onClick={onReplay}>
                <Play size={17} aria-hidden="true" /> Replay game
              </button>
              <button disabled={busy} onClick={() => onOpen("board-help")}>
                <CircleHelp size={17} aria-hidden="true" /> Board help
              </button>
            </div>
          </section>
          <GameOptionDetails
            game={game}
            end={archivedPosition.scoring?.end ?? game.scoring?.end}
            board={board}
            dictionaries={dictionaries}
            disabled={busy}
            onChooseDictionary={(dictionaryId) => onUpdate({ ...game, dictionaryId })}
            onChooseEnglishVariant={(englishVariant) => onUpdateMetadata({ ...game, englishVariant })}
            onChooseFirstPlayer={(firstPlayer) => onUpdateMetadata({ ...game, firstPlayer })}
            onAboutWordLists={() => onOpen("dictionaries")}
            onSaveDetails={onSaveDetails}
          />
        </div>
        <section className="game-option-tags" aria-labelledby="game-option-tags">
          <h3 id="game-option-tags">Tags</h3>
          {!!game.tags?.length && (
            <ul className="game-tag-list">
              {game.tags.map((tag) => (
                <li key={tag}>
                  <span>{tag}</span>
                  <button
                    type="button"
                    aria-label={`Remove tag ${tag}`}
                    disabled={busy}
                    onClick={() => onUpdateMetadata(updateGameTag(game, tag, "remove-tag"))}
                  >
                    <X size={14} aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <form
            className="game-tag-form"
            onSubmit={(event) => {
              event.preventDefault();
              if (busy || cannotAddTag) return;
              const next = updateGameTag(game, tag, "add-tag");
              if (next !== game) onUpdateMetadata(next);
              setTag("");
            }}
          >
            <GameTagInput
              games={profileGames}
              aria-label="New tag"
              placeholder="New tag"
              value={tag}
              disabled={busy}
              onValueChange={setTag}
            />
            <button type="submit" className="button secondary" disabled={busy || cannotAddTag || !tag.trim()}>
              Add tag
            </button>
          </form>
          {atTagLimit && <p className="muted">This game can have {MAX_GAME_TAGS} tags in addition to {CUSTOM_PREMIUMS_TAG}.</p>}
        </section>
        <section className="game-option-manage" aria-labelledby="game-option-manage">
          <h3 id="game-option-manage">Manage game</h3>
          <div className="game-option-list game-option-split" role="group" aria-label="Start or duplicate">
            <button
              aria-label="Start new game"
              disabled={busy || !online}
              title={connectionRequired ?? (game.solo ? "Same settings, starting today" : "Same opponent and settings, starting today")}
              onClick={() => void startNewGame()}
            >
              <Plus size={17} aria-hidden="true" /> Start new
            </button>
            <button
              aria-label="Duplicate game"
              disabled={busy || !online}
              title={connectionRequired}
              onClick={() =>
                void openCreatedGame(() =>
                  store.createGame({
                    ...game,
                    name: `${game.name.slice(0, 65)} (copy)`,
                    archived: false,
                    archivedBoard: undefined,
                    archivedState: undefined,
                  }),
                )
              }
            >
              <Copy size={17} aria-hidden="true" /> Duplicate
            </button>
          </div>
          <div className="game-option-list game-option-split" role="group" aria-label="Archive actions">
            <button disabled={busy} onClick={toggleArchive}>
              <Archive size={17} aria-hidden="true" />
              {game.archived ? "Move to Active games" : "Archive game"}
            </button>
            {!game.archived && (
              <button
                disabled={busy || !online}
                title={connectionRequired}
                onClick={() => void archiveAndStartNewGame()}
              >
                <span className="game-option-icons" aria-hidden="true">
                  <Archive size={17} />
                  <Plus size={17} />
                </span>
                <span className="game-option-archive-start-label">Archive &amp; start new</span>
              </button>
            )}
          </div>
          {(archivedPosition.scoring?.end || !game.archived) && (
            <div className="game-option-list">
              {archivedPosition.scoring?.end ? (
                <button disabled={busy} onClick={onResume}>
                  <Play size={17} aria-hidden="true" />
                  <span>
                    Resume game
                    {game.archived && <small>Continue from the saved final position</small>}
                  </span>
                </button>
              ) : (
                <button disabled={busy} onClick={() => onOpen("end-game")}>
                  <Check size={17} aria-hidden="true" /> End game
                </button>
              )}
            </div>
          )}
          <div className="game-option-list">
            <button disabled={busy} onClick={exportGame}>
              <Download size={17} aria-hidden="true" /> Export game
            </button>
          </div>
          <div className="game-option-list game-option-reset">
            <button
              disabled={busy || boardLocked}
              onClick={() => {
                onUpdatePosition({
                  ...position,
                  ...remember(position, CLEARED_BOARD),
                  scoring: resetGameScoring(position),
                  board: emptyBoard(position.template.size),
                  rack: "",
                  excludedRackSlots: undefined,
                  requiredRackSlots: undefined,
                });
                onClose();
                notify("Board cleared. Use Undo to restore it.");
              }}
            >
              <Eraser size={17} aria-hidden="true" />
              <span>Clear board and rack<small>Can be undone</small></span>
            </button>
            <button
              className="game-option-danger"
              disabled={busy}
              onClick={() => onOpen("delete")}
            >
              <Trash2 size={17} aria-hidden="true" />
              <span>Delete game<small>Permanently removes the game and history</small></span>
            </button>
          </div>
        </section>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
    </Modal>
  );
}
