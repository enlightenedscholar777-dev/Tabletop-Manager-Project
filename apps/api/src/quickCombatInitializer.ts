import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { Mob } from "./parser/mob.js";
import { loadMobPrototype } from "./parser/loader.js";
import type { DiceRoller } from "./dice.js";
import { rollDice } from "./dice.js";

const QUICK_COMBAT_PLAYERS = 2;
const QUICK_COMBAT_ENEMIES = 3;

/**
 * Temporary YAML-backed Quick Combat setup.
 *
 * Later, the database adapter should return the same role, id, name, and
 * combat-stat fields that loadMobPrototype currently returns.
 */
export async function loadQuickCombat(
  statblockDirectory: string,
  roll: DiceRoller = rollDice,
): Promise<Mob[]> {
  const entries = await readdir(statblockDirectory, { withFileTypes: true });
  const paths = entries
    .filter((entry) => entry.isFile() && /\.ya?ml$/i.test(entry.name))
    .map((entry) => join(statblockDirectory, entry.name))
    .sort();

  const prototypes = await Promise.all(paths.map(async (path) => ({
    path,
    prototype: await loadMobPrototype(path),
  })));

  const players = prototypes.filter(({ prototype }) => prototype.role === "player");
  const enemies = prototypes.filter(({ prototype }) => prototype.role === "enemy");

  if (players.length < QUICK_COMBAT_PLAYERS) {
    throw new Error(
      `Quick Combat needs ${QUICK_COMBAT_PLAYERS} player statblocks with role: player; found ${players.length}.`,
    );
  }
  if (enemies.length < 1) {
    throw new Error("Quick Combat needs at least one enemy statblock with role: enemy.");
  }

  const fighters: Mob[] = [];
  for (let i = 0; i < QUICK_COMBAT_PLAYERS; i++) {
    const prototype = players[i]!.prototype;
    fighters.push(new Mob(`p${i + 1}`, "good", prototype, roll));
  }

  const enemyPrototype = enemies[0]!.prototype;
  for (let i = 0; i < QUICK_COMBAT_ENEMIES; i++) {
    fighters.push(new Mob(`g${i + 1}`, "bad", enemyPrototype, roll));
  }

  for (const fighter of fighters) fighter.initiative = roll("1d20");
  return fighters;
}

export function startQuickCombat(
  lineup: readonly Mob[],
  previousFighters?: ReadonlyMap<string, Mob>,
  roll: DiceRoller = rollDice,
): Mob[] {
  return lineup.map(({ instanceId, team, prototype }) => {
    const fighter = new Mob(instanceId, team, prototype, roll);
    if (team === "good") {
      fighter.currentHp = previousFighters?.get(instanceId)?.currentHp ?? fighter.currentHp;
    }
    fighter.initiative = roll("1d20");
    return fighter;
  });
}
