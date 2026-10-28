import Roll from "roll";

const roller = new Roll();

export function rollDice(expression: string): number {
    return roller.roll(expression).result;
}
