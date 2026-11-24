import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import { resolve } from "node:path";
import Roll from "roll";
import { isValidDice, rollDice } from "../src/dice.js";
import { createApp } from "../src/app.js";
import { CombatSim } from "../src/combat.js";
import { Mob } from "../src/parser/mob.js";
import type { MobPrototype } from "../src/parser/stats.js";
import { loadYamlEncounter, runYamlCombat } from "../src/yamlCombat.js";
import { loadQuickCombat, startQuickCombat } from "../src/quickCombatInitializer.js";

// Explicit test-only roller: constants retain their value; dice always use
// their highest face, so results depend only on the input expression.
const fixedDice = new Roll(() => 1 - Number.EPSILON);
function staticRoll(expression: string): number {
    const value = Number(expression);
    return Number.isSafeInteger(value) ? value : fixedDice.roll(expression).result;
}

function fighter(id: string, team: string, initiative: number, actionsPerTurn = 1, attackRoll = "20") {
    const prototype: MobPrototype = {
        id, name: id, maxHp: 10, armorClass: 10, speed: 30, initiative, actionsPerTurn,
        abilities: { strength: 10, dexterity: 10, constitution: 10, intelligence: 10, wisdom: 10, charisma: 10 },
        baseAttack: { name: "Attack", attackRoll, damageRoll: "5" },
    };
    return new Mob(id, team, prototype, staticRoll);
}

function sampleCombat() {
    return new CombatSim([
        fighter("player1", "players", 20, 2),
        fighter("goblin1", "enemies", 15),
        fighter("player2", "players", 10),
        fighter("goblin2", "enemies", 5),
    ]);
}

async function withApi(run: (url: string) => Promise<void>, app = createApp(sampleCombat())) {
    const server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    try {
        await run(`http://127.0.0.1:${address.port}/api/combat`);
    } finally {
        server.closeAllConnections();
        await new Promise<void>((resolve, reject) => {
            server.close(error => error ? reject(error) : resolve());
        });
    }
}

test("Quick Combat restarts with YAML enemies and the same player HP", async () => {
    const lineup = await loadQuickCombat(resolve(__dirname, "../statblocks"), staticRoll);
    const combat = new CombatSim(lineup, "good", "bad");
    const app = createApp(combat, previous => new CombatSim(
        startQuickCombat(lineup, previous.byId, staticRoll), "good", "bad",
    ));

    await withApi(async url => {
        const restart = () => post(`${url}/restart`, {});
        assert.equal((await restart()).status, 409);
        const firstPlayer = combat.byId.get("p1")!;
        firstPlayer.currentHp--;
        combat.byId.get("p2")!.currentHp = 0;
        for (const fighter of lineup.filter(fighter => fighter.team === "bad")) {
            fighter.currentHp = 0;
        }

        const response = await restart();
        assert.equal(response.status, 200);
        const { state } = await response.json() as { state: ReturnType<CombatSim["getState"]> };
        assert.equal(state.status, "active");
        assert.equal(state.round, 1);
        assert.equal(state.activeCombatantId, "p1");
        assert.equal(state.combatants.find(fighter => fighter.id === "p1")?.hp, firstPlayer.currentHp);
        assert.equal(state.combatants.find(fighter => fighter.id === "p2")?.hp, 0);
        assert.deepEqual(
            state.combatants.find(fighter => fighter.id === "p1")?.abilities,
            firstPlayer.prototype.abilities,
        );
        const enemies = state.combatants.filter(fighter => fighter.team === "bad");
        assert.equal(enemies.length, 3);
        assert.ok(enemies.every(fighter => fighter.hp === fighter.maxHp && fighter.hp > 0));
        assert.deepEqual(await (await fetch(url)).json(), state);
        assert.equal((await restart()).status, 409);
    }, app);
});

async function post(url: string, body: unknown) {
    return fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
    });
}

async function approvePending(url: string) {
    const state = await (await fetch(url)).json();
    assert.ok(state.pendingAction);
    const response = await post(`${url}/decision`, {
        actionId: state.pendingAction.id, type: "approve",
    });
    assert.equal(response.status, 200);
    return response.json();
}

