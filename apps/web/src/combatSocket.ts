// Live connection to the combat server (WebSocket).
//
// The server keeps the one true combat state and pushes every change to the
// DM and all the players. This file only listens and calls window.combat, so
// both views redraw together.
//
// It stays OFF unless a server address is given, so nothing changes until
// the server exists. Turn it on with either:
//   - the page address:   quickCombat.html?ws=ws://localhost:3000/combat
//   - an env variable:    VITE_COMBAT_WS_URL=ws://localhost:3000/combat   (in apps/web/.env)
//
// Messages (all JSON)
//   server -> browser
//     { "type": "state", "state": { ...same shape as window.combat.update() } }
//     { "type": "log",   "lines": ["P2 ends their turn"] }
//   browser -> server
//     { "type": "hello",   "view": "dm" | "player" }   (sent on connect and whenever the view changes)
//     { "type": "endTurn", "combatantId": "p2" }

import type { CombatApi, StateInput, View } from "./quickCombat.ts";

type ServerMessage =
  | { type: "state"; state: StateInput }
  | { type: "log"; lines: string[] };

type ClientMessage =
  | { type: "hello"; view: View }
  | { type: "endTurn"; combatantId: string };

export type ConnectionStatus = "off" | "connecting" | "live" | "offline";

const RETRY_MIN_MS = 1000;
const RETRY_MAX_MS = 15000;

// Where is the server? (page address wins over the env variable)
function getServerUrl(): string | null {
  const fromPage = new URLSearchParams(window.location.search).get("ws");
  const fromEnv: unknown = import.meta.env.VITE_COMBAT_WS_URL;
  const raw = fromPage ?? (typeof fromEnv === "string" ? fromEnv : "");
  if (!raw) return null;

  try {
    const url = new URL(raw);
    // only real websocket addresses
    return url.protocol === "ws:" || url.protocol === "wss:" ? url.href : null;
  } catch {
    return null;
  }
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null;

// Never trust data coming over the network: check it before it reaches the screen
function parseMessage(data: unknown): ServerMessage | null {
  if (typeof data !== "string") return null;

  let msg: unknown;
  try {
    msg = JSON.parse(data);
  } catch {
    return null;
  }
  if (!isObject(msg)) return null;

  if (msg.type === "state" && isObject(msg.state)) {
    const state = msg.state;
    // every combatant needs at least an id and a name
    if (state.combatants !== undefined) {
      if (!Array.isArray(state.combatants)) return null;
      const ok = state.combatants.every(
        (c: unknown) => isObject(c) && typeof c.id === "string" && typeof c.name === "string"
      );
      if (!ok) return null;
    }
    return { type: "state", state: state as StateInput };
  }

  if (
    msg.type === "log" &&
    Array.isArray(msg.lines) &&
    msg.lines.every((l: unknown) => typeof l === "string")
  ) {
    return { type: "log", lines: msg.lines as string[] };
  }

  return null;
}

export function connectCombat(api: CombatApi): boolean {
  const url = getServerUrl();
  if (!url) return false; // no server configured, stay offline

  let socket: WebSocket | null = null;
  let retryMs = RETRY_MIN_MS;
  let retryTimer: number | undefined;

  const setStatus = (status: ConnectionStatus): void => {
    api.connection = status;
    document.body.dataset.connection = status; // handy for styling later
  };

  const send = (msg: ClientMessage): boolean => {
    if (socket?.readyState !== WebSocket.OPEN) return false;
    socket.send(JSON.stringify(msg));
    return true;
  };

  function open(): void {
    setStatus("connecting");
    const ws = new WebSocket(url as string);
    socket = ws;

    ws.addEventListener("open", () => {
      retryMs = RETRY_MIN_MS;
      setStatus("live");
      const view = api.getView();
      if (view) send({ type: "hello", view });
    });

    ws.addEventListener("message", (event: MessageEvent<unknown>) => {
      const msg = parseMessage(event.data);
      if (!msg) {
        console.warn("[combat] ignored a message it didn't understand");
        return;
      }
      if (msg.type === "state") api.update(msg.state);
      else api.addLog(...msg.lines);
    });

    ws.addEventListener("close", () => {
      setStatus("offline");
      // try again, waiting a little longer each time (up to 15 seconds)
      retryTimer = window.setTimeout(open, retryMs);
      retryMs = Math.min(retryMs * 2, RETRY_MAX_MS);
    });

    // an error is always followed by "close", which handles the retry
    ws.addEventListener("error", () => ws.close());
  }

  // End Turn goes to the server. The server decides what happens and sends
  // the new state back, so the screen only changes when the server says so.
  api.onEndTurn = (combatantId) => {
    if (!send({ type: "endTurn", combatantId })) {
      console.warn("[combat] not connected, End Turn was not sent");
    }
  };

  // Tell the server which view this screen is (so it can send the right data)
  api.onViewChange = (view) => {
    send({ type: "hello", view });
  };

  window.addEventListener("beforeunload", () => {
    window.clearTimeout(retryTimer);
    socket?.close();
  });

  open();
  return true;
}