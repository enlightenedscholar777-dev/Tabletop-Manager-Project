import { resolve } from "node:path";
import { createApp } from "./app.js";
import { CombatSim } from "./combat.js";
import { loadQuickCombat, startQuickCombat } from "./quickCombatInitializer.js";

async function main(): Promise<void> {
    const port = Number(process.env.PORT ?? 3001);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error("PORT must be an integer between 1 and 65535.");
    }

    const statblockDirectory = process.env.COMBAT_STATBLOCK_DIR
        ?? resolve(__dirname, "../statblocks");
    const lineup = await loadQuickCombat(statblockDirectory);
    const combat = new CombatSim(lineup, "good", "bad");
    createApp(combat, previous => new CombatSim(
        startQuickCombat(lineup, previous.byId), "good", "bad",
    )).listen(port, "127.0.0.1", () => {
        console.log(`Combat API listening at http://127.0.0.1:${port}`);
    }).on("error", (error: Error) => {
        console.error(error);
        process.exitCode = 1;
    });
}

main().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
});

