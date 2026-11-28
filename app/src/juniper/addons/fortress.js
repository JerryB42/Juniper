// Deeper Nether, the way a player does it: find a fortress, take blaze rods
// from the blazes by their spawner, nether wart from its stairs and skulls
// from wither skeletons, then turn ancient debris into netherite at a
// furnace, a crafting table and a smithing table.
// Every fight stops when he is hurt, and nothing here touches a player,
// a pet or a villager.
import Vec3 from 'vec3';
import pf from 'mineflayer-pathfinder';

export const DEFAULTS = { enabled: true, maxMinutes: 8, minHealth: 9, hops: 8, hop: 48, fightSeconds: 30 };

const wait = ms => new Promise(r => setTimeout(r, ms));
const normDim = d => String(d || 'overworld').replace(/^minecraft:/, '');
const count = (bot, name) => bot.inventory.items().filter(i => i.name === name).reduce((a, i) => a + i.count, 0);
const nice = s => String(s).replace(/_/g, ' ');
const P = (x, y, z) => new Vec3(x, y, z);
const DIRS = [[0, -1, 'north'], [0, 1, 'south'], [1, 0, 'east'], [-1, 0, 'west']];

export const SWORDS = ['netherite_sword', 'diamond_sword', 'iron_sword', 'stone_sword', 'golden_sword', 'wooden_sword',
    'netherite_axe', 'diamond_axe', 'iron_axe', 'stone_axe'];
export const bestWeapon = bot => SWORDS.map(n => bot.inventory.items().find(i => i.name === n)).find(Boolean) || null;

function findBlockNamed(bot, names, maxDistance = 64) {
    try { return bot.findBlock({ matching: b => !!b && names.includes(b.name), maxDistance }) || null; } catch { return null; }
}
const near = (bot, names, r = 6) => findBlockNamed(bot, names, r);

async function goXZ(bot, x, z, range = 3, ms = 30_000) {
    try {
        await Promise.race([
            bot.pathfinder.goto(new pf.goals.GoalNearXZ(Math.round(x), Math.round(z), range)),
            wait(ms).then(() => { throw new Error('slow'); }),
        ]);
        return true;
    } catch { try { bot.pathfinder.stop(); } catch { } return false; }
}

// ---------------------------------------------------------------- finding a fortress
// The way with the least lava and open air ahead, for walking.
export function walkDirection(bot, depth = 12) {
    const at = bot.entity.position.floored();
    let best = null;
    for (const [dx, dz, name] of DIRS) {
        let score = 0;
        for (let i = 2; i <= depth; i += 2) for (const dy of [-2, -1, 0, 1]) {
            const n = bot.blockAt(at.offset(dx * i, dy, dz * i))?.name || 'unknown';
            if (n.includes('lava')) score -= dy < 0 ? 12 : 4;
            else if (n === 'nether_bricks' || n === 'nether_brick_fence') score += 40;
            else if (dy < 0 && n !== 'air' && n !== 'unknown') score += 1; // ground to walk on
        }
        if (!best || score > best.score) best = { dx, dz, name, score };
    }
    return best;
}