test("SSE sends initial state, broadcasts to all clients, and refreshes on reconnect", async () => {
    await withApi(async url => {
        async function connect() {
            const response = await fetch(`${url}/events`, { signal: AbortSignal.timeout(5000) });
            assert.equal(response.status, 200);
            assert.ok(response.headers.get("content-type")?.startsWith("text/event-stream"));
            const reader = response.body!.getReader();
            const decoder = new TextDecoder();
            let buffer = "";
            return {
                close: () => reader.cancel(),
                async next() {
                    for (;;) {
                        const boundary = buffer.indexOf("\n\n");
                        if (boundary >= 0) {
                            const frame = buffer.slice(0, boundary);
                            buffer = buffer.slice(boundary + 2);
                            if (frame.startsWith(":")) continue;
                            assert.ok(frame.startsWith("event: combat.updated\ndata: "));
                            return JSON.parse(frame.slice(frame.indexOf("data: ") + 6));
                        }
                        const chunk = await reader.read();
                        assert.equal(chunk.done, false);
                        buffer += decoder.decode(chunk.value, { stream: true });
                    }
                },
            };
        }
        const first = await connect();
        const second = await connect();
        try {
            const initial = await (await fetch(url)).json();
            assert.deepEqual(await first.next(), initial);
            assert.deepEqual(await second.next(), initial);
            const attack = await (await post(`${url}/actions`, {
                actorId: "player1", targetId: "goblin1", type: "attack",
            })).json();
            assert.deepEqual(await first.next(), attack.state);
            assert.deepEqual(await second.next(), attack.state);
            // A rejected command must not produce an extra event.
            assert.equal((await post(`${url}/end-turn`, { actorId: "player1" })).status, 409);
            const undo = await (await post(`${url}/decision`, {
                actionId: attack.action.id, type: "undo",
            })).json();
            assert.deepEqual(await first.next(), undo.state);
            assert.deepEqual(await second.next(), undo.state);
            const pending = await (await post(`${url}/end-turn`, { actorId: "player1" })).json();
            assert.deepEqual(await first.next(), pending);
            assert.deepEqual(await second.next(), pending);
            await first.close();
            const approved = await approvePending(url);
            assert.equal(approved.state.activeCombatantId, "goblin1");
            assert.deepEqual(await second.next(), approved.state);
            const reconnected = await connect();
            try {
                assert.deepEqual(await reconnected.next(), approved.state);
            } finally {
                await reconnected.close();
            }
        } finally {
            await first.close();
            await second.close();
        }
    });
});

test("HTTP: read state, attack, reject stale actor, pass, and observe a new round", async () => {
    await withApi(async url => {
        const initial = await fetch(url);
        assert.equal(initial.status, 200);
        assert.equal(initial.headers.get("cache-control"), "no-store");
        assert.equal((await initial.json()).activeCombatantId, "player1");

        const command = { type: "attack", actorId: "player1", targetId: "goblin1" };
        const first = await post(`${url}/actions`, command);
        assert.equal(first.status, 200);
        const submitted = await first.json();
        assert.equal(submitted.state.combatants[0].remainingActions, 2);
        assert.equal(submitted.state.combatants[1].hp, 10);
        assert.deepEqual(submitted.state.pendingAction, submitted.action);
        const firstBody = await approvePending(url);
        assert.deepEqual(firstBody.action, {
            ...command, id: submitted.action.id, targetArmorClass: 10, roll: 20, hit: true, damage: 5,
        });
        assert.equal(firstBody.state.pendingAction, null);
        assert.equal(firstBody.state.activeCombatantId, "player1");
        assert.equal(firstBody.state.combatants[0].remainingActions, 1);
        assert.equal(firstBody.state.combatants[1].hp, 5);

        const second = await post(`${url}/actions`, command);
        assert.equal(second.status, 200);
        const secondBody = await approvePending(url);
        assert.equal(secondBody.state.activeCombatantId, "player2"); // Defeated goblin is skipped.
        assert.equal(secondBody.state.combatants[1].hp, 0);
        const stale = await post(`${url}/end-turn`, { actorId: "player1" });
        assert.equal(stale.status, 409);
        assert.equal((await (await fetch(url)).json()).activeCombatantId, "player2");

        const pass = await post(`${url}/end-turn`, { actorId: "player2" });
        assert.equal(pass.status, 200);
        assert.equal((await pass.json()).activeCombatantId, "player2");
        assert.equal((await approvePending(url)).state.activeCombatantId, "goblin2");
        const nextRound = await post(`${url}/end-turn`, { actorId: "goblin2" });
        assert.equal(nextRound.status, 200);
        const state = (await approvePending(url)).state;
        assert.equal(state.round, 2);
        assert.equal(state.activeCombatantId, "player1");
        assert.equal(state.combatants[0].remainingActions, 2);
    });
});

