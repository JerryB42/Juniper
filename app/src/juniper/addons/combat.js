// Fighting and staying alive, the things a player does without thinking:
//  - wears the best armor he has, and keeps a shield in his off hand
//  - raises the shield when an arrow flies at him or a creeper starts to hiss
//  - pours water under himself when he falls from high up, then picks it back up
//  - shoots a bow or crossbow at a mob he picks (!shootAt)
import Vec3 from 'vec3';

export const DEFAULTS = { enabled: true, gearEverySeconds: 15, shield: true, waterLanding: true, maxShots: 8 };

const wait = ms => new Promise(r => setTimeout(r, ms));
const count = (bot, name) => bot.inventory.items().filter(i => i.name === name).reduce((a, i) => a + i.count, 0);

// ---------------------------------------------------------------- best armor
export const ARMOR_SLOTS = { head: 5, torso: 6, legs: 7, feet: 8 };
const KINDS = { head: ['_helmet', 'turtle_helmet'], torso: ['_chestplate'], legs: ['_leggings'], feet: ['_boots'] };
// armor points per piece, as in the game
const POINTS = {
    leather: [1, 3, 2, 1], golden: [2, 5, 3, 1], chainmail: [2, 5, 4, 1], iron: [2, 6, 5, 2],
    diamond: [3, 8, 6, 3], netherite: [3, 8, 6, 3], turtle: [2, 0, 0, 0],
};
const ORDER = ['head', 'torso', 'legs', 'feet'];
export const OFF_HAND = 45;

export function slotFor(name) {
    if (name === 'elytra') return null; // only when he means to glide
    for (const where of ORDER) if (KINDS[where].some(k => name === k || name.endsWith(k))) return where;
    return null;
}

function enchantScore(item) {
    let list = [];
    try {
        const c = item?.componentMap?.get?.('enchantments')?.data;
        list = Array.isArray(c) ? c : c?.enchantments || (Array.isArray(item?.enchants) ? item.enchants : []);
    } catch { }
    return list.reduce((a, e) => a + (e.lvl ?? e.level ?? 1), 0);
}

export function armorScore(item, where = slotFor(item?.name)) {
    if (!item || !where) return -1;
    const mat = item.name === 'turtle_helmet' ? 'turtle' : item.name.split('_')[0];
    const pts = POINTS[mat]?.[ORDER.indexOf(where)] ?? 0;
    const tough = mat === 'netherite' ? 0.5 : 0;
    // a nearly broken piece counts for less
    const max = item.maxDurability || 0, used = item.durabilityUsed ?? 0;
    const worn = max ? (max - used) / max < 0.1 ? -1.5 : 0 : 0;
    // gold keeps piglins calm in the Nether: one gold piece is worth wearing there
    return pts * 10 + tough * 10 + enchantScore(item) * 2 + worn * 10;
}

// What to put on: [{ where, item }], best first.
export function gearPlan(bot, { nether = false } = {}) {
    const plan = [];
    const items = bot.inventory.items();
    for (const where of ORDER) {
        const on = bot.inventory.slots[ARMOR_SLOTS[where]];
        const best = items.filter(i => slotFor(i.name) === where).sort((a, b) => armorScore(b, where) - armorScore(a, where))[0];
        if (best && armorScore(best, where) > armorScore(on, where)) plan.push({ where, item: best });
    }
    if (nether && !ORDER.some(w => bot.inventory.slots[ARMOR_SLOTS[w]]?.name?.startsWith('golden_')) && !plan.some(p => p.item.name.startsWith('golden_'))) {
        // swap the least useful piece for gold so piglins leave him alone
        const gold = items.find(i => i.name.startsWith('golden_') && slotFor(i.name));
        if (gold) { const w = slotFor(gold.name); const i = plan.findIndex(p => p.where === w); if (i >= 0) plan.splice(i, 1); plan.push({ where: w, item: gold }); }
    }
    const off = bot.inventory.slots[OFF_HAND];
    const shield = items.find(i => i.name === 'shield');
    if (shield && !off) plan.push({ where: 'off-hand', item: shield });
    return plan;
}

export async function wearBest(bot) {
    const nether = String(bot.game?.dimension || '').includes('nether');
    const done = [];
    for (const { where, item } of gearPlan(bot, { nether })) {
        try { await bot.equip(item, where); done.push(item.name); } catch { }
    }
    return done;
}

