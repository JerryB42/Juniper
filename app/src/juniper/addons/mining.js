// Branch mining the careful way, like a nervous but sensible player:
// a staircase down (never straight down), a 1 by 2 tunnel at diamond level
// with side branches, a torch every few blocks, every ore he sees in the
// walls, and no digging into lava or water. He stops when he is hurt, hungry,
// out of torches or nearly full, and the way back up is the stairs he made.
//   bots/<name>/mines.json   [{ top, bottom, y, at, found }]
import path from 'node:path';
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import Vec3 from 'vec3';

// y -53 is just above where 1.18+ caves fill with lava (-55 and lower), and
// still has most of the diamonds that -58 has. He is scared of lava.
export const DEFAULTS = { enabled: true, netherY: 15, mineY: -53, mainLength: 16, branchEvery: 4, branchLength: 8, torchEvery: 7, maxMinutes: 15, minHealth: 9, minFood: 7 };

const wait = ms => new Promise(r => setTimeout(r, ms));
const count = (bot, name) => bot.inventory.items().filter(i => i.name === name).reduce((a, i) => a + i.count, 0);
const P = (x, y, z) => new Vec3(x, y, z);
const key = p => `${p.x},${p.y},${p.z}`;
const normDim = d => String(d || 'overworld').replace(/^minecraft:/, '');

export const ORES = ['diamond_ore', 'deepslate_diamond_ore', 'iron_ore', 'deepslate_iron_ore', 'gold_ore', 'deepslate_gold_ore',
    'redstone_ore', 'deepslate_redstone_ore', 'lapis_ore', 'deepslate_lapis_ore', 'coal_ore', 'deepslate_coal_ore',
    'copper_ore', 'deepslate_copper_ore', 'emerald_ore', 'deepslate_emerald_ore',
    'ancient_debris', 'nether_gold_ore', 'nether_quartz_ore'];
// the weakest pickaxe that gets the drop
const NEEDS = { diamond: 'iron', gold: 'iron', redstone: 'iron', emerald: 'iron', iron: 'stone', lapis: 'stone', copper: 'stone', ancient_debris: 'diamond' };
const TIER = ['wooden', 'golden', 'stone', 'iron', 'diamond', 'netherite'];
const tierOf = pick => pick ? Math.max(0, TIER.indexOf(pick.split('_')[0])) : -1;
export const oreKind = name => name === 'ancient_debris' ? 'ancient_debris' : name.replace('deepslate_', '').replace('_ore', '');
// can his best pickaxe get anything from this ore?
export function canHarvest(bot, name) {
    const need = NEEDS[oreKind(name)];
    const have = tierOf(bestPick(bot));
    if (have < 0) return false;
    return !need || have >= TIER.indexOf(need);
}
const LIQUID = ['lava', 'water', 'flowing_lava', 'flowing_water'];
const FALLING = ['gravel', 'sand', 'red_sand', 'suspicious_gravel', 'suspicious_sand'];
const AIRY = ['air', 'cave_air', 'void_air', 'torch', 'wall_torch', 'short_grass', 'tall_grass', 'glow_lichen', 'vine'];
export const FILLERS = ['cobblestone', 'cobbled_deepslate', 'stone', 'deepslate', 'dirt', 'tuff', 'andesite', 'diorite', 'granite', 'netherrack'];
const PICKS = ['netherite_pickaxe', 'diamond_pickaxe', 'iron_pickaxe', 'stone_pickaxe', 'golden_pickaxe', 'wooden_pickaxe'];
export const DIRS = { north: P(0, 0, -1), south: P(0, 0, 1), east: P(1, 0, 0), west: P(-1, 0, 0) };
const left = d => P(d.z, 0, -d.x);
const right = d => P(-d.z, 0, d.x);
const NEIGHBOURS = [P(1, 0, 0), P(-1, 0, 0), P(0, 1, 0), P(0, -1, 0), P(0, 0, 1), P(0, 0, -1)];

export const bestPick = bot => PICKS.find(p => count(bot, p) > 0) || null;
export const canMineDiamonds = bot => ['netherite_pickaxe', 'diamond_pickaxe', 'iron_pickaxe'].some(p => count(bot, p) > 0);
const nameAt = (bot, p) => bot.blockAt(p)?.name ?? 'unknown';
const isAiry = n => AIRY.includes(n);
const solidFloor = n => !isAiry(n) && !LIQUID.includes(n) && n !== 'unknown' && !FALLING.includes(n);

