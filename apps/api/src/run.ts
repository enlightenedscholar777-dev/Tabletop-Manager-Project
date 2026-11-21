import { runYamlCombat } from "./yamlCombat.js";

runYamlCombat(process.argv[2] ?? "encounters/goblin-ambush.yaml").catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
