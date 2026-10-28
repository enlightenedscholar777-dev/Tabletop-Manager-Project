import Roll from "roll";

const roller = new Roll();

// whole number finder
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

    return roller.roll(value).result;
}
