# Combat API

My favorite Codex feature is how it generates horrifically verbose READMEs absolutely EVERYWHERE for no reason. like I appreciate the work but you do NOT need
to be doing all that. 

It also keeps adding tests and I genuinely cannot stop it, but at least that's actually useful.

Run commands from the repository root:

```sh
npm ci
npm run dev:api
```

The server listens at **http://127.0.0.1:3001**. Set the `PORT` environment variable
to change the port. After `npm run build`, run the compiled server with
`npm run start --workspace=@tabletop-manager/api`.

There is one shared combat in memory, initialized from
`encounters/goblin-ambush.yaml`. Startup loads its members and statblocks without
playing its scripted rounds. Restarting the server resets the combat. Enemies
also wait for client commands; there is no automatic enemy turn. (YET!)

## Endpoints

| Method | Path | Request body | Successful response |
| --- | --- | --- | --- |
| GET | /api/combat | None | Combat state |
| GET | /api/combat/events | None | SSE stream of combat state |
| POST | /api/combat/actions | `{ "actorId": "player1", "targetId": "goblin-1", "type": "attack" }` | `{ "action": { ... }, "state": { ... } }` |
| POST | /api/combat/end-turn | `{ "actorId": "player1" }` | Combat state |
| POST | /api/combat/decision | `{ "actionId": "<pending ID>", "type": "approve" }` | `{ "decision": "...", "action": { ... }, "state": { ... } }` |

Send POST bodies as JSON with `Content-Type: application/json`. Successful
requests return HTTP 200. Errors return `{ "error": "message" }` with HTTP 400 for
invalid input or targets, or HTTP 409 for an out-of-turn command, finished combat,
an action already awaiting approval, or a decision with a stale/missing action ID.

### Read state

```sh
curl http://127.0.0.1:3001/api/combat
```

The state contains:

- `status`: `active` or `finished`.
- `result`: `null` while active, then `won` (good team wins) or `lost` (bad team wins).
- `round`: starts at 1.
- `activeCombatantId`: whose turn it is, or `null` after combat ends.
- `pendingAction`: the request waiting for a DM decision, or `null`. Every
  pending request has an `id`, `type` (`attack` or `end-turn`), and `actorId`.
  Attacks also include `targetId`, `targetArmorClass`, `roll`, `hit`, and
  `damage` (the proposed damage if the attack hits).
- `combatants`: in initiative order, each with `id`, `name`, `team`, `hp`,
  `maxHp`, `armorClass`, `initiative`, and `remainingActions`.

For live updates, connect to `/api/combat/events` with `EventSource` and listen
for `combat.updated`. Each event's JSON data is the full combat state. It sends
a snapshot on connection and after each successful action, end-turn request,
or DM decision. Reconnects receive the latest state; there is no history/replay.
Heartbeat comments are sent every 15 seconds.

```js
const events = new EventSource("/api/combat/events");
events.addEventListener("combat.updated", event => console.log(JSON.parse(event.data)));
// events.close(); // Disconnect when leaving the combat screen.
```

### Attack

```http
POST /api/combat/actions
Content-Type: application/json

{
  "actorId": "player1",
  "targetId": "goblin-1",
  "type": "attack"
}
```

Only the active combatant can attack. The target must be a living combatant on
the other team. The server uses the equipped weapon, falling back to the base
attack, and calculates attack roll, hit, and proposed damage once. The attack
then waits for a DM decision: HP, remaining actions, and the turn do not change
when it is submitted. Another attack or end-turn request is blocked while a
decision is pending.

The response's `action` is the pending preview (including its `id`), alongside
the updated `state`. After approval, an attack consumes one action even on a
miss. When no actions remain, the turn advances automatically. The server
skips defeated combatants and ends combat when a team is defeated.

### End a turn

```http
POST /api/combat/end-turn
Content-Type: application/json

{
  "actorId": "player1"
}
```

This queues an end-turn request for DM approval. Approval forfeits the active
combatant's unused actions and advances the turn. Undo keeps the turn and
unused actions. An actor ID that does not match the current turn is rejected.

### DM decision

Use the ID returned in `state.pendingAction.id` (or `action.id` for an attack):

```http
POST /api/combat/decision
Content-Type: application/json

{
  "actionId": "<pending-action-id>",
  "type": "approve"
}
```

The same endpoint accepts the original three decision types:

- `approve`: apply the saved roll and damage without rerolling, or end the turn.
- `override`: replace an attack's roll and damage, recalculate whether it hits,
  and apply the result. Include integer `roll >= 1` and `damage >= 0`:
  `{ "actionId": "...", "type": "override", "roll": 20, "damage": 8 }`.
  End-turn requests cannot be overridden.
- `undo`: discard the pending request. No HP or action allowance is consumed:
  `{ "actionId": "...", "type": "undo" }`. This cancels an unapplied request;
  it does not reverse an already-approved action.

The response contains `decision`, `action`, and `state`. After a successful
decision, `state.pendingAction` is `null`. For resolved attacks, `action.damage`
is the applied damage (zero on a miss). Invalid decisions leave the pending
request intact. An already-decided action ID cannot decide a later request.

## Scope and extension points

Every action requires DM approval by default, including ending a turn.
There is no authentication: any client can command the active combatant or
submit a DM decision. Combat creation, persistence, and
UI integration are left for later work.

- `src/app.ts`: Express routes, request validation, and JSON errors.
- `src/server.ts`: sample setup and HTTP listener.
- `src/combat.ts`: state, attack resolution, and turn advancement.
- `src/yamlCombat.ts`: shared loading and the existing scripted CLI adapter.

For a web app on another origin, its engineers will need to configure a dev
proxy or API CORS support. This change does not configure either.

Run API checks and the original CLI demo:

```sh
npm run test --workspace=@tabletop-manager/api
npm run cli
```
