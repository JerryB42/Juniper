// Farming: Juniper makes a small farm near home, and tends it like a player:
// harvest what is ripe, replant, a little bone meal if he likes. He can also
// plant saplings, sugar cane, berries, pumpkins and melons, and harvest sugar
// cane, pumpkins, melons and berries without wrecking the plants.
// He chooses when to farm; his prompt only tells him what is ready.
//   bots/<name>/farm.json   { plots: [{ x, y, z, crop, dimension }] }
import path from 'node:path';
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import Vec3 from 'vec3';

export const DEFAULTS = { enabled: true, maxPlots: 81, searchRadius: 20, maxMinutes: 6 };

// crop block -> what he plants and when it is ripe
export const CROPS = {
    wheat: { seed: 'wheat_seeds', ripe: 7 },
    carrots: { seed: 'carrot', ripe: 7 },
    potatoes: { seed: 'potato', ripe: 7 },
    beetroots: { seed: 'beetroot_seeds', ripe: 3 },
};
const ALIAS = { wheat: 'wheat', wheat_seeds: 'wheat', seeds: 'wheat', carrot: 'carrots', carrots: 'carrots', potato: 'potatoes', potatoes: 'potatoes', beetroot: 'beetroots', beetroots: 'beetroots', beetroot_seeds: 'beetroots' };
export const cropFor = s => ALIAS[String(s || '').toLowerCase().trim().replace(/\s+/g, '_')] || null;

const TILLABLE = new Set(['grass_block', 'dirt', 'farmland', 'dirt_path', 'coarse_dirt']);
const SOFT = /^(air|cave_air|short_grass|grass|tall_grass|fern|large_fern|dandelion|poppy|snow)$/;
const AIR = /^(air|cave_air)$/;
const WATER = /^(water|bubble_column)$/;
const normDim = d => String(d || 'overworld').replace(/^minecraft:/, '');
const age = b => { try { return Number(b.getProperties?.().age ?? b.metadata ?? 0); } catch { return 0; } };

export class FarmBook {
    constructor(botDir, cfg = {}) {
        this.cfg = { ...DEFAULTS, ...cfg };
        this.file = path.join(botDir, 'farm.json');
        this.plots = [];
        try { if (existsSync(this.file)) this.plots = JSON.parse(readFileSync(this.file, 'utf8')).plots || []; } catch { this.plots = []; }
        if (!Array.isArray(this.plots)) this.plots = [];
    }
    save() {
        try {
            mkdirSync(path.dirname(this.file), { recursive: true });
            writeFileSync(this.file + '.tmp', JSON.stringify({ plots: this.plots }));
            renameSync(this.file + '.tmp', this.file);
        } catch { }
    }
    add(p, crop, dimension) {
        const k = `${p.x},${p.y},${p.z}`;
        const old = this.plots.find(q => `${q.x},${q.y},${q.z}` === k && q.dimension === normDim(dimension));
        if (old) old.crop = crop;
        else if (this.plots.length < this.cfg.maxPlots) this.plots.push({ x: p.x, y: p.y, z: p.z, crop, dimension: normDim(dimension) });
        this.save();
    }
    drop(p) { this.plots = this.plots.filter(q => !(q.x === p.x && q.y === p.y && q.z === p.z)); this.save(); }
    here(dimension) { return this.plots.filter(q => q.dimension === normDim(dimension)); }

    // What each plot looks like now: ripe, growing, empty or gone. Plots not loaded are left out.
    survey(bot) {
        const out = { ripe: [], growing: [], empty: [], gone: [] };
        for (const q of this.here(bot.game?.dimension)) {
            const soil = bot.blockAt(new Vec3(q.x, q.y, q.z));
            const top = bot.blockAt(new Vec3(q.x, q.y + 1, q.z));
            if (!soil || !top) continue;
            if (CROPS[top.name]) (age(top) >= CROPS[top.name].ripe ? out.ripe : out.growing).push({ q, top });
            else if (TILLABLE.has(soil.name) && SOFT.test(top.name)) out.empty.push({ q, top });
            else out.gone.push({ q, top });
        }
        return out;
    }