export async function findFortress(agent, skills, map, { interrupted = () => false, cfg = DEFAULTS } = {}) {
    const bot = agent.bot;
    const c = { ...DEFAULTS, ...cfg };
    if (normDim(bot.game?.dimension) !== 'the_nether') return 'Fortresses are only in the Nether. Go through a portal first.';
    const pos = () => bot.entity.position;
    const known = map?.nearest?.(pos(), 'the_nether', 1, q => q.kind === 'nether fortress')?.[0];
    const goTo = async (p, how) => {
        const ok = await goXZ(bot, p.x, p.z, 4, 60_000);
        const d = Math.round(Math.hypot(pos().x - p.x, pos().z - p.z));
        return ok || d < 12 ? `${how} You are at the fortress at ${Math.round(p.x)}, ${Math.round(p.y)}, ${Math.round(p.z)}. Blazes are near their spawner, nether wart grows by the stairs, and wither skeletons walk the halls.`
            : `${how} You could not walk all the way there; it is still ${d} blocks away at ${Math.round(p.x)}, ${Math.round(p.z)}.`;
    };
    if (known) return goTo(known, 'You went back to the fortress you remember.');
    const start = pos().clone();
    for (let hop = 0; hop <= c.hops; hop++) {
        if (interrupted()) return;
        const bricks = findBlockNamed(bot, ['nether_bricks', 'nether_brick_fence', 'nether_brick_stairs'], 64);
        if (bricks) {
            try { map?.note?.('nether fortress', bricks.position, 'the_nether', { merge: 64 }); map?.save?.(); } catch { }
            return goTo(bricks.position, hop ? `You found a nether fortress after walking ${Math.round(start.distanceTo(pos()))} blocks!` : 'You can see a nether fortress from here.');
        }
        if (hop === c.hops) break;
        if ((bot.health ?? 20) < c.minHealth) return `You got hurt looking for a fortress, so you stopped ${Math.round(start.distanceTo(pos()))} blocks from where you started.`;
        const way = walkDirection(bot);
        const t = pos().offset(way.dx * c.hop, 0, way.dz * c.hop);
        if (!(await goXZ(bot, t.x, t.z, 4))) {
            // try a side way once before giving up on this hop
            const side = walkDirection(bot, 6);
            if (!(await goXZ(bot, pos().x + side.dx * 24, pos().z + side.dz * 24, 4))) continue;
        }
    }
    return `You walked ${Math.round(start.distanceTo(pos()))} blocks and saw no fortress yet. Fortresses are big dark brick buildings; try another direction, or follow a long lava lake's shore.`;
}

// ---------------------------------------------------------------- fighting
const alive = (bot, e) => !!e && !!bot.entities[e.id] && e.isValid !== false && (e.health === undefined || e.health > 0);

export function nearestMob(bot, kinds, range = 24) {
    const me = bot.entity.position;
    return Object.values(bot.entities)
        .filter(e => e && e !== bot.entity && kinds.includes(e.name) && e.position && e.position.distanceTo(me) <= range)
        .sort((a, b) => a.position.distanceTo(me) - b.position.distanceTo(me))[0] || null;
}

// Fight up to `want` of these mobs. With a bow, blazes are shot from a distance.
// Returns { kills, why }.
export async function fightMobs(agent, skills, kinds, want, { interrupted = () => false, cfg = DEFAULTS, shoot = null, waitForSpawn = 20_000, enough = () => false } = {}) {
    const bot = agent.bot;
    const c = { ...DEFAULTS, ...cfg };
    let kills = 0, why = null, idle = 0;
    while (kills < want && !enough()) {
        if (interrupted()) { why = 'stopped'; break; }
        if ((bot.health ?? 20) < c.minHealth) { why = 'hurt'; break; }
        const e = nearestMob(bot, kinds);
        if (!e) {
            if (idle >= waitForSpawn) { why = kills ? null : 'none'; break; }
            await wait(1000); idle += 1000; continue;
        }
        idle = 0;
        const far = e.position.distanceTo(bot.entity.position) > 6;
        if (shoot && far && ['blaze', 'ghast'].includes(e.name) && ['bow', 'crossbow'].some(b => count(bot, b)) && count(bot, 'arrow')) {
            await shoot(e.name, 3);
            if (!alive(bot, e)) kills++;
            continue;
        }
        const w = bestWeapon(bot);
        if (w) { try { await bot.equip(w, 'hand'); } catch { } }
        try { bot.pvp.attack(e); } catch { why = 'could not attack'; break; }
        const t0 = Date.now();
        while (alive(bot, e) && Date.now() - t0 < c.fightSeconds * 1000) {
            await wait(300);
            if (interrupted() || (bot.health ?? 20) < c.minHealth) break;
        }
        try { bot.pvp.stop(); } catch { }
        if (!alive(bot, e)) kills++;
        else if ((bot.health ?? 20) < c.minHealth) { why = 'hurt'; break; }
        else if (interrupted()) { why = 'stopped'; break; }
        else { why = 'slow'; break; } // could not finish it off, leave it
    }
    try { await skills.pickupNearbyItems(bot); } catch { }
    return { kills, why };
}

