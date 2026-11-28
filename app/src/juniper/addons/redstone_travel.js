// Redstone and getting around, the simple things a player builds: a lamp
// with a lever, a pressure plate inside the front door, a sugar cane patch
// by water, a rail line he can ride, the Nether as a shortcut (one block
// there is eight here), and gathering XP from ores.
import { wait, normDim, nice, count, has, item, blockNamed, blocksNamed, entityNamed, prop, goNear, goXZ, runner, str, int, craft, freeSpotNear, bag, gained } from './play_util.js';
import { enterPortal, buildPortal } from './nether.js';
import { canHarvest } from './mining.js';

export const DEFAULTS = { enabled: true, maxMinutes: 5, travelMinutes: 20, hop: 48, minHealth: 10, maxRails: 64, poweredEvery: 30 };

const AIRY = ['air', 'cave_air', 'short_grass', 'tall_grass', 'fern'];
const airy = n => AIRY.includes(n);
const DOORS = /_door$/;
const XP_ORES = ['coal_ore', 'deepslate_coal_ore', 'redstone_ore', 'deepslate_redstone_ore', 'lapis_ore', 'deepslate_lapis_ore',
    'emerald_ore', 'deepslate_emerald_ore', 'diamond_ore', 'deepslate_diamond_ore', 'nether_quartz_ore', 'nether_gold_ore'];

// ---------------------------------------------------------------- lamps and doors
export async function buildLamp(agent, skills, { isProtected = () => false } = {}) {
    const bot = agent.bot;
    if (!has(bot, 'redstone_lamp') && !(await craft(bot, skills, 'redstone_lamp'))) return 'A redstone lamp takes 4 redstone around a glowstone block.';
    if (!has(bot, 'lever') && !(await craft(bot, skills, 'lever'))) return 'You need a lever (a stick on cobblestone).';
    const p = freeSpotNear(bot, { isProtected, radius: 3 });
    if (!p) return 'There is no free spot next to you for a lamp.';
    if (!(await skills.placeBlock(bot, 'redstone_lamp', p.x, p.y, p.z))) return 'You couldn\'t put the lamp down.';
    let lever = null;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const q = p.offset(dx, 0, dz);
        if (!airy(bot.blockAt(q)?.name || 'unknown') || isProtected(q) || airy(bot.blockAt(q.offset(0, -1, 0))?.name || 'air')) continue;
        if (await skills.placeBlock(bot, 'lever', q.x, q.y, q.z)) { lever = q; break; }
    }
    if (!lever) return `You put a redstone lamp at ${p.x}, ${p.y}, ${p.z}, but there was no spot beside it for the lever.`;
    await bot.activateBlock(bot.blockAt(lever));
    return `You built a redstone lamp with a lever at ${p.x}, ${p.y}, ${p.z} and switched it on. Flip the lever to turn it off.`;
}

// A pressure plate on the inside of a door, so it opens by itself on the way out.
export async function addDoorPlate(agent, skills, { home = null, isProtected = () => false } = {}) {
    const bot = agent.bot;
    const door = blocksNamed(bot, [...Object.keys(bot.registry?.blocksByName || {})].filter(n => DOORS.test(n) && n !== 'iron_door'), 12, 8)
        .find(d => String(prop(d, 'half')) !== 'upper');
    if (!door) return 'There is no wooden door near you.';
    if (!home) return 'You need a home first, so you know which side of the door is inside.';
    const plates = ['stone_pressure_plate', 'polished_blackstone_pressure_plate', ...Object.keys(bot.registry?.itemsByName || {}).filter(n => n.endsWith('_pressure_plate') && !/weighted/.test(n))];
    let plate = plates.find(n => has(bot, n));
    if (!plate && await craft(bot, skills, 'stone_pressure_plate')) plate = 'stone_pressure_plate';
    if (!plate) return 'You need a pressure plate (2 stone side by side).';
    const sides = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dz]) => door.position.offset(dx, 0, dz))
        .filter(q => airy(bot.blockAt(q)?.name || 'unknown') && !airy(bot.blockAt(q.offset(0, -1, 0))?.name || 'air'))
        .sort((a, b) => Math.hypot(a.x - home.x, a.z - home.z) - Math.hypot(b.x - home.x, b.z - home.z));
    const inside = sides[0];
    if (!inside || isProtected(inside)) return 'There is no floor right inside the door for a plate.';
    await goNear(bot, skills, inside, 3);
    if (!(await skills.placeBlock(bot, plate, inside.x, inside.y, inside.z))) return 'You couldn\'t put the plate down.';
    return `You put a ${nice(plate)} inside your door, so it opens by itself when you walk out. Mobs outside can't use it.`;
}

