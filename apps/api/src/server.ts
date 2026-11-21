import { resolve } from "node:path";
import { createApp } from "./app.js";
import { CombatSim } from "./combat.js";
import { loadYamlEncounter } from "./yamlCombat.js";

async function main(): Promise<void> {
    const port = Number(process.env.PORT ?? 3001);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error("PORT must be an integer between 1 and 65535.");
    }

    const { fighters } = await loadYamlEncounter(
        resolve(__dirname, "../encounters/goblin-ambush.yaml"),
    );
    const combat = new CombatSim([...fighters.values()], "good", "bad");
    createApp(combat).listen(port, "127.0.0.1", () => {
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
