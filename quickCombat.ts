import { connectCombat, type ConnectionStatus } from "./combatSocket.ts";

// Types of DM Approval and decision modes
export type DmMode = "hands-off" | "balanced" | "pedantic";

export type DmDecision =
  | { type: "approve" | "undo" }
  | { type: "override"; edits: Array<{ attackIndex: number; naturalRoll?: number; damage?: number }> };

export type PendingAction =
  | { id: string; type: "end-turn"; actorId: string }
  | { id: string; type: "attack"; actorId: string; request: { action: { name: string } }; attacks: Array<{
      targetId: string;
      targetArmorClass: number;
      naturalRoll: number;
      totalRoll: number;
      hit: boolean;
      critical: boolean;
      damage: number;
    }> };

export type View = "dm" | "player";
type TabId = "actions" | "bonusActions" | "reactions" | "features" | "spells";
type ActionCategory = "actions" | "bonusActions" | "reactions";
type AbilityKey = "str" | "dex" | "con" | "int" | "wis" | "cha";

interface Resources {
  actions: number | null;       // how many are left this turn
  bonusActions: number | null;
  reactions: number | null;
}

// Mod is optional, if only the score is known, the mod is worked out from it
interface Ability {
  score?: number | null;
  mod?: number | null;
}
type Abilities = Partial<Record<AbilityKey, Ability>>;

interface CharClass {
  name: string;
  level: number;
}

interface Movement {
  current: number | null;
  max: number | null;
}

interface Ammo {
  current: number;
  max: number;
}

// One row in the Actions, Bonus Actions, Reactions table
interface ActionEntry {
  id?: string;
  name: string;
  ammo: Ammo | null;
  proficient: boolean | null;
  ability: string | null;       // STR, DEX...
  range: string | null;         // melee, 60/120 ft
  toHit: number | null;
  damage: string | null;        // 1d6+5
  damageType: string | null;
  targetCount?: number;
  attackCount?: number;
}

// One row in the Features, pells lists
interface InfoEntry {
  name: string;
  detail: string | null;
}

interface Combatant {
  id: string;
  name: string;
  type: "player" | "monster";
  classes: CharClass[];           // empty for most monsters
  initiative: number | null;
  hp: number | null;
  maxHp: number | null;
  tempHp: number | null;
  ac: number | null;
  tempAc: number | null;          // temp. AC boosts
  movement: Movement;
  abilities: Abilities | null;
  resources: Resources;
  actions: ActionEntry[];
  bonusActions: ActionEntry[];
  reactions: ActionEntry[];
  features: InfoEntry[];
  spells: InfoEntry[];
  creatureActions: string[];      // shown on the monster's card on the waiting screen
}

// Keep incoming approval data alongside the rest of encounter state
interface CombatState {
  dmMode: DmMode | null;
  pendingAction: PendingAction | null;
  round: number | null;
  activeId: string | null;        // id of the combatant whose turn it is
  viewerId: string | null;        // id of the combatant this screen's player controls
  combatants: Combatant[];
  log: string[];
  legendaryNote: string | null;
}

// What update() accepts. Only id and name are required, everything else gets
// a default so half-filled data can't break the screen. Actions can also just
// be plain strings (they become a row with only a name).
type ActionInput = string | (Partial<ActionEntry> & { name: string });
type InfoInput = string | (Partial<InfoEntry> & { name: string });

type CombatantInput = { id: string; name: string } & Partial<
  Omit<
    Combatant,
    | "id"
    | "name"
    | "resources"
    | "movement"
    | "actions"
    | "bonusActions"
    | "reactions"
    | "features"
    | "spells"
  >
> & {
    resources?: Partial<Resources>;
    movement?: Partial<Movement>;
    actions?: ActionInput[];
    bonusActions?: ActionInput[];
    reactions?: ActionInput[];
    features?: InfoInput[];
    spells?: InfoInput[];
  };

export type StateInput = Partial<Omit<CombatState, "combatants">> & {
  combatants?: CombatantInput[];
};

// Shared state, both views read from this
const state: CombatState = {
  // Approval data starts empty until the server sends a snapshot
  dmMode: null,
  pendingAction: null,
  round: null,
  activeId: null,
  viewerId: null,
  combatants: [],
  log: [],
  legendaryNote: null,
};

let currentView: View | null = null;
let activeTab: TabId = "actions";

// Some helper functions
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