// What would pour in if he dug this block out: lava first, then water.
export function danger(bot, p) {
    const here = nameAt(bot, p);
    if (here.includes('lava')) return 'lava';
    if (here.includes('water')) return 'water';
    let water = false;
    for (const d of NEIGHBOURS) {
        const n = nameAt(bot, p.plus(d));
        if (n.includes('lava')) return 'lava';
        if (n.includes('water')) water = true;
    }
    return water ? 'water' : null;
}

export class MineBook {
    constructor(botDir) {
        this.file = path.join(botDir, 'mines.json');
        this.mines = [];
        try { if (existsSync(this.file)) this.mines = JSON.parse(readFileSync(this.file, 'utf8')); } catch { }
        if (!Array.isArray(this.mines)) this.mines = [];
    }
    save() { try { mkdirSync(path.dirname(this.file), { recursive: true }); writeFileSync(this.file + '.tmp', JSON.stringify(this.mines.slice(-20))); renameSync(this.file + '.tmp', this.file); } catch { } }
    add(m) { this.mines.push({ ...m, at: new Date().toISOString() }); this.save(); }
    nearest(pos, dim = 'overworld') {
        return this.mines.filter(m => normDim(m.dimension) === normDim(dim))
            .sort((a, b) => Math.hypot(a.bottom.x - pos.x, a.bottom.z - pos.z) - Math.hypot(b.bottom.x - pos.x, b.bottom.z - pos.z))[0] || null;
    }
    promptLine(pos, dim) {
        const m = pos && this.nearest(pos, dim);
        if (!m) return '';
        const d = Math.round(Math.hypot(m.bottom.x - pos.x, m.bottom.z - pos.z));
        return d < 120 ? `Your mine's stairs start at ${m.top.x}, ${m.top.y}, ${m.top.z} and go down to y ${m.bottom.y}.` : '';
    }
}

// One careful miner. Every dig and step goes through here.
export class Miner {
    constructor(agent, skills, { interrupted = () => false, cfg = DEFAULTS, isProtected = () => false } = {}) {
        this.agent = agent; this.bot = agent.bot; this.skills = skills;
        this.interrupted = interrupted; this.cfg = { ...DEFAULTS, ...cfg }; this.isProtected = isProtected;
        this.dug = 0; this.found = {}; this.stopWhy = null; this.sinceTorch = 0; this.mined = new Set();
    }

    // Why he should stop now, or null.
    worry() {
        const b = this.bot;
        if (this.stopWhy) return this.stopWhy;
        if (this.interrupted()) return 'stopped';
        if ((b.health ?? 20) < this.cfg.minHealth) return 'hurt';
        if ((b.food ?? 20) < this.cfg.minFood) return 'hungry';
        if (!bestPick(b)) return 'no pickaxe';
        const free = b.inventory.emptySlotCount?.() ?? 10;
        if (free < 2) return 'full';
        return null;
    }

    // Dig one block, unless lava or water would come in. Falling gravel is dug until it stops.
    async dig(p) {
        if (this.stopWhy) return false;
        const n = nameAt(this.bot, p);
        if (isAiry(n)) return true;
        if (n === 'bedrock' || n === 'unknown') { this.stopWhy = n === 'bedrock' ? 'bedrock' : 'unloaded'; return false; }
        if (this.isProtected(p, this.bot.blockAt(p))) { this.stopWhy = 'protected'; return false; }
        const d = danger(this.bot, p);
        if (d) { this.stopWhy = d; return false; }
        for (let i = 0; i < 10; i++) {
            const now = nameAt(this.bot, p);
            if (isAiry(now)) return true;
            if (danger(this.bot, p)) { this.stopWhy = danger(this.bot, p); return false; }
            const ok = await this.skills.breakBlockAt(this.bot, p.x, p.y, p.z);
            if (!ok && !isAiry(nameAt(this.bot, p))) { this.stopWhy = 'could not dig'; return false; }
            this.dug++;
            if (ORES.includes(now)) this.noteOre(now);
            await wait(FALLING.some(f => nameAt(this.bot, p.offset(0, 1, 0)) === f) ? 400 : 50);
        }
        return isAiry(nameAt(this.bot, p));
    }

    noteOre(name) {
        const k = { ancient_debris: 'ancient debris', nether_gold: 'nether gold', nether_quartz: 'quartz' }[oreKind(name)] || oreKind(name);
        this.found[k] = (this.found[k] || 0) + 1;
    }

