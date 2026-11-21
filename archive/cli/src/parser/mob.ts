type DiceRoller = (roll: string) => number;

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
        private readonly roll: DiceRoller,
    ) {
        this.currentHp = prototype.maxHp;
        this.initiative = prototype.initiative;
        this.remainingActions = undefined; // reset lazily on first action of each turn (see yamlCombat.ts)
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

    get armorClass(): number {
        return this.prototype.armorClass;
    }
}
