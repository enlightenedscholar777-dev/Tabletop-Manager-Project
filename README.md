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

Collaborators:
- Bryan  - DM Approval
- Edan - Combat Simulator
- Adam - Entity input statblocks, yaml parsing
- Pako - DM Approval + Combat Simulator
- James - combat action inputs, parsing

First CORE item - Combat Manager

## Development

Run these commands from the repository root.

```sh
npm ci
npm run dev
```

Open the URL printed by Vite. The original homepage, Quick Combat, character sheet, and campaign screens are served from the repository root.

```sh
npm run lint
npm run build
npm run preview
```

The CLI and its YAML files live in `archive/cli/`. To run the original demo independently:

```sh
cd archive/cli
npm ci
npx tsx src/run.ts
```