    // Make sure there is a floor under p, patching a hole with a spare block.
    async floor(p) {
        const below = p.offset(0, -1, 0);
        const n = nameAt(this.bot, below);
        if (solidFloor(n)) return true;
        if (n.includes('lava')) { this.stopWhy = 'lava'; return false; }
        const filler = FILLERS.find(f => count(this.bot, f) > 0);
        if (!filler) { this.stopWhy = 'hole'; return false; }
        const ok = await this.skills.placeBlock(this.bot, filler, below.x, below.y, below.z, 'bottom', true);
        if (!ok && !solidFloor(nameAt(this.bot, below))) { this.stopWhy = 'hole'; return false; }
        return true;
    }

    async stand(p) {
        await this.skills.goToPosition(this.bot, p.x + 0.5, p.y, p.z + 0.5, 0.6);
        const at = this.bot.entity.position.floored();
        if (at.x !== p.x || at.z !== p.z || Math.abs(at.y - p.y) > 1) { this.stopWhy = 'could not get there'; return false; }
        return true;
    }

    async torch(p) {
        this.sinceTorch++;
        if (this.sinceTorch < this.cfg.torchEvery) return;
        if (!count(this.bot, 'torch')) { this.stopWhy = 'no torches'; return; }
        if (isAiry(nameAt(this.bot, p)) && solidFloor(nameAt(this.bot, p.offset(0, -1, 0)))) {
            try { if (await this.skills.placeBlock(this.bot, 'torch', p.x, p.y, p.z, 'bottom', true)) this.sinceTorch = 0; } catch { }
        }
    }

    // Ores showing in the walls, floor or ceiling next to where he stands, and the rest of each vein in reach.
    async takeOres(feet, dir) {
        const shell = [];
        for (const lvl of [0, 1]) for (const side of [left(dir), right(dir)]) shell.push(feet.offset(side.x, lvl, side.z));
        shell.push(feet.offset(0, 2, 0), feet.offset(0, -1, 0));
        const isOre = p => { const n = nameAt(this.bot, p); return ORES.includes(n) && canHarvest(this.bot, n); };
        const queue = shell.filter(isOre);
        let taken = 0;
        while (queue.length && taken < 12 && !this.worry()) {
            const p = queue.shift();
            if (this.mined.has(key(p)) || !isOre(p)) continue;
            if (this.bot.entity.position.distanceTo(p.offset(0.5, 0.5, 0.5)) > 4.5) continue;
            if (p.y < feet.y && p.x === feet.x && p.z === feet.z) {
                // under his own feet: only if there is solid ground under that too
                if (!solidFloor(nameAt(this.bot, p.offset(0, -1, 0)))) continue;
            }
            if (danger(this.bot, p)) continue; // leave it, lava or water behind it
            const name = nameAt(this.bot, p);
            this.mined.add(key(p));
            const before = this.stopWhy;
            if (await this.dig(p)) {
                taken++;
                for (const d of NEIGHBOURS) { const q = p.plus(d); if (nameAt(this.bot, q) === name) queue.push(q); }
            } else this.stopWhy = before; // a vein he can't reach is not a reason to stop
        }
        // a hole left under his feet gets filled again
        if (!solidFloor(nameAt(this.bot, feet.offset(0, -1, 0)))) await this.floor(feet);
    }

    // Stairs down to y, one step forward and one down each time.
    async stairsDown(dir, y) {
        let at = this.bot.entity.position.floored();
        const top = at.clone();
        while (at.y > y && !this.worry()) {
            const q = at.plus(dir).offset(0, -1, 0);
            for (const p of [q.offset(0, 2, 0), q.offset(0, 1, 0), q]) if (!(await this.dig(p))) break;
            if (this.stopWhy) break;
            if (!(await this.floor(q))) break;
            if (!(await this.stand(q))) break;
            at = q;
            await this.torch(at.minus(dir).offset(0, 1, 0));
            await this.takeOres(at, dir);
        }
        return { top, bottom: this.bot.entity.position.floored() };
    }

    // A straight 1 by 2 tunnel; returns how far he got.
    async tunnel(dir, length) {
        let at = this.bot.entity.position.floored();
        let went = 0;
        for (; went < length && !this.worry(); went++) {
            const q = at.plus(dir);
            if (!(await this.dig(q.offset(0, 1, 0)))) break;
            if (!(await this.dig(q))) break;
            if (!(await this.floor(q))) break;
            if (!(await this.stand(q))) break;
            at = q;
            await this.torch(at.minus(dir));
            await this.takeOres(at, dir);
        }
        return went;
    }