const FIGHT_WHY = {
    hurt: 'you got hurt, so you backed off to stay safe',
    none: 'there were none around',
    slow: 'one kept getting away',
    stopped: 'you stopped',
    'could not attack': 'you could not attack',
};

async function fightFor(agent, skills, { kinds, drop, want, label, spawnerHint, cfg, interrupted = () => false, shoot, maxKills, waitForSpawn = 20_000 }) {
    const bot = agent.bot;
    if (normDim(bot.game?.dimension) !== 'the_nether') return `${label} live in nether fortresses. Go to the Nether first.`;
    const before = count(bot, drop);
    // stand near their spawner if one is close, since that is where they keep coming from
    const spawner = findBlockNamed(bot, ['spawner'], 32);
    if (spawner && spawnerHint && bot.entity.position.distanceTo(spawner.position) > 8) {
        await skills.goToPosition(bot, spawner.position.x, spawner.position.y, spawner.position.z, 6).catch(() => { });
    }
    want = Math.max(1, Math.round(Number(want) || 1));
    const r = await fightMobs(agent, skills, kinds, maxKills(want), { interrupted, cfg, shoot, waitForSpawn, enough: () => count(bot, drop) - before >= want });
    const got = count(bot, drop) - before;
    const why = r.why && r.why !== 'none' && FIGHT_WHY[r.why] ? ` You stopped because ${FIGHT_WHY[r.why]}.` : '';
    if (!r.kills) return `You found no ${label.toLowerCase()} to fight here.${why}`;
    return `You beat ${r.kills} ${r.kills === 1 ? label.toLowerCase().replace(/s$/, '') : label.toLowerCase()} and got ${got} ${nice(drop)}${got === 1 ? '' : 's'}.${why}`;
}

// a blaze drops a rod about half the time; a skull is rare, so a hunt is capped
export const getBlazeRods = (agent, skills, n, o = {}) => fightFor(agent, skills, { kinds: ['blaze'], drop: 'blaze_rod', want: n, label: 'Blazes', spawnerHint: true, maxKills: w => w * 3 + 2, ...o });
export const huntWitherSkeletons = (agent, skills, n, o = {}) => fightFor(agent, skills, { kinds: ['wither_skeleton'], drop: 'wither_skeleton_skull', want: n, label: 'Wither skeletons', maxKills: () => 12, ...o });

// ---------------------------------------------------------------- nether wart
const ageOf = b => { try { return Number(b.getProperties?.().age ?? b.metadata ?? 0); } catch { return Number(b.metadata ?? 0); } };

export async function harvestWart(agent, skills, { replant = true, radius = 32, interrupted = () => false } = {}) {
    const bot = agent.bot;
    let spots = [];
    try { spots = bot.findBlocks({ matching: b => !!b && b.name === 'nether_wart', maxDistance: radius, count: 64 }); } catch { }
    const ripe = spots.map(p => bot.blockAt(p)).filter(b => b && ageOf(b) >= 3);
    if (!spots.length) return 'There is no nether wart near you. It grows on soul sand by the stairs in nether fortresses.';
    if (!ripe.length) return `The ${spots.length} nether wart here is still growing. It is ready when it turns dark red.`;
    const before = count(bot, 'nether_wart');
    let picked = 0, planted = 0;
    for (const b of ripe) {
        if (interrupted()) break;
        const p = b.position;
        if (await skills.breakBlockAt(bot, p.x, p.y, p.z)) picked++;
        if (replant && count(bot, 'nether_wart') && bot.blockAt(p.offset(0, -1, 0))?.name === 'soul_sand') {
            try { if (await skills.placeBlock(bot, 'nether_wart', p.x, p.y, p.z, 'bottom', true)) planted++; } catch { }
        }
    }
    try { await skills.pickupNearbyItems(bot); } catch { }
    const got = count(bot, 'nether_wart') - before + planted;
    return `You picked ${picked} ripe nether wart and got ${got}${planted ? `, and planted ${planted} back so it grows again` : ''}.`;
}

