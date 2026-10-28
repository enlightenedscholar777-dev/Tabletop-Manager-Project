import fi from "zod/v4/locales/fi.js";
import type { Mob } from "./parser/mob.js";

export interface Combatant 
{
    action: string;
    targetId: string;
    roll: number;
    damage: number;
}

// returns any unread action or if there is nothing left than it's just undefined
export interface ActionSource 
{
    next(fightId: string): Combatant | undefined;
}

// outcome if DM decides not to intervene using his powers
export interface CombatOutcome
{
    roll: number;
    hit: boolean;
    damage: number;
}

export type FighhtResult = "Won" | "Lost" | "Draw?";

// setting target as invalid once HP = 0
export function isInvalid(mob: Mob): boolean
{
    return mob.currentHp === 0;
}

export class CombatSim
{
    private readonly order: Mob[];
    private readonly byId = new Map<string, Mob>();
    private turnI = 0; // turn index

    constructor(
        fighters: readonly Mob[], private readonly actions: ActionSource, 
        private readonly log: (msg: string) => void = console.log, private readonly playerTeam: string = "players",
        private readonly enemyTeam: string = "enemies",) {
        
        // setting highest initiative first 
        this.order = [...fighters].sort((a, b) => (b.initiative ?? 0) - (a.initiative ?? 0));
    }

    // next fighter that's in order and skipping any invalid fighters
    private nextFighter(): Mob 
    {
        for (let i = 0; i < this.order.length; i++) 
        {
            const fighter = this.order[this.turnI];
            this.turnI = (this.turnI + 1) % this.order.length;
            
            if (fighter && !isInvalid(fighter)) 
            {
                return fighter;
            }

        }

        throw new Error("No valid fighters left in combat.");
    }

    // checks to see if all mobs are dead or "invalid"
    private mobsInvalid(team: string): boolean 
    {
        return this.order.filter((m) => m.team === team).every(isInvalid);
    }

    // combat over if either team are all dead or "invalid"
    private combatOver(): boolean
    {
        return this.mobsInvalid(this.playerTeam) || this.mobsInvalid(this.enemyTeam);
    }   
}