test("HTTP: invalid commands do not mutate combat", async () => {
    await withApi(async url => {
        const before = await (await fetch(url)).json();
        for (const [body, status] of [
            [{ type: "attack", actorId: "player2", targetId: "goblin1" }, 409],
            [{ type: "attack", actorId: "player1", targetId: "missing" }, 400],
            [{ type: "attack", actorId: "player1", targetId: "player2" }, 400],
            [{ type: "attack", actorId: "player1" }, 400],
            [{ type: "spell", actorId: "player1", targetId: "goblin1" }, 400],
            [{ type: "attack", actorId: "player1", targetId: "goblin1", damage: 100 }, 400],
        ] as const) {
            const response = await post(`${url}/actions`, body);
            assert.equal(response.status, status);
            assert.equal(typeof (await response.json()).error, "string");
        }
        assert.equal((await post(`${url}/end-turn`, {})).status, 400);
        const malformed = await fetch(`${url}/actions`, {
            method: "POST", headers: { "Content-Type": "application/json" }, body: "{",
        });
        assert.equal(malformed.status, 400);
        assert.equal(typeof (await malformed.json()).error, "string");
        assert.deepEqual(await (await fetch(url)).json(), before);
    });
});

test("an approved miss consumes an action and advances the turn without rerolling", () => {
    const combat = new CombatSim([
        fighter("player", "players", 20, 1, "1"),
        fighter("goblin", "enemies", 10),
    ]);
    const pending = combat.attack("player", "goblin");
    assert.equal(pending.action.hit, false);
    assert.equal(pending.state.activeCombatantId, "player");
    const result = combat.decide(pending.action.id, { type: "approve" });
    assert.equal(result.action.type, "attack");
    if (result.action.type !== "attack") throw new Error("Expected attack");
    assert.equal(result.action.hit, false);
    assert.equal(result.action.damage, 0);
    assert.equal(result.state.combatants[1]!.hp, 10);
    assert.equal(result.state.activeCombatantId, "goblin");
});

test("combat finishes immediately after the final enemy is defeated", () => {
    const combat = new CombatSim([
        fighter("player", "players", 20, 3),
        fighter("goblin", "enemies", 10),
    ]);
    const first = combat.attack("player", "goblin");
    combat.decide(first.action.id, { type: "approve" });
    const final = combat.attack("player", "goblin");
    assert.equal(final.state.status, "active");
    const state = combat.decide(final.action.id, { type: "approve" }).state;
    assert.equal(state.status, "finished");
    assert.equal(state.result, "won");
    assert.equal(state.activeCombatantId, null);
    assert.throws(() => combat.attack("player", "goblin"), /finished/);
    assert.throws(() => combat.endTurn("player"), /finished/);
    assert.deepEqual(combat.getState(), state);
});

test("HTTP: pending actions block commands; invalid and stale decisions preserve the preview", async () => {
    await withApi(async url => {
        const command = { type: "attack", actorId: "player1", targetId: "goblin1" };
        assert.equal((await post(`${url}/decision`, { actionId: "missing", type: "approve" })).status, 409);
        const submitted = await (await post(`${url}/actions`, command)).json();
        const id = submitted.action.id;
        for (const [path, body, status] of [
            ["/actions", command, 409],
            ["/end-turn", { actorId: "player1" }, 409],
            ["/decision", { actionId: "wrong", type: "approve" }, 409],
            ["/decision", { actionId: id, type: "override", roll: 0, damage: 5 }, 400],
            ["/decision", { actionId: id, type: "override", roll: 20, damage: -1 }, 400],
            ["/decision", { actionId: id, type: "override", roll: 1.5, damage: 5 }, 400],
            ["/decision", { actionId: id, type: "override", roll: 20 }, 400],
            ["/decision", { actionId: id, type: "reject" }, 400],
        ] as const) {
            assert.equal((await post(url + path, body)).status, status);
            assert.deepEqual(await (await fetch(url)).json(), submitted.state);
        }
        await approvePending(url);
        const next = await (await post(`${url}/actions`, command)).json();
        assert.notEqual(next.action.id, id);
        assert.equal((await post(`${url}/decision`, { actionId: id, type: "approve" })).status, 409);
        assert.deepEqual(await (await fetch(url)).json(), next.state);
    });
});

test("HTTP: undo discards an attack; override recalculates hit and applies chosen damage", async () => {
    await withApi(async url => {
        const before = await (await fetch(url)).json();
        const command = { type: "attack", actorId: "player1", targetId: "goblin1" };
        const pending = await (await post(`${url}/actions`, command)).json();
        const undone = await post(`${url}/decision`, { actionId: pending.action.id, type: "undo" });
        assert.equal(undone.status, 200);
        assert.deepEqual((await undone.json()).state, before);

        const next = await (await post(`${url}/actions`, command)).json();
        const overridden = await post(`${url}/decision`, {
            actionId: next.action.id, type: "override", roll: 1, damage: 100,
        });
        assert.equal(overridden.status, 200);
        const result = await overridden.json();
        assert.equal(result.action.hit, false);
        assert.equal(result.action.roll, 1);
        assert.equal(result.action.damage, 0);
        assert.equal(result.state.combatants[1].hp, 10);
        assert.equal(result.state.combatants[0].remainingActions, 1);
    });
});