// ---------------------------------------------------------------- netherite
const FURNACES = ['blast_furnace', 'furnace'];
const FUELS = ['coal', 'charcoal', 'blaze_rod', 'coal_block'];

// Ancient debris into netherite scrap at a furnace or blast furnace he has or can put down.
export async function smeltDebris(agent, skills, n = 4, { interrupted = () => false } = {}) {
    const bot = agent.bot;
    const have = count(bot, 'ancient_debris');
    if (!have) return { scrap: 0, why: 'You have no ancient debris to smelt.' };
    n = Math.max(1, Math.min(have, Math.round(Number(n) || have)));
    let f = findBlockNamed(bot, FURNACES, 16);
    if (!f) {
        const mine = FURNACES.find(x => count(bot, x));
        if (!mine) return { scrap: 0, why: 'There is no furnace near you. Craft one from 8 cobblestone (or cobbled blackstone in the Nether).' };
        const p = bot.entity.position.floored().offset(1, 0, 0);
        try { await skills.placeBlock(bot, mine, p.x, p.y, p.z); } catch { }
        f = findBlockNamed(bot, FURNACES, 6);
        if (!f) return { scrap: 0, why: 'You could not put your furnace down here.' };
    }
    const fuel = FUELS.find(x => count(bot, x));
    if (!fuel) return { scrap: 0, why: 'You need fuel: coal, charcoal or blaze rods.' };
    if (bot.entity.position.distanceTo(f.position) > 3.5) await skills.goToPosition(bot, f.position.x, f.position.y, f.position.z, 2);
    const before = count(bot, 'netherite_scrap');
    const fur = await bot.openFurnace(f);
    try {
        const perFuel = { coal: 8, charcoal: 8, blaze_rod: 12, coal_block: 80 }[fuel];
        const fast = f.name === 'blast_furnace';
        const need = Math.ceil(n / (fast ? perFuel * 2 : perFuel));
        await fur.putFuel(bot.registry.itemsByName[fuel].id, null, Math.min(need, count(bot, fuel)));
        await fur.putInput(bot.registry.itemsByName.ancient_debris.id, null, n);
        const each = fast ? 5_000 : 10_000;
        const until = Date.now() + n * each + 15_000;
        while (Date.now() < until && !interrupted()) {
            await wait(1000);
            const out = fur.outputItem();
            if (out && out.count >= n) break;
            if (!fur.inputItem() && !fur.outputItem()) break;
        }
        if (fur.outputItem()) await fur.takeOutput();
        if (fur.inputItem()) { try { await fur.takeInput(); } catch { } }
    } finally { try { fur.close(); } catch { } }
    return { scrap: count(bot, 'netherite_scrap') - before };
}

