import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { parse } from "yaml";
import { z } from "zod";
import { rollDice } from "./dice.js";
import { isHit, parseDecision, runDmApproval } from "./dmApproval.js";
import type { Printer } from "./dmApproval.js";
import { loadMobPrototype } from "./parser/loader.js";
import { Mob } from "./parser/mob.js";
import { CombatSim } from "./combat.js";
import type { CombatResult, TurnResult } from "./combat.js";

// ── Zod schemas for the encounter YAML ───────────────────────────────────────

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

// ── Public result type ────────────────────────────────────────────────────────

export interface YAMLCombatResult {
  status: CombatResult;
  fighters: ReadonlyMap<string, Mob>;
}

// ── Main entry point ──────────────────────────────────────────────────────────

/**
 * runYamlCombat: reads an encounter YAML and runs the full combat loop.
 *
 * Responsibilities are split as follows:
 *   - This file (yamlCombat.ts): YAML parsing, Mob instantiation, action
 *     lookup, DM approval, and damage application (the "what happens" part).
 *   - CombatSim (combat.ts): initiative ordering, the while-loop, and deciding
 *     when combat ends (the "turn engine" part, algorithm lines 6-35).
 *
 * The two are connected via the TurnCallback pattern: CombatSim.run() calls
 * our callback on each turn with the current fighter; we look up that
 * fighter's next action from the YAML and process it.
 */
export async function runYamlCombat(
  encounterPath: string,
  print: Printer = console.log,
  playerTeam = "good",
  enemyTeam = "bad",
): Promise<YAMLCombatResult> {
  const path = resolve(encounterPath);
  const encounter = encounterSchema.parse(parse(await readFile(path, "utf8")));

  // ── Build the fighter map (algorithm line 3: read the statblocks) ───────────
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

  // ── Pre-validate every action before combat starts ──────────────────────────
  // This catches bad fighter IDs or malformed DM decisions up front so we
  // don't crash halfway through a fight.
  for (const round of encounter.rounds) {
    for (const action of round.actions) {
      if (!fighters.has(action.combatant) || !fighters.has(action.target)) {
        throw new Error(`Unknown fighter or target in round ${round.round}`);
      }
      if (parseDecision(action) === null) throw new Error(`Invalid DM decision in round ${round.round}`);
    }
  }

  // ── Flatten all actions into one sequential queue (algorithm line 4) ────────
  // CombatSim drives turns by fighter; we need to hand it the right action for
  // each fighter on each call.  A flat iterator over all actions is the simplest
  // way to do that — each call to next() pops the next scripted action.
  const allActions = encounter.rounds.flatMap(r => r.actions);
  let actionIndex = 0;

  print(encounter.title);

  // ── Wire CombatSim to our action queue via a TurnCallback ──────────────────
  // CombatSim.run() calls this once per turn with the fighter it selected.
  // We look up that fighter's next action from allActions and process it.
  const sim = new CombatSim([...fighters.values()], playerTeam, enemyTeam);

  const status = await sim.run(async (fighter): Promise<TurnResult> => {
    // No more scripted actions — tell the loop we're done
    if (actionIndex >= allActions.length) return "done";

    // Algorithm line 7: set ActionsLeft on the fighter's first call each round.
    // run() resets remainingActions to undefined at the top of every round;
    // we set it here on the first callback for this fighter this round.
    if (fighter.remainingActions === undefined) {
      fighter.remainingActions = fighter.prototype.actionsPerTurn;
    }

    // ── Combatant alignment check ──────────────────────────────────────────
    // The YAML declares a `combatant` field on every action line. We use it
    // here to verify that the next queued action actually belongs to the
    // fighter the engine has chosen for this turn.
    //
    // Why this is needed: the flat action queue has no concept of "this
    // fighter is dead, skip their lines". If a fighter dies mid-encounter,
    // their remaining scripted actions are still sitting in the queue and
    // would be silently consumed by whoever goes next — causing the wrong
    // fighter to use the wrong targets and DM decisions.
    //
    // Fix: if the next line's combatant doesn't match the current fighter,
    // advance the index until we find a matching line or exhaust the queue.
    // Skipped lines belong to dead (or otherwise absent) fighters and are
    // safe to discard — the engine will never call the callback for them.
    while (
      actionIndex < allActions.length &&
      allActions[actionIndex]!.combatant !== fighter.instanceId
    ) {
      print(`Skipping scripted action for ${allActions[actionIndex]!.combatant} — combatant is invalid.`);
      actionIndex++;
    }

    // Queue may have been exhausted during the skip
    if (actionIndex >= allActions.length) return "done";

    const action = allActions[actionIndex++]!;
    const target = fighters.get(action.target)!;

    print("");

    // Skip: the target is already dead/invalid (algorithm line 11-12)
    if (target.currentHp <= 0) {
      print(`Skipped ${fighter.instanceId}'s attack: ${target.instanceId} is invalid.`);
      fighter.remainingActions -= 1;
      return "ok";
    }

    if (!fighter.equippedWeapon) throw new Error(`No weapon equipped for ${fighter.instanceId}`);

    // Build the pending attack and hand it to DM approval (algorithm lines 13-24)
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

    // DM chose undo: discard this action, fighter keeps the action slot (algorithm line 22-24)
    if (result.status === "undone") {
      print(`DM UNDO: Result discarded. ${fighter.instanceId} keeps the unused action.`);
      return "undo"; // run() will retry this fighter without decrementing
    }

    // Apply damage if it was a hit (algorithm lines 25-30)
    if (result.attack.hit) {
      target.currentHp = Math.max(0, target.currentHp - result.attack.damage);
    }

    // Algorithm line 34: print Result (target, attack roll, hit, damage, target status)
    const finalRoll   = result.attack.roll;
    const finalDamage = result.attack.hit ? result.attack.damage : 0;
    const targetStatus = target.currentHp <= 0 ? "Defeated" : `${target.currentHp}/${target.prototype.maxHp} HP remaining`;
    print(
      `Result: ${target.instanceId} | Roll: ${finalRoll} | ${result.attack.hit ? "Hit" : "Miss"} | Damage: ${finalDamage} | ${targetStatus}`
    );

    // Algorithm line 34: ActionsLeft ← ActionsLeft − 1 after every completed action.
    fighter.remainingActions -= 1;

    return "ok"; // action processed, continue the inner loop
  }, print);

  // Algorithm line 36: print FinalResult
  const survivors = [...sim.byId.values()].filter(m => m.currentHp > 0);
  const defeated  = [...sim.byId.values()].filter(m => m.currentHp <= 0);

  print("");
  print(`=== FINAL RESULT: ${status.toUpperCase()} ===`);

  if (survivors.length > 0) {
    print("Survivors:");
    for (const m of survivors) print(`  ${m.instanceId} (${m.team}): ${m.currentHp} HP`);
  }
  if (defeated.length > 0) {
    print("Defeated:");
    for (const m of defeated) print(`  ${m.instanceId} (${m.team}): 0 HP`);
  }

  return { status, fighters };
}

// ── Standalone script entry point ─────────────────────────────────────────────
// Run with: npx tsx src/yamlCombat.ts encounters/goblin-ambush.yaml
// Note: require.main === module does not work under tsx/NodeNext; this guard
// will be fixed in a later pass (Problem 6).
