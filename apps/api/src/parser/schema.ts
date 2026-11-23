// Putting the Type in TypeScript
// yet another thing that will probably be restructured substantially for the final project

import { z } from "zod";
import { isValidDice } from "../dice.js";
import type { MobPrototype } from "./stats.js";

const diceExpressionSchema = z.string().min(1).refine(
    isValidDice,
    { message: 'Invalid dice expression; expected something like "2" or "1d20+1"' },
);

const attackSchema = z.strictObject({
    name: z.string().min(1),
    attackRoll: diceExpressionSchema,
    damageRoll: diceExpressionSchema,
});

const weaponSchema = z.strictObject({
    name: z.string().min(1),
    attack: attackSchema,
});

const abilityScore = z.number().int().min(1).max(30);

// SCARYYYYY
export const mobPrototypeSchema: z.ZodType<MobPrototype> =
    z.strictObject({
        id: z.string().min(1),
        name: z.string().min(1),
        role: z.enum(["player", "enemy"]),

        maxHp: z.number().int().positive(),
        armorClass: z.number().int().nonnegative(),
        speed: z.number().int().nonnegative(),
        actionsPerTurn: z.number().int().positive().default(1),
        initiative: z.optional(z.number().int()),

        abilities: z.strictObject({
            strength: abilityScore,
            dexterity: abilityScore,
            constitution: abilityScore,
            intelligence: abilityScore,
            wisdom: abilityScore,
            charisma: abilityScore,
        }),

        baseAttack: attackSchema,
        weapon: weaponSchema.optional(),
    });
