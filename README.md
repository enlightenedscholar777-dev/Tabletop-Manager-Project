# Tabletop Manager

Comp 490 - Senior Project

Problem: 

What?
- A campaign managing site with the necessary information and tools required to run a campaign.

Who? 
- D&D players(new, beginners or veterans), with a specific focus on the Game Masters, since running a campaign is the core complexity that keeps people from playing D&D.
Anyone with an interest in role-playing games or looking for something different to do with their friends. 

Why?
- Because there are a lot of tools that are good, but they have major flaws that keep them from being truly helpful. 
Some include: website/app being too complex or messy, some features are pay walled and some are missing key features that would make D&D players’ lives easier
We’d include quality of life features that can increase the immersion and enable players to consider factors that one would not normally consider due to their complexity:
For example, a travel simulator that does the math for you while all you have to tell it is the distance and type of terrain being travelled. 
An in-game clock that automatically updates itself when you travel, engage in combat, or is manually updated by the DM.

What do we do that ninten-don’t?:
- D&D Beyond: Most features are paywalled and limited such as creating characters, custom encounters, and ability to share unlocked content with others.
- Game Master 5e: For character sheets it is very hard to update them and done manually. Moreover you cannot keep track of bonus actions and leveling up players is manual and hard to do.
Action Economy Tracking: During combat scenarios, this product can automate the tedious task of tracking entity actions, to speed up encounters and put less strain on the Game Master.




[Live Demo](https://drive.google.com/file/d/1C4yoaHkFmcq4h-nV4z9bP2nHOl2vMy5q/view?usp=drive_link)






Collaborators:
- Bryan  - DM Approval
- Edan - Combat Simulator
- Adam - Entity input statblocks, yaml parsing
- Pako - DM Approval + Combat Simulator
- James - combat action inputs, parsing

First CORE item - Combat Manager

## Development/How to run it

1. Use Node.js 22.12 or newer with npm. The repository uses npm workspaces:

```text
apps/
  web/       React/Vite frontend, including HTML entry points and public assets
  api/       Restored TypeScript CLI and backend combat engine
Documents/   Project documentation
```

Each application owns its dependencies and TypeScript configuration. The root
`package.json` provides workspace commands, and the root `package-lock.json`
locks dependencies for both applications. Install dependencies from the root.
When browser-safe code actually needs to be shared, add a workspace under
`packages/shared/`; the workspace pattern is already configured for it.

2. Run these commands from the repository root:

```sh
npm ci
npm run dev
```

3. Open the URL printed by Vite. The homepage, Quick Combat, character sheet, and
campaign screens are served from `apps/web/`.

```sh
npm run lint
npm run typecheck
npm run build
npm run preview
```

`build` checks and builds both applications. Frontend output goes to
`apps/web/dist/`; compiled backend code goes to `apps/api/dist/`.

### Backend / REST API

4. Start the Express API in a separate terminal:

```sh
npm run dev:api
```

5. The API listens at `http://127.0.0.1:3001` and loads Quick Combat from
`apps/api/statblocks/`. Run the web app in a second terminal and open Quick
Combat from the homepage. Use DM view for enemy turns. Open Quick Combat with
`?playerId=p1` or `?playerId=p2` and select Player view to control that character.

6. After a victory, select **Start next combat** in DM view. Players keep their
current HP, including zero HP for downed characters. Enemies start at full HP
and initiative is rolled again. Player HP carries over while the API process
stays running.

See [the API guide](apps/api/README.md) for request bodies, responses, and examples.