// ---------------------------------------------------------------- sugar cane
export async function plantSugarCane(agent, skills, { isProtected = () => false, max = 16 } = {}) {
    const bot = agent.bot;
    if (!has(bot, 'sugar_cane')) return 'You have no sugar cane to plant. It grows by water, often near rivers.';
    const water = blocksNamed(bot, 'water', 16, 64).filter(w => String(prop(w, 'level') ?? '0') === '0');
    if (!water.length) return 'There is no water near you. Sugar cane only grows right next to water.';
    const ok = ['sand', 'red_sand', 'dirt', 'grass_block', 'coarse_dirt', 'podzol', 'mud', 'moss_block', 'rooted_dirt'];
    const spots = [];
    const seen = new Set();
    for (const w of water) for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const g = w.position.offset(dx, 0, dz), above = g.offset(0, 1, 0), k = `${g.x},${g.z}`;
        if (seen.has(k)) continue;
        seen.add(k);
        if (ok.includes(bot.blockAt(g)?.name) && airy(bot.blockAt(above)?.name || 'unknown') && !isProtected(above)) spots.push(above);
    }
    if (!spots.length) return 'There is no sand or dirt right next to the water here to plant on.';
    let n = 0;
    for (const p of spots.slice(0, max)) {
        if (!has(bot, 'sugar_cane')) break;
        await goNear(bot, skills, p, 4);
        if (await skills.placeBlock(bot, 'sugar_cane', p.x, p.y, p.z)) n++;
    }
    return n ? `You planted ${n} sugar cane by the water. It grows up to 3 tall; cut it above the bottom piece and it grows back (!harvestSugarCane).` : 'You couldn\'t plant the sugar cane.';
}

export async function harvestSugarCane(agent, skills, { interrupted = () => false } = {}) {
    const bot = agent.bot;
    const canes = blocksNamed(bot, 'sugar_cane', 24, 64).filter(b => bot.blockAt(b.position.offset(0, -1, 0))?.name === 'sugar_cane'
        && bot.blockAt(b.position.offset(0, -2, 0))?.name !== 'sugar_cane');
    if (!canes.length) return 'No sugar cane near you is taller than one block yet.';
    const before = count(bot, 'sugar_cane');
    for (const c of canes) {
        if (interrupted()) break;
        await goNear(bot, skills, c.position, 4);
        await skills.breakBlockAt(bot, c.position.x, c.position.y, c.position.z); // the bottom piece stays and grows again
    }
    await wait(500);
    try { await skills.pickupNearbyItems(bot); } catch { }
    return `You cut ${canes.length} sugar cane stalks above the bottom and have ${count(bot, 'sugar_cane') - before} more sugar cane. Paper is 3 sugar cane.`;
}

// ---------------------------------------------------------------- rails
const YAWS = { north: [0, -1], south: [0, 1], east: [1, 0], west: [-1, 0] };
export function facing(bot) {
    const yaw = bot.entity.yaw ?? 0; // 0 faces north (-z) in mineflayer
    const x = -Math.sin(yaw), z = -Math.cos(yaw);
    return Math.abs(x) > Math.abs(z) ? (x > 0 ? 'east' : 'west') : (z > 0 ? 'south' : 'north');
}

