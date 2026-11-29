# Juniper

Juniper (in game: **Junie_Lantern**) is Kai's AI friend who lives his own life on a Minecraft server. He picks his own goals, builds from blueprints he designs, sleeps and keeps a dream diary, chats like a normal player, and can be reached on Discord.

He is built from [Mindcraft](https://github.com/mindcraft-bots/mindcraft) (MIT licence) on Mineflayer 4.39, with Claude as his brain: Haiku for everyday thinking and chat, Sonnet for code, vision, dreams and blueprint design.

## Install on the server

As root on the Debian server (Node 22 must already be installed):

```
curl -fsSL https://raw.githubusercontent.com/JerryB42/Juniper/main/ops/install.sh | bash
```

The installer is safe to run again. It moves Juniper's keys, memories, dream diary and blueprints over from the old `/opt/juniper` install (and leaves that folder alone), installs the services and starts him.

## Everyday commands

```
juniper status        how he is doing
juniper logs -f       watch his log (Ctrl+C to stop)
juniper update        install the newest version from GitHub
juniper rollback      go back to the version before
juniper pause         he stops his own plans but still talks (juniper resume to undo)
juniper spend         what Claude cost over the last week
juniper doctor        check the setup
juniper discord-setup enter the Discord bot token and Kai's Discord user id
juniper plugin        put the Juniper Helper plugin into the Minecraft server (then restart it in AMP)
juniper practice      he practises his skills in a small practice world (see Practice below)
juniper kai-name NAME tell him your Minecraft name, so game-chat Kai and Discord Kai are one person to him
juniper amp-watch off stop the watchdog starting AMP again by itself (juniper amp-watch on to undo)
juniper reset         fresh start for Juniper and the world (stop the server in AMP first)
```

If AMP (the game panel) stops, the watchdog starts it again after 4 minutes with `su -l amp -c "ampinstmgr startall"` and tells Kai on Discord. It tries at most 3 times in 6 hours. If AMP is up but the Minecraft server is stopped, it never starts it (that's the panel's Stop button); it only tells Kai once.

`juniper reset` moves Juniper's memories, chats, lessons, home and rules into `data/reset-backup-<date>/`, and the worlds and the helper plugin's protected areas into `old-worlds-<date>/` in the Minecraft folder. Keys, Discord, settings and the spending record stay. `--keep-rules` keeps the rules Kai taught him. Nothing is deleted.

In game, ops can do the same with `/junie` (needs `juniper plugin` and a restart of the server in AMP once): `/junie status`, `version`, `logs`, `spend`, `report`, `lessons`, `diary`, `pause`, `resume`, `restart`, `start`, `stop`, `doctor`, `plugin`, `kai-name NAME`, `amp-watch on|off`, `practice [status|stop|3 --only fish]`, `update confirm`, `rollback confirm` and `reset confirm [keep-rules]` (the server stops, the reset runs, Kai gets a Discord message, then press Start in AMP). `/junie help` lists them. Each player's name in chat has its own color, the same one as their dot on the locator bar.

On Discord, Kai can use `/status /where /diary /screenshot /spend /lessons /pause /resume /restart /update`. `/screenshot` (or just asking him for a picture, on Discord or in game) gets a picture of what he sees, sent to your Discord with a caption from him; up to 20 a day. `/lessons` lists the rules you taught him, and `/lessons remove: 2` takes rule 2 away.

## Schematics

Put `.schem` (WorldEdit), `.litematic` (Litematica) or `.nbt` (structure block) files in `/srv/juniper/data/schematics/`. In game he can list them with `!schematics` and build one with `!buildSchematic("name")`, block for block, the same careful way as his own blueprints. Up to 64 x 64 x 64 and 6,000 blocks by default. The files are only read as data; nothing in them is ever run.

He can also fetch them himself: `!findSchematicsOnline("what")` searches planetminecraft.com and minecraft-schematics.com only, and `!downloadSchematic("address")` downloads one file from those sites over https (every redirect must stay on them), only `.schem`, `.litematic` or `.nbt`, at most 2 MB, 5 a day. Each file is read as block data straight away and thrown away if it isn't a build he can use. Turn it off with `"schematicDownloads": { "enabled": false }` in `data/config.json`. When a download fails, the real cause is in `juniper logs` as a `[schematics]` line (and as `lastError` in `data/bots/Junie_Lantern/schematic_downloads.json`); planetminecraft.com often turns programs away.

The easy way: attach the file to a Discord message to him. A `.schem`, `.litematic` or `.nbt` up to 2 MB, taken only from Discord's own file servers, is read as data, kept in `data/schematics/` if it is a build he can use, and he is told its name and size. Files you send don't count toward the 5 a day.

When he decides to build, `!planBuild` has him pick a spot first (flat, near home, out of your protected areas), then something to build there: a schematic that fits, a blueprint he has, or a new design.

## Practice

`juniper practice` has him run his skills over and over in a small flat practice world inside your own server, then puts everything back. It needs the Juniper Helper plugin 0.2.1 or newer (`juniper plugin`, then restart the server in AMP). No second server is started and no Claude is used.

```
juniper practice                  every drill, 2 runs each
juniper practice 3 --only fish,craft
juniper practice status           where it is, or how the last one went
juniper practice stop             stop after the drill he is on
```

What happens: his own plans pause, the plugin saves his things, XP, health and spot, and loads the world `juniper_practice` (flat, peaceful, no mobs, always day). Each drill gets a fresh 41 x 41 patch far out at x 5000 and up, with only the items it needs. At the end he gets his things and his spot back, the world is unloaded and his plans carry on. If the server stops or crashes mid-run, he gets them back the next time he joins; an op can also force it with `/junie practice end`.

Drills: pillar, oldPillar, bridge, walkAround, mineStone, chopTree, placeTorch, walkOut, craft, smelt, farm, pen, breed, tame, fish, enchant, anvil, brew, portal (builds and lights one, never goes in), tunnel (digs a lit tunnel through a stone hill and takes the ore). The report goes to `data/reports/practice-*.txt` (the last 10 are kept). The first eight also run without any server in `app/tests/practice/practice.mjs`.

## How he sees, keeps busy and gets unstuck

- **Looking around.** Each time he decides something, he gets a list of what is around him: the loaded world up to 48 blocks out, 32 down and 24 up, grouped into ores, wood, stone and ground, water and lava, useful blocks, and food and plants, with a count and the nearest one's place and direction. Plus what is right in front of him and what he stands on. It is looked at again when he walks 6 blocks or 20 seconds pass, and it is cached, so it costs very little (Haiku: well under a hundredth of a cent a decision). `!collectBlocks` takes the nearest kind like it when there is none of the one asked for (stone, then cobblestone or deepslate), and says why when it can't.
- **Keeping busy.** His thinking loop no longer gives up after three steps without a command; it gives him an idea instead (eat, finish a half build, start one, mine, explore). Steps follow each other after half a second (`JUNIPER_STEP_GAP_MS`). If he stands still for 25 seconds with nothing going on, he goes back to his goal or picks his next thing. Not while paused, practising, asleep or talking.
- **Unstuck.** While walking somewhere and not getting closer: after 4 s he jumps, after 8 s he digs the block in his way (never chests, beds, doors and the like, never in your protected areas or the ground at home, never while building) or puts a block under himself to climb out, after 12 s he looks for another way, and after 17 s he gives up on that trip and does something else.

## Mining and fighting

- `!branchMine` digs stairs down to y -53 (never straight down), a straight tunnel with side branches every 4 blocks, a torch every 7, and takes every ore he sees in the walls. He stops at lava, water, a big drop, bedrock, your protected builds, or when he is hurt, hungry, out of torches or full. He needs a pickaxe and 6 torches. His mines are saved in `mines.json`, and `!leaveMine` takes him back up his stairs.
- He puts on his best armor by himself every 15 seconds when he is idle (gold in the Nether, so piglins leave him alone), and a shield goes in his off hand.
- He raises the shield for arrows, fireballs and hissing creepers.
- On a long fall he pours water just before the ground and picks it back up.
- `!shootAt` uses a bow or crossbow and aims for the arrow's drop. He never shoots players, pets, villagers or animals he keeps.

- In the Nether, `!mineAncientDebris` digs the same way at y 15 for ancient debris (it needs a diamond pickaxe), and a weaker pickaxe simply leaves ores it can't harvest.
- Fortresses: `!findFortress` walks until he sees one (or goes back to one he remembers), `!getBlazeRods` fights blazes by their spawner, `!harvestNetherWart` picks ripe wart and plants some back, `!huntWitherSkeletons` fights them for skulls. Every fight stops when he gets hurt, and only those mobs are attacked.
- Netherite: `!makeNetherite` smelts debris into scrap and crafts ingots with gold, `!upgradeToNetherite` uses a smithing table and an upgrade template, `!trimArmor` and `!copyTemplate` do the rest of the smithing table.
- Trial chambers: `!raidTrialChamber` beats the waves at the trial spawners, picks up the keys and opens the vaults (`!openVaults` on its own).

Settings: `mining`, `combat`, `fortress` and `trials` in `data/config.json` (`"enabled": false` turns one off).

## Villages, the End and the late game

- Villages: `!giveVillagerJob` puts down a work station for a villager without a job, `!findLibrarianBook` looks for a librarian selling the book you want (it only swaps the lectern for a new librarian nobody has traded with), `!buildIronGolem`, `!defendVillage` fights raiders only, and `!cureZombieVillager` uses a weakness splash and a golden apple and never hits it.
- The End: `!findStronghold` throws eyes of ender, `!fillEndPortal`, `!enterEnd` (he refuses until he has armor, a sword, a bow, arrows, blocks and food), `!fightDragon`, `!leaveEnd`, `!useEndGateway`, `!findEndCity`, `!lootEndCity` and `!packShulkerBox`.
- Home life: `!writeBook`, `!playMusic`, `!dyeSheep`, `!makeMap`, `!setLodestone`, `!brushSuspicious`, `!collectHoney` (a campfire under the hive first).
- Redstone and travel: `!buildLamp`, `!addDoorPlate`, `!plantSugarCane`, `!harvestSugarCane`, `!layRails`, `!rideMinecart`, `!travelByNether`, `!gatherXP`.
- Late game: `!summonWither` and `!fightWither` (only in the Nether or the End, far from home, his portals and your protected areas), `!buildBeacon`, `!holdTotem`, `!huntDrowned`, `!brushArmadillo`, `!armorWolf`, `!catchAxolotl`, `!harnessHappyGhast`.

Settings: `villages`, `end`, `homeLife`, `redstone` and `late` in `data/config.json`. None of this has been tried on a real server yet.

## What he remembers

- His recent conversation and a short summary (`memory.json`), kept across restarts.
- Chats with each person, in game and on Discord (`bots/Junie_Lantern/people/`): the last 60 lines and up to 8 short notes, which he brings up to date as he goes and after each dream. When someone talks to him, what he remembers about them goes into his prompt.
- Lessons from his dreams, his dream diary, his home, his chests, his blueprints and builds.
- Rules you teach him (`kai_rules.json`): when you give him advice ("when you pillar up, break the blocks after"), he saves it in his own words and follows it in every plan. Only your advice counts (Discord, or game chat once `juniper kai-name` knows your name). Up to 20, listed and removed with `/lessons`.
- Code that worked (`skill_library.json`), reused for similar jobs.
- Trouble he had (`failures.json`): deaths, getting stuck, code that kept failing, with a likely cause. His dreams turn these into lessons.
- Places he found (`places.json`): ores, caves, villages, portals, spawners. He can walk back with `!goToRememberedPlace`.
- His long road (`ladder.json`): wood, stone, iron, diamonds, the Nether, netherite, enchanting, the End, the dragon. He still picks what to do.
- Blocks he placed just to climb or cross a gap (`scaffold.json`); he breaks the ones he can reach when he has a moment. Long bridges and tall pillars may not all come down, since he never breaks scaffold while standing on it.
- Signs he put up (`signs.json`), a few a day at most.
- Trips (`trips.json`): where he went, what he found and how it ended. A trip ends by itself when he gets home.
- His farm (`farm.json`): the plots he planted, so he can harvest and replant them.
- His animal pens (`pens.json`). His hunting mode never takes animals from a pen or from around home.

What he can do as a player, and what is still to come: `docs/player-checklist.md`.

## How it is laid out

| Path | What |
|---|---|
| `app/` | Juniper's program (Mindcraft fork). His own parts are in `app/src/juniper/`. |
| `discord/` | The Discord link, a small separate service so Discord keeps working while he restarts. |
| `plugin/` | Juniper Helper, a small Paper plugin for the Minecraft server (see `plugin/README.md`). |
| `ops/` | The installer, the `juniper` command, the watchdog and the systemd services. |

On the server:

| Path | What |
|---|---|
| `/srv/juniper/current` | the version that is running (each version lives in `/srv/juniper/releases/`) |
| `/srv/juniper/data` | everything that is his and stays across updates: `keys.json`, `config.json`, `settings.json`, `profile.local.json`, `bots/Junie_Lantern/` (memory, dream diary, blueprints), `spend.json`, `heartbeat.json` |

Secrets (`keys.json`) live only on the server and are never in this repo.

## Settings

- `data/settings.json` overrides `app/settings.js` (server address, port, version).
- `data/profile.local.json` overrides parts of `app/profiles/juniper.json` (models, personality).
- `data/config.json` holds the add-on settings (dreams, bedtime, Discord, blueprints, build-idea searches, schematics, chat memory). See `app/src/juniper/addons/config.example.json`.
- `JUNIPER_DAILY_BUDGET` (default `6`, in US dollars) caps Claude spending per day. Build-idea web searches count toward it (1 cent each, at most 12 a day). Past the cap he only answers people, for at most 50 cents more.
- His own decisions (what to do next) use Sonnet, at most once every `JUNIPER_PLAN_GAP_S` seconds (default `40`) and up to `JUNIPER_PLANNING_BUDGET` dollars a day (default `4.5`, never more than the cap minus $1.50). Chat with people and small steps use Haiku.
- `juniper report [HOURS]` (or `/report` on Discord) packs his last few hours of decisions, actions, failures, stuck and death events and chat into one small text file, with keys, tokens, passwords, emails and IP addresses taken out.

## Tests

```
cd app && npm test          # unit tests, add-ons, blueprints, Discord
cd app && npm test -- --e2e # also joins a fake Minecraft server and chats
```

`juniper update` runs the quick tests before switching versions and goes back by itself if the new version does not join the world.
