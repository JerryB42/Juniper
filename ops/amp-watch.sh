#!/usr/bin/env bash
# Starts AMP (the game panel) again if it stops, so Kai's Minecraft server and
# Juniper come back by themselves. Run by watchdog.sh every 2 minutes.
#
#  - AMP's panel (port 8080) must be down for 4 minutes before he acts, and he
#    leaves it alone while someone is already running ampinstmgr (an AMP update).
#  - He starts it the way Kai does by hand: su -l amp -c "ampinstmgr startall".
#  - At most 3 starts in 6 hours. After that he stops trying and tells Kai.
#  - If the panel is up but Minecraft is stopped, he doesn't start it (that is
#    what the panel's Stop button looks like); he only tells Kai, once.
#  - Every start goes in watchdog.log and is sent to Kai on Discord.
#  - Off switch: juniper amp-watch off  (on again: juniper amp-watch on).
#    juniper reset pauses it for an hour so it doesn't fight the stopped server.
DATA="${JUNIPER_DATA:-/srv/juniper/data}"
LOG="$DATA/watchdog.log"
OFF="$DATA/amp-autorestart.off"
DOWN="$DATA/.amp-down-since"
TRIES="$DATA/amp-restarts.log"
GAVE_UP="$DATA/.amp-gave-up"
MC_TOLD="$DATA/.mc-offline-told"
MC_SINCE="$DATA/.mc-offline-since"
PAUSED="$DATA/.amp-watch-paused-until"   # juniper reset pauses it for an hour
AMP_USER="${AMP_USER:-amp}"
PANEL_PORT="${AMP_PANEL_PORT:-8080}"
WAIT="${AMP_DOWN_SECONDS:-240}"
MAX_TRIES="${AMP_MAX_RESTARTS:-3}"
WINDOW="${AMP_RESTART_WINDOW:-21600}"
now=$(date +%s)

log() { echo "$(date -Is) $*" >> "$LOG"; logger -t juniper-watchdog "$*" 2>/dev/null || true; }
listening() { ss -ltn "( sport = :$1 )" 2>/dev/null | grep -q ":$1\b"; }
tell_kai() {
    node -e '
      const port = Number(process.env.JUNIPER_DISCORD_PORT) || 8092;
      fetch(`http://127.0.0.1:${port}/send`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: process.argv[1] }), signal: AbortSignal.timeout(10000) })
        .then(r => r.json()).then(j => process.exit(j.ok ? 0 : 1)).catch(() => process.exit(1))
    ' "$1" 2>/dev/null || log "could not reach Discord to tell Kai: $1"
}

[ -f "$OFF" ] && exit 0
[ -f "$PAUSED" ] && [ "$(cat "$PAUSED" 2>/dev/null || echo 0)" -gt "$now" ] && exit 0
id "$AMP_USER" >/dev/null 2>&1 || exit 0                    # no AMP on this box

MC_PORT="$(node -e 'try{console.log(require(process.argv[1]).port||25565)}catch{console.log(25565)}' "$DATA/settings.json" 2>/dev/null || echo 25565)"

if listening "$PANEL_PORT"; then
    rm -f "$DOWN" "$GAVE_UP"
    if listening "$MC_PORT"; then rm -f "$MC_SINCE" "$MC_TOLD"; exit 0; fi
    # Panel up, Minecraft stopped: tell Kai once, after the same 4 minutes.
    [ -f "$MC_TOLD" ] && exit 0
    [ -f "$MC_SINCE" ] || echo "$now" > "$MC_SINCE"
    if [ $(( now - $(cat "$MC_SINCE") )) -ge "$WAIT" ]; then
        touch "$MC_TOLD"
        log "AMP is up but the Minecraft server is stopped; told Kai"
        tell_kai "The Minecraft server is stopped in AMP, so I can't get in. If you didn't stop it on purpose, press Start on Juniper's Home in the game panel."
    fi
    exit 0
fi
rm -f "$MC_TOLD" "$MC_SINCE"

# The panel is down.
[ -f "$DOWN" ] || echo "$now" > "$DOWN"
[ $(( now - $(cat "$DOWN") )) -ge "$WAIT" ] || exit 0
[ -f "$GAVE_UP" ] && exit 0
if pgrep -u "$AMP_USER" -f ampinstmgr >/dev/null 2>&1; then
    log "AMP is down but ampinstmgr is already running (an AMP update?), waiting"
    exit 0
fi

recent=0
if [ -f "$TRIES" ]; then
    while read -r t _; do [ $(( now - t )) -lt "$WINDOW" ] && recent=$((recent + 1)); done < "$TRIES"
fi
if [ "$recent" -ge "$MAX_TRIES" ]; then
    touch "$GAVE_UP"
    log "AMP stopped again after $recent starts in 6 hours; not starting it again"
    tell_kai "AMP keeps stopping: I started it $recent times in the last 6 hours, so I've stopped trying. Start it in the server terminal with: su -l amp -c \"ampinstmgr startall\""
    exit 0
fi

echo "$now $(date -Is)" >> "$TRIES"
log "AMP's panel has been down for $(( (now - $(cat "$DOWN")) / 60 )) minutes, starting it (ampinstmgr startall)"
# In its own scope, so AMP keeps running after this check ends.
if command -v systemd-run >/dev/null 2>&1; then
    out=$(systemd-run --scope --quiet --unit="amp-start-$now" su -l "$AMP_USER" -c "ampinstmgr startall" 2>&1)
else
    out=$(su -l "$AMP_USER" -c "ampinstmgr startall" 2>&1)
fi
code=$?
rm -f "$DOWN"
if [ "$code" = 0 ]; then
    log "AMP start command finished"
    tell_kai "AMP (the game panel) had stopped, so I started it again. The Minecraft server should be back in a minute or two. (Turn this off with: juniper amp-watch off)"
else
    log "AMP start failed ($code): $(echo "$out" | tail -3 | tr '\n' ' ')"
    tell_kai "AMP (the game panel) has stopped and I couldn't start it. Try in the server terminal: su -l amp -c \"ampinstmgr startall\""
fi
exit 0