export async function layRails(agent, skills, length = 16, way = '', { isProtected = () => false, cfg = DEFAULTS, interrupted = () => false } = {}) {
    const bot = agent.bot;
    const c = { ...DEFAULTS, ...cfg };
    const n = Math.max(1, Math.min(c.maxRails, Number(length) || 16));
    const dir = YAWS[String(way || '').toLowerCase()] ? String(way).toLowerCase() : facing(bot);
    const [dx, dz] = YAWS[dir];
    if (count(bot, 'rail') + count(bot, 'powered_rail') < 1) return 'You have no rails. 6 iron ingots and a stick make 16 rails.';
    const start = bot.entity.position.floored();
    let laid = 0, powered = 0, why = '';
    for (let i = 1; i <= n; i++) {
        if (interrupted()) return;
        const p = start.offset(dx * i, 0, dz * i);
        if (!airy(bot.blockAt(p)?.name || 'unknown') || airy(bot.blockAt(p.offset(0, -1, 0))?.name || 'air')) { why = ' The ground changed height there, so you stopped.'; break; }
        if (isProtected(p)) { why = ' Your base is in the way, so you stopped.'; break; }
        const wantPowered = i % c.poweredEvery === 0 && has(bot, 'powered_rail') && has(bot, 'redstone_torch');
        const kind = wantPowered ? 'powered_rail' : has(bot, 'rail') ? 'rail' : has(bot, 'powered_rail') ? 'powered_rail' : null;
        if (!kind) { why = ' You ran out of rails.'; break; }
        await goNear(bot, skills, p, 3);
        if (!(await skills.placeBlock(bot, kind, p.x, p.y, p.z))) { why = ' A rail wouldn\'t go down there.'; break; }
        laid++;
        if (kind === 'powered_rail') {
            const side = p.offset(dz, 0, dx); // beside the rail, out of the way
            if (has(bot, 'redstone_torch') && airy(bot.blockAt(side)?.name || 'unknown') && await skills.placeBlock(bot, 'redstone_torch', side.x, side.y, side.z)) powered++;
        }
    }
    return `You laid ${laid} rails going ${dir}${powered ? `, with ${powered} powered rail${powered === 1 ? '' : 's'} lit by redstone torches` : ''}.${why}`;
}

export async function rideMinecart(agent, skills, { maxMs = 180_000 } = {}) {
    const bot = agent.bot;
    let cart = entityNamed(bot, 'minecart', 8);
    if (!cart && has(bot, 'minecart')) {
        const rail = blockNamed(bot, ['rail', 'powered_rail', 'detector_rail', 'activator_rail'], 6);
        if (!rail) return 'There are no rails next to you to put the minecart on.';
        await bot.equip(item(bot, 'minecart'), 'hand');
        await bot.activateBlock(bot.blockAt(rail.position));
        await wait(600);
        cart = entityNamed(bot, 'minecart', 8);
    }
    if (!cart) return 'There is no minecart near you (and you have none to put down).';
    const from = bot.entity.position.clone();
    try { await bot.mount(bot.entities[cart.id] || cart); } catch { return 'You couldn\'t get into the minecart.'; }
    // powered rails push the cart; he rides until it stops
    let still = 0, last = bot.entity.position.clone();
    const until = Date.now() + maxMs;
    await wait(1000);
    while (Date.now() < until && still < 6) {
        await wait(500);
        const now = bot.entity.position;
        still = now.distanceTo(last) < 0.1 ? still + 1 : 0;
        last = now.clone();
    }
    try { bot.dismount(); } catch { }
    const d = Math.round(from.distanceTo(bot.entity.position));
    return d > 3 ? `You rode the minecart ${d} blocks and hopped out at ${Math.round(bot.entity.position.x)}, ${Math.round(bot.entity.position.z)}.` : 'You sat in the minecart but it didn\'t move. It needs powered rails, or a slope, to roll.';
}

// ---------------------------------------------------------------- the Nether shortcut
export const toNether = (x, z) => ({ x: Math.floor(x / 8), z: Math.floor(z / 8) });

