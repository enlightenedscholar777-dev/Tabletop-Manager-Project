import type { Mob } from "./parser/mob.js";
import { randomUUID } from "node:crypto";
import { applyOverride, isHit, parseDecision } from "./dmApproval.js";

type PendingAction =
    | { id: string; type: "attack"; actorId: string; targetId: string;
        targetArmorClass: number; roll: number; hit: boolean; damage: number }
    | { id: string; type: "end-turn"; actorId: string };

export type CombatResult = "won" | "lost" | "incomplete";
export type TurnResult = "ok" | "undo" | "done";
export type TurnCallback = (fighter: Mob) => Promise<TurnResult>;

export function isInvalid(mob: Mob): boolean {
    return mob.currentHp <= 0;
}

export class CombatError extends Error {
    constructor(message: string, readonly status: 400 | 409) {
        super(message);
    }
}

export class CombatSim {
    private readonly order: Mob[];
    readonly byId: ReadonlyMap<string, Mob>;
    private turnIndex = 0;
    private round = 1;
    private pendingAction: PendingAction | null = null;

    constructor(
        fighters: readonly Mob[],
        private readonly playerTeam = "players",
        private readonly enemyTeam = "enemies",
    ) {
        this.order = [...fighters].sort((a, b) => (b.initiative ?? 0) - (a.initiative ?? 0));
        this.byId = new Map(this.order.map(mob => [mob.instanceId, mob]));
        for (const mob of this.order) mob.remainingActions = undefined;
        if (this.result() === null) {
            // An encounter can start with defeated fighters.
            while (isInvalid(this.order[this.turnIndex]!)) this.turnIndex++;
            this.beginTurn();
        }
    }

    private mobsInvalid(team: string): boolean {
        return this.order.filter(mob => mob.team === team).every(isInvalid);
    }

    private result(): Exclude<CombatResult, "incomplete"> | null {
        if (this.mobsInvalid(this.enemyTeam)) return "won";
        if (this.mobsInvalid(this.playerTeam)) return "lost";
        return null;
    }

    private beginTurn(): void {
        const fighter = this.order[this.turnIndex]!;
        fighter.remainingActions = fighter.prototype.actionsPerTurn;
    }

    private advanceTurn(): void {
        if (this.result() !== null) return;
        do {
            this.turnIndex++;
            if (this.turnIndex === this.order.length) {
                this.turnIndex = 0;
                this.round++;
                for (const mob of this.order) mob.remainingActions = undefined;
            }
        } while (isInvalid(this.order[this.turnIndex]!));
        this.beginTurn();
    }

    getState() {
        const result = this.result();
        return {
            status: result === null ? "active" as const : "finished" as const,
            result,
            round: this.round,
            activeCombatantId: result === null ? this.order[this.turnIndex]!.instanceId : null,
            pendingAction: this.pendingAction ? { ...this.pendingAction } : null,
            combatants: this.order.map(mob => ({
                id: mob.instanceId,
                name: mob.prototype.name,
                team: mob.team,
                hp: mob.currentHp,
                maxHp: mob.prototype.maxHp,
                armorClass: mob.armorClass,
                initiative: mob.initiative ?? 0,
                remainingActions: mob.remainingActions ?? 0,
            })),
        };
    }

    private requireTurn(actorId: string): Mob {
        if (this.result() !== null) throw new CombatError("Combat has finished.", 409);
        if (this.pendingAction) throw new CombatError("An action is awaiting a DM decision.", 409);
        const fighter = this.order[this.turnIndex]!;
        if (fighter.instanceId !== actorId) {
            throw new CombatError("It is not that combatant's turn.", 409);
        }
        return fighter;
    }

    attack(actorId: string, targetId: string) {
        const fighter = this.requireTurn(actorId);
        const target = this.byId.get(targetId);
        if (!target || isInvalid(target) || target.team === fighter.team) {
            throw new CombatError("Target must be a living enemy combatant.", 400);
        }
        if ((fighter.remainingActions ?? 0) <= 0) {
            throw new CombatError("No actions remaining.", 409);
        }

        // Reuse Mob's equipped weapon (or base attack) and roll on the server.
        const roll = fighter.rollAttack();
        const hit = isHit(roll, target.armorClass);
        const rolledDamage = Math.max(0, fighter.rollDamage());
        this.pendingAction = {
            id: randomUUID(), type: "attack", actorId, targetId,
            targetArmorClass: target.armorClass, roll, hit, damage: rolledDamage,
        };

        return {
            action: { ...this.pendingAction },
            state: this.getState(),
        };
    }

    endTurn(actorId: string) {
        this.requireTurn(actorId);
        this.pendingAction = { id: randomUUID(), type: "end-turn", actorId };
        return this.getState();
    }

    decide(actionId: string, rawDecision: unknown) {
        const pending = this.pendingAction;
        if (!pending || pending.id !== actionId) {
            throw new CombatError("No pending action matches that ID.", 409);
        }
        const decision = parseDecision(rawDecision);
        if (!decision) throw new CombatError("Invalid DM decision.", 400);
        if (decision.type === "override" && pending.type !== "attack") {
            throw new CombatError("Only attacks can be overridden.", 400);
        }
        if (decision.type === "undo") {
            this.pendingAction = null;
            return { decision: decision.type, action: { ...pending }, state: this.getState() };
        }

        const fighter = this.byId.get(pending.actorId)!;
        let action = { ...pending };
        if (pending.type === "attack") {
            const attack = decision.type === "override"
                ? applyOverride({
                    attackerName: pending.actorId, targetName: pending.targetId,
                    targetArmorClass: pending.targetArmorClass,
                    roll: pending.roll, hit: pending.hit, damage: pending.damage,
                }, decision.roll, decision.damage)
                : pending;
            const damage = attack.hit ? attack.damage : 0;
            const target = this.byId.get(pending.targetId)!;
            target.currentHp = Math.max(0, target.currentHp - damage);
            fighter.remainingActions! -= 1;
            action = { ...pending, roll: attack.roll, hit: attack.hit, damage };
        } else {
            fighter.remainingActions = 0;
        }
        this.pendingAction = null;
        if (fighter.remainingActions === 0) this.advanceTurn();
        return { decision: decision.type, action, state: this.getState() };
    }

    // CLI adapter: scripted actions and DM decisions still come from the callback.
    // Both CLI and HTTP use the same initiative and turn advancement.
    async run(onTurn: TurnCallback, print: (msg: string) => void = console.log): Promise<CombatResult> {
        if (this.result() === null) print(`\n=== Round ${this.round} ===`);
        while (this.result() === null) {
            const fighter = this.order[this.turnIndex]!;
            const outcome = await onTurn(fighter);
            if (outcome === "done") return "incomplete";
            if ((fighter.remainingActions ?? 0) <= 0) {
                const previousRound = this.round;
                this.advanceTurn();
                if (this.result() === null && previousRound !== this.round) {
                    print(`\n=== Round ${this.round} ===`);
                }
            }
        }
        return this.result()!;
    }
}
