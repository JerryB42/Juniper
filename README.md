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
juniper kai-name NAME tell him your Minecraft name, so game-chat Kai and Discord Kai are one person to him
```

On Discord, Kai can use `/status /where /diary /spend /pause /resume /restart /update`.

## Schematics

Put `.schem` (WorldEdit) or `.litematic` (Litematica) files in `/srv/juniper/data/schematics/`. In game he can list them with `!schematics` and build one with `!buildSchematic("name")`, block for block, the same careful way as his own blueprints. Up to 64 x 64 x 64 and 6,000 blocks by default. The files are only read as data; nothing in them is ever run.

## What he remembers

- His recent conversation and a short summary (`memory.json`), kept across restarts.
- Chats with each person, in game and on Discord (`bots/Junie_Lantern/people/`): the last 60 lines and up to 8 short notes, which he brings up to date as he goes and after each dream. When someone talks to him, what he remembers about them goes into his prompt.
- Lessons from his dreams, his dream diary, his home, his chests, his blueprints and builds.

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
- `JUNIPER_DAILY_BUDGET` (default `3`, in US dollars) caps Claude spending per day. Build-idea web searches count toward it (1 cent each, at most 12 a day).

## Tests

```
cd app && npm test          # unit tests, add-ons, blueprints, Discord
cd app && npm test -- --e2e # also joins a fake Minecraft server and chats
```

`juniper update` runs the quick tests before switching versions and goes back by itself if the new version does not join the world.
