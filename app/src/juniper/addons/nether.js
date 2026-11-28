// The Nether, done the way a player does it: build an obsidian frame, light
// it with flint and steel, wear some gold so piglins leave you alone, step
// through, and remember both portals so you can always get home.
//   bots/<name>/nether.json   { links: [{ overworld:{x,y,z}, nether:{x,y,z}, at }], trips }
import path from 'node:path';
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import Vec3 from 'vec3';
import { isBaby } from './animals.js';

export const DEFAULTS = { enabled: true, maxMinutes: 5, searchRadius: 10 };

const wait = ms => new Promise(r => setTimeout(r, ms));
const normDim = d => String(d || 'overworld').replace(/^minecraft:/, '');
const count = (bot, name) => bot.inventory.items().filter(i => i.name === name).reduce((a, i) => a + i.count, 0);
const rp = p => ({ x: Math.floor(p.x), y: Math.floor(p.y), z: Math.floor(p.z) });
const flat = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
// any of these can fill the four corners, which don't need to be obsidian
const CORNER_BLOCKS = ['obsidian', 'cobblestone', 'cobbled_deepslate', 'stone', 'netherrack', 'blackstone', 'dirt', 'oak_planks', 'spruce_planks', 'birch_planks'];

export class NetherLog {
    constructor(botDir) {
        this.file = path.join(botDir, 'nether.json');
        this.data = { links: [], trips: 0 };
        try { if (existsSync(this.file)) this.data = { links: [], trips: 0, ...JSON.parse(readFileSync(this.file, 'utf8')) }; } catch { }
        if (!Array.isArray(this.data.links)) this.data.links = [];
    }
    save() { try { mkdirSync(path.dirname(this.file), { recursive: true }); writeFileSync(this.file + '.tmp', JSON.stringify(this.data)); renameSync(this.file + '.tmp', this.file); } catch { } }
    // A trip through a portal: from one side to the other.
    link(fromDim, from, to) {
        const ow = normDim(fromDim) === 'overworld';
        const l = { overworld: rp(ow ? from : to), nether: rp(ow ? to : from), at: new Date().toISOString() };
        const same = this.data.links.findIndex(x => flat(x.overworld, l.overworld) < 8 || flat(x.nether, l.nether) < 8);
        if (same >= 0) this.data.links[same] = l; else this.data.links.push(l);
        if (ow) this.data.trips++;
        this.save();
        return l;
    }
    // The portal on this side that leads closest to where he wants to be.
    wayHome(pos, dim) {
        const side = normDim(dim) === 'the_nether' ? 'nether' : 'overworld';
        return this.data.links.map(l => l[side]).sort((a, b) => flat(a, pos) - flat(b, pos))[0] || null;
    }
    promptLine(pos, dim) {
        if (!pos) return '';
        if (normDim(dim) === 'the_nether') {
            const p = this.wayHome(pos, dim);
            return 'You are in the Nether. ' + (p ? `Your portal home is at ${p.x}, ${p.y}, ${p.z} (${Math.round(flat(p, pos))} blocks away).` : 'You have not found your way home yet: stay near the portal you came out of.');
        }
        return this.data.trips ? `You have been to the Nether ${this.data.trips} time${this.data.trips === 1 ? '' : 's'}.` : '';
    }
}

// ---------------------------------------------------------------- frame
// A 4 wide, 5 tall frame along x with a 2 by 3 hole, standing on ground at y.
export function frameLayout(o) {
    const P = (dx, dy) => ({ x: o.x + dx, y: o.y + dy, z: o.z });
    const sides = [], corners = [P(0, 0), P(3, 0), P(0, 4), P(3, 4)];
    for (let dy = 1; dy <= 3; dy++) sides.push(P(0, dy), P(3, dy));
    // build order: each block has something under or beside it when placed
    const order = [P(1, 0), P(2, 0), P(0, 0), P(3, 0), P(0, 1), P(3, 1), P(0, 2), P(3, 2), P(0, 3), P(3, 3), P(0, 4), P(3, 4), P(1, 4), P(2, 4)];
    const inside = [];
    for (let dy = 1; dy <= 3; dy++) inside.push(P(1, dy), P(2, dy));
    return { obsidian: [P(1, 0), P(2, 0), ...sides, P(1, 4), P(2, 4)], corners, order, inside, light: P(1, 0) };
}

const solid = b => b && b.boundingBox === 'block' && !['lava', 'water'].includes(b.name);
const empty = b => b && (b.name === 'air' || b.name === 'cave_air' || b.name === 'void_air');