export async function makeNetherite(agent, skills, n = 1, { interrupted = () => false } = {}) {
    const bot = agent.bot;
    n = Math.max(1, Math.min(4, Math.round(Number(n) || 1)));
    let note = '';
    const scrapNeed = n * 4 - count(bot, 'netherite_scrap');
    if (scrapNeed > 0) {
        if (count(bot, 'ancient_debris') < scrapNeed) return `One netherite ingot takes 4 netherite scrap and 4 gold ingots. You have ${count(bot, 'netherite_scrap')} scrap and ${count(bot, 'ancient_debris')} ancient debris, so dig for more debris first (!mineAncientDebris in the Nether).`;
        const r = await smeltDebris(agent, skills, scrapNeed, { interrupted });
        if (r.why) return r.why;
        note = `You smelted ${r.scrap} ancient debris into netherite scrap. `;
    }
    if (count(bot, 'netherite_scrap') < n * 4) return note + 'You still don\'t have enough netherite scrap for that.';
    if (count(bot, 'gold_ingot') < n * 4) return note + `You need ${n * 4} gold ingots for ${n} netherite ingot${n > 1 ? 's' : ''}; you have ${count(bot, 'gold_ingot')}.`;
    const before = count(bot, 'netherite_ingot');
    await skills.craftRecipe(bot, 'netherite_ingot', n);
    const made = count(bot, 'netherite_ingot') - before;
    return note + (made ? `You made ${made} netherite ingot${made > 1 ? 's' : ''}! Use it at a smithing table with a netherite upgrade template to turn a diamond tool or armor piece into netherite.` : 'The crafting didn\'t work. You need a crafting table nearby or in your bag.');
}

// The smithing table: template in slot 0, the item in 1, the material in 2, the result in 3.
const inWin = (win, name, filter = () => true) => win.slots.slice(win.inventoryStart, win.inventoryEnd).find(i => i && i.name === name && filter(i)) || null;
async function putOne(bot, win, name, slot, filter) {
    const it = inWin(win, name, filter);
    if (!it) return false;
    await bot.transfer({ window: win, itemType: it.type, metadata: null, count: 1, sourceStart: win.inventoryStart, sourceEnd: win.inventoryEnd, destStart: slot, destEnd: slot + 1 });
    return true;
}
async function takeBack(bot, win, slots) { for (const s of slots) if (win.slots[s]) { try { await bot.putAway(s); } catch { } } }

export const UPGRADABLE = ['sword', 'pickaxe', 'axe', 'shovel', 'hoe', 'helmet', 'chestplate', 'leggings', 'boots'];
export const TRIM_MATERIALS = ['iron_ingot', 'copper_ingot', 'gold_ingot', 'lapis_lazuli', 'emerald', 'diamond', 'netherite_ingot', 'redstone', 'amethyst_shard', 'quartz', 'resin_brick'];

export async function useSmithingTable(agent, skills, { template, base, addition }) {
    const bot = agent.bot;
    const table = near(bot, ['smithing_table'], 16);
    if (!table) return 'There is no smithing table near you. Craft one from 2 iron ingots and 4 planks.';
    if (!count(bot, template)) return `You need a ${nice(template)}.`;
    if (!bot.inventory.items().some(i => i.name === base)) return `You don't have a ${nice(base)}.`;
    if (!count(bot, addition)) return `You need a ${nice(addition)}.`;
    if (bot.entity.position.distanceTo(table.position) > 3.5) await skills.goToPosition(bot, table.position.x, table.position.y, table.position.z, 2);
    const win = await bot.openBlock(table);
    let got = null;
    try {
        if (!(await putOne(bot, win, template, 0)) || !(await putOne(bot, win, base, 1)) || !(await putOne(bot, win, addition, 2))) {
            await takeBack(bot, win, [0, 1, 2]);
            return 'Something went missing from your bag at the smithing table.';
        }
        for (let t = 0; t < 12 && !win.slots[3]; t++) await wait(250);
        got = win.slots[3]?.name || null;
        if (got) { await bot.putAway(3); await wait(200); }
        await takeBack(bot, win, [0, 1, 2]);
    } finally { try { win.close(); } catch { } }
    return got ? { item: got } : 'The smithing table would not take those together.';
}

