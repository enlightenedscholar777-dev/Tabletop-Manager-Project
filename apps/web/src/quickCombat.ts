// Types 
type View = "dm" | "player";

interface Resources {
  actions: number | null;
  bonusActions: number | null;
  reactions: number | null;
}

interface Combatant {
  id: string;
  name: string;
  type: "player" | "monster";
  initiative: number | null;
  hp: number | null;
  maxHp: number | null;
  ac: number | null;
  actions: string[];          // DM view action list (attack, spell, etc)
  resources: Resources;
  creatureActions: string[];  // shown on the monster's card in Player view
}

interface CombatState {
  round: number | null;
  activeId: string | null;    // id of the combatant whose turn it is
  combatants: Combatant[];
  log: string[];
  legendaryNote: string | null;
}

// Shared state, both views read from this
// once we get the data you should just need to 
// call render() so both views update together (haven't tested this yet)
const state: CombatState = {
  round: null,
  activeId: null,
  combatants: [],
  log: [],
  legendaryNote: null,
};

let currentView: View | null = null;

// some helper functions  
function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string | number | null
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function getEl<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing element #${id}`);
  return node as T;
}

// Shows — until a values are available
const show = (v: string | number | null | undefined): string =>
  v === null || v === undefined || v === "" ? "—" : String(v);

// Formats hp as 8/16 or just 8 if max hp is not known
const formatHp = (c: Combatant | undefined): string => {
  if (!c) return "—";
  return c.maxHp !== null ? `${show(c.hp)}/${show(c.maxHp)}` : show(c.hp);
};

// Element refs
const consoleEmpty = getEl<HTMLDivElement>("consoleEmpty");
const consoleBody = getEl<HTMLDivElement>("consoleBody");
const playerView = getEl<HTMLElement>("playerView");
const dmView = getEl<HTMLElement>("dmView");

// Renderers
function renderTracker(): void {
  getEl("roundLabel").textContent = `Round ${show(state.round)}`;

  const rows = getEl("trackerRows");
  rows.replaceChildren();

  state.combatants.forEach((c) => {
    const row = el("div", "tracker-row");
    if (c.id === state.activeId) row.classList.add("active");

    row.append(
      el("span", "", show(c.name)),
      el("span", "", show(c.initiative)),
      el("span", "", formatHp(c)),
      el("span", "", show(c.ac))
    );
    rows.append(row);
  });
}

function renderLog(): void {
  const rows = getEl("logRows");
  rows.replaceChildren();
  state.log.forEach((line) => rows.append(el("div", "log-line", line)));
  rows.scrollTop = rows.scrollHeight;
}

function renderPlayerView(): void {
  getEl("legendaryBanner").textContent =
    state.legendaryNote ?? "Reactions and Legendary Actions Available";

  const grid = getEl("creatureGrid");
  grid.replaceChildren();

  const monsters = state.combatants.filter((c) => c.type === "monster");
  const SLOTS = 8; // 4 x 2 grid (can be changed later if we want to make it dynamic)

  for (let i = 0; i < SLOTS; i++) {
    const m: Combatant | undefined = monsters[i];
    const card = el("div", m ? "creature-card" : "creature-card empty");

    if (m) {
      card.append(el("div", "creature-name", show(m.name)));
      const list = el("div", "creature-actions");
      m.creatureActions.forEach((a) => list.append(el("div", "", a)));
      card.append(list);
    }
    grid.append(card);
  }
}

function renderDmView(): void {
  const active = state.combatants.find((c) => c.id === state.activeId);

  getEl("dmCreatureName").textContent = show(active?.name);
  getEl("dmHp").textContent =
    active && active.maxHp !== null
      ? `${show(active.hp)} / ${show(active.maxHp)}`
      : show(active?.hp);
  getEl("dmAc").textContent = show(active?.ac);

  getEl("resActions").textContent = show(active?.resources.actions);
  getEl("resBonus").textContent = show(active?.resources.bonusActions);
  getEl("resReactions").textContent = show(active?.resources.reactions);

  const list = getEl("actionList");
  list.replaceChildren();
  (active?.actions ?? []).forEach((a) => list.append(el("button", "action-item", a)));
}

// refresh everything from state when entry
function render(): void {
  renderTracker();
  renderLog();
  renderPlayerView();
  renderDmView();
}

// Switching views
function setView(view: View): void {
  currentView = view;

  consoleEmpty.hidden = true;
  consoleBody.hidden = false;
  playerView.hidden = view !== "player";
  dmView.hidden = view !== "dm";

  document.querySelectorAll<HTMLButtonElement>(".view-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.view === view);
  });
}

document.querySelectorAll<HTMLButtonElement>(".view-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    const view = btn.dataset.view;
    if (view === "dm" || view === "player") setView(view);
  });
});

render();

// Some stuff that might be used later (don't know until DB and such get added)
// Lets other code do: window.combat.update({ round: 1 })
interface CombatApi {
  state: CombatState;
  render: () => void;
  update: (changes: Partial<CombatState>) => void;
  addLog: (...lines: string[]) => void;
  getView: () => View | null;
}

declare global {
  interface Window {
    combat: CombatApi;
  }
}

window.combat = {
  state,
  render,
  update(changes) {
    Object.assign(state, changes);
    render();
  },
  addLog(...lines) {
    state.log.push(...lines);
    renderLog();
  },
  getView: () => currentView, // also keeps currentView "used" for the compiler
};