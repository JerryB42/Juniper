#!/usr/bin/env bash
# Juniper's watchdog, run every 2 minutes by juniper-watchdog.timer.
# It starts AMP again if it has stopped (amp-watch.sh), then:
# Restarts him when his program has hung (no heartbeat for 5 minutes), or when
# the Minecraft server is up but he has been out of the world for 15 minutes.
DATA="${JUNIPER_DATA:-/srv/juniper/data}"
LOG="$DATA/watchdog.log"
STATE="$DATA/.watchdog-offline-since"
log() { echo "$(date -Is) $*" >> "$LOG"; logger -t juniper-watchdog "$*"; }

# AMP (the game panel) first: start it again if it has stopped. Separate from Juniper.
"$(dirname "$(readlink -f "$0")")/amp-watch.sh" || true

systemctl is-active --quiet juniper || exit 0            # stopped on purpose, or systemd is restarting him
started=$(systemctl show -p ActiveEnterTimestamp --value juniper)
[ -n "$started" ] && [ $(( $(date +%s) - $(date -d "$started" +%s) )) -lt 300 ] && exit 0   # just started

read -r age connected < <(node -e '
  try { const h = require(process.argv[1]); console.log(Math.round((Date.now() - Date.parse(h.time)) / 1000), h.connected ? 1 : 0) }
  catch { console.log(99999, 0) }' "$DATA/heartbeat.json" 2>/dev/null || echo "99999 0")

if [ "${age:-99999}" -gt 300 ]; then
    log "no heartbeat for ${age}s, restarting Juniper"
    rm -f "$STATE"
    systemctl restart --no-block juniper
    exit 0
fi

PORT="$(node -e 'try{console.log(require(process.argv[1]).port||25565)}catch{console.log(25565)}' "$DATA/settings.json" 2>/dev/null || echo 25565)"
if [ "$connected" = "1" ] || ! ss -ltn "( sport = :$PORT )" | grep -q ":$PORT"; then
    rm -f "$STATE"      # in the world, or the server itself is down (nothing to fix here)
    exit 0
fi
now=$(date +%s)
[ -f "$STATE" ] || echo "$now" > "$STATE"
since=$(cat "$STATE")
if [ $(( now - since )) -gt 900 ]; then
    log "server is up but Juniper has been out of the world for 15 minutes, restarting him"
    rm -f "$STATE"
    systemctl restart --no-block juniper
fi
# Tell Kai's log when the box is short on memory (the usual cause of stutter).
avail=$(awk '/MemAvailable/ {print int($2/1024)}' /proc/meminfo)
[ "${avail:-1000}" -lt 200 ] && log "low memory: ${avail} MB available"
exit 0
