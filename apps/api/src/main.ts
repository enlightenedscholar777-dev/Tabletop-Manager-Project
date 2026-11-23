import { Mob } from "./parser/mob.js";
import { rollDice } from "./dice.js";
import { loadMobPrototype } from "./parser/loader.js";

async function main(): Promise<void> {
    // --- EXAMPLE USAGES ---

    // Go poke at that file its pretty self-explanatory (I hope)
    // DO NOT change values via code if you can avoid it, just
    // make a new yaml file instead
    const prototype =
        await loadMobPrototype("./statblocks/goblin.yaml");

    // to load a player just do this again with a different file path

    // ID, team (for this specific simulation), the aformentioned prototype, and how 2 roll a die
    // probably don't need that last part here but its whatever we can change it later
    // i love tech debt
    const goblin1 =
        new Mob("goblin-1", "enemies", prototype, rollDice);

    const goblin2 =
        new Mob("goblin-2", "enemies", prototype, rollDice);


    // Initialize initiative for whoever you want here

    // This just returns the raw attack roll. You'll want to add the ability 
    // modifier + proficiency bonus on top, as relevant.
    console.log(goblin1.rollAttack());

    // You get the idea.
    console.log(goblin1.rollDamage());

    // Example combat flow, hopefully this gives you the right idea.
    console.log(`${goblin2.instanceId} has ${goblin2.currentHp} HP and is fighting with ${goblin1.instanceId}!`);

    var damage = goblin1.rollDamage();
    goblin2.currentHp -= damage;

    console.log(`YEEEOWCH! ${goblin1.instanceId} hit ${goblin2.instanceId}! ${goblin2.instanceId} took ${damage} damage and now has ${goblin2.currentHp} HP!`);
}

main().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
});
