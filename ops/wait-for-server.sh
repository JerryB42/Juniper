#!/usr/bin/env bash
# Waits up to 10 minutes for the Minecraft server to listen, then lets Juniper
# start either way (he keeps retrying on his own).
PORT="$(node -e 'try{const s=require(process.env.JUNIPER_DATA+"/settings.json");console.log(s.port||25565)}catch{console.log(25565)}' 2>/dev/null || echo 25565)"
for _ in $(seq 1 120); do
    ss -ltn "( sport = :$PORT )" 2>/dev/null | grep -q ":$PORT" && exit 0
    sleep 5
done
echo "Minecraft server not listening on $PORT after 10 minutes; starting anyway."
exit 0