export function findPortalSpot(bot, { radius = DEFAULTS.searchRadius, isProtected = () => false } = {}) {
    const me = rp(bot.entity.position);
    const tries = [];
    for (let dx = -radius; dx <= radius; dx++) for (let dz = -radius; dz <= radius; dz++) for (let dy = -2; dy <= 2; dy++) tries.push({ x: me.x + dx, y: me.y + dy, z: me.z + dz });
    tries.sort((a, b) => flat(a, me) - flat(b, me));
    const at = (x, y, z) => bot.blockAt(new Vec3(x, y, z));
    for (const o of tries) {
        let ok = true;
        for (let dx = 0; dx < 4 && ok; dx++) {
            if (!solid(at(o.x + dx, o.y - 1, o.z))) ok = false;
            for (let dy = 0; dy < 5 && ok; dy++) if (!empty(at(o.x + dx, o.y + dy, o.z)) || isProtected({ x: o.x + dx, y: o.y + dy, z: o.z })) ok = false;
            // room to walk up to it from the south
            for (let dy = 0; dy < 2 && ok; dy++) if (!empty(at(o.x + dx, o.y + dy, o.z + 1))) ok = false;
        }
        // not standing in it
        if (ok && me.z === o.z && me.x >= o.x && me.x <= o.x + 3) ok = false;
        if (ok) return o;
    }
    return null;
}

export async function buildPortal(agent, skills, { isProtected, map, interrupted = () => false } = {}) {
    const bot = agent.bot;
    const obs = count(bot, 'obsidian');
    if (obs < 10) return `A Nether portal needs 10 obsidian and you have ${obs}. Pour water on lava to make obsidian, and mine it with a diamond pickaxe.`;
    const lighter = ['flint_and_steel', 'fire_charge'].find(n => count(bot, n));
    if (!lighter) return 'You need a flint and steel (iron ingot and flint) or a fire charge to light the portal.';
    const spare = CORNER_BLOCKS.reduce((a, n) => a + (n === 'obsidian' ? Math.max(0, obs - 10) : count(bot, n)), 0);
    if (spare < 4) return 'You need 4 more blocks for the corners (any block, like cobblestone or dirt) so the frame holds up.';
    const o = findPortalSpot(bot, { isProtected });
    if (!o) return 'You could not find a flat open spot 4 wide and 5 high near here. Try somewhere flatter.';
    const f = frameLayout(o);
    const isObs = new Set(f.obsidian.map(p => `${p.x},${p.y},${p.z}`));
    const key = p => `${p.x},${p.y},${p.z}`;
    for (const [n, p] of f.order.entries()) {
        if (interrupted()) return 'You stopped building the portal.';
        const cur = bot.blockAt(new Vec3(p.x, p.y, p.z));
        if (cur && !empty(cur)) continue;
        let type = 'obsidian';
        if (!isObs.has(key(p))) {
            // obsidian in a corner only when there is enough left for the rest of the frame
            const stillNeeded = f.order.slice(n + 1).filter(q => isObs.has(key(q))).length;
            type = CORNER_BLOCKS.find(b => (b === 'obsidian' ? count(bot, b) > stillNeeded : count(bot, b) > 0)) || 'obsidian';
        }
        const ok = await skills.placeBlock(bot, type, p.x, p.y, p.z, 'bottom', true);
        if (!ok && !solid(bot.blockAt(new Vec3(p.x, p.y, p.z)))) return `You couldn't place the ${type.replace(/_/g, ' ')} at ${p.x}, ${p.y}, ${p.z}. The frame is half built there.`;
    }
    const lit = await lightPortal(agent, skills, f, lighter);
    if (!lit) return 'The frame is built, but it did not light. Check that the inside is empty, and try !lightPortal.';
    map?.note?.('nether portal', new Vec3(f.inside[0].x, f.inside[0].y, f.inside[0].z), bot.game?.dimension, { merge: 12, label: 'my portal' });
    return `You built and lit a Nether portal at ${o.x + 1}, ${o.y + 1}, ${o.z}. Wear something gold before you go through.`;
}

async function lightPortal(agent, skills, f, lighter, stand = { dx: 0, dz: 2 }) {
    const bot = agent.bot;
    const base = bot.blockAt(new Vec3(f.light.x, f.light.y, f.light.z));
    if (!base || base.name !== 'obsidian') return false;
    await skills.goToPosition(bot, f.light.x + stand.dx, f.light.y, f.light.z + stand.dz, 1);
    await bot.equip(bot.inventory.items().find(i => i.name === lighter), 'hand');
    await bot.lookAt(base.position.offset(0.5, 1, 0.5), true);
    try { await bot.activateBlock(base, new Vec3(0, 1, 0)); } catch { }
    for (let t = 0; t < 10; t++) {
        await wait(200);
        const b = bot.blockAt(new Vec3(f.inside[0].x, f.inside[0].y, f.inside[0].z));
        if (b?.name === 'nether_portal') return true;
    }
    return false;
}