export function installGearCheck(agent, { everySeconds = DEFAULTS.gearEverySeconds, isPaused = () => false } = {}) {
    let busy = false;
    const timer = setInterval(async () => {
        const bot = agent.bot;
        if (busy || !bot?.entity || isPaused() || agent.juniperPracticing) return;
        if (typeof agent.isIdle === 'function' && !agent.isIdle()) return;
        if (bot.currentWindow || bot.usingHeldItem) return;
        if (!gearPlan(bot, { nether: String(bot.game?.dimension || '').includes('nether') }).length) return;
        busy = true;
        try { const on = await wearBest(bot); if (on.length) console.log('[juniper] put on', on.join(', ')); } catch { }
        finally { busy = false; }
    }, everySeconds * 1000);
    timer.unref?.();
    return () => clearInterval(timer);
}

// ---------------------------------------------------------------- shield
// An arrow coming at him, or a creeper about to blow, close by.
export function threat(bot) {
    const me = bot.entity?.position;
    if (!me) return null;
    let best = null;
    for (const e of Object.values(bot.entities || {})) {
        if (!e?.position || e === bot.entity) continue;
        const d = e.position.distanceTo(me);
        if ((e.name === 'arrow' || e.name === 'spectral_arrow' || e.name === 'trident' || e.name === 'small_fireball' || e.name === 'fireball') && d < 12) {
            const v = e.velocity;
            if (!v || (Math.abs(v.x) + Math.abs(v.y) + Math.abs(v.z)) < 0.05) continue; // stuck in the ground
            const to = me.offset(0, 1, 0).minus(e.position);
            const len = Math.hypot(to.x, to.y, to.z) || 1, vl = Math.hypot(v.x, v.y, v.z) || 1;
            const cos = (to.x * v.x + to.y * v.y + to.z * v.z) / (len * vl);
            if (cos > 0.85 && (!best || d < best.d)) best = { e, d, kind: 'arrow' };
        } else if (e.name === 'creeper' && d < 4) {
            const keys = bot.registry?.entitiesByName?.creeper?.metadataKeys || [];
            const swell = e.metadata?.[keys.indexOf('swell_dir')];
            const lit = e.metadata?.[keys.indexOf('is_ignited')];
            if ((swell === 1 || lit === true) && (!best || d < best.d)) best = { e, d, kind: 'creeper' };
        }
    }
    return best;
}

export function installShieldGuard(agent, { everyMs = 150, holdMs = 900 } = {}) {
    let raised = false, until = 0;
    const timer = setInterval(() => {
        const bot = agent.bot;
        if (!bot?.entity) return;
        const hasShield = bot.inventory?.slots?.[OFF_HAND]?.name === 'shield';
        const t = hasShield ? threat(bot) : null;
        const now = Date.now();
        if (t) {
            until = now + holdMs;
            try { bot.lookAt(t.kind === 'arrow' ? t.e.position : t.e.position.offset(0, 1, 0), true); } catch { }
            if (!raised && !bot.usingHeldItem) {
                try { bot.activateItem(true); raised = true; agent.juniperShieldUp = true; } catch { }
            }
        } else if (raised && now > until) {
            try { bot.deactivateItem(); } catch { }
            raised = false; agent.juniperShieldUp = false;
        }
    }, everyMs);
    timer.unref?.();
    return () => clearInterval(timer);
}

// ---------------------------------------------------------------- water landing
// Height of the drop under him: blocks of air until something solid (or water).
export function dropBelow(bot, max = 30) {
    const p = bot.entity.position.floored();
    for (let i = 1; i <= max; i++) {
        const b = bot.blockAt(p.offset(0, -i, 0));
        if (!b) return null;
        if (b.name === 'water' || b.name.includes('slime') || b.name === 'hay_block' || b.name.includes('_bed') || b.name === 'cobweb' || b.name === 'powder_snow') return { soft: true, i, block: b };
        if (b.boundingBox === 'block' || b.name.includes('lava')) return { soft: false, i, block: b };
    }
    return null;
}