export async function upgradeToNetherite(agent, skills, what) {
    const bot = agent.bot;
    const q = String(what || '').toLowerCase().trim().replace(/^diamond[_ ]/, '').replace(/\s+/g, '_');
    const kind = UPGRADABLE.find(k => q === k || q.endsWith(k)) || null;
    if (!kind) return `Say which diamond item to upgrade: ${UPGRADABLE.join(', ')}.`;
    const base = `diamond_${kind}`;
    if (!count(bot, base)) return `You don't have a diamond ${kind} to upgrade.`;
    if (!count(bot, 'netherite_upgrade_smithing_template')) return 'You need a netherite upgrade smithing template. They are in bastion chests, and you can copy one with 7 diamonds and a netherrack.';
    if (!count(bot, 'netherite_ingot')) return 'You need a netherite ingot (4 netherite scrap and 4 gold ingots).';
    const r = await useSmithingTable(agent, skills, { template: 'netherite_upgrade_smithing_template', base, addition: 'netherite_ingot' });
    if (typeof r === 'string') return r;
    return `Your diamond ${kind} is now a netherite ${kind}! It keeps its enchantments, is stronger, and won't burn in lava.`;
}

export async function trimArmor(agent, skills, piece, pattern, material) {
    const bot = agent.bot;
    const base = bot.inventory.items().map(i => i.name).find(n => /_(helmet|chestplate|leggings|boots)$/.test(n) && n.includes(String(piece || '').toLowerCase().trim().replace(/\s+/g, '_')));
    if (!base) return `You have no ${piece} armor piece to trim.`;
    const p = String(pattern || '').toLowerCase().trim().replace(/\s+/g, '_');
    const template = bot.inventory.items().map(i => i.name).find(n => n.endsWith('_armor_trim_smithing_template') && (!p || n.startsWith(p)));
    if (!template) return p ? `You have no ${nice(p)} armor trim template.` : 'You have no armor trim templates. They are found in structures like trail ruins, bastions and trial chambers.';
    const m = String(material || '').toLowerCase().trim().replace(/\s+/g, '_');
    const addition = TRIM_MATERIALS.find(x => (x === m || x.startsWith(m)) && count(bot, x)) || (!m && TRIM_MATERIALS.find(x => count(bot, x)));
    if (!addition) return `You need a trim material: ${TRIM_MATERIALS.map(nice).join(', ')}.`;
    const r = await useSmithingTable(agent, skills, { template, base, addition });
    if (typeof r === 'string') return r;
    return `You trimmed your ${nice(base)} with the ${nice(template.replace('_armor_trim_smithing_template', ''))} pattern in ${nice(addition.replace(/_ingot$/, ''))}. It looks great!`;
}

export async function copyTemplate(agent, skills) {
    const bot = agent.bot;
    const t = bot.inventory.items().map(i => i.name).find(n => n.endsWith('_smithing_template'));
    if (!t) return 'You have no smithing template to copy.';
    const before = count(bot, t);
    await skills.craftRecipe(bot, t, 1);
    return count(bot, t) > before ? `You copied your ${nice(t)}. Now you have ${count(bot, t)}.` : `You need 7 diamonds and the block that goes with it (netherrack for the netherite upgrade) to copy your ${nice(t)}, and a crafting table.`;
}

// ---------------------------------------------------------------- what he is told
export const FORTRESS_HINT = 'Deep Nether: !findFortress walks until you see a nether fortress (or goes back to one you remember). There, !getBlazeRods fights blazes by their spawner (a bow helps), !harvestNetherWart picks ripe wart and plants it back, and !huntWitherSkeletons fights them for skulls (bring a good sword; their hits wither you). Netherite: !mineAncientDebris, then !makeNetherite (4 scrap + 4 gold per ingot), then !upgradeToNetherite at a smithing table with an upgrade template. !trimArmor decorates armor, !copyTemplate copies a smithing template.';

