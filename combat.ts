import type { Mob } from "./parser/mob.js";
import { randomUUID } from "node:crypto";
import { parseDecision } from "./dmApproval.js";
import { needsAttackReview, type DmMode } from "./dmDecisionMode.js";

// Preview index identifies the exact attack
export interface AttackEdit {
    attackIndex: number;
    naturalRoll?: number | undefined;
    damage?: number | undefined;
}
import { rollDice, type DiceRoller } from "./dice.js";

export interface CombatAction {
    id: string;
    name: string;
    attackBonus: number;
    damageRoll: string;
    targetCount: number;
    attackCount: number;
    ammo?: { current: number; max: number } | null;
}

export interface AttackRequest {
    action: CombatAction;
    targetIds: string[];
}

export interface AttackPreview {
    targetId: string;
    targetArmorClass: number;
    naturalRoll: number;
    totalRoll: number;
    hit: boolean;
    critical: boolean;
    damage: number;
}

type PendingAction =
    | { id: string; type: "attack"; actorId: string; request: AttackRequest;
        attacks: AttackPreview[] }
    | { id: string; type: "end-turn"; actorId: string };

export type CombatResult = "won" | "lost" | "incomplete";
export type TurnResult = "ok" | "undo" | "done";
export type TurnCallback = (fighter: Mob) => Promise<TurnResult>;

export function isInvalid(mob: Mob): boolean {
    return mob.currentHp <= 0;
}

function attackBonusFromExpression(expression: string): number {
    const match = expression.trim().match(/^[^+\-]+\s*([+-])\s*(\d+)$/);
    if (!match) return 0;
    const value = Number(match[2]);
    return match[1] === "-" ? -value : value;
}

export class CombatError extends Error {
    constructor(message: string, readonly status: 400 | 409) {
        super(message);
    }
}

export class CombatSim {
    private readonly order: Mob[];
    readonly byId: ReadonlyMap<string, Mob>;
    // Keep the current approval mode
    private dmMode: DmMode;
    private turnIndex = 0;
    private round = 1;
    private pendingAction: PendingAction | null = null;
    private readonly ammo = new Map<string, number>();
    private readonly log: string[] = [];