export async function relightPortal(agent, skills) {
    const bot = agent.bot;
    const lighter = ['flint_and_steel', 'fire_charge'].find(n => count(bot, n));
    if (!lighter) return 'You need a flint and steel or a fire charge.';
    // a frame is two obsidian blocks side by side with three empty blocks above them
    const bottoms = bot.findBlocks({ matching: b => b.name === 'obsidian', maxDistance: 16, count: 60 });
    for (const p of bottoms) {
        for (const dir of [[1, 0], [0, 1]]) {
            const q = p.offset(dir[0], 0, dir[1]);
            if (bot.blockAt(q)?.name !== 'obsidian') continue;
            const holes = [1, 2, 3].every(dy => empty(bot.blockAt(p.offset(0, dy, 0))) && empty(bot.blockAt(q.offset(0, dy, 0))));
            const top = bot.blockAt(p.offset(0, 4, 0))?.name === 'obsidian';
            if (!holes || !top) continue;
            const f = { light: { x: p.x, y: p.y, z: p.z }, inside: [{ x: p.x, y: p.y + 1, z: p.z }] };
            // stand in front of the frame, not in line with it
            const stand = dir[0] === 0 ? { dx: 2, dz: 0 } : { dx: 0, dz: 2 };
            if (await lightPortal(agent, skills, f, lighter, stand)) return 'You lit the portal.';
        }
    }
    return 'You could not find an empty obsidian frame nearby to light.';
}

// ---------------------------------------------------------------- going through
const ARMOR_SLOTS = { head: 5, torso: 6, legs: 7, feet: 8 };
const GOLD = { head: 'golden_helmet', torso: 'golden_chestplate', legs: 'golden_leggings', feet: 'golden_boots' };
export const wearsGold = bot => Object.values(ARMOR_SLOTS).some(s => bot.inventory.slots[s]?.name?.startsWith('golden_'));

export async function putOnGold(bot) {
    if (wearsGold(bot)) return true;
    for (const [where, name] of Object.entries(GOLD)) {
        const it = bot.inventory.items().find(i => i.name === name);
        if (it) { try { await bot.equip(it, where); return true; } catch { } }
    }
    return false;
}

export function nearestPortal(bot, radius = 48) {
    return bot.findBlock({ matching: b => b.name === 'nether_portal', maxDistance: radius }) || null;
}

export async function enterPortal(agent, skills, log, { target = null } = {}) {
    const bot = agent.bot;
    const fromDim = normDim(bot.game?.dimension);
    if (fromDim === 'the_end') return 'Nether portals don\'t work from the End.';
    let portal = nearestPortal(bot);
    if (!portal && target) {
        await skills.goToPosition(bot, target.x, target.y, target.z, 3);
        portal = nearestPortal(bot, 16);
    }
    if (!portal) return target ? 'Your portal is not there any more. It may have been broken or gone out: relight it with !lightPortal.' : 'There is no lit Nether portal near you.';
    const gold = await putOnGold(bot);
    await skills.goToPosition(bot, portal.position.x + 0.5, portal.position.y, portal.position.z + 0.5, 0);
    // stand inside it and wait for the swirl to take him across
    for (let t = 0; t < 40 && normDim(bot.game?.dimension) === fromDim; t++) {
        await wait(250);
        const here = bot.blockAt(bot.entity.position.floored());
        if (t % 8 === 7 && here?.name !== 'nether_portal') {
            await skills.goToPosition(bot, portal.position.x + 0.5, portal.position.y, portal.position.z + 0.5, 0).catch(() => { });
        }
    }
    if (normDim(bot.game?.dimension) === fromDim) return 'You stood in the portal but nothing happened.';
    await new Promise(r => { bot.once('spawn', r); setTimeout(r, 4000); });
    await wait(1000);
    const to = bot.entity.position.clone();
    log.link(fromDim, portal.position, to);
    const nowDim = normDim(bot.game?.dimension);
    if (nowDim === 'the_nether') {
        return 'You are in the Nether! It is hot, red and loud. Your portal home is right behind you, so remember it.' +
            (gold ? ' Your gold keeps the piglins calm.' : ' You have no gold on, so piglins will attack you: be careful or go back.') +
            ' Watch out for lava and ghasts, and never sleep here.';
    }
    return 'You are back in the overworld. Phew.';
}

export async function goHomeThroughPortal(agent, skills, log) {
    const bot = agent.bot;
    if (normDim(bot.game?.dimension) !== 'the_nether') return 'You are not in the Nether.';
    const target = log.wayHome(bot.entity.position, bot.game?.dimension);
    return enterPortal(agent, skills, log, { target });
}

