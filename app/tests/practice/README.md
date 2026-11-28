# Practice world

A local test server (flying-squid, superflat) where Juniper's real skills run
over and over with no Claude calls. Each drill builds a small spot, runs one
skill, and checks the result. It prints pass rates and fails if any drill is
under 80%.

    npm i --prefix /some/dir flying-squid@1.12.0
    node tests/practice/practice.mjs --squid /some/dir [--runs 5] [--only pillar,bridge] [--verbose]

Drills: pillar (tower up, then nothing left standing), oldPillar (an old
pillar from before he kept track: found, climbed, taken down), bridge (crosses
a gap and keeps the bridge for the way back), walkAround (walks round a wall
instead of towering), mineStone, chopTree, placeTorch.

flying-squid quirks: item pickup is unreliable (drills count dug blocks), it
sometimes turns placed dirt into stone (the test tracker treats that stone as
his dirt), and it speaks Minecraft 1.21.4.