export function fortressCommands({ getSkills, getMap, shoot = null, cfg = DEFAULTS }) {
    const c = { ...DEFAULTS, ...cfg };
    const run = async (agent, label, fn, minutes = c.maxMinutes) => {
        let out = null;
        const r = await agent.actions.runAction(label, async () => { out = await fn(() => !!agent.bot.interrupt_code); }, { timeout: minutes });
        if (r?.interrupted && !r?.timedout) return;
        if (r?.timedout) return 'That took a long time, so you stopped.';
        return out ?? r?.message;
    };
    const str = d => ({ type: 'string', description: d });
    const num = (d, lo, hi) => ({ type: 'int', description: d, domain: [lo, hi + 1] });
    const shooter = agent => shoot ? (name, n) => shoot(agent, name, n) : null;
    return [{
        name: '!findFortress',
        description: 'In the Nether: walk until you see a nether fortress, or go back to one you remember. Wear gold first and watch for lava.',
        perform: agent => run(agent, 'action:findFortress', i => findFortress(agent, getSkills(), getMap(), { interrupted: i, cfg: c }), 12)
    }, {
        name: '!getBlazeRods',
        description: 'At a nether fortress: fight blazes near their spawner for blaze rods (for brewing stands, blaze powder and eyes of ender). Stops when you get hurt.',
        params: { 'rods': num('How many blaze rods you want, 1 to 12.', 1, 12) },
        perform: (agent, n) => run(agent, 'action:getBlazeRods', i => getBlazeRods(agent, getSkills(), n, { interrupted: i, cfg: c, shoot: shooter(agent) }))
    }, {
        name: '!huntWitherSkeletons',
        description: 'At a nether fortress: fight wither skeletons for their skulls (3 make the Wither) plus coal and bones. Needs a good sword. Stops when you get hurt.',
        params: { 'skulls': num('How many skulls you want, 1 to 3. They are rare.', 1, 3) },
        perform: (agent, n) => run(agent, 'action:huntWitherSkeletons', i => huntWitherSkeletons(agent, getSkills(), n, { interrupted: i, cfg: c }), 10)
    }, {
        name: '!harvestNetherWart',
        description: 'Pick the ripe nether wart near you and plant some back so it keeps growing. You need it for potions.',
        perform: agent => run(agent, 'action:harvestNetherWart', i => harvestWart(agent, getSkills(), { interrupted: i }), 4)
    }, {
        name: '!makeNetherite',
        description: 'Smelt ancient debris into netherite scrap at a furnace, then craft netherite ingots (4 scrap + 4 gold ingots each).',
        params: { 'ingots': num('How many netherite ingots, 1 to 4.', 1, 4) },
        perform: (agent, n) => run(agent, 'action:makeNetherite', i => makeNetherite(agent, getSkills(), n, { interrupted: i }))
    }, {
        name: '!upgradeToNetherite',
        description: 'At a smithing table: turn a diamond tool or armor piece into netherite with a netherite upgrade template and a netherite ingot. It keeps its enchantments.',
        params: { 'item': str('Which diamond item, like "pickaxe", "sword" or "chestplate".') },
        perform: (agent, item) => run(agent, 'action:upgradeToNetherite', () => upgradeToNetherite(agent, getSkills(), item), 3)
    }, {
        name: '!trimArmor',
        description: 'At a smithing table: decorate an armor piece with an armor trim template and a material (iron, gold, diamond, emerald, lapis, copper, redstone, quartz, amethyst...).',
        params: { 'piece': str('Which armor piece, like "chestplate" or "diamond boots".'), 'pattern': str('The trim pattern, like "coast", or "" for any you have.'), 'material': str('The material, like "gold", or "" for any you have.') },
        perform: (agent, piece, pattern, material) => run(agent, 'action:trimArmor', () => trimArmor(agent, getSkills(), piece, pattern, material), 3)
    }, {
        name: '!copyTemplate',
        description: 'Copy a smithing template at a crafting table with 7 diamonds and its matching block, so one template becomes two.',
        perform: agent => run(agent, 'action:copyTemplate', () => copyTemplate(agent, getSkills()), 3)
    }];
}