// Shows — until a value is available
const show = (v: string | number | null | undefined): string =>
  v === null || v === undefined || v === "" ? "—" : String(v);

// Formats hp as 8/16 or just 8 if max hp is not known
const formatHp = (c: Combatant | undefined): string => {
  if (!c) return "—";
  return c.maxHp !== null ? `${show(c.hp)}/${show(c.maxHp)}` : show(c.hp);
};

// +7, +0, -1 (used for to-hit)
const formatBonus = (n: number | null): string =>
  n === null ? "—" : n >= 0 ? `+${n}` : String(n);

// +5, 0, -1 (used on the ability diamonds, a 0 modifier is just "0")
const formatMod = (n: number | null): string =>
  n === null ? "—" : n > 0 ? `+${n}` : String(n);

// Turns missing/partial data into a full Combatant
const makeAction = (a: ActionInput): ActionEntry => {
  const x: Partial<ActionEntry> & { name: string } =
    typeof a === "string" ? { name: a } : a;
  return {
    id: x.id,
    name: x.name,
    ammo: x.ammo ?? null,
    proficient: x.proficient ?? null,
    ability: x.ability ?? null,
    range: x.range ?? null,
    toHit: x.toHit ?? null,
    damage: x.damage ?? null,
    damageType: x.damageType ?? null,
    targetCount: x.targetCount ?? 1,
    attackCount: x.attackCount ?? 1,
  };
};

const makeInfo = (a: InfoInput): InfoEntry => {
  const x: Partial<InfoEntry> & { name: string } =
    typeof a === "string" ? { name: a } : a;
  return { name: x.name, detail: x.detail ?? null };
};

function makeCombatant(i: CombatantInput): Combatant {
  return {
    id: i.id,
    name: i.name,
    type: i.type ?? "monster",
    classes: i.classes ?? [],
    initiative: i.initiative ?? null,
    hp: i.hp ?? null,
    maxHp: i.maxHp ?? null,
    tempHp: i.tempHp ?? null,
    ac: i.ac ?? null,
    tempAc: i.tempAc ?? null,
    movement: {
      current: i.movement?.current ?? null,
      max: i.movement?.max ?? null,
    },
    abilities: i.abilities ?? null,
    resources: {
      actions: i.resources?.actions ?? null,
      bonusActions: i.resources?.bonusActions ?? null,
      reactions: i.resources?.reactions ?? null,
    },
    actions: (i.actions ?? []).map(makeAction),
    bonusActions: (i.bonusActions ?? []).map(makeAction),
    reactions: (i.reactions ?? []).map(makeAction),
    features: (i.features ?? []).map(makeInfo),
    spells: (i.spells ?? []).map(makeInfo),
    creatureActions: i.creatureActions ?? [],
  };
}

// Whoever's turn it is and whoever is the one looking at the screen (dm or player)
const getActive = (): Combatant | undefined =>
  state.combatants.find((c) => c.id === state.activeId);

// Player view: it's their turn when the active combatant is the one they control.
// DM view: the DM runs the monsters, so it's their turn when a monster is active.
function isMyTurn(): boolean {
  const active = getActive();
  if (!active) return false;
  if (currentView === "dm") return active.type === "monster";
  if (currentView === "player") return active.id === state.viewerId;
  return false;
}

// Element refs
const consoleEmpty = getEl<HTMLDivElement>("consoleEmpty");
const consoleBody = getEl<HTMLDivElement>("consoleBody");
const waitView = getEl<HTMLElement>("waitView");
const sheetView = getEl<HTMLElement>("sheetView");

// Tracker (left side of the screen)
// HP bar color depends on how much HP is left
function hpTier(ratio: number): string {
  if (ratio >= 0.9) return "hp-full";
  if (ratio >= 0.65) return "hp-high";
  if (ratio >= 0.4) return "hp-mid";
  if (ratio >= 0.2) return "hp-low";
  return "hp-crit";
}

function hpBar(c: Combatant): HTMLElement {
  const bar = el("span", "hp-bar");
  if (c.hp === null || c.maxHp === null || c.maxHp <= 0) {
    bar.classList.add("unknown");
    bar.title = "HP unknown";
    return bar;
  }

  const ratio = Math.min(1, Math.max(0, c.hp / c.maxHp));
  const fill = el("span", `hp-fill ${hpTier(ratio)}`);
  // tiny sliver stays visible as long as they are still alive
  fill.style.width = `${Math.max(ratio * 100, c.hp > 0 ? 6 : 0)}%`;

  bar.title = formatHp(c);
  bar.setAttribute("role", "img");
  bar.setAttribute("aria-label", `HP ${formatHp(c)}`);
  bar.append(fill);
  return bar;
}