test("HTTP: end-turn also waits for approval and can be undone", async () => {
    await withApi(async url => {
        const before = await (await fetch(url)).json();
        const pending = await (await post(`${url}/end-turn`, { actorId: "player1" })).json();
        assert.equal(pending.pendingAction.type, "end-turn");
        assert.equal(pending.activeCombatantId, "player1");
        assert.equal(pending.combatants[0].remainingActions, 2);
        const override = await post(`${url}/decision`, {
            actionId: pending.pendingAction.id, type: "override", roll: 20, damage: 5,
        });
        assert.equal(override.status, 400);
        assert.deepEqual(await (await fetch(url)).json(), pending);
        const undo = await post(`${url}/decision`, { actionId: pending.pendingAction.id, type: "undo" });
        assert.equal(undo.status, 200);
        assert.deepEqual((await undo.json()).state, before);
        await post(`${url}/end-turn`, { actorId: "player1" });
        assert.equal((await approvePending(url)).state.activeCombatantId, "goblin1");
    });
});

test("override can turn a miss into a hit and preserves the original roll until decided", () => {
    let rolls = 0;
    const attacker = fighter("player", "players", 20);
    const player = new Mob("player", "players", attacker.prototype, () => {
        rolls++;
        return rolls === 1 ? 1 : 5;
    });
    const combat = new CombatSim([player, fighter("goblin", "enemies", 10)]);
    const pending = combat.attack("player", "goblin");
    assert.equal(pending.action.hit, false);
    // Snapshots are copies: a caller cannot modify the saved preview.
    pending.action.roll = 99;
    assert.equal(combat.getState().pendingAction?.type, "attack");
    const result = combat.decide(pending.action.id, { type: "override", roll: 20, damage: 7 });
    assert.equal(rolls, 2); // One attack roll and one damage roll; no decision-time reroll.
    assert.equal(result.state.combatants[1]!.hp, 3);
    assert.equal(result.state.activeCombatantId, "goblin");
});

test("loading the sample leaves its scripted actions unplayed, and the CLI still runs", async () => {
    const path = resolve(__dirname, "../encounters/goblin-ambush.yaml");
    const { fighters } = await loadYamlEncounter(path, "good", "bad", staticRoll);
    assert.equal(fighters.size, 4);
    for (const mob of fighters.values()) assert.equal(mob.currentHp, mob.prototype.maxHp);
    const logs: string[] = [];
    const result = await runYamlCombat(path, line => logs.push(line), "good", "bad", staticRoll);
    assert.ok(["won", "lost", "incomplete"].includes(result.status));
    assert.ok(logs.some(line => line.includes("DM UNDO")));
    assert.ok(logs.some(line => line.includes("DM OVERRIDDEN")));
    assert.ok(logs.some(line => line.includes("FINAL RESULT")));
});

test("production dice preserve constants and evaluate dice expressions within their bounds", () => {
    assert.equal(rollDice("8"), 8);
    assert.equal(rollDice(" 0 "), 0);
    assert.equal(rollDice("-2"), -2);
    assert.equal(isValidDice("1d20+4"), true);
    assert.equal(isValidDice("not dice"), false);
    assert.throws(() => rollDice("not dice"), /Invalid dice expression/);
    for (let i = 0; i < 20; i++) {
        const value = rollDice("2d6+3");
        assert.ok(Number.isInteger(value) && value >= 5 && value <= 15);
    }
});

test("Mob defaults to random dice while test rollers return fixed results from input", () => {
    const prototype = fighter("player", "players", 20, 1, "1d20+4").prototype;
    const randomMob = new Mob("random", "players", prototype);
    for (let i = 0; i < 20; i++) {
        const value = randomMob.rollAttack();
        assert.ok(Number.isInteger(value) && value >= 5 && value <= 24);
    }
    assert.equal(randomMob.rollDamage(), 5); // Numeric damage remains constant.
    const staticMob = new Mob("static", "players", prototype, staticRoll);
    assert.equal(staticMob.rollAttack(), 24);
    assert.equal(staticMob.rollAttack(), 24);
    assert.equal(staticMob.rollDamage(), 5);
    assert.equal(staticRoll("2d6+3"), 15);
});