export async function travelByNether(agent, skills, log, x, z, { isProtected = () => false, map = null, interrupted = () => false, cfg = DEFAULTS } = {}) {
    const bot = agent.bot;
    const c = { ...DEFAULTS, ...cfg };
    if (!Number.isFinite(Number(x)) || !Number.isFinite(Number(z))) return 'Where to? Give the overworld x and z.';
    const goal = { x: Number(x), z: Number(z) }, ng = toNether(goal.x, goal.z);
    const here = bot.entity.position;
    if (normDim(bot.game?.dimension) === 'overworld') {
        const far = Math.hypot(goal.x - here.x, goal.z - here.z);
        if (far < 400) return `That is only ${Math.round(far)} blocks away; just walk. The Nether is worth it for long trips.`;
        const door = log?.wayHome?.(here, 'overworld');
        const r = await enterPortal(agent, skills, log, { target: door });
        if (normDim(bot.game?.dimension) !== 'the_nether') return `You couldn't get into the Nether: ${r}`;
    }
    if (normDim(bot.game?.dimension) !== 'the_nether') return 'You can only take the Nether shortcut from the overworld.';
    // a portal he already has whose other end is near the goal
    const known = (log?.data?.links || []).find(l => Math.hypot(l.overworld.x - goal.x, l.overworld.z - goal.z) < 64);
    const target = known ? known.nether : ng;
    const start = bot.entity.position.clone();
    for (let hop = 0; hop < 40; hop++) {
        if (interrupted()) return;
        if ((bot.health ?? 20) < c.minHealth) return `You got hurt in the Nether and stopped at ${Math.round(bot.entity.position.x)}, ${Math.round(bot.entity.position.z)}, ${Math.round(Math.hypot(target.x - bot.entity.position.x, target.z - bot.entity.position.z))} blocks from the spot. Your portal home is behind you.`;
        const p = bot.entity.position, d = Math.hypot(target.x - p.x, target.z - p.z);
        if (d < 6) break;
        const step = Math.min(c.hop, d);
        const ok = await goXZ(bot, p.x + (target.x - p.x) / d * step, p.z + (target.z - p.z) / d * step, 4, 60_000);
        if (!ok && bot.entity.position.distanceTo(p) < 2) return `The way is blocked in the Nether at ${Math.round(p.x)}, ${Math.round(p.z)} (lava or cliffs). You are ${Math.round(d)} blocks from the spot.`;
    }
    const walked = Math.round(start.distanceTo(bot.entity.position));
    if (known) {
        const r = await enterPortal(agent, skills, log, { target: known.nether });
        return normDim(bot.game?.dimension) === 'overworld' ? `You walked ${walked} blocks through the Nether (${walked * 8} up here) and came out near ${goal.x}, ${goal.z}!` : r;
    }
    if (count(bot, 'obsidian') < 10 || !has(bot, 'flint_and_steel')) return `You walked ${walked} blocks through the Nether to ${ng.x}, ${ng.z}, right under ${goal.x}, ${goal.z} up top. You need 10 obsidian and a flint and steel to make a portal out here.`;
    const built = await buildPortal(agent, skills, { isProtected, map, interrupted });
    if (!nearestPortalLit(bot)) return `You walked ${walked} blocks through the Nether, but the portal didn't work: ${built}`;
    const r = await enterPortal(agent, skills, log, {});
    return normDim(bot.game?.dimension) === 'overworld' ? `You walked ${walked} blocks through the Nether (${walked * 8} up here), built a portal, and came out near ${goal.x}, ${goal.z}!` : r;
}
const nearestPortalLit = bot => !!blockNamed(bot, 'nether_portal', 12);

// ---------------------------------------------------------------- XP
export async function gatherXP(agent, skills, { interrupted = () => false, levels = 5 } = {}) {
    const bot = agent.bot;
    const start = bot.experience?.level ?? 0;
    const ores = blocksNamed(bot, XP_ORES, 16, 32).filter(b => canHarvest(bot, b.name));
    if (!ores.length) return 'There are no ores that give XP near you that your pickaxe can mine (coal, redstone, lapis, quartz, emerald, diamond). Smelting at a furnace, fishing, breeding animals and fighting mobs give XP too.';
    const before = bag(bot);
    let mined = 0;
    for (const o of ores) {
        if (interrupted() || (bot.experience?.level ?? 0) >= start + levels) break;
        await goNear(bot, skills, o.position, 3);
        if (await skills.breakBlockAt(bot, o.position.x, o.position.y, o.position.z)) mined++;
        await wait(300);
    }
    await wait(800);
    try { await skills.pickupNearbyItems(bot); } catch { }
    const got = gained(before, bag(bot));
    const lv = (bot.experience?.level ?? 0) - start;
    return `You mined ${mined} ores${got.length ? ` (got ${got.join(', ')})` : ''} and went up ${lv} level${lv === 1 ? '' : 's'}, to level ${bot.experience?.level ?? 0}.`;
}

