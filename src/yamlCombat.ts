import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { parse } from "yaml";
import { z } from "zod";
import { rollDice } from "./dice.js";
import { isHit, parseDecision, runDmApproval } from "./dmApproval.js";
import type { Printer } from "./dmApproval.js";
import { loadMobPrototype } from "./parser/loader.js";
import { Mob } from "./parser/mob.js";

const actionSchema = z.object({
  combatant: z.string().min(1),
  action: z.literal("attack"),
  attack: z.literal("weapon"),
  target: z.string().min(1),
  dmDecision: z.enum(["approve", "override", "undo"]),
  dmRoll: z.number().int().positive().optional(),
  dmDamage: z.number().int().nonnegative().optional(),
});

const encounterSchema = z.object({
  encounterId: z.string().min(1),
  title: z.string().min(1),
  members: z.array(z.object({
    instanceId: z.string().min(1),
    team: z.string().min(1),
    statblock: z.string().min(1),
  })).min(2),
  rounds: z.array(z.object({
    round: z.number().int().positive(),
    actions: z.array(actionSchema),
  })),
});

export interface YAMLCombatResult {
  status: "won" | "lost" | "incomplete";
  fighters: ReadonlyMap<string, Mob>;
}

// what actions and in what order come from the encounter yaml
export async function runYamlCombat(
  encounterPath: string,
  print: Printer = console.log,
  playerTeam = "good",
  enemyTeam = "bad",
): Promise<YAMLCombatResult> {
  const path = resolve(encounterPath);
  const encounter = encounterSchema.parse(parse(await readFile(path, "utf8")));
  const fighters = new Map<string, Mob>();

  for (const member of encounter.members) {
    if (fighters.has(member.instanceId)) throw new Error(`Duplicate fighter: ${member.instanceId}`);
    if (member.team !== playerTeam && member.team !== enemyTeam) {
      throw new Error(`Unsupported team: ${member.team}`);
    }
    const prototype = await loadMobPrototype(resolve(dirname(path), member.statblock));
    fighters.set(member.instanceId, new Mob(member.instanceId, member.team, prototype, rollDice));
  }
  for (const team of [playerTeam, enemyTeam]) {
    if (![...fighters.values()].some(f => f.team === team)) throw new Error(`Missing team: ${team}`);
  }

  // checks to make sure everything is valid before starting the combat
  for (const round of encounter.rounds) {
    for (const action of round.actions) {
      if (!fighters.has(action.combatant) || !fighters.has(action.target)) {
        throw new Error(`Unknown fighter or target in round ${round.round}`);
      }
      if (parseDecision(action) === null) throw new Error(`Invalid DM decision in round ${round.round}`);
    }
  }

  function outcome(): "won" | "lost" | undefined {
    const alive = (team: string) => [...fighters.values()].some(f => f.team === team && f.currentHp > 0);
    if (!alive(playerTeam)) return "lost";
    if (!alive(enemyTeam)) return "won";
    return undefined;
  }

  print(encounter.title);
  for (const round of encounter.rounds) {
    for (const fighter of fighters.values()) fighter.remainingActions = fighter.prototype.actionsPerTurn;
    print(`Round ${round.round}`);
    let retryFighter: string | undefined;

    for (const action of round.actions) {
      const finished = outcome();
      if (finished) return { status: finished, fighters };
      if (retryFighter !== undefined && action.combatant !== retryFighter) {
        throw new Error(`Undo requires the next action for ${retryFighter}`);
      }
      const fighter = fighters.get(action.combatant)!;
      const target = fighters.get(action.target)!;
      if (fighter.currentHp <= 0) {
        print(`Skipped ${fighter.instanceId}: fighter is defeated.`);
        continue;
      }
      if (target.currentHp <= 0) {
        print(`Skipped ${fighter.instanceId}'s attack: ${target.instanceId} is defeated.`);
        continue;
      }
      if ((fighter.remainingActions ?? 0) < 1) throw new Error(`No actions remaining for ${fighter.instanceId}`);
      if (!fighter.equippedWeapon) throw new Error(`No weapon equipped for ${fighter.instanceId}`);

      const roll = fighter.rollAttack();
      const damage = fighter.rollDamage();
      const result = await runDmApproval({
        attackerName: fighter.instanceId,
        targetName: target.instanceId,
        targetArmorClass: target.armorClass,
        roll,
        damage,
        hit: isHit(roll, target.armorClass),
      }, {
        async getDecision() {
          const decision = parseDecision(action);
          if (decision === null) throw new Error("Invalid DM decision in YAML");
          return decision;
        },
      }, print);

      if (result.status === "undone") {
        retryFighter = fighter.instanceId;
        print(`Result discarded. Read the next action for ${retryFighter}.`);
        continue;
      }
      retryFighter = undefined;
      if (result.attack.hit) target.currentHp = Math.max(0, target.currentHp - result.attack.damage);
      fighter.remainingActions = fighter.remainingActions! - 1;
      print(`${target.instanceId}: ${target.currentHp} HP`);
    }
    if (retryFighter !== undefined) throw new Error(`Round ended before the replacement action for ${retryFighter}`);
    const finished = outcome();
    if (finished) return { status: finished, fighters };
  }
  return { status: "incomplete", fighters };
}

if (require.main === module) {
  runYamlCombat(process.argv[2] ?? "./encounters/dm-approval-demo.yaml")
    .then(result => console.log(`Combat result: ${result.status}`))
    .catch((error: unknown) => {
      console.error(error instanceof Error ? error.message : error);
      process.exitCode = 1;
    });
}