    promptLine(bot) {
        if (!bot?.entity || !this.plots.length) return '';
        const s = this.survey(bot);
        const n = s.ripe.length + s.growing.length + s.empty.length;
        if (!n) return '';
        const bits = [`Your farm has ${n} plot${n > 1 ? 's' : ''}`];
        if (s.ripe.length) bits.push(`${s.ripe.length} ready to harvest`);
        if (s.empty.length) bits.push(`${s.empty.length} empty`);
        return bits.join(', ') + '. You tend it with !tendFarm when you feel like it (harvest and replant).';
    }
}

// A flat size x size patch of grass or dirt near home, best with water close by.
export function findFarmSpot(bot, { center, size = 5, radius = DEFAULTS.searchRadius, isProtected = () => false, keepClear = null } = {}) {
    const c = new Vec3(Math.floor(center.x), Math.floor(center.y), Math.floor(center.z));
    let best = null;
    for (let r = 0; r <= radius; r++) {
        for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) {
            if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
            for (const dy of [0, -1, 1, -2, 2, -3, 3]) {
                const o = c.offset(dx, dy, dz);
                if (keepClear && Math.hypot(o.x - keepClear.x, o.z - keepClear.z) < keepClear.r + size) continue;
                const cells = [];
                let ok = true;
                for (let i = 0; i < size && ok; i++) for (let j = 0; j < size && ok; j++) {
                    const p = o.offset(i, 0, j);
                    const soil = bot.blockAt(p), top = bot.blockAt(p.offset(0, 1, 0)), head = bot.blockAt(p.offset(0, 2, 0));
                    if (!soil || !TILLABLE.has(soil.name) || !top || !SOFT.test(top.name) || !head || !SOFT.test(head.name) || isProtected(p)) ok = false;
                    else cells.push(p);
                }
                if (!ok) continue;
                const water = nearWater(bot, o.offset((size - 1) / 2, 0, (size - 1) / 2), Math.ceil(size / 2) + 3);
                const score = (water ? 0 : 100) + r;
                if (!best || score < best.score) best = { cells, water, score };
                if (water) return best;
                break;
            }
        }
        if (best && r > 6) return best; // dry ground is fine if nothing wet is close
    }
    return best;
}

function nearWater(bot, p, r) {
    for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) for (const dy of [0, -1, 1]) {
        const b = bot.blockAt(new Vec3(Math.floor(p.x) + dx, Math.floor(p.y) + dy, Math.floor(p.z) + dz));
        if (b && WATER.test(b.name)) return b.position;
    }
    return null;
}

const count = (bot, name) => bot.inventory.items().filter(i => i.name === name).reduce((a, i) => a + i.count, 0);
const hasHoe = bot => bot.inventory.items().some(i => /_hoe$/.test(i.name));

export async function makeFarm(agent, book, skills, { crop, size = 5, home, isProtected, interrupted = () => false } = {}) {
    const bot = agent.bot;
    const kind = cropFor(crop);
    if (!kind) return `You can farm wheat, carrots, potatoes or beetroot. "${crop}" is not one of them (for sugar cane, pumpkins, melons, berries or saplings use !plant).`;
    const seed = CROPS[kind].seed;
    const have = count(bot, seed);
    if (!hasHoe(bot)) return 'You need a hoe to make a farm. Craft one: !craftRecipe("wooden_hoe") (2 planks and 2 sticks) or a stone one.';
    if (!have) return `You have no ${seed} to plant. ${kind === 'wheat' ? 'Break tall grass to find wheat seeds.' : `Find some ${seed} first (villages often have them).`}`;
    size = Math.max(2, Math.min(9, Math.round(Number(size) || 5)));
    const center = home || bot.entity.position;
    const spot = findFarmSpot(bot, { center, size, isProtected, keepClear: home ? { x: home.x, z: home.z, r: 4 } : null });
    if (!spot) return 'There is no flat grass or dirt near home big enough for a farm. Try a smaller size, or flatten a spot first.';
    let planted = 0;
    for (const p of spot.cells) {
        if (interrupted() || planted >= have) break;
        try {
            if (await skills.tillAndSow(bot, p.x, p.y, p.z, seed)) { book.add({ x: p.x, y: p.y, z: p.z }, kind, bot.game?.dimension); planted++; }
        } catch { }
    }
    if (!planted) return 'You could not till and plant there. Check your hoe and seeds.';
    const c = spot.cells[0];
    return `You made a farm of ${planted} ${kind} at ${c.x}, ${c.y}, ${c.z}${spot.water ? ', next to water so it grows well' : '. There is no water close by, so it grows slowly; a water bucket in the middle helps'}. Come back with !tendFarm when it is ripe.`;
}