    constructor(
        fighters: readonly Mob[],
        private readonly playerTeam = "players",
        private readonly enemyTeam = "enemies",
        private readonly approval: DmMode | boolean = "hands-off",
        private readonly roll: DiceRoller = rollDice,
    ) {
        // Map auto-approve option to equivalent review mode
        this.dmMode = typeof approval === "boolean"
            ? approval ? "hands-off" : "pedantic"
            : approval;
        this.order = [...fighters].sort((a, b) => (b.initiative ?? 0) - (a.initiative ?? 0));
        this.byId = new Map(this.order.map(mob => [mob.instanceId, mob]));
        for (const mob of this.order) mob.remainingActions = undefined;
        if (this.result() === null) {
            // An encounter can start with defeated fighters (e.g. Player dies in last combat)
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
            // Copy nested preview data before exposing it to callers
            dmMode: this.dmMode,
            pendingAction: structuredClone(this.pendingAction),
            log: [...this.log],
            combatants: this.order.map(mob => ({
                actions: (() => {
                    const attack = mob.getAttack();
                    return [{
                        id: `attack:${mob.instanceId}`,
                        name: attack.name,
                        attackBonus: attackBonusFromExpression(attack.attackRoll),
                        damageRoll: attack.damageRoll,
                        targetCount: 1,
                        attackCount: 1,
                        ammo: null,
                    }];
                })(),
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

    attack(actorId: string, request: AttackRequest) {
        const fighter = this.requireTurn(actorId);
        const { action, targetIds } = request;
        if (!action.id || !action.name || !Number.isInteger(action.attackBonus)
            || !action.damageRoll || !Number.isInteger(action.targetCount)
            || !Number.isInteger(action.attackCount)
            || action.targetCount < 1 || action.attackCount < 1) {
            throw new CombatError("Invalid attack action.", 400);
        }
        if ((fighter.remainingActions ?? 0) <= 0) {
            throw new CombatError("No actions remaining.", 409);
        }

        if (targetIds.length !== action.attackCount) {
            throw new CombatError(`Expected ${action.attackCount} target selections.`, 400);
        }
        if (new Set(targetIds).size > action.targetCount) {
            throw new CombatError(`This action can target at most ${action.targetCount} combatants.`, 400);
        }

        const ammoKey = `${actorId}:${action.id}`;
        const currentAmmo = this.ammo.get(ammoKey) ?? action.ammo?.current ?? null;
        if (currentAmmo !== null && currentAmmo < action.attackCount) {
            throw new CombatError("Not enough ammunition.", 409);
        }

        const attacks = targetIds.map((targetId): AttackPreview => {
            const target = this.byId.get(targetId);
            if (!target || isInvalid(target)) {
                throw new CombatError("Every target must be a living combatant.", 400);
            }

            const naturalRoll = this.roll("1d20");
            const totalRoll = naturalRoll + action.attackBonus;
            const critical = naturalRoll === 20;
            const hit = critical || (naturalRoll !== 1 && totalRoll >= target.armorClass);
            const damage = hit
                ? this.rollDamage(action.damageRoll, critical)
                : 0;
            return {
                targetId,
                targetArmorClass: target.armorClass,
                naturalRoll,
                totalRoll,
                hit,
                critical,
                damage,
            };
        });

        // Save the preview before changing HP, ammo, or remaining actions
        this.pendingAction = {
            id: randomUUID(), type: "attack", actorId, request: structuredClone(request), attacks,
        };

        if (!this.needsReview(this.pendingAction)) {
            return this.decide(this.pendingAction.id, { type: "approve" });
        }
        return { action: structuredClone(this.pendingAction), state: this.getState() };
    }

    // Quick Combat reviews attacks; The manual option also reviews end turns
    private needsReview(pending: PendingAction): boolean {
        if (pending.type === "end-turn") {
            return this.approval === false && this.dmMode === "pedantic";
        }
        return needsAttackReview(this.dmMode, pending.attacks, id => {
            const target = this.byId.get(id)!;
            return { current: target.currentHp, max: target.prototype.maxHp };
        });
    }

    // Recheck any pending preview against new mode
    setDmMode(mode: DmMode) {
        this.dmMode = mode;
        const pending = this.pendingAction;
        if (pending && !this.needsReview(pending)) {
            return this.decide(pending.id, { type: "approve" }).state;
        }
        return this.getState();
    }

    private rollDamage(expression: string, critical: boolean): number {
        const normal = Math.max(0, this.roll(expression));
        if (!critical) return normal;

        const die = expression.match(/(?:^|[+])\s*(?:\d+\s*[*x]\s*)?(\d+)\s*d\s*(\d+)/i);
        if (!die) return normal;
        return normal + this.roll(`1d${die[2]}`);
    }

    endTurn(actorId: string) {
        this.requireTurn(actorId);
        this.pendingAction = { id: randomUUID(), type: "end-turn", actorId };
        if (!this.needsReview(this.pendingAction)) {
            return this.decide(this.pendingAction.id, { type: "approve" });
        }
        return this.getState();
    }

    decide(actionId: string, rawDecision: unknown, edits?: readonly AttackEdit[]) {
        const savedAction = this.pendingAction;
        // An old decision ID cannot apply to a newer preview
        if (!savedAction || savedAction.id !== actionId) {
            throw new CombatError("No pending action matches that ID.", 409);
        }
        const decision = edits === undefined ? parseDecision(rawDecision) : { type: "override" as const };
        if (!decision) throw new CombatError("Invalid DM decision.", 400);
        if (decision.type === "override" && savedAction.type !== "attack") {
            throw new CombatError("Only attacks can be overridden.", 400);
        }
        // Cancel the preview before any combat resources are spent
        if (decision.type === "undo") {
            this.pendingAction = null;
            return { decision: decision.type, action: { ...savedAction }, state: this.getState() };
        }

        const fighter = this.byId.get(savedAction.actorId)!;
        // Apply overrides to a copy of the saved preview
        const pending = structuredClone(savedAction);
        if (pending.type === "attack") {
            if (decision.type === "override") {
                const changes = edits ?? [{
                    attackIndex: 0, naturalRoll: "roll" in decision ? decision.roll : undefined,
                    damage: "damage" in decision ? decision.damage : undefined,
                }];
                // Override format can address a single attack
                if (!edits && pending.attacks.length !== 1) {
                    throw new CombatError("Attack overrides for multi-attack previews are not implemented yet.", 400);
                }
                this.applyAttackEdits(pending, changes);
            }
            for (const attack of pending.attacks) {
                const target = this.byId.get(attack.targetId)!;
                const actorName = fighter.prototype.name;
                const targetName = target.prototype.name;
                const rollText = attack.critical
                    ? `${attack.naturalRoll} (critical)`
                    : `${attack.naturalRoll} + ${pending.request.action.attackBonus} = ${attack.totalRoll}`;
                this.log.push(`${actorName} attacks ${targetName} with ${pending.request.action.name}`);
                this.log.push(`${actorName} rolls ${rollText}`);

                if (attack.hit) {
                    // Log a defeat only on the hit that brings the target to zero HP.
                    const wasAlive = !isInvalid(target);
                    target.currentHp = Math.max(0, target.currentHp - attack.damage);
                    this.log.push(`${actorName} hits ${targetName}!`);
                    this.log.push(`${actorName} deals ${attack.damage} damage to ${targetName}.`);
                    if (wasAlive && isInvalid(target)) this.log.push(`${targetName} is defeated.`);
                } else {
                    this.log.push(`${actorName} misses ${targetName}.`);
                }
            }
            fighter.remainingActions! -= 1;
            const { action: attackAction } = pending.request;
            if (attackAction.ammo) {
                const ammoKey = `${pending.actorId}:${attackAction.id}`;
                const current = this.ammo.get(ammoKey) ?? attackAction.ammo.current;
                this.ammo.set(ammoKey, current - pending.attacks.length);
            }
        } else {
            this.log.push(`${fighter.prototype.name} ends their turn.`);
            fighter.remainingActions = 0;
        }
        this.pendingAction = null;
        if (fighter.remainingActions === 0) this.advanceTurn();
        return { decision: decision.type, action: pending, state: this.getState() };
    }

    private applyAttackEdits(
        action: Extract<PendingAction, { type: "attack" }>,
        edits: readonly AttackEdit[],
    ): void {
        // Validate all edit indices and values before changing any roll
        const seen = new Set<number>();
        if (edits.length === 0) throw new CombatError("Provide at least one attack edit.", 400);
        for (const { attackIndex, naturalRoll, damage } of edits) {
            if (!Number.isInteger(attackIndex) || attackIndex < 0 || attackIndex >= action.attacks.length
                || seen.has(attackIndex) || (naturalRoll === undefined && damage === undefined)
                || (naturalRoll !== undefined && (!Number.isInteger(naturalRoll) || naturalRoll < 1 || naturalRoll > 20))
                || (damage !== undefined && (!Number.isSafeInteger(damage) || damage < 0))) {
                throw new CombatError("Invalid or duplicate attack edit. Use a natural roll from 1 to 20 and nonnegative integer damage.", 400);
            }
            seen.add(attackIndex);
        }

        for (const { attackIndex, naturalRoll, damage } of edits) {
            const attack = action.attacks[attackIndex]!;
            const roll = naturalRoll ?? attack.naturalRoll;
            // A changed natural roll still uses the attack bonus and natural 1/20 rules
            const total = roll + action.request.action.attackBonus;
            const critical = roll === 20;
            const hit = critical || (roll !== 1 && total >= attack.targetArmorClass);
            // Reuse the preview damage when the hit and critical status still match
            const finalDamage = !hit ? 0 : damage ?? (
                attack.hit && attack.critical === critical
                    ? attack.damage
                    : this.rollDamage(action.request.action.damageRoll, critical)
            );
            Object.assign(attack, { naturalRoll: roll, totalRoll: total, critical, hit, damage: finalDamage });
        }
    }

    // CLI adapter uses scripted actions and DM decisions still come from the callback
    // Both CLI and HTTP use the same initiative and turn advancement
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
