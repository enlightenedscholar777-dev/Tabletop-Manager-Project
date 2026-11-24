import express from "express";
import type { ErrorRequestHandler, Response } from "express";
import { z } from "zod";
import { CombatError, CombatSim } from "./combat.js";
// Validate current DM mode with the same list the combat engine uses
import { DM_MODES } from "./dmDecisionMode.js";

const endTurnSchema = z.strictObject({
    actorId: z.string().min(1),
});

const actionSchema = z.strictObject({
    id: z.string().min(1),
    name: z.string().min(1),
    attackBonus: z.number().int(),
    damageRoll: z.string().min(1),
    targetCount: z.number().int().positive(),
    attackCount: z.number().int().positive(),
    ammo: z.strictObject({
        current: z.number().int().nonnegative(),
        max: z.number().int().nonnegative(),
    }).nullable().optional(),
});

const attackSchema = endTurnSchema.extend({
    type: z.literal("attack"),
    action: actionSchema,
    targetIds: z.array(z.string().min(1)).min(1),
});

// roll/damage seperation here is kind of ??? but it works
const decisionSchema = z.discriminatedUnion("type", [
    z.strictObject({ actionId: z.string().min(1), type: z.literal("approve") }),
    z.strictObject({ actionId: z.string().min(1), type: z.literal("undo") }),
    z.strictObject({
        actionId: z.string().min(1), type: z.literal("override"),
        // Accept either the existing roll/damage or indexed preview edits
        roll: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional(),
        damage: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(),
        edits: z.array(z.strictObject({
            attackIndex: z.number().int().nonnegative(),
            naturalRoll: z.number().int().min(1).max(20).optional(),
            damage: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(),
        })).min(1).optional(),
    }).refine(({ roll, damage, edits }) => edits === undefined
        ? roll !== undefined && damage !== undefined
        : roll === undefined && damage === undefined),
]);

// Basic rest API for the combat sim, checks input against schemas via Zod
// I look at nested Typescript and my eyes just glaze over to be honest.
export function createApp(combat: CombatSim, nextEncounter?: (previous: CombatSim) => CombatSim) {
    const app = express();
    const subscribers = new Set<Response>();
    const event = () => `event: combat.updated\ndata: ${JSON.stringify(combat.getState())}\n\n`;
    const broadcast = () => {
        const message = event();
        for (const subscriber of subscribers) {
            // Slow clients can reconnect for a fresh snapshot.
            if (!subscriber.write(message)) subscriber.destroy();
        }
    };
    app.use((req, res, next) => {
        res.set("Access-Control-Allow-Origin", "*");
        res.set("Access-Control-Allow-Headers", "Content-Type");
        res.set("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
        if (req.method === "OPTIONS") {
            res.sendStatus(204);
            return;
        }
        next();
    });
    app.use(express.json());

    app.get("/api/combat", (_req, res) => {
        res.set("Cache-Control", "no-store").json(combat.getState());
    });

    if (nextEncounter) {
        app.post("/api/combat/restart", (_req, res) => {
            const finished = combat.getState();
            if (finished.status !== "finished") {
                throw new CombatError("Finish the current combat before starting another.", 409);
            }
            if (finished.result === "lost") {
                throw new CombatError("A new combat requires at least one surviving player.", 409);
            }
            combat = nextEncounter(combat);
            broadcast();
            res.json({ state: combat.getState() });
        });
    }

    // EVENT STREAMING!!!! FOR REACT!!!!!!!! I THINK REACT WANTS THIS AT LEAST?
    app.get("/api/combat/events", (_req, res) => {
        res.set({
            "Content-Type": "text/event-stream",
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        });
        res.flushHeaders();
        subscribers.add(res);
        res.write(event());
        const heartbeat = setInterval(() => {
            if (!res.write(": heartbeat\n\n")) res.destroy();
        }, 15_000);
        heartbeat.unref();
        res.on("close", () => {
            clearInterval(heartbeat);
            subscribers.delete(res);
        });
    });

    app.post("/api/combat/actions", (req, res) => {
        const parsed = attackSchema.safeParse(req.body);
        if (!parsed.success) {
            res.status(400).json({ error: "Expected { actorId, action, targetIds, type: 'attack' }." });
            return;
        }
        const { ammo, ...actionWithoutAmmo } = parsed.data.action;
        const action = ammo === undefined
            ? actionWithoutAmmo
            : { ...actionWithoutAmmo, ammo };
        const result = combat.attack(parsed.data.actorId, {
            action,
            targetIds: parsed.data.targetIds,
        });
        broadcast();
        res.json(result);
    });

    app.post("/api/combat/end-turn", (req, res) => {
        const parsed = endTurnSchema.safeParse(req.body);
        if (!parsed.success) {
            res.status(400).json({ error: "Expected { actorId }." });
            return;
        }
        const result = combat.endTurn(parsed.data.actorId);
        broadcast();
        res.json(result);
    });

    // Change the DM mode through the API until the DM controls are ready.
    app.post("/api/combat/dm-mode", (req, res) => {
        const parsed = z.strictObject({ mode: z.enum(DM_MODES) }).safeParse(req.body);
        if (!parsed.success) {
            res.status(400).json({ error: "Choose hands-off, balanced, or pedantic." });
            return;
        }
        const state = combat.setDmMode(parsed.data.mode);
        broadcast();
        res.json({ state });
    });

    app.post("/api/combat/decision", (req, res) => {
        const parsed = decisionSchema.safeParse(req.body);
        if (!parsed.success) {
            res.status(400).json({ error: "Expected { actionId, type: 'approve' | 'undo' | 'override', roll?, damage? }." });
            return;
        }
        // Forward indexed edits alongside the existing decision
        const result = combat.decide(parsed.data.actionId, parsed.data,
            parsed.data.type === "override" ? parsed.data.edits : undefined);
        broadcast();
        res.json(result);
    });

    app.use((_req, res) => {
        res.status(404).json({ error: "Route not found." });
    });

    const handleError: ErrorRequestHandler = (error: unknown, _req, res, _next) => {
        if (error instanceof CombatError) {
            res.status(error.status).json({ error: error.message });
        } else if (error instanceof Error && "status" in error
            && typeof error.status === "number" && error.status >= 400 && error.status < 500) {
            res.status(error.status).json({ error: error.message });
        } else {
            console.error(error);
            res.status(500).json({ error: "Internal server error." });
        }
    };
    app.use(handleError);
    return app;
}


