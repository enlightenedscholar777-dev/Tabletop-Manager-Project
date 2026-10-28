import { Mob } from "./parser/mob.js";
import { rollDice } from "./dice.js";
import { loadMobPrototype } from "./parser/loader.js";

async function main(): Promise<void> {
    const prototype =
        await loadMobPrototype("./statblocks/goblin.yaml");

    const goblin1 =
        new Mob("goblin-1", "enemies", prototype, rollDice);

    const goblin2 =
        new Mob("goblin-2", "enemies", prototype, rollDice);

    console.log(goblin1.rollAttack());
    console.log(goblin2.currentHp);
}

main().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
});