    summary() {
        const top = k => k === 'diamond' || k === 'ancient debris';
        const parts = Object.entries(this.found).sort((a, b) => top(b[0]) - top(a[0]) || b[1] - a[1]).map(([k, v]) => `${v} ${k}`);
        return parts.length ? parts.join(', ') : 'no ore';
    }
}

// Which way has the most solid stone ahead and nothing scary.
// down: looking along the stairs he would dig (one down for each one forward).
export function pickDirection(bot, depth = 6, { down = true } = {}) {
    const at = bot.entity.position.floored();
    let best = null;
    for (const [name, d] of Object.entries(DIRS)) {
        let score = 0;
        for (let i = 1; i <= depth; i++) for (const dy of [-1, 0, 1, 2]) {
            const p = at.offset(d.x * i, dy - (down ? i : 0), d.z * i);
            const n = nameAt(bot, p);
            if (n.includes('lava')) score -= 50;
            else if (n.includes('water')) score -= 10;
            else if (isAiry(n)) score -= 2;
            else if (n !== 'unknown') score += 1;
        }
        if (!best || score > best.score) best = { name, dir: d, score };
    }
    return best;
}

const WHY = {
    lava: 'you saw lava ahead and stopped there, leaving it sealed behind the stone',
    water: 'water was about to pour in, so you stopped',
    hurt: 'you got hurt, so you stopped to be safe',
    hungry: 'you got hungry, so you stopped',
    'no pickaxe': 'your pickaxe broke',
    full: 'your bag is nearly full',
    'no torches': 'you ran out of torches and it is too dark to keep going',
    hole: 'there was a drop and nothing to patch it with',
    bedrock: 'you reached bedrock',
    protected: 'that spot is protected or too close to home, so start farther away',
    stopped: 'you stopped',
    'could not dig': 'something there would not break',
    'could not get there': 'you could not step forward',
    unloaded: 'that part of the world was not loaded',
};

export async function branchMine(agent, skills, book, { length, interrupted = () => false, cfg = DEFAULTS, isProtected, nether = false } = {}) {
    const bot = agent.bot;
    let c = { ...DEFAULTS, ...cfg };
    const dim = normDim(bot.game?.dimension);
    if (nether) {
        // ancient debris: y 8 to 22 in the Nether, best near 15. Lava is everywhere, so every dig is checked.
        if (dim !== 'the_nether') return 'Ancient debris is only in the Nether. Go through a portal first.';
        if (!['netherite_pickaxe', 'diamond_pickaxe'].some(p => count(bot, p) > 0)) return 'Ancient debris needs a diamond pickaxe. Any weaker one breaks it into nothing.';
        const y = Math.floor(bot.entity.position.y);
        if (y < c.netherY - 4) return `You are at y ${y}, below where ancient debris is. Climb up to about y ${c.netherY} first.`;
        c = { ...c, mineY: c.netherY, torchEvery: 1e9 }; // lava and fire light the Nether; torches are optional here
    } else {
        if (dim !== 'overworld') return dim === 'the_nether' ? 'Branch mining is for the overworld. In the Nether, !mineAncientDebris digs for ancient debris.' : 'You can only branch mine in the overworld.';
        if (!bestPick(bot)) return 'You need a pickaxe to mine. Craft one first.';
        if (count(bot, 'torch') < 6) return `Take at least 6 torches down with you (you have ${count(bot, 'torch')}). It is very dark down there. Craft torches from sticks and coal.`;
    }
    const m = new Miner(agent, skills, { interrupted, cfg: c, isProtected });
    const start = bot.entity.position.floored();
    let top = start, bottom = start;
    // 1. stairs down, unless he is already deep
    if (start.y > c.mineY + 2) {
        const way = pickDirection(bot);
        const r = await m.stairsDown(way.dir, c.mineY);
        top = r.top; bottom = r.bottom;
        if (m.stopWhy || bottom.y > c.mineY + 2) {
            book?.add({ top, bottom, y: bottom.y, dimension: dim, found: m.found });
            return `You dug stairs down to y ${bottom.y} but stopped: ${WHY[m.stopWhy] || m.stopWhy || 'you could not go deeper'}. You found ${m.summary()}.`;
        }
    }
    // 2. the main tunnel, with branches both ways
    const mainDir = pickDirection(bot, 5, { down: false }).dir;
    const len = Math.max(4, Math.min(48, Number(length) || c.mainLength));
    const branchPoints = [];
    let at = bot.entity.position.floored();
    for (let i = 0; i < len && !m.worry(); i++) {
        const went = await m.tunnel(mainDir, 1);
        if (!went) break;
        at = bot.entity.position.floored();
        if ((i + 1) % c.branchEvery === 0) branchPoints.push(at.clone());
    }
    for (const bp of branchPoints) {
        if (m.worry()) break;
        for (const side of [left(mainDir), right(mainDir)]) {
            if (m.worry()) break;
            await m.stand(bp);
            if (m.stopWhy) break;
            const was = m.stopWhy;
            await m.tunnel(side, c.branchLength);
            // lava or water at the end of one branch only ends that branch
            if (['lava', 'water', 'could not dig', 'hole', 'protected'].includes(m.stopWhy) && !was) m.stopWhy = null;
            await m.stand(bp);
        }
    }
    const why = m.stopWhy || m.worry();
    if (!['hurt', 'hungry'].includes(why)) await m.stand(bottom).catch(() => { });
    book?.add({ top, bottom, y: bottom.y, dimension: dim, found: m.found });
    const end = why && why !== 'stopped' ? ` You stopped because ${WHY[why] || why}.` : '';
    const up = top.y !== bottom.y ? ` Your stairs back up start at ${top.x}, ${top.y}, ${top.z}.` : '';
    const what = nether ? 'You dug for ancient debris' : 'You branch mined';
    return `${what} at y ${bottom.y}: ${m.dug} blocks dug, and you found ${m.summary()}.${end}${up}`;
}