// Player sees HP bars, DM see the numbers
function renderTracker(): void {
  getEl("roundLabel").textContent = `Round ${show(state.round)}`;

  const rows = getEl("trackerRows");
  rows.replaceChildren();

  state.combatants.forEach((c) => {
    const row = el("div", "tracker-row");
    if (c.id === state.activeId) row.classList.add("active");

    const name = el("span", "tracker-name", show(c.name));
    name.title = c.name;

    row.append(
      name,
      el("span", "", show(c.initiative)),
      currentView === "dm" ? el("span", "", formatHp(c)) : hpBar(c),
      el("span", "", show(c.ac))
    );
    rows.append(row);
  });
}

// Event log (right side of the screen)
function renderLog(): void {
  const rows = getEl("logRows");
  rows.replaceChildren();
  state.log.forEach((line) => rows.append(el("div", "log-line", line)));
  rows.scrollTop = rows.scrollHeight;
}

// Waiting screen (player view when it's not their turn)
function renderWaitView(): void {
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

// Character sheet (DM view always, player view on their turn)
const ABILITIES: { key: AbilityKey; label: string }[] = [
  { key: "str", label: "STR" },
  { key: "dex", label: "DEX" },
  { key: "con", label: "CON" },
  { key: "int", label: "INT" },
  { key: "wis", label: "WIS" },
  { key: "cha", label: "CHA" },
];

// The shapes under each tab shows how many of that resource are left
const PIP_SHAPE: Record<keyof Resources, string> = {
  actions: "circle",
  bonusActions: "triangle",
  reactions: "square",
};
const MAX_PIPS = 6;

function renderAbilities(abilities: Abilities | null | undefined): void {
  const wrap = getEl("abilities");
  wrap.replaceChildren();

  ABILITIES.forEach(({ key, label }) => {
    const ab = abilities?.[key];
    const score = ab?.score ?? null;
    // D&D rule: mod = (score - 10) / 2, rounded down
    const mod = ab?.mod ?? (score !== null ? Math.floor((score - 10) / 2) : null);

    const diamond = el("div", "ability");
    diamond.append(
      el("span", "ability-label", label),
      el("span", "ability-mod", formatMod(mod)),
      el("span", "ability-score", show(score))
    );
    wrap.append(diamond);
  });
}

// Fills (or hides) the "+X temp hp" and "+X temp boosts" text
function setTemp(id: string, value: number | null | undefined, label: string): void {
  const node = getEl(id);
  const has = value !== null && value !== undefined && value > 0;
  node.hidden = !has;
  node.textContent = has ? `+${value} ${label}` : "";
}

function renderPips(c: Combatant | undefined): void {
  document.querySelectorAll<HTMLElement>(".pips").forEach((box) => {
    const key = box.dataset.pips as keyof Resources;
    const left = c?.resources[key] ?? null;
    box.replaceChildren();

    const count = left === null ? 0 : Math.min(Math.max(left, 0), MAX_PIPS);
    // when no actions etc. left or unknown then one faded shape so the tab doesn't look empty
    const total = Math.max(count, 1);
    for (let i = 0; i < total; i++) {
      box.append(el("span", `pip ${PIP_SHAPE[key]}${count === 0 ? " spent" : ""}`));
    }
    box.title = left === null ? "" : `${left} left`;
  });
}

const ACTION_COLUMNS = ["Attack", "Ammo", "Proficiency", "Ability", "Range", "To Hit", "Damage", "Type", ""];

function actionTable(entries: ActionEntry[], category: ActionCategory): HTMLElement {
  const table = el("table", "entry-table");

  const headRow = el("tr");
  ACTION_COLUMNS.forEach((t) => headRow.append(el("th", "", t)));
  const head = el("thead");
  head.append(headRow);
  table.append(head);

  const body = el("tbody");
  if (entries.length === 0) {
    const row = el("tr", "empty-row");
    const cell = el("td", "", "Nothing here yet");
    cell.colSpan = ACTION_COLUMNS.length;
    row.append(cell);
    body.append(row);
  }

  entries.forEach((e, index) => {
    const row = el("tr");
    row.append(
      el("td", "col-name", e.name),
      el("td", "", e.ammo ? `${e.ammo.current}/${e.ammo.max}` : "—"),
      el("td", "col-check", e.proficient ? "✓" : ""),
      el("td", "", show(e.ability)),
      el("td", "", show(e.range)),
      el("td", "", formatBonus(e.toHit)),
      el("td", "", show(e.damage)),
      el("td", "", show(e.damageType)),
    );

    const useCell = el("td", "col-use");
    const useButton = el("button", "use-action", "Use");
    const active = getActive();
    const remaining = active?.resources[category] ?? null;
    useButton.disabled = !isMyTurn() || remaining === null || remaining <= 0;
    useButton.title = useButton.disabled
      ? remaining === 0
        ? "No uses remaining"
        : "This action is not available right now"
      : `Use ${e.name}`;
    useButton.addEventListener("click", () => submitCombatAction(category, index));
    useCell.append(useButton);
    row.append(useCell);
    body.append(row);
  });

  table.append(body);
  return table;
}

function chooseTargets(action: ActionEntry): string[] | null {
  const living = state.combatants.filter((c) => c.hp === null || c.hp > 0);
  const attacks = action.attackCount ?? 1;
  const maximumTargets = action.targetCount ?? 1;
  const choices = living.map((c) => `${c.id} (${c.name})`).join(", ");
  const selected: string[] = [];

  for (let i = 0; i < attacks; i++) {
    const answer = window.prompt(
      `Target for attack ${i + 1}/${attacks}. Choose an ID: ${choices}`,
    );
    if (answer === null) return null;
    const target = living.find((c) => c.id === answer.trim());
    if (!target) {
      window.alert(`Unknown target: ${answer}`);
      return null;
    }
    selected.push(target.id);
  }

  if (new Set(selected).size > maximumTargets) {
    window.alert(`${action.name} can target at most ${maximumTargets} combatant(s).`);
    return null;
  }
  return selected;
}

function submitCombatAction(category: ActionCategory, index: number): void {
  const combatant = getActive();
  if (!combatant || !isMyTurn()) return;

  const entries = combatant[category];
  const entry = entries[index];
  const remaining = combatant.resources[category];
  if (!entry || remaining === null || remaining <= 0) return;

  const targets = chooseTargets(entry);
  if (!targets) return;

  if (category === "actions" && window.combat.onAttack) {
    window.combat.onAttack(combatant.id, index, targets);
    return;
  }

  // Demo fallback: keep the visual demo usable before the API is running.
  combatant.resources[category] = remaining - 1;
  addLogLine(`${combatant.name} uses ${entry.name}`);
  render();
}

function addLogLine(line: string): void {
  state.log.push(line);
}

function infoList(entries: InfoEntry[]): HTMLElement {
  const list = el("div", "entry-list");
  if (entries.length === 0) {
    list.append(el("div", "empty-row", "Nothing here yet"));
    return list;
  }

  entries.forEach((e) => {
    const item = el("div", "entry");
    item.append(el("div", "entry-name", e.name));
    if (e.detail) item.append(el("div", "entry-detail", e.detail));
    list.append(item);
  });
  return list;
}

function renderTabPanel(c: Combatant | undefined): void {
  const panel = getEl("tabPanel");
  panel.replaceChildren();

  document.querySelectorAll<HTMLButtonElement>(".tab").forEach((tab) => {
    const on = tab.dataset.tab === activeTab;
    tab.classList.toggle("active", on);
    tab.setAttribute("aria-selected", String(on));
  });

  switch (activeTab) {
    case "actions":
      panel.append(actionTable(c?.actions ?? [], "actions"));
      break;
    case "bonusActions":
      panel.append(actionTable(c?.bonusActions ?? [], "bonusActions"));
      break;
    case "reactions":
      panel.append(actionTable(c?.reactions ?? [], "reactions"));
      break;
    case "features":
      panel.append(infoList(c?.features ?? []));
      break;
    case "spells":
      panel.append(infoList(c?.spells ?? []));
      break;
  }
}

function renderSheet(c: Combatant | undefined): void {
  const classes = (c?.classes ?? []).map((k) => `${k.name} ${k.level}`).join(" / ");
  getEl("sheetTitle").textContent = c ? (classes ? `${c.name}, ${classes}` : c.name) : "—";

  getEl("sheetHp").textContent = formatHp(c);
  setTemp("sheetTempHp", c?.tempHp, "temp hp");
  getEl("sheetAc").textContent = show(c?.ac);
  setTemp("sheetTempAc", c?.tempAc, "temp boosts");

  const mv = c?.movement;
  getEl("sheetMovement").textContent =
    mv && (mv.current !== null || mv.max !== null)
      ? `${show(mv.current)}/${show(mv.max)} ft`
      : "—";

  renderAbilities(c?.abilities);
  renderPips(c);
  renderTabPanel(c);
}

// Decides what shows in the middle of the console
function renderCenter(): void {
  const sheetVisible =
    currentView === "dm" || (currentView === "player" && isMyTurn());
  const waitVisible = currentView === "player" && !sheetVisible;

  sheetView.hidden = !sheetVisible;
  waitView.hidden = !waitVisible;

  if (sheetVisible) renderSheet(getActive());
  if (waitVisible) renderWaitView();
}

// Turn button: red "Not your turn" or green "End Turn"
function renderTurnButton(): void {
  const btn = getEl<HTMLButtonElement>("turnBtn");
  const mine = isMyTurn();

  btn.textContent = mine ? "End Turn" : "Not your turn";
  btn.disabled = !mine;
  btn.classList.toggle("go", mine);
  btn.classList.toggle("wait", !mine);
}

// Refreshes everything from state
function render(): void {
  renderTracker();
  renderLog();
  renderCenter();
  renderTurnButton();
}

// Switching views
function setView(view: View): void {
  currentView = view;

  consoleEmpty.hidden = true;
  consoleBody.hidden = false;

  document.querySelectorAll<HTMLButtonElement>(".view-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.view === view);
  });

  render(); // the tracker and the middle both depend on which view this is
  window.combat.onViewChange?.(view); 
}

