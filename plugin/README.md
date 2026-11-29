# Juniper Helper (Paper 1.21 plugin)

A small plugin for the Minecraft server, about 35 KB, with no scheduler and no database.

- **Protects Kai's builds from Juniper.** Juniper (the player named in `plugins/JuniperHelper/config.txt`, `Junie_Lantern` by default) can't break any block another player placed after the plugin was installed, and can't open those players' chests.
- **Protected areas.** `/junie protect <name> [radius]` (default 32) protects a circle around where you stand, from bedrock to the sky. Juniper can't break, place or open containers there. Use it on your base, including what you built before the plugin was added. `/junie unprotect <name>`, `/junie areas`. Ops only.
- **News for Juniper.** It tells his program about advancements (his and other players'), who joins and leaves, protected areas, and when the server stopped him. This goes over the plugin channel `juniper:events`, never in chat. His program then stays away from those blocks by itself.

- **Practice world.** While `juniper practice` runs, Juniper's own connection can ask for a small flat world `juniper_practice` to be loaded, a fresh patch out at x 5000 and up, a short fixed list of everyday items (including what enchanting, brewing and a portal need), blocks and farm animals inside his patch, and his XP level up to 30 for the enchanting drills. His things, XP, health and spot are saved to `plugins/JuniperHelper/practice_save.yml` first and put back at the end, on his next join after a crash, or with `/junie practice end` (ops). Nothing in the main world changes. The world is unloaded when the run ends.
- **Commands from the game.** Ops can run Juniper's server commands in chat with `/junie` (status, version, logs, spend, report, lessons, diary, pause, resume, restart, start, stop, doctor, plugin, kai-name, amp-watch, practice, and update, rollback and reset with `confirm`). The plugin writes each one to a small file that the juniper-discord service answers, with the key that `juniper plugin` puts in `plugins/JuniperHelper/ingame.key`; only that fixed list runs. `/junie help` lists them.
- **Chat colors.** Each player's name in chat gets its own color, the same as their locator bar dot.

Other players are never limited.

## Install

On the server, after `juniper update`:

```
juniper plugin
```

Then restart the Minecraft server in AMP. Or upload `dist/JuniperHelper.jar` into the server's `plugins` folder with AMP's File Manager.

## Build

`./build.sh` (JDK 21) runs the tests and writes `dist/JuniperHelper.jar`. The Paper API couldn't be downloaded where this was built, so `stubs/` holds compile-only copies of the few API types used, with the real names and signatures. They are not in the jar.
