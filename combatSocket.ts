// REST/SSE connection to the combat API.
// The API owns combat state. This adapter fetches the initial snapshot, listens
// for server-sent updates, and posts player actions back to the API.

import type { CombatApi, DmMode, PendingAction, StateInput, View } from "./quickCombat.ts";

export type ConnectionStatus = "off" | "connecting" | "live" | "offline";

interface ApiCombatant {
  id: string;
  name: string;
  team: string;
  hp: number;
  maxHp: number;
  armorClass: number;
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

// Combat snapshots can include a pending DM review
interface ApiState {
  dmMode: DmMode;
  pendingAction: PendingAction | null;
  round: number;
  activeCombatantId: string | null;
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

function toStateInput(apiState: ApiState): StateInput {
  return {
    // Keep the server's current mode and preview in shared combat state
    dmMode: apiState.dmMode,
    pendingAction: apiState.pendingAction,
    round: apiState.round,
    activeId: apiState.activeCombatantId,
    viewerId: viewerId(),
    log: apiState.log ?? [],
    combatants: apiState.combatants.map((c) => ({
      id: c.id,
      name: c.name,
      type: c.team === "bad" ? "monster" : "player",
      initiative: c.initiative,
      hp: c.hp,
      maxHp: c.maxHp,
      ac: c.armorClass,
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

async function readState(api: CombatApi, base: string): Promise<void> {
  const response = await fetch(`${base}/api/combat`, { cache: "no-store" });
  if (!response.ok) throw new Error(`Combat API returned ${response.status}`);
  api.update(toStateInput(await response.json() as ApiState));
}

export function connectCombat(api: CombatApi): boolean {
  const base = apiUrl();
  let events: EventSource | null = null;
  let stopped = false;
  let snapshotCount = 0;

  const setStatus = (status: ConnectionStatus): void => {
    api.connection = status;
    document.body.dataset.connection = status;
  };

  const postCommand = async (path: string, body: object): Promise<void> => {
    const snapshotAtRequest = snapshotCount;
    const response = await fetch(`${base}/api/combat/${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const result = await response.json() as {
      state?: ApiState;
      error?: string;
    };
    if (!response.ok) {
      throw new Error(result.error ?? `Combat API returned ${response.status}`);
    }
    // Skip this response if the event stream has already delivered an update
    if (result.state && snapshotAtRequest === snapshotCount) {
      api.update(toStateInput(result.state));
    }
  };

  // Send DM commands separately from the existing attack and end-turn handlers
  api.onDmMode = mode => postCommand("dm-mode", { mode });
  api.onDmDecision = (actionId, decision) => postCommand("decision", { actionId, ...decision });
  const applyCommandResponse = async (response: Response): Promise<void> => {
    const result = await response.json() as {
      state?: ApiState;
      error?: string;
    };
    if (!response.ok) {
      console.warn("[combat] command was rejected", result.error ?? response.status);
      return;
    }
    // Update immediately from the command response
    // SSE will send the same snapshot to every connected client afterward
    if (result.state) api.update(toStateInput(result.state));
  };

  api.onEndTurn = (combatantId) => {
    void fetch(`${base}/api/combat/end-turn`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ actorId: combatantId }),
    }).then(applyCommandResponse)
      .catch((error: unknown) => console.warn("[combat] end turn failed", error));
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

  void readState(api, base).catch((error: unknown) => {
    console.warn("[combat] unable to read combat API", error);
    setStatus("offline");
  });

  events = new EventSource(`${base}/api/combat/events`);
  events.addEventListener("open", () => setStatus("live"));
  events.addEventListener("combat.updated", (event) => {
    try {
      const snapshot = JSON.parse((event as MessageEvent<string>).data) as ApiState;
      // Track stream updates so a DM command can detect a newer snapshot
      snapshotCount++;
      api.update(toStateInput(snapshot));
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
