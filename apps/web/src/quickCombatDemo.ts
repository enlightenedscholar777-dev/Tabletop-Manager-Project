// ***** Gave the code to claude and had it create a demo of the screens would look like, so I can adjust everything easier 
// DEV ONLY sample data so the Quick Combat screens can be looked at before
// the real data exists. It only loads on the dev server when the page is
// opened as  http://localhost:5173/quickCombat.html?demo
// (see the bottom of quickCombat.ts). Safe to delete once real data is hooked up.

const goblinAbilities = {
  str: { score: 8 },
  dex: { score: 14 },
  con: { score: 10 },
  int: { score: 10 },
  wis: { score: 8 },
  cha: { score: 8 },
};

const goblinActions = [
  {
    name: "Scimitar",
    proficient: true,
    ability: "DEX",
    range: "Melee",
    toHit: 4,
    damage: "1d6+2",
    damageType: "Slashing",
  },
  {
    name: "Shortbow",
    ammo: { current: 20, max: 20 },
    proficient: true,
    ability: "DEX",
    range: "80/320 ft.",
    toHit: 4,
    damage: "1d6+2",
    damageType: "Piercing",
  },
];

const goblinBonus = [
  { name: "Nimble Escape", detail: "Disengage or Hide as a bonus action." },
];

window.combat.update({
  round: 3,
  activeId: "p2",
  viewerId: "p2", // this screen's player is P2
  combatants: [
    {
      id: "p1",
      name: "P1",
      type: "player",
      classes: [{ name: "Wizard", level: 5 }],
      initiative: 20,
      hp: 11,
      maxHp: 20,
      ac: 20,
      movement: { current: 30, max: 30 },
      resources: { actions: 1, bonusActions: 1, reactions: 1 },
    },
    {
      id: "g2",
      name: "Gob 2",
      type: "monster",
      initiative: 17,
      hp: 6,
      maxHp: 7,
      ac: 10,
      movement: { current: 30, max: 30 },
      abilities: goblinAbilities,
      resources: { actions: 1, bonusActions: 1, reactions: 1 },
      actions: goblinActions,
      features: goblinBonus,
      creatureActions: ["Opportunity Attack"],
    },
    {
      id: "g3",
      name: "Gob 3",
      type: "monster",
      initiative: 13,
      hp: 1,
      maxHp: 7,
      ac: 10,
      movement: { current: 30, max: 30 },
      abilities: goblinAbilities,
      resources: { actions: 1, bonusActions: 1, reactions: 1 },
      actions: goblinActions,
      features: goblinBonus,
      creatureActions: ["Opportunity Attack"],
    },
    {
      id: "p2",
      name: "P2",
      type: "player",
      classes: [
        { name: "Fighter", level: 3 },
        { name: "Rogue", level: 2 },
      ],
      initiative: 6,
      hp: 3,
      maxHp: 10,
      tempHp: 2,
      ac: 20,
      tempAc: 1,
      movement: { current: 30, max: 30 },
      abilities: {
        str: { score: 10 },
        dex: { score: 20 },
        con: { score: 12 },
        int: { score: 14 },
        wis: { score: 14 },
        cha: { score: 14 },
      },
      resources: { actions: 1, bonusActions: 0, reactions: 1 }, // bonus action already used
      actions: [
        {
          name: "Punch",
          ability: "STR",
          range: "Melee",
          toHit: 0,
          damage: "1",
          damageType: "Bludgeoning",
        },
        {
          name: "Shortsword",
          proficient: true,
          ability: "DEX",
          range: "Melee",
          toHit: 7,
          damage: "1d6+5",
          damageType: "Slashing",
        },
        {
          name: "Longbow",
          ammo: { current: 20, max: 20 },
          proficient: true,
          ability: "DEX",
          range: "60/120 ft.",
          toHit: 7,
          damage: "1d8+5",
          damageType: "Piercing",
        },
      ],
      bonusActions: ["Cunning Action"], // a plain string = a row with just a name
      reactions: [
        {
          name: "Opportunity Attack",
          ability: "STR",
          range: "Melee",
          toHit: 0,
          damage: "1",
          damageType: "Bludgeoning",
        },
      ],
      features: [
        { name: "Second Wind", detail: "Regain 1d10 + fighter level HP once per rest." },
        { name: "Sneak Attack", detail: "Extra 1d6 damage with advantage." },
      ],
    },
    {
      id: "g1",
      name: "Gob 1",
      type: "monster",
      initiative: 1,
      hp: 7,
      maxHp: 7,
      ac: 10,
      movement: { current: 30, max: 30 },
      abilities: goblinAbilities,
      resources: { actions: 1, bonusActions: 1, reactions: 1 },
      actions: goblinActions,
      features: goblinBonus,
      creatureActions: ["Opportunity Attack", "Stab"],
    },
  ],
  log: [
    "Round 2",
    "P1 attacks Gob 1!",
    "P1 rolls 8",
    "P1 misses!",
    "P2 attacks Gob 3!",
    "P2 rolls 10",
    "P2 hits Gob 3!",
    "P2 rolls 1d8+2",
    "P2 deals 3 damage to Gob 3!",
    "Round 3",
  ],
});

// In the demo, End Turn just moves to the next combatant in initiative order
window.combat.onEndTurn = (id) => {
  const { state } = window.combat;
  const order = [...state.combatants].sort(
    (a, b) => (b.initiative ?? 0) - (a.initiative ?? 0)
  );
  const i = order.findIndex((c) => c.id === id);
  const current = order[i];
  const next = order[(i + 1) % order.length];
  if (!current || !next) return;

  window.combat.addLog(`${current.name} ends their turn`);
  window.combat.update({
    activeId: next.id,
    round: i === order.length - 1 ? (state.round ?? 0) + 1 : state.round,
  });
};

export {};