export type Ability =
    | "strength"
    | "dexterity"
    | "constitution"
    | "intelligence"
    | "wisdom"
    | "charisma";

export interface Attack {
    name: string;
    attackRoll: string;
    damageRoll: string;
}

export interface Weapon {
    name: string;
    attack: Attack;
}

export interface MobPrototype {
    id: string;
    name: string;

    maxHp: number;
    armorClass: number;
    speed: number;

    abilities: Record<Ability, number>;
    baseAttack: Attack;
    weapon?: Weapon | undefined;
}