// ---------------------------------------------------------------- piglins
export async function barter(agent, skills, n = 3, { interrupted = () => false } = {}) {
    const bot = agent.bot;
    const gold = count(bot, 'gold_ingot');
    if (!gold) return 'Piglins trade for gold ingots, and you have none.';
    if (!wearsGold(bot) && !(await putOnGold(bot))) return 'Piglins attack anyone not wearing gold. Put on a gold armor piece first.';
    const adult = e => !isBaby(bot, e); // babies take the gold and give nothing back
    const piglins = Object.values(bot.entities).filter(e => e?.name === 'piglin' && e.position.distanceTo(bot.entity.position) < 24 && adult(e))
        .sort((a, b) => a.position.distanceTo(bot.entity.position) - b.position.distanceTo(bot.entity.position));
    const p = piglins[0];
    if (!p) return 'There are no piglins near you.';
    const before = bot.inventory.items().reduce((a, i) => a + i.count, 0);
    let given = 0;
    for (; given < Math.min(n, gold) && !interrupted(); given++) {
        if (!bot.entities[p.id]) break;
        if (bot.entity.position.distanceTo(p.position) > 3) await skills.goToPosition(bot, p.position.x, p.position.y, p.position.z, 2);
        await bot.lookAt(p.position.offset(0, 1.2, 0), true);
        const ingot = bot.inventory.items().find(i => i.name === 'gold_ingot');
        if (!ingot) break;
        await bot.toss(ingot.type, null, 1);
        await wait(7500); // they look at the gold for a few seconds, then toss something back
        try { await skills.pickupNearbyItems(bot); } catch { }
    }
    await wait(500);
    try { await skills.pickupNearbyItems(bot); } catch { }
    const after = bot.inventory.items().reduce((a, i) => a + i.count, 0);
    const got = Math.max(0, after - (before - given));
    return given ? `You gave ${given} gold ingot${given === 1 ? '' : 's'} to a piglin and picked up ${got} thing${got === 1 ? '' : 's'} it threw back.` : 'The piglin went away before you could trade.';
}

export const NETHER_HINT = 'The Nether: !buildNetherPortal (10 obsidian, 4 corner blocks and a flint and steel), !lightPortal, !enterPortal to go through, !goHomeThroughPortal to come back, and !barterWithPiglins to trade gold ingots. There, wear at least one gold armor piece so piglins leave you alone, never sleep (beds explode), watch for lava and ghasts, and keep track of your portal.';

export function netherCommands({ getLog, getSkills, getMap, isProtectedPos, cfg = DEFAULTS }) {
    const c = { ...DEFAULTS, ...cfg };
    const run = async (agent, label, fn, minutes = c.maxMinutes) => {
        let out = null;
        const r = await agent.actions.runAction(label, async () => { out = await fn(() => !!agent.bot.interrupt_code); }, { timeout: minutes });
        if (r?.interrupted && !r?.timedout) return;
        if (r?.timedout) return 'That took a long time, so you stopped.';
        return out ?? r?.message;
    };
    return [{
        name: '!buildNetherPortal',
        description: 'Build an obsidian Nether portal frame here and light it. Needs 10 obsidian, 4 more blocks for the corners, and a flint and steel or fire charge.',
        perform: agent => run(agent, 'action:buildNetherPortal', i => buildPortal(agent, getSkills(), { isProtected: isProtectedPos, map: getMap(), interrupted: i }))
    }, {
        name: '!lightPortal',
        description: 'Light an empty obsidian portal frame near you with a flint and steel.',
        perform: agent => run(agent, 'action:lightPortal', () => relightPortal(agent, getSkills()))
    }, {
        name: '!enterPortal',
        description: 'Walk into the lit Nether portal near you and go through it. Puts on gold armor first if you have some.',
        perform: agent => run(agent, 'action:enterPortal', () => enterPortal(agent, getSkills(), getLog()))
    }, {
        name: '!goHomeThroughPortal',
        description: 'In the Nether: walk back to the portal that leads home and go through it.',
        perform: agent => run(agent, 'action:goHomeThroughPortal', () => goHomeThroughPortal(agent, getSkills(), getLog()), 8)
    }, {
        name: '!barterWithPiglins',
        description: 'Trade gold ingots with a piglin: toss it gold, and it throws something back (ender pearls, fire resistance potions, string, obsidian and more). Wear gold first.',
        params: { 'ingots': { type: 'int', description: 'How many gold ingots to trade, 1 to 8.', domain: [1, 9] } },
        perform: (agent, n) => run(agent, 'action:barterWithPiglins', i => barter(agent, getSkills(), n, { interrupted: i }))
    }];
}