export function installWaterLanding(agent) {
    const bot0 = agent.bot;
    let busy = false, falling = false, fallStartY = 0;
    const onTick = async () => {
        const bot = agent.bot;
        if (busy || !bot?.entity) return;
        const vy = bot.entity.velocity?.y ?? 0;
        if (bot.entity.onGround || bot.entity.isInWater) { falling = false; return; }
        if (vy > -0.3) return;
        if (!falling) { falling = true; fallStartY = bot.entity.position.y; }
        if (String(bot.game?.dimension || '').includes('nether')) return; // water boils away there
        if (!count(bot, 'water_bucket')) return;
        const drop = dropBelow(bot, 24);
        if (!drop || drop.soft || drop.block.name.includes('lava')) return;
        const total = fallStartY - (bot.entity.position.y - drop.i) ;
        if (total < 6) return; // a short drop only stings
        if (drop.i > 3) return; // wait until the ground is close
        busy = true;
        try {
            const bucket = bot.inventory.items().find(i => i.name === 'water_bucket');
            await bot.equip(bucket, 'hand');
            await bot.lookAt(drop.block.position.offset(0.5, 1, 0.5), true);
            bot.activateItem();
            for (let i = 0; i < 40 && !bot.entity.onGround && !bot.entity.isInWater; i++) await wait(25);
            await wait(250);
            // take the water back
            const empty = bot.inventory.items().find(i => i.name === 'bucket');
            const water = bot.findBlock?.({ matching: b => b.name === 'water', maxDistance: 3 });
            if (empty && water) {
                await bot.equip(empty, 'hand');
                await bot.lookAt(water.position.offset(0.5, 0.5, 0.5), true);
                bot.activateItem();
            }
            console.log('[juniper] landed in his own water');
        } catch { }
        finally { busy = false; falling = false; }
    };
    bot0.on('physicsTick', onTick);
    return () => bot0.removeListener('physicsTick', onTick);
}

// ---------------------------------------------------------------- bow and crossbow
// Arrow flight: speed v blocks a tick, gravity 0.05, drag 0.99 a tick.
export function arrowLands(pitch, dist, { v = 3.0, g = 0.05, drag = 0.99 } = {}) {
    let x = 0, y = 0, vx = v * Math.cos(pitch), vy = v * Math.sin(pitch);
    for (let t = 0; t < 200; t++) {
        x += vx; y += vy; vx *= drag; vy = vy * drag - g;
        if (x >= dist) return y;
        if (vx < 1e-3) break;
    }
    return -Infinity;
}

// The pitch (radians, up is positive) that drops an arrow dy blocks above or below after dist blocks.
export function aimPitch(dist, dy, opts) {
    let lo = -Math.PI / 4, hi = Math.PI / 4;
    if (arrowLands(hi, dist, opts) < dy) return null; // out of reach
    for (let i = 0; i < 40; i++) {
        const mid = (lo + hi) / 2;
        if (arrowLands(mid, dist, opts) < dy) lo = mid; else hi = mid;
    }
    return (lo + hi) / 2;
}

export function pickTarget(bot, name, range = 32) {
    const want = String(name || '').toLowerCase().trim().replace(/\s+/g, '_');
    const me = bot.entity.position;
    return Object.values(bot.entities || {}).filter(e => e && e !== bot.entity && e.position && e.type !== 'player' && e.type !== 'object' && e.name !== 'item'
        && (!want || e.name === want) && e.position.distanceTo(me) <= range)
        .sort((a, b) => a.position.distanceTo(me) - b.position.distanceTo(me))[0] || null;
}

const FRIENDS = new Set(['wolf', 'cat', 'horse', 'donkey', 'mule', 'parrot', 'villager', 'iron_golem', 'snow_golem', 'fox', 'allay', 'axolotl', 'llama', 'camel', 'happy_ghast']);

export async function shootAt(agent, name, shots = 3, { interrupted = () => false, maxShots = DEFAULTS.maxShots } = {}) {
    const bot = agent.bot;
    const weapon = ['crossbow', 'bow'].find(w => count(bot, w) > 0);
    if (!weapon) return 'You have no bow or crossbow. A bow is 3 sticks and 3 string.';
    const arrows = ['arrow', 'spectral_arrow', 'tipped_arrow'].reduce((a, n) => a + count(bot, n), 0);
    if (!arrows) return 'You have no arrows. Craft them from flint, sticks and feathers.';
    const target = pickTarget(bot, name);
    if (!target) return `There is no ${name || 'mob'} in range to shoot.`;
    return shootEntity(agent, target, shots, { interrupted, maxShots });
}

