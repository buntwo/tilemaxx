import { ArrowLeftRight, Ellipsis, SkipForward, UserRound, UsersRound } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { boardActionPlayer } from "../../shared/game-scoring";
import type { BoardlessTurn, Game, Player } from "../../shared/model";
import { rackLetters } from "../../shared/rack-entry";

export type RackExchangeEntry = {
  slots: number[];
  toggle: (slot: number) => void;
  confirm: () => void;
  cancel: () => void;
};

export function useBoardTurnActions(
  game: Game | undefined,
  showControls: boolean,
  onStart: () => void,
  onRecord: (player: Player, action: BoardlessTurn) => boolean,
) {
  const [opening, setOpening] = useState<{ gameId: string; player: Player }>();
  const [draft, setDraft] = useState<{ key: string; slots: number[]; count?: number }>();
  const [menuKey, setMenuKey] = useState<string>();
  const menu = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const firstCount = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  const turnLabelId = useId();
  const countId = useId();
  const groupId = useId();
  const inferred = useMemo(() => game && boardActionPlayer(game), [game]);
  const player = inferred ?? (opening?.gameId === game?.id ? opening?.player : undefined) ?? "you";
  const key = game && showControls ? JSON.stringify([
    game.id, game.board, game.rack, game.past.at(-1)?.at, game.past.length, player,
  ]) : undefined;
  const exchange = draft?.key === key ? draft : undefined;
  const opponentExchange = !!exchange && player === "opponent";
  const menuOpen = menuKey !== undefined && menuKey === key;

  function closeMenu() {
    setMenuKey(undefined);
    trigger.current?.focus({ preventScroll: true });
  }

  function cancel() {
    setDraft(undefined);
    closeMenu();
  }

  useEffect(() => {
    if (draft && !exchange) setDraft(undefined);
  }, [draft, exchange]);
  useEffect(() => {
    if (opponentExchange) firstCount.current?.focus();
  }, [opponentExchange]);
  useEffect(() => {
    if (!menuOpen) return;
    function dismissOutside(event: PointerEvent) {
      if (event.target instanceof Node && !menu.current?.contains(event.target))
        setMenuKey(undefined);
    }
    document.addEventListener("pointerdown", dismissOutside, true);
    return () => document.removeEventListener("pointerdown", dismissOutside, true);
  }, [menuOpen]);
  useEffect(() => {
    if (menuKey && !menuOpen) setMenuKey(undefined);
  }, [menuKey, menuOpen]);
  useEffect(() => {
    if (!exchange && !menuOpen) return;
    function escape(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      if (menuOpen) closeMenu();
      else cancel();
    }
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, [exchange, menuOpen]);

  if (!game) return {};
  const label = player === "you" ? "Your turn" : "Opponent’s turn";
  if (!key) return { player, label };

  function record(action: BoardlessTurn) {
    if (onRecord(player, action)) setDraft(undefined);
  }

  const controls = (
    <div className="board-turn-actions" data-player={player} role="group" aria-label={`Record turn · ${label}`}>
      {!inferred && (
        <button
          type="button"
          className="board-turn-button board-turn-player"
          aria-label={`${label}. Switch active player`}
          title={`${label}. Switch active player`}
          onClick={() => {
            setDraft(undefined);
            setOpening({ gameId: game.id, player: player === "you" ? "opponent" : "you" });
          }}
        >
          {player === "you" ? <UserRound size={14} aria-hidden="true" /> : <UsersRound size={14} aria-hidden="true" />}
        </button>
      )}
      <div
        ref={menu}
        className="board-turn-overflow"
        onBlur={(event) => {
          if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget))
            setMenuKey(undefined);
        }}
      >
        <button
          ref={trigger}
          type="button"
          className="board-turn-menu-trigger"
          aria-label="Turn actions"
          title="Turn actions"
          aria-expanded={menuOpen}
          aria-controls={menuId}
          onClick={() => setMenuKey(menuOpen ? undefined : key)}
        >
          <Ellipsis size={16} aria-hidden="true" />
        </button>
        <div id={menuId} className="board-turn-menu" role="group" aria-labelledby={turnLabelId} hidden={!menuOpen}>
          <div id={turnLabelId} className="board-turn-menu-heading">
            {player === "you" ? <UserRound size={14} aria-hidden="true" /> : <UsersRound size={14} aria-hidden="true" />}
            {label}
          </div>
          <button
            type="button"
            className="board-turn-menu-option"
            onClick={() => {
              closeMenu();
              record({ kind: "pass" });
            }}
          >
            <SkipForward size={15} aria-hidden="true" />
            Pass
            <span aria-hidden="true">0 pts</span>
          </button>
          <button
            type="button"
            className="board-turn-menu-option"
            disabled={player === "you" && !rackLetters(game.rack)}
            aria-expanded={!!exchange}
            aria-controls={opponentExchange ? countId : undefined}
            onClick={() => {
              closeMenu();
              if (exchange) setDraft(undefined);
              else {
                onStart();
                setDraft({ key, slots: [] });
              }
            }}
          >
            <ArrowLeftRight size={15} aria-hidden="true" />
            Exchange
          </button>
        </div>
      </div>
    </div>
  );

  const details = opponentExchange && (
    <div className="board-turn-count" data-player={player} id={countId}>
      <span id={groupId}>How many tiles did your opponent exchange?</span>
      <div className="board-turn-count-options" role="group" aria-labelledby={groupId}>
        {[...Array.from({ length: game.template.rackSize }, (_, i) => i + 1), 0].map((count, index) => (
          <button
            key={count}
            ref={index === 0 ? firstCount : undefined}
            type="button"
            className="button secondary"
            aria-pressed={exchange.count === count}
            onClick={() => setDraft({ ...exchange, count })}
          >
            {count || "Unknown"}
          </button>
        ))}
      </div>
      <div className="board-turn-confirm">
        <button
          type="button"
          className="button primary"
          disabled={exchange.count === undefined}
          onClick={() => record({ kind: "exchange", count: exchange.count || undefined })}
        >Record exchange</button>
        <button type="button" className="text-button" onClick={cancel}>Cancel</button>
      </div>
    </div>
  );

  const rackExchange: RackExchangeEntry | undefined = exchange && player === "you" ? {
    slots: exchange.slots,
    toggle(slot) {
      const slots = exchange.slots;
      setDraft({
        ...exchange,
        slots: slots.includes(slot) ? slots.filter((item) => item !== slot) : [...slots, slot].sort((a, b) => a - b),
      });
    },
    confirm: () => record({ kind: "exchange", slots: exchange.slots }),
    cancel,
  } : undefined;

  return { player, label, controls, details, rackExchange, dismiss: () => {
    setDraft(undefined);
    setMenuKey(undefined);
  } };
}