export const REDSTONE_HINT = 'Redstone and travel: !buildLamp (a redstone lamp with a lever), !addDoorPlate puts a pressure plate inside your door, !plantSugarCane by water and !harvestSugarCane, !layRails(16, "north") with powered rails and torches, !rideMinecart, !travelByNether(x, z) walks the Nether as a shortcut (1 block there is 8 here) and comes out at x, z, and !gatherXP mines XP ores. Hoppers, pistons and observers are !craftRecipe and !placeHere.';

export function redstoneCommands({ getSkills, getNetherLog = () => null, getMap = () => null, getHome = () => null, isProtectedPos = () => false, cfg = DEFAULTS }) {
    const c = { ...DEFAULTS, ...cfg };
    const run = runner(c.maxMinutes);
    return [{
        name: '!buildLamp',
        description: 'Put a redstone lamp next to you with a lever and switch it on.',
        perform: agent => run(agent, 'action:buildLamp', () => buildLamp(agent, getSkills(), { isProtected: isProtectedPos }), 2)
    }, {
        name: '!addDoorPlate',
        description: 'Put a pressure plate on the inside of your door, so it opens by itself when you walk out.',
        perform: agent => run(agent, 'action:addDoorPlate', () => addDoorPlate(agent, getSkills(), { home: getHome(agent), isProtected: isProtectedPos }), 2)
    }, {
        name: '!plantSugarCane',
        description: 'Plant sugar cane on sand or dirt right next to water.',
        perform: agent => run(agent, 'action:plantSugarCane', () => plantSugarCane(agent, getSkills(), { isProtected: isProtectedPos }), 3)
    }, {
        name: '!harvestSugarCane',
        description: 'Cut the sugar cane near you above its bottom piece, so it grows back.',
        perform: agent => run(agent, 'action:harvestSugarCane', i => harvestSugarCane(agent, getSkills(), { interrupted: i }), 3)
    }, {
        name: '!layRails',
        description: 'Lay a straight rail line, with a powered rail and a redstone torch now and then.',
        params: { 'length': int('How many rails.', 1, 64), 'direction': str('"north", "south", "east", "west", or "" for the way you face.') },
        perform: (agent, length, dir) => run(agent, 'action:layRails', i => layRails(agent, getSkills(), length, dir, { isProtected: isProtectedPos, cfg: c, interrupted: i }))
    }, {
        name: '!rideMinecart',
        description: 'Get in a minecart on rails (putting yours down if needed) and ride until it stops.',
        perform: agent => run(agent, 'action:rideMinecart', () => rideMinecart(agent, getSkills()), 4)
    }, {
        name: '!travelByNether',
        description: 'Go somewhere far through the Nether: in at your portal, walk to x/8, z/8 there, and out again (building a portal if needed).',
        params: { 'x': int('Overworld x to go to.', -30000000, 30000000), 'z': int('Overworld z to go to.', -30000000, 30000000) },
        perform: (agent, x, z) => run(agent, 'action:travelByNether', i => travelByNether(agent, getSkills(), getNetherLog(), x, z, { isProtected: isProtectedPos, map: getMap(), interrupted: i, cfg: c }), c.travelMinutes)
    }, {
        name: '!gatherXP',
        description: 'Mine the ores near you that give XP (coal, redstone, lapis, quartz...) to level up for enchanting.',
        params: { 'levels': int('How many levels to gain.', 1, 30) },
        perform: (agent, levels) => run(agent, 'action:gatherXP', i => gatherXP(agent, getSkills(), { interrupted: i, levels }))
    }];
}