// The same, at one entity he already picked (an end crystal, the dragon).
export async function shootEntity(agent, target, shots = 3, { interrupted = () => false, maxShots = DEFAULTS.maxShots, height = null } = {}) {
    const bot = agent.bot;
    const weapon = ['crossbow', 'bow'].find(w => count(bot, w) > 0);
    if (!weapon) return 'You have no bow or crossbow. A bow is 3 sticks and 3 string.';
    const arrows = ['arrow', 'spectral_arrow', 'tipped_arrow'].reduce((a, n) => a + count(bot, n), 0);
    if (!arrows) return 'You have no arrows. Craft them from flint, sticks and feathers.';
    if (FRIENDS.has(target.name) || target.type === 'player') return `You don't shoot ${target.name.replace(/_/g, ' ')}s. They are friends.`;
    const item = bot.inventory.items().find(i => i.name === weapon);
    await bot.equip(item, 'hand');
    const n = Math.max(1, Math.min(maxShots, Number(shots) || 1, arrows));
    let fired = 0;
    for (; fired < n && !interrupted(); fired++) {
        if (!bot.entities[target.id]) break;
        const aim = async () => {
            const from = bot.entity.position.offset(0, 1.62, 0);
            const to = target.position.offset(0, height ?? (target.height || 1.6) * 0.6, 0);
            const flat = Math.hypot(to.x - from.x, to.z - from.z);
            const pitch = aimPitch(flat, to.y - from.y, weapon === 'crossbow' ? { v: 3.15 } : undefined);
            if (pitch == null) return false;
            const yaw = Math.atan2(-(to.x - from.x), -(to.z - from.z));
            await bot.look(yaw, pitch, true);
            return true;
        };
        if (!(await aim())) return fired ? `You shot ${fired} time${fired === 1 ? '' : 's'}, then it moved out of reach.` : 'It is too far away to hit.';
        if (weapon === 'bow') {
            bot.activateItem();
            for (let t = 0; t < 4; t++) { await wait(275); await aim(); } // a full draw takes a second
            bot.deactivateItem();
        } else {
            bot.activateItem(); await wait(1350); bot.deactivateItem(); // load
            await aim();
            bot.activateItem(); await wait(100); bot.deactivateItem(); // fire
        }
        await wait(400);
    }
    const gone = !bot.entities[target.id];
    return `You shot ${fired} arrow${fired === 1 ? '' : 's'} at the ${target.name.replace(/_/g, ' ')}${gone ? ' and it is gone.' : '.'}`;
}

export const COMBAT_HINT = 'Fighting: you put on your best armor and keep a shield in your off hand by yourself, and raise it at arrows and hissing creepers. !shootAt("skeleton", 3) shoots a bow or crossbow from a safe distance, better than walking up to skeletons or creepers. Carry a water bucket: you pour it under you if you fall from high up.';

export function combatCommands({ cfg = DEFAULTS }) {
    const c = { ...DEFAULTS, ...cfg };
    return [{
        name: '!shootAt',
        description: 'Shoot a mob with your bow or crossbow from where you are. Good for skeletons, creepers and anything you don\'t want to walk up to.',
        params: { 'mob': { type: 'string', description: 'What to shoot, like "skeleton" or "creeper".' }, 'shots': { type: 'int', description: 'How many arrows, 1 to 8.', domain: [1, 9] } },
        perform: async (agent, mob, shots) => {
            let out = null;
            const r = await agent.actions.runAction('action:shootAt', async () => { out = await shootAt(agent, mob, shots, { interrupted: () => !!agent.bot.interrupt_code, maxShots: c.maxShots }); }, { timeout: 2 });
            if (r?.interrupted && !r?.timedout) return;
            return out ?? r?.message;
        }
    }, {
        name: '!wearBestArmor',
        description: 'Put on the best armor you have and a shield in your off hand.',
        perform: async agent => {
            const on = await wearBest(agent.bot);
            return on.length ? `You put on ${on.join(', ').replace(/_/g, ' ')}.` : 'You are already wearing the best you have.';
        }
    }];
}
