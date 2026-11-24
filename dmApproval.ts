// attack that the simulator calculated but has not applied yet
export interface PendingAttack {
  attackerName: string;
  targetName: string;
  targetArmorClass: number;
  roll: number;
  hit: boolean;
  damage: number;
}

// DM approves, overrides, or undoes an attack
export type DMDecision =
  | { type: "approve" }
  | { type: "override"; roll: number; damage: number }
  | { type: "undo" };


export type ApprovalResult =
  | { status: "approved"; attack: PendingAttack }
  | { status: "undone" };


export interface DMInput {
  getDecision(): Promise<unknown>;
}


export type Printer = (message: string) => void;


const MIN_ROLL = 1;



//function to check if the roll hits
export function isHit(roll: number, armorClass: number): boolean {
  return roll >= armorClass;
}


//prints the attack preview
export function printPreview(attack: PendingAttack, print: Printer = console.log): void {
  print(
    [
      `${attack.attackerName} attacks ${attack.targetName}`,
      `  Attack roll: ${attack.roll} vs Armor Class ${attack.targetArmorClass}`,
      `  Result: ${attack.hit ? "Hit" : "Miss"}`,
      `  Damage if hit: ${attack.damage}`,
      `Reading DM decision from the actions file.`,
    ].join("\n"),
  );
}

export const PrintPreview = printPreview;

//Interface for action file line
export interface ActionFileLine {
  who?: string;
  action?: string;
  target?: string;
  roll?: number;
  damage?: number;
  dmDecision?: string | { type: string; roll?: number; damage?: number };
  dmRoll?: number;
  dmDamage?: number;
  [key: string]: unknown;
}

//parse DM decision
export function parseDecision(raw: unknown): DMDecision | null {

  if (typeof raw === "string") {
    const parts = raw.trim().toLowerCase().split(/\s+/);
    const [type, rollText, damageText] = parts;

    if (type === "approve" && parts.length === 1) return { type: "approve" };
    if (type === "undo" && parts.length === 1) return { type: "undo" };

    // "override" needs exactly two numbers after it (override attackRoll attackDamage) (e.g. override 20 8)
    if (type === "override" && parts.length === 3) {
      return validateOverride(Number(rollText), Number(damageText));
    }
    return null;
  }

  // reads  object with a type field.
  if (typeof raw === "object" && raw !== null) {
    const obj = raw as Record<string, unknown>;

    if (typeof obj.type === "string") {
      const type = obj.type.trim().toLowerCase();
      if (type === "approve") return { type: "approve" };
      if (type === "undo") return { type: "undo" };
      if (type === "override") {
        const roll = obj.roll ?? obj.dmRoll;
        const damage = obj.damage ?? obj.dmDamage;
        return validateOverride(roll, damage);
      }
    }

    // reads a decision object with a type field.
    const dmField = obj.dmDecision ?? obj.dm_decision ?? obj.decision ?? obj.DMDecision;
    if (dmField !== undefined) {
      if (typeof dmField === "string") {
        const trimmed = dmField.trim().toLowerCase();
        if (trimmed === "approve") return { type: "approve" };
        if (trimmed === "undo") return { type: "undo" };
        if (trimmed === "override") {
          const roll = obj.dmRoll ?? obj.roll;
          const damage = obj.dmDamage ?? obj.damage;
          return validateOverride(roll, damage);
        }
        return parseDecision(dmField);
      }
      if (typeof dmField === "object" && dmField !== null) {
        return parseDecision(dmField);
      }
    }
  }

  // anything not a type returns null
  return null;
}


function validateOverride(roll: unknown, damage: unknown): DMDecision | null {
  // rejects inputs that aren't whole #'s
  if (!Number.isSafeInteger(roll) || !Number.isSafeInteger(damage)) return null;

  // check if what you put in are actually #'s
  const r = roll as number;
  const d = damage as number;

  if (r < MIN_ROLL) return null;
  if (d < 0) return null;

  return { type: "override", roll: r, damage: d };
}

// replaces the roll and damage with the DM's values
export function applyOverride(
  pending: PendingAttack,
  roll: number,
  damage: number,
): PendingAttack {
  if (validateOverride(roll, damage) === null) {
    throw new Error("Invalid DM override: roll must be a positive safe integer and damage a nonnegative safe integer");
  }
  return {
    ...pending,
    roll,
    damage,
    hit: isHit(roll, pending.targetArmorClass),
  };
}

export const override = applyOverride;
export const Override = applyOverride;


// tells the simulator to read the next line for the same fighter
export function undo(): ApprovalResult {
  return { status: "undone" };
}

export const Undo = undo;

// actually print out if something was overridden or approved; undo is okay as is
function printDecisionOutcome(
  decision: "APPROVED" | "OVERRIDDEN",
  attack: PendingAttack,
  print: Printer,
  original?: PendingAttack,
): void {
  const lines = [`DM ${decision}: ${attack.attackerName} attacks ${attack.targetName}`];
  if (original) {
    lines.push(`  Attack roll: ${original.roll} -> ${attack.roll} vs Armor Class ${attack.targetArmorClass}`);
    lines.push(`  Damage if hit: ${original.damage} -> ${attack.damage}`);
  } else {
    lines.push(`  Attack roll: ${attack.roll} vs Armor Class ${attack.targetArmorClass}`);
  }
  lines.push(`  Final result: ${attack.hit ? "Hit" : "Miss"}`);
  lines.push(`  Final damage: ${attack.hit ? attack.damage : 0}`);
  print(lines.join("\n"));
}

// main method that handles the dm approval process
export async function runDmApproval(
  pending: PendingAttack,
  input: DMInput,
  print: Printer = console.log,
): Promise<ApprovalResult> {

  // shows the preview
  const preview = { ...pending };
  printPreview(preview, print);

  // loops until a valid decision is made
  for (; ;) {
    const decision = parseDecision(await input.getDecision());

    if (decision === null) {
      print("Invalid DM input. Use: approve | override <roll >= 1> <damage >= 0> | undo");
      continue;
    }

    // approve / undo / override / repeat
    switch (decision.type) {
      case "approve":
        printDecisionOutcome("APPROVED", preview, print);
        return { status: "approved", attack: { ...preview } };

      case "override": {
        const attack = applyOverride(preview, decision.roll, decision.damage);
        printDecisionOutcome("OVERRIDDEN", attack, print, preview);
        return {
          status: "approved",
          attack,
        };
      }

      case "undo":
        return undo();
    }
  }
}






// Indexed override addresses one roll in a Quick Combat preview
export interface AttackEdit {
  attackIndex: number;
  naturalRoll?: number | undefined;
  damage?: number | undefined;
}

// Validates every edit before the engine rolls new damage or applies any result
export function validAttackEdits(edits: readonly AttackEdit[], attackCount: number): boolean {
  if (edits.length === 0) return false;
  const seen = new Set<number>();
  for (const { attackIndex, naturalRoll, damage } of edits) {
    if (!Number.isInteger(attackIndex) || attackIndex < 0 || attackIndex >= attackCount
      || seen.has(attackIndex) || (naturalRoll === undefined && damage === undefined)
      || (naturalRoll !== undefined && (!Number.isInteger(naturalRoll) || naturalRoll < 1 || naturalRoll > 20))
      || (damage !== undefined && (!Number.isSafeInteger(damage) || damage < 0))) return false;
    seen.add(attackIndex);
  }
  return true;
}
