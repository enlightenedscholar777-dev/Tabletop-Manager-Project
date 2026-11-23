import { readFile } from "node:fs/promises";
import { parse } from "yaml";

import { mobPrototypeSchema } from "./schema.js";
import type { MobPrototype } from "./stats.js";

export function parseMobPrototype(
    yamlText: string,
): MobPrototype {
    const data: unknown = parse(yamlText);

    return mobPrototypeSchema.parse(data);
}

// I forgot how ugly JS/TS indentation looks 
export async function loadMobPrototype(
  filePath: string,
): Promise<MobPrototype> {
  try {
    const yamlText = await readFile(filePath, "utf8");

    return parseMobPrototype(yamlText);
  } catch (error) {
    const message =
      error instanceof Error ? error.message : String(error);

    throw new Error(
      `Failed to load statblock "${filePath}": ${message}`,
    );
  }
}