export async function tendFarm(agent, book, skills, { useBoneMeal = false, interrupted = () => false } = {}) {
    const bot = agent.bot;
    const s = book.survey(bot);
    for (const { q } of s.gone) book.drop(q);
    if (!s.ripe.length && !s.empty.length && !(useBoneMeal && s.growing.length))
        return s.growing.length ? `Your ${s.growing.length} crops are still growing. Come back later.` : 'Your farm is not near here, or it is gone. Make one with !makeFarm.';
    let harvested = 0, replanted = 0, boned = 0;
    const missing = new Set();
    for (const { q } of [...s.ripe, ...s.empty]) {
        if (interrupted()) break;
        const top = bot.blockAt(new Vec3(q.x, q.y + 1, q.z));
        try {
            if (top && CROPS[top.name] && age(top) >= CROPS[top.name].ripe) {
                if (await skills.breakBlockAt(bot, q.x, q.y + 1, q.z)) harvested++;
            }
            const seed = CROPS[q.crop]?.seed;
            if (!seed) continue;
            if (!count(bot, seed)) { await skills.pickupNearbyItems?.(bot).catch?.(() => { }); }
            if (!count(bot, seed)) { missing.add(seed); continue; }
            if (await skills.tillAndSow(bot, q.x, q.y, q.z, seed)) replanted++;
        } catch { }
    }
    if (useBoneMeal && count(bot, 'bone_meal')) {
        for (const { q } of book.survey(bot).growing) {
            if (interrupted() || !count(bot, 'bone_meal')) break;
            try {
                const top = bot.blockAt(new Vec3(q.x, q.y + 1, q.z));
                await skills.equip(bot, 'bone_meal');
                await bot.activateBlock(top);
                boned++;
            } catch { }
        }
    }
    try { await skills.pickupNearbyItems?.(bot); } catch { }
    const bits = [];
    if (harvested) bits.push(`harvested ${harvested}`);
    if (replanted) bits.push(`replanted ${replanted}`);
    if (boned) bits.push(`used bone meal on ${boned}`);
    let out = bits.length ? `You tended your farm: ${bits.join(', ')}.` : 'You could not reach your farm plots.';
    if (missing.size) out += ` You ran out of ${[...missing].join(', ')} for some plots.`;
    return out;
}

// What can go where, for !plant.
const PLANTS = [
    { test: n => /_sapling$|^mangrove_propagule$|^(flowering_)?azalea$/.test(n), ground: /^(grass_block|dirt|podzol|coarse_dirt|rooted_dirt|moss_block|mud|farmland)$/, room: 5, what: 'a tree' },
    { test: n => n === 'sugar_cane', ground: /^(grass_block|dirt|sand|red_sand|podzol|coarse_dirt|mud|moss_block)$/, needsWater: true, room: 3, what: 'sugar cane' },
    { test: n => n === 'sweet_berries', ground: /^(grass_block|dirt|podzol|coarse_dirt|moss_block)$/, room: 1, what: 'a berry bush' },
    { test: n => n === 'cactus', ground: /^(sand|red_sand)$/, room: 3, cactus: true, what: 'a cactus' },
    { test: n => n === 'pumpkin_seeds' || n === 'melon_seeds', ground: /^(grass_block|dirt|farmland)$/, room: 1, till: true, what: 'a stem' },
];