document.querySelectorAll<HTMLButtonElement>(".view-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    const view = btn.dataset.view;
    if (view === "dm" || view === "player") setView(view);
  });
});

const isTabId = (v: string | undefined): v is TabId =>
  v === "actions" ||
  v === "bonusActions" ||
  v === "reactions" ||
  v === "features" ||
  v === "spells";

document.querySelectorAll<HTMLButtonElement>(".tab").forEach((tab) => {
  tab.addEventListener("click", () => {
    const id = tab.dataset.tab;
    if (isTabId(id)) {
      activeTab = id;
      renderTabPanel(getActive());
    }
  });
});

// End Turn only does something on your turn. The actual turn change
// is up to whatever sets window.combat.onEndTurn (server, combat engine, etc).
getEl<HTMLButtonElement>("turnBtn").addEventListener("click", () => {
  if (!isMyTurn() || state.activeId === null) return;
  window.combat.onEndTurn?.(state.activeId);
});

render();

// Some stuff that might be used later (don't know until DB and such get added)
// Lets other code do: window.combat.update({ round: 1 })
export interface CombatApi {
  state: CombatState;
  render: () => void;
  update: (changes: StateInput) => void;
  addLog: (...lines: string[]) => void;
  useAction: (category: ActionCategory, index: number) => void;
  onAttack: ((combatantId: string, actionIndex: number, targetIds: string[]) => void) | null;
  getView: () => View | null;
  // Expose DM commands for view to call; controls need to be added
  onDmMode?: (mode: DmMode) => Promise<void>;
  onDmDecision?: (actionId: string, decision: DmDecision) => Promise<void>;
  onEndTurn: ((combatantId: string) => void) | null;
  onViewChange: ((view: View) => void) | null;  // lets the server know which view this is
  connection: ConnectionStatus;                 // "off" until a server address is given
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
    const { combatants, ...rest } = changes;
    Object.assign(state, rest);
    if (combatants) state.combatants = combatants.map(makeCombatant);
    render();
  },
  addLog(...lines) {
    state.log.push(...lines);
    renderLog();
  },
  useAction(category, index) {
    submitCombatAction(category, index);
  },
  onAttack: null,
  getView: () => currentView, // also keeps currentView "used" for the compiler
  onEndTurn: null,
  onViewChange: null,
  connection: "off",
};

// ***** Gave the code to claude and had it create a demo of the screens would look like, so I can adjust everything easier 
// Dev only: open quickCombat.html?demo to load sample data (see quickCombatDemo.ts).
// import.meta.env.DEV is false in a production build, so this is left out of it.
if (import.meta.env.DEV && new URLSearchParams(window.location.search).has("demo")) {
  void import("./quickCombatDemo.ts");
} else {
  // Live mode: does nothing unless a server address is set (see combatSocket.ts)
  connectCombat(window.combat);
}
