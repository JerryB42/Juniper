// Small helpers shared by the later add-ons (villages, the End, home life,
// redstone, late game), so each of them reads like what he is doing.
export const wait = ms => new Promise(r => setTimeout(r, ms));
export const normDim = d => String(d || 'overworld').replace(/^minecraft:/, '');
export const nice = s => String(s).replace(/_/g, ' ');
export const norm = s => String(s || '').toLowerCase().trim().replace(/\s+/g, '_');
export const count = (bot, name) => bot.inventory.items().filter(i => i.name === name).reduce((a, i) => a + i.count, 0);
export const has = (bot, name) => count(bot, name) > 0;
export const item = (bot, name) => bot.inventory.items().find(i => i.name === name) || null;

export function blocksNamed(bot, names, maxDistance = 32, n = 16) {
    const want = Array.isArray(names) ? names : [names];
    try { return bot.findBlocks({ matching: b => !!b && want.includes(b.name), maxDistance, count: n }).map(p => bot.blockAt(p)).filter(Boolean); } catch { return []; }
}
export const blockNamed = (bot, names, maxDistance = 32) => blocksNamed(bot, names, maxDistance, 1)[0] || null;

export function entitiesNamed(bot, names, range = 24) {
    const want = Array.isArray(names) ? names : [names];
    const me = bot.entity.position;
    return Object.values(bot.entities)
        .filter(e => e && e !== bot.entity && want.includes(e.name) && e.position && e.position.distanceTo(me) <= range)
        .sort((a, b) => a.position.distanceTo(me) - b.position.distanceTo(me));
}
export const entityNamed = (bot, names, range = 24) => entitiesNamed(bot, names, range)[0] || null;

export const bag = bot => { const m = {}; for (const i of bot.inventory.items()) m[i.name] = (m[i.name] || 0) + i.count; return m; };
export function gained(before, after) {
    const out = [];
    for (const [k, v] of Object.entries(after)) if (v > (before[k] || 0)) out.push(`${v - (before[k] || 0)} ${nice(k)}`);
    return out;
}

export const prop = (b, k) => { try { return b?.getProperties?.()[k]; } catch { return undefined; } };

export async function goNear(bot, skills, pos, dist = 2.5) {
    if (bot.entity.position.distanceTo(pos.offset ? pos.offset(0.5, 0.5, 0.5) : pos) <= dist + 0.5) return true;
    try { return await skills.goToPosition(bot, pos.x, pos.y, pos.z, Math.max(1, Math.floor(dist))) !== false; } catch { return false; }
}

// One way to run every command: an action with a time limit, his own words back.
export function runner(maxMinutes) {
    return async (agent, label, fn, minutes = maxMinutes) => {
        let out = null;
        const r = await agent.actions.runAction(label, async () => { out = await fn(() => !!agent.bot.interrupt_code); }, { timeout: minutes });
        if (r?.interrupted && !r?.timedout) return;
        if (r?.timedout) return 'That took a long time, so you stopped.';
        return out ?? r?.message;
    };
}
export const str = d => ({ type: 'string', description: d });
export const int = (d, lo, hi) => ({ type: 'int', description: d, domain: [lo, hi + 1] });

// Crafting through his normal skill; true if he has more of it after.
export async function craft(bot, skills, name, n = 1) {
    const before = count(bot, name);
    try { await skills.craftRecipe(bot, name, n); } catch { }
    return count(bot, name) > before;
}

// Where to put a block next to him: an air spot with solid ground, not protected.
export function freeSpotNear(bot, { isProtected = () => false, radius = 3, height = 1 } = {}) {
    const at = bot.entity.position.floored();
    const airy = n => ['air', 'cave_air', 'short_grass', 'tall_grass'].includes(n);
    for (let r = 1; r <= radius; r++) for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
        const p = at.offset(dx, 0, dz);
        const below = bot.blockAt(p.offset(0, -1, 0))?.name || 'air';
        if (airy(below) || below.includes('water') || below.includes('lava')) continue;
        let ok = true;
        for (let h = 0; h < height; h++) if (!airy(bot.blockAt(p.offset(0, h, 0))?.name || 'unknown')) ok = false;
        if (ok && !isProtected(p)) return p;
    }
    return null;
}

// Walk to an x, z (any height), giving up after a while.
export async function goXZ(bot, x, z, range = 3, ms = 30_000) {
    const { default: pf } = await import('mineflayer-pathfinder');
    try {
        await Promise.race([
            bot.pathfinder.goto(new pf.goals.GoalNearXZ(Math.round(x), Math.round(z), range)),
            wait(ms).then(() => { throw new Error('slow'); }),
        ]);
        return true;
    } catch { try { bot.pathfinder.stop(); } catch { } return false; }
}

// Take everything out of the container block in front of him.
export async function emptyContainer(bot, block) {
    const win = await bot.openContainer(block);
    let n = 0;
    try {
        for (const it of win.containerItems()) {
            if (bot.inventory.emptySlotCount() < 1) break;
            const k = it.count; try { await win.withdraw(it.type, null, k); n += k; } catch { }
        }
    } finally { try { win.close(); } catch { } }
    return n;
}