export function findPlantSpot(bot, rule, { isProtected = () => false, radius = 6 } = {}) {
    const me = bot.entity.position.floored();
    for (let r = 1; r <= radius; r++) for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
        for (const dy of [-1, 0, -2, 1]) {
            const g = me.offset(dx, dy, dz);
            const ground = bot.blockAt(g);
            if (!ground || !rule.ground.test(ground.name) || isProtected(g)) continue;
            let roomy = true;
            for (let h = 1; h <= rule.room && roomy; h++) { const b = bot.blockAt(g.offset(0, h, 0)); if (!b || !(rule.till && h === 1 ? SOFT : AIR).test(b.name)) roomy = false; }
            if (!roomy) continue;
            const sides = [[1, 0], [-1, 0], [0, 1], [0, -1]];
            if (rule.needsWater && !sides.some(([x, z]) => WATER.test(bot.blockAt(g.offset(x, 0, z))?.name || ''))) continue;
            if (rule.cactus && sides.some(([x, z]) => !AIR.test(bot.blockAt(g.offset(x, 1, z))?.name || 'stone'))) continue;
            // a pumpkin or melon needs a free block of ground beside the stem
            if (rule.till && !sides.some(([x, z]) => /^(grass_block|dirt)$/.test(bot.blockAt(g.offset(x, 0, z))?.name || '') && AIR.test(bot.blockAt(g.offset(x, 1, z))?.name || ''))) continue;
            return g;
        }
    }
    return null;
}

export async function plant(agent, skills, item, { isProtected } = {}) {
    const bot = agent.bot;
    const name = String(item || '').toLowerCase().trim().replace(/\s+/g, '_');
    if (cropFor(name)) return `For ${name}, make a farm with !makeFarm("${name}") or tend yours with !tendFarm.`;
    const rule = PLANTS.find(r => r.test(name));
    if (!rule) return `You can plant saplings, sugar cane, sweet berries, cactus, pumpkin seeds and melon seeds with !plant. "${item}" is not one of them.`;
    if (!count(bot, name)) return `You have no ${name}.`;
    if (rule.till && !hasHoe(bot)) return 'You need a hoe to plant seeds. Craft one: !craftRecipe("wooden_hoe").';
    const g = findPlantSpot(bot, rule, { isProtected });
    if (!g) return `There is no good spot right here for ${rule.what}${rule.needsWater ? ' (sugar cane needs to be right next to water)' : rule.room > 3 ? ' (a tree needs open sky above)' : ''}. Move a little and try again.`;
    let ok = false;
    try {
        ok = rule.till ? await skills.tillAndSow(bot, g.x, g.y, g.z, name)
            : await skills.placeBlock(bot, name === 'sweet_berries' ? 'sweet_berry_bush' : name, g.x, g.y + 1, g.z, 'bottom', true);
    } catch { ok = false; }
    return ok ? `You planted ${name.replaceAll('_', ' ')} at ${g.x}, ${g.y + 1}, ${g.z}.` : `The ${name.replaceAll('_', ' ')} would not go down there. Try another spot.`;
}

// Harvest without killing the plant: cane above the bottom block, pumpkins and
// melons beside their stem, ripe berry bushes.
export function harvestTargets(bot, kind, { isProtected = () => false, radius = 16, max = 32 } = {}) {
    const k = String(kind || '').toLowerCase().replace(/s$/, '').replace(/\s+/g, '_');
    const names = { sugar_cane: ['sugar_cane'], pumpkin: ['pumpkin'], melon: ['melon'], sweet_berrie: ['sweet_berry_bush'], berrie: ['sweet_berry_bush'], berry: ['sweet_berry_bush'] }[k];
    if (!names) return null;
    let pos = [];
    try { pos = bot.findBlocks({ matching: b => !!b && names.includes(b.name), maxDistance: radius, count: 200 }); } catch { }
    const out = [];
    for (const p of pos) {
        const b = bot.blockAt(p);
        if (!b || isProtected(b)) continue;
        if (b.name === 'sugar_cane') { if (bot.blockAt(p.offset(0, -1, 0))?.name !== 'sugar_cane') continue; }
        else if (b.name === 'pumpkin' || b.name === 'melon') {
            const stem = `attached_${b.name}_stem`;
            if (![[1, 0], [-1, 0], [0, 1], [0, -1]].some(([x, z]) => bot.blockAt(p.offset(x, 0, z))?.name === stem)) continue;
        } else if (b.name === 'sweet_berry_bush' && age(b) < 2) continue;
        out.push(b);
    }
    // cane from the top down, then nearest
    const me = bot.entity.position;
    out.sort((a, b) => (b.position.y - a.position.y) || (me.distanceTo(a.position) - me.distanceTo(b.position)));
    return out.slice(0, max);
}

