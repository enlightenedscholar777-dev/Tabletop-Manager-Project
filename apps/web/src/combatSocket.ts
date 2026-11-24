// REST/SSE connection to the combat API.
// The API owns combat state. This adapter fetches the initial snapshot, listens
// for server-sent updates, and posts player actions back to the API.

import type { CombatApi, DmDecision, DmMode, PendingAction, StateInput, View } from "./quickCombat.ts";

export type ConnectionStatus = "off" | "connecting" | "live" | "offline";

interface ApiCombatant {
  id: string;
  name: string;
  team: string;
  hp: number;
  maxHp: number;
  armorClass: number;
  abilities?: Record<"strength" | "dexterity" | "constitution" | "intelligence" | "wisdom" | "charisma", number>;
  initiative: number;
  remainingActions: number;
  actions?: Array<{
    id: string;
    name: string;
    attackBonus: number;
    damageRoll: string;
    targetCount: number;
    attackCount: number;
    ammo?: { current: number; max: number } | null;
  }>;
}

// A request the API paused for the DM
type ApiPending =
  | {
      id: string;
      type: "attack";
      actorId: string;
      request: { action: { name: string } };
      attacks: Array<{
        targetId: string;
        targetArmorClass: number;
        naturalRoll: number;
        totalRoll: number;
        hit: boolean;
        critical: boolean;
        damage: number;
      }>;
    }
  | { id: string; type: "end-turn"; actorId: string };

interface ApiState {
  result: "won" | "lost" | null;
  round: number;
  activeCombatantId: string | null;
  dmMode?: DmMode;
  pendingAction?: ApiPending | null;
  combatants: ApiCombatant[];
  log?: string[];
}

function apiUrl(): string {
  const fromPage = new URLSearchParams(window.location.search).get("api");
  return (fromPage || (import.meta.env.VITE_COMBAT_API_URL as string | undefined)
    || "http://127.0.0.1:3001").replace(/\/$/, "");
}

function viewerId(): string | null {
  return new URLSearchParams(window.location.search).get("playerId");
}

function toPending(p: ApiPending | null | undefined): PendingAction | null {
  if (!p) return null;
  if (p.type === "end-turn") {
    return { id: p.id, type: "end-turn", actorId: p.actorId, actionName: "", attacks: [] };
  }
  return {
    id: p.id,
    type: "attack",
    actorId: p.actorId,
    actionName: p.request.action.name,
    attacks: p.attacks.map((a) => ({
      targetId: a.targetId,
      targetAc: a.targetArmorClass,
      naturalRoll: a.naturalRoll,
      totalRoll: a.totalRoll,
      hit: a.hit,
      critical: a.critical,
      damage: a.damage,
    })),
  };
}

function toStateInput(apiState: ApiState): StateInput {
  return {
    result: apiState.result,
    round: apiState.round,
    activeId: apiState.activeCombatantId,
    viewerId: viewerId(),
    log: apiState.log ?? [],
    dmMode: apiState.dmMode,
    pending: toPending(apiState.pendingAction),
    combatants: apiState.combatants.map((c) => ({
      id: c.id,
      name: c.name,
      type: c.team === "bad" ? "monster" : "player",
      initiative: c.initiative,
      hp: c.hp,
      maxHp: c.maxHp,
      ac: c.armorClass,
      abilities: c.abilities ? {
        str: { score: c.abilities.strength },
        dex: { score: c.abilities.dexterity },
        con: { score: c.abilities.constitution },
        int: { score: c.abilities.intelligence },
        wis: { score: c.abilities.wisdom },
        cha: { score: c.abilities.charisma },
      } : null,
      movement: { current: null, max: null },
      resources: { actions: c.remainingActions, bonusActions: null, reactions: null },
      actions: (c.actions ?? []).map((a) => ({
        name: a.name,
        ammo: a.ammo ?? null,
        proficient: null,
        ability: null,
        range: null,
        toHit: a.attackBonus,
        damage: a.damageRoll,
        damageType: null,
        targetCount: a.targetCount,
        attackCount: a.attackCount,
        id: a.id,
      })),
    })),
  };
}

export function connectCombat(api: CombatApi): boolean {
  const base = apiUrl();
  let events: EventSource | null = null;
  let stopped = false;

  const setStatus = (status: ConnectionStatus): void => {
    api.connection = status;
    document.body.dataset.connection = status;
    api.render();
  };

  const applyCommandResponse = async (response: Response): Promise<void> => {
    const result = await response.json() as {
      error?: string;
    };
    if (!response.ok) {
      throw new Error(result.error ?? `Combat API returned ${response.status}`);
    }
  };

  // Use the ordered event stream for snapshots, including the first one.
  api.onRestart = async () => {
    await applyCommandResponse(await fetch(`${base}/api/combat/restart`, { method: "POST" }));
  };

  api.onEndTurn = (combatantId) => {
    void fetch(`${base}/api/combat/end-turn`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ actorId: combatantId }),
    }).then(applyCommandResponse)
      .catch((error: unknown) => console.warn("[combat] end turn failed", error));
  };

  // The DM picks a mode then the API decides so the highlighted button only changes once the server has accepted it.
  api.onDmModeChange = (mode) => {
    void fetch(`${base}/api/combat/dm-mode`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode }),
    }).then(applyCommandResponse)
      .catch((error: unknown) => console.warn("[combat] DM mode change failed", error));
  };

  // The DM's decision on a paused attack, the API applies it and sends the new state back
  api.onDecision = async (decision: DmDecision) => {
    const actionId = api.state.pending?.id;
    if (!actionId) return;
    await applyCommandResponse(await fetch(`${base}/api/combat/decision`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ actionId, ...decision }),
    }));
  };

  api.onAttack = (combatantId, actionIndex, targetIds) => {
    const combatant = api.state.combatants.find((c) => c.id === combatantId);
    const action = combatant?.actions[actionIndex];
    if (!action) return;

    void fetch(`${base}/api/combat/actions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        type: "attack",
        actorId: combatantId,
        action: {
          id: action.id ?? `action:${action.name}`,
          name: action.name,
          attackBonus: action.toHit ?? 0,
          damageRoll: action.damage ?? "0",
          targetCount: action.targetCount ?? 1,
          attackCount: action.attackCount ?? 1,
          ammo: action.ammo,
        },
        targetIds,
      }),
    }).then(applyCommandResponse)
      .catch((error: unknown) => console.warn("[combat] attack failed", error));
  };

  events = new EventSource(`${base}/api/combat/events`);
  events.addEventListener("open", () => setStatus("live"));
  events.addEventListener("combat.updated", (event) => {
    try {
      api.update(toStateInput(JSON.parse((event as MessageEvent<string>).data) as ApiState));
    } catch (error) {
      console.warn("[combat] ignored invalid SSE update", error);
    }
  });
  events.addEventListener("error", () => {
    if (!stopped) setStatus("offline");
  });

  api.onViewChange = (_view: View) => undefined;
  window.addEventListener("beforeunload", () => {
    stopped = true;
    events?.close();
  }, { once: true });
  setStatus("connecting");
  return true;
}


