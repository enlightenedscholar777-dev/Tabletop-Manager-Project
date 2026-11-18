import type { Mob } from "./parser/mob.js";

// NOTE: The following interfaces and type were part of an earlier design and are
// no longer used by the current implementation. Commented out rather than deleted
// to preserve the original intent for reference.

// export interface Combatant
// {
//     action: string;
//     targetId: string;
//     roll: number;
//     damage: number;
// }

// // returns any unread action or if there is nothing left than it's just undefined
// export interface ActionSource
// {
//     next(fightId: string): Combatant | undefined;
// }

// // outcome if DM decides not to intervene using his powers
// export interface CombatOutcome
// {
//     roll: number;
//     hit: boolean;
//     damage: number;
// }

// // typo preserved intentionally — "FighhtResult" was the original name
// export type FighhtResult = "Won" | "Lost" | "Draw?";

// The final outcome of a full combat run reported to the caller
export type CombatResult = "won" | "lost" | "incomplete";

// setting target as invalid once HP = 0
export function isInvalid(mob: Mob): boolean
{
    return mob.currentHp === 0;
}

/**
 * TurnCallback is the bridge between CombatSim and the YAML action layer.
 *
 * CombatSim owns initiative ordering and the while-loop (algorithm lines 6-35).
 * It does NOT know about YAML or DM approval — those live in yamlCombat.ts.
 *
 * Each iteration of the loop, CombatSim picks the next valid fighter and calls
 * this callback with that fighter.  The callback is responsible for:
 *   - reading the next action for that fighter from the YAML
 *   - running DM approval
 *   - applying damage to the target
 *   - returning false if the actions file is exhausted (signals "incomplete")
 */
/**
 * "ok"   — action processed normally; same fighter may still have actions left
 * "undo" — DM undid the action; retry the same fighter without advancing
 * "done" — actions file exhausted; stop combat immediately
 */
export type TurnResult = "ok" | "undo" | "done";
export type TurnCallback = (fighter: Mob) => Promise<TurnResult>;

export class CombatSim
{
    // fighters in descending initiative order (algorithm line 5)
    private readonly order: Mob[];

    // lookup by instanceId so callers can resolve a target name to a Mob quickly
    readonly byId: ReadonlyMap<string, Mob>;

    // private turnI = 0; // only used by nextFighter() — commented out alongside it

    constructor(
        fighters: readonly Mob[],
        private readonly playerTeam: string = "players",
        private readonly enemyTeam: string = "enemies",
    ) {
        // sort highest initiative first; ties preserve the original file order
        // (Array.sort is stable in Node.js / V8)
        this.order = [...fighters].sort((a, b) => (b.initiative ?? 0) - (a.initiative ?? 0));

        // build the id → Mob lookup from the sorted order
        const map = new Map<string, Mob>();
        for (const mob of this.order) map.set(mob.instanceId, mob);
        this.byId = map;
    }

    // NOTE: nextFighter() was used by the original single-call-per-turn loop.
    // Replaced by the indexed for-loop in run() which iterates this.order directly,
    // giving us per-round reset and proper multi-action-per-fighter support.
    // Commented out rather than deleted for reference.

    // private nextFighter(): Mob
    // {
    //     for (let i = 0; i < this.order.length; i++)
    //     {
    //         const fighter = this.order[this.turnI];
    //         this.turnI = (this.turnI + 1) % this.order.length;
    //         if (fighter && !isInvalid(fighter))
    //         {
    //             return fighter;
    //         }
    //     }
    //     throw new Error("No valid fighters left in combat.");
    // }

    // checks to see if all mobs on a team are dead or "invalid"
    private mobsInvalid(team: string): boolean
    {
        return this.order.filter((m) => m.team === team).every(isInvalid);
    }

    // combat is over when either team is fully wiped out (algorithm line 6)
    private combatOver(): boolean
    {
        return this.mobsInvalid(this.playerTeam) || this.mobsInvalid(this.enemyTeam);
    }

    /**
     * run() is the main combat loop — algorithm lines 6-35.
     *
     * Structure:
     *   - Outer loop: one full pass through this.order = one round
     *   - Inner loop: one fighter takes all their actions before advancing
     *   - "undo" retries the same fighter without decrementing actions
     *   - "done" stops immediately (actions file exhausted)
     *   - remainingActions is reset to undefined at the start of each round
     *     so the lazy-reset in the callback fires correctly each round
     */
    async run(onTurn: TurnCallback, print: (msg: string) => void = console.log): Promise<CombatResult>
    {
        let round = 0;

        while (!this.combatOver())
        {
            round++;
            print(`\n=== Round ${round} ===`);

            // Reset every fighter's action count for the new round
            for (const mob of this.order) mob.remainingActions = undefined;

            // One full pass through initiative order = one round
            for (let i = 0; i < this.order.length; i++)
            {
                if (this.combatOver()) break;

                const fighter = this.order[i]!;
                if (isInvalid(fighter))
                {
                    print(`${fighter.instanceId} is invalid — skipping their turn.`);
                    continue;
                }

                // Keep calling the callback until this fighter has no actions left
                // (remainingActions is decremented by the callback after each action)
                while (!this.combatOver())
                {
                    // Lazy-reset: callback sets remainingActions on first call each round
                    if ((fighter.remainingActions ?? 1) <= 0) break;

                    const result = await onTurn(fighter);

                    if (result === "done") return "incomplete";
                    // "undo": retry — don't advance, don't break
                    // "ok":   callback already decremented remainingActions; loop checks again
                }
            }
        }

        // determine winner: whichever team still has fighters alive
        if (this.mobsInvalid(this.enemyTeam))  return "won";
        if (this.mobsInvalid(this.playerTeam)) return "lost";
        return "incomplete"; // both wiped simultaneously (edge case)
    }
}

