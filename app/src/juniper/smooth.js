// Makes Juniper look less laggy to other players.
// What made him stutter before:
//  - the pathfinder was allowed 40 ms of thinking in every 50 ms game tick, so
//    while it planned a long route his movement packets came in bursts
//  - head turns were a slow constant-speed pan (3 rad/s), or an instant snap
//  - he froze completely while the AI was thinking
// Here: the pathfinder gets 10 ms per tick (planning takes a little longer,
// movement stays even), heads turn quicker, and looks he chooses himself are
// eased in and out over a few ticks like a mouse movement.
const TICK = 50;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ease = t => t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2; // ease in-out

export function applySmoothMotion(bot) {
    if (!bot || bot.__juniperSmooth) return;
    bot.__juniperSmooth = true;
    if (bot.pathfinder) {
        bot.pathfinder.tickTimeout = 10;
        bot.pathfinder.thinkTimeout = 10_000;
    }
    if (bot.physics) {
        bot.physics.yawSpeed = 9.0;   // rad/s the server sees him turn at, about 500 degrees a second
        bot.physics.pitchSpeed = 6.0;
    }
}

function angleDiff(a, b) {
    let d = (a - b) % (2 * Math.PI);
    if (d < -Math.PI) d += 2 * Math.PI;
    else if (d > Math.PI) d -= 2 * Math.PI;
    return d;
}

// Turn to face a point the way a player moves a mouse: quick in the middle,
// slow at the ends. Gives up early if something else starts steering him.
export async function smoothLookAt(bot, point, { minMs = 180, maxMs = 520 } = {}) {
    const e = bot?.entity;
    if (!e || !point) return;
    const eye = e.position.offset(0, e.eyeHeight ?? 1.62, 0);
    const dx = point.x - eye.x, dy = point.y - eye.y, dz = point.z - eye.z;
    const targetYaw = Math.atan2(-dx, -dz);
    const targetPitch = Math.atan2(dy, Math.sqrt(dx * dx + dz * dz));
    return smoothLook(bot, targetYaw, targetPitch, { minMs, maxMs });
}

export async function smoothLook(bot, targetYaw, targetPitch, { minMs = 180, maxMs = 520 } = {}) {
    const e = bot?.entity;
    if (!e) return;
    const y0 = e.yaw, p0 = e.pitch;
    const dYaw = angleDiff(targetYaw, y0), dPitch = targetPitch - p0;
    const size = Math.min(1, (Math.abs(dYaw) + Math.abs(dPitch)) / Math.PI);
    const total = Math.round(minMs + (maxMs - minMs) * size);
    const steps = Math.max(1, Math.round(total / TICK));
    for (let i = 1; i <= steps; i++) {
        if (bot.pathfinder?.isMoving?.()) return; // walking: the pathfinder steers
        const k = ease(i / steps);
        await bot.look(y0 + dYaw * k, p0 + dPitch * k, true);
        await sleep(TICK);
    }
}