export async function leaveMine(agent, skills, book) {
    const bot = agent.bot;
    const m = book.nearest(bot.entity.position, bot.game?.dimension);
    if (!m) return 'You have not dug a mine yet.';
    const ok = await skills.goToPosition(bot, m.top.x + 0.5, m.top.y, m.top.z + 0.5, 1);
    return ok ? 'You climbed back up out of your mine.' : 'You could not find the way back up your stairs.';
}

export const MINING_HINT = 'Mining: !branchMine digs stairs down to y -53 (never straight down), a tunnel with side branches, torches as you go and every ore in the walls, and stops at lava, water, bedrock, when you are hurt or hungry. Take an iron pickaxe (diamonds need iron or better), torches, food and spare blocks. !leaveMine climbs back up your stairs. In the Nether, !mineAncientDebris does the same at y 15 for ancient debris (needs a diamond pickaxe); smelt it into netherite scrap.';

export function miningCommands({ getBook, getSkills, isProtectedPos, cfg = DEFAULTS }) {
    const c = { ...DEFAULTS, ...cfg };
    const run = async (agent, label, fn, minutes = c.maxMinutes) => {
        let out = null;
        const r = await agent.actions.runAction(label, async () => { out = await fn(() => !!agent.bot.interrupt_code); }, { timeout: minutes });
        if (r?.interrupted && !r?.timedout) return;
        if (r?.timedout) return 'That took a long time, so you stopped mining.';
        return out ?? r?.message;
    };
    return [{
        name: '!branchMine',
        description: 'Mine for diamonds and ores the safe way: stairs down to y -53, a straight tunnel with side branches, torches and ores on the way. Needs a pickaxe (iron or better for diamonds), at least 6 torches, food.',
        params: { 'length': { type: 'int', description: 'How long the main tunnel is, 4 to 48 blocks (16 is a good start).', domain: [4, 49] } },
        perform: async (agent, length) => {
            const note = bestPick(agent.bot) && !canMineDiamonds(agent.bot) ? 'Your pickaxe can\'t mine diamonds (they need iron or better), but you went anyway for the other ores. ' : '';
            const r = await run(agent, 'action:branchMine', i => branchMine(agent, getSkills(), getBook(), { length, interrupted: i, cfg: c, isProtected: isProtectedPos }));
            return r && note + r;
        }
    }, {
        name: '!mineAncientDebris',
        description: 'In the Nether: dig stairs down to y 15 and tunnels with side branches for ancient debris, the way to netherite. Stops at lava. Needs a diamond pickaxe, food and spare netherrack or cobblestone. Wear gold.',
        params: { 'length': { type: 'int', description: 'How long the main tunnel is, 4 to 48 blocks (24 is a good start).', domain: [4, 49] } },
        perform: (agent, length) => run(agent, 'action:mineAncientDebris', i => branchMine(agent, getSkills(), getBook(), { length, interrupted: i, cfg: c, isProtected: isProtectedPos, nether: true }))
    }, {
        name: '!leaveMine',
        description: 'Walk back up the stairs of your nearest mine to the top.',
        perform: agent => run(agent, 'action:leaveMine', () => leaveMine(agent, getSkills(), getBook()), 6)
    }];
}