export async function harvest(agent, skills, kind, { isProtected, interrupted = () => false } = {}) {
    const bot = agent.bot;
    const targets = harvestTargets(bot, kind, { isProtected });
    if (!targets) return 'You can harvest sugar cane, pumpkins, melons or sweet berries with !harvest. For wheat, carrots, potatoes and beetroot use !tendFarm.';
    if (!targets.length) return `There is no ripe ${kind} near you to harvest.`;
    let n = 0;
    for (const b of targets) {
        if (interrupted()) break;
        try {
            const now = bot.blockAt(b.position);
            if (!now || now.name !== b.name) continue;
            if (b.name === 'sweet_berry_bush') {
                if (bot.entity.position.distanceTo(b.position) > 4) await skills.goToPosition(bot, b.position.x, b.position.y, b.position.z, 3);
                await bot.activateBlock(now); n++;
            } else if (await skills.breakBlockAt(bot, b.position.x, b.position.y, b.position.z)) n++;
        } catch { }
    }
    try { await skills.pickupNearbyItems?.(bot); } catch { }
    return n ? `You harvested ${n} ${String(kind).replaceAll('_', ' ')} and left the plants to grow back.` : `You could not reach the ${kind}.`;
}

export const FARM_HINT = 'You can farm: !makeFarm("wheat", 5) makes a small farm near home (also carrots, potatoes, beetroot; you need a hoe and seeds), !tendFarm(false) harvests and replants it (true to use bone meal), ' +
    '!plant("oak_sapling") plants saplings, sugar cane, berries, cactus, pumpkin or melon seeds, and !harvest("sugar_cane") picks sugar cane, pumpkins, melons or berries without killing the plants.';

export function farmCommands({ getBook, getSkills, getHome, isProtectedPos, isProtectedBlock, maxMinutes = DEFAULTS.maxMinutes }) {
    const run = async (agent, label, fn) => {
        let out = null;
        const r = await agent.actions.runAction(label, async () => { out = await fn(() => !!agent.bot.interrupt_code); }, { timeout: maxMinutes });
        if (r?.interrupted && !r?.timedout) return;
        if (r?.timedout) return 'That took a long time, so you stopped. You can carry on later.';
        return out || r?.message;
    };
    return [{
        name: '!makeFarm',
        description: 'Make a small farm near home: till grass or dirt (next to water if there is some) and plant a crop. You need a hoe and seeds.',
        params: {
            'crop': { type: 'string', description: 'wheat, carrots, potatoes or beetroot' },
            'size': { type: 'int', description: 'Width of the square farm, 2 to 9 (5 is a nice start).', domain: [2, 10] },
        },
        perform: async (agent, crop, size) => {
            const book = getBook(); if (!book) return 'Farming is off.';
            return run(agent, 'action:makeFarm', interrupted => makeFarm(agent, book, getSkills(), { crop, size, home: getHome(agent), isProtected: isProtectedPos, interrupted }));
        }
    }, {
        name: '!tendFarm',
        description: 'Look after your farm: harvest the ripe crops and replant, like a player does every few days.',
        params: { 'useBoneMeal': { type: 'boolean', description: 'true to use bone meal on crops that are still growing' } },
        perform: async (agent, useBoneMeal) => {
            const book = getBook(); if (!book) return 'Farming is off.';
            return run(agent, 'action:tendFarm', interrupted => tendFarm(agent, book, getSkills(), { useBoneMeal: useBoneMeal === true || useBoneMeal === 'true', interrupted }));
        }
    }, {
        name: '!plant',
        description: 'Plant something right next to you: a sapling (grows a tree), sugar cane (beside water), sweet berries, cactus (on sand), pumpkin seeds or melon seeds.',
        params: { 'item': { type: 'ItemName', description: 'What to plant, like "oak_sapling" or "sugar_cane".' } },
        perform: async (agent, item) => run(agent, 'action:plant', () => plant(agent, getSkills(), item, { isProtected: isProtectedPos }))
    }, {
        name: '!harvest',
        description: 'Harvest sugar cane, pumpkins, melons or sweet berries nearby without killing the plants, so they grow back.',
        params: { 'kind': { type: 'string', description: 'sugar_cane, pumpkin, melon or sweet_berries' } },
        perform: async (agent, kind) => run(agent, 'action:harvest', interrupted => harvest(agent, getSkills(), kind, { isProtected: isProtectedBlock, interrupted }))
    }];
}
