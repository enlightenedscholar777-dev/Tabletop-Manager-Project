import { runYamlCombat } from "./yamlCombat.js";

runYamlCombat(process.argv[2] ?? "encounters/goblin-ambush.yaml");
