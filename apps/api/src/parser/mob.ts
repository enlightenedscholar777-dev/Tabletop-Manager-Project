import { rollDice } from "../dice.js";
import type { DiceRoller } from "../dice.js";

import type { Attack, MobPrototype, Weapon } from "./stats.js";

export class Mob {
    currentHp: number;
    initiative: number | undefined;
    remainingActions: number | undefined;
    equippedWeapon?: Weapon | undefined;

    constructor(
        readonly instanceId: string,
        readonly team: string,
        readonly prototype: Readonly<MobPrototype>,
        private readonly roll: DiceRoller = rollDice,
    ) {
        this.currentHp = prototype.maxHp;
        this.initiative = prototype.initiative;
        this.remainingActions = undefined; // CombatSim initializes this when the turn begins.
        this.equippedWeapon = prototype.weapon;
    }

    getAttack(): Attack {
        return this.equippedWeapon?.attack
            ?? this.prototype.baseAttack;
    }

    rollAttack(): number {
        return this.roll(this.getAttack().attackRoll);
    }

    rollDamage(): number {
        return this.roll(this.getAttack().damageRoll);
    }

    rollExpression(expression: string): number {
        return this.roll(expression);
    }

    get armorClass(): number {
        return this.prototype.armorClass;
    }
}

