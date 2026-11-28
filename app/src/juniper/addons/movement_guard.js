// Keeps Juniper from being kicked with "Invalid move player packet received".
// Paper kicks a player whose movement packet has a position, yaw or pitch that
// is not a real number (NaN or infinity) or is absurdly far away. That can
// happen in mineflayer around death and respawn. This guard:
//  - sends no movement packets while he is dead (the game does not need them),
//  - replaces any broken value with the last good one before it is sent,
//  - repairs his in-memory position and rotation so the next packet is fine,
//  - logs where the broken value came from, at most once a minute.
const MOVE_PACKETS = new Set(['position', 'position_look', 'look', 'flying']);
const COORDS = ['x', 'y', 'z'];
const ANGLES = ['yaw', 'pitch'];
const FAR = 2.9e7;

const isNum = v => typeof v === 'number' && Number.isFinite(v);

export function installMovementGuard(bot) {
    const client = bot?._client;
    if (!client || typeof client.write !== 'function' || bot.__juniperMoveGuard) return false;
    bot.__juniperMoveGuard = true;
    const write = client.write;
    const good = {};
    let lastWarn = 0;
    let fixed = 0;
    let droppedDead = 0;

    const warn = (what, params) => {
        fixed++;
        const now = Date.now();
        if (now - lastWarn < 60_000) return;
        lastWarn = now;
        const stack = (new Error().stack || '').split('\n').slice(2, 9).join('\n');
        console.warn(`[juniper] blocked a broken movement packet (${what}; ${fixed} so far):`,
            JSON.stringify(params, (k, v) => typeof v === 'number' && !Number.isFinite(v) ? String(v) : v), '\n' + stack);
    };

    const repairEntity = () => {
        const e = bot.entity;
        if (!e) return;
        const p = e.position;
        if (p && COORDS.some(k => !isNum(p[k])) && COORDS.every(k => isNum(good[k]))) {
            p.x = good.x; p.y = good.y; p.z = good.z;
        }
        const v = e.velocity;
        if (v && COORDS.some(k => !isNum(v[k]))) { v.x = 0; v.y = 0; v.z = 0; }
        if (!isNum(e.yaw) || !isNum(e.pitch)) {
            if (!isNum(e.yaw)) e.yaw = 0;
            if (!isNum(e.pitch)) e.pitch = 0;
            // Reset mineflayer's own "last sent" angles too.
            setImmediate(() => { try { bot.look(e.yaw, e.pitch, true).catch(() => { }); } catch { } });
        }
    };

    client.write = function (name, params, ...rest) {
        if (MOVE_PACKETS.has(name) && params && typeof params === 'object') {
            if (bot.isAlive === false) {
                if (++droppedDead === 1) console.log('[juniper] not sending movement while dead');
                return;
            }
            droppedDead = 0;
            const bad = [];
            for (const k of COORDS) if (k in params && (!isNum(params[k]) || Math.abs(params[k]) > FAR)) bad.push(k);
            for (const k of ANGLES) if (k in params && !isNum(params[k])) bad.push(k);
            if (bad.length) {
                warn(bad.join(', '), params);
                if (!bad.every(k => isNum(good[k]))) return; // nothing safe to send yet
                for (const k of bad) params[k] = good[k];   // also fixes mineflayer's lastSent
                repairEntity();
            }
            for (const k of [...COORDS, ...ANGLES]) if (k in params && isNum(params[k])) good[k] = params[k];
        }
        return write.call(this, name, params, ...rest);
    };
    return true;
}

// The real cause of the kicks: newer minecraft-data names the knockback field
// "velocity: {x, y, z}", but mineflayer 4.33.0 still reads velocityX/Y/Z. Every
// hit therefore gave him a NaN velocity, then a NaN position, then a kick.
// This copies the new field into the old names before mineflayer reads it.
const VELOCITY_PACKETS = ['entity_velocity', 'spawn_entity'];

export function installVelocityFix(bot) {
    const client = bot?._client;
    if (!client || typeof client.prependListener !== 'function' || bot.__juniperVelocityFix) return false;
    bot.__juniperVelocityFix = true;
    const fix = packet => {
        const v = packet?.velocity;
        if (!v || typeof v !== 'object') return;
        if (packet.velocityX === undefined) packet.velocityX = v.x;
        if (packet.velocityY === undefined) packet.velocityY = v.y;
        if (packet.velocityZ === undefined) packet.velocityZ = v.z;
        for (const k of ['velocityX', 'velocityY', 'velocityZ'])
            if (!isNum(packet[k])) packet[k] = 0;
    };
    for (const name of VELOCITY_PACKETS) client.prependListener(name, fix);
    return true;
}
