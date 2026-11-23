// So, as it turns out, Zod can kind of just auto-generate these if we want.
// I don't know Zod, and it scares me, so I'm not doing that just yet.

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
    role: "player" | "enemy";

    maxHp: number;
    armorClass: number;
    speed: number;
    actionsPerTurn: number;
    initiative?: number | undefined;

    abilities: Record<Ability, number>;
    baseAttack: Attack;
    weapon?: Weapon | undefined;
}
