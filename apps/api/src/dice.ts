import Roll from "roll";

const roller = new Roll();

export type DiceRoller = (expression: string) => number;

// Bare integers are intentional constants, not dice sizes.
const integerPattern = /^-?\d+$/;

function isStaticNumber(expression: string): boolean {
    return integerPattern.test(expression)
        && Number.isSafeInteger(Number(expression));
}

export function isValidDice(expression: string): boolean {
    const value = expression.trim();

    return isStaticNumber(value) || roller.validate(value);
}

export function rollDice(expression: string): number {
    const value = expression.trim();

    if (isStaticNumber(value)) {
        return Number(value);
    }

    if (!isValidDice(value)) throw new Error(`Invalid dice expression: ${expression}`);
    return roller.roll(value).result;
}
