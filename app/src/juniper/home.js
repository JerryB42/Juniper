// Juniper's home and the ground around it.
// Kai's base was getting holes dug next to it, dirt and cobble pillars left
// standing, and piles everywhere. Now, within the home radius:
//  - he never digs natural ground (dirt, grass, stone, sand...) to collect it
//    or to path through it; he fetches those from farther away
//  - the pathfinder avoids building dirt/cobble towers and bridges there
//  - a direct dig of that ground (from code he writes) is refused with a note
// Blocks he placed himself can still be broken, so he can tidy up, and the
// blueprint builder may clear its own build site.
// Home is set with !setHome, or automatically the first night he sleeps in a bed.
import pf from 'mineflayer-pathfinder';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'fs';
import path from 'path';

const GROUND = new Set([
    'dirt', 'grass_block', 'coarse_dirt', 'rooted_dirt', 'podzol', 'mycelium', 'dirt_path', 'farmland', 'mud',
    'stone', 'granite', 'diorite', 'andesite', 'deepslate', 'tuff', 'calcite', 'sand', 'red_sand', 'gravel',
    'clay', 'sandstone', 'red_sandstone', 'terracotta', 'snow_block', 'moss_block',
]);
// Stone is what he needs most, so it is only off limits right next to home and
// near the surface; farther out or deeper down he may mine it (in the snowy
// taiga all stone was within the full radius, and stone mining kept failing).
const STONE = new Set(['stone', 'granite', 'diorite', 'andesite', 'deepslate', 'tuff', 'calcite']);
const STONE_RADIUS = 12;
const STONE_DEPTH = 3;
const DEFAULT_RADIUS = 24;
const PLACE_AVOID_WEIGHT = 100;

export class HomeZone {
    constructor(file, { getDimension = () => 'overworld', isBuilding = () => false } = {}) {
        this.file = file;
        this.getDimension = getDimension;
        this.isBuilding = isBuilding;
        this.placed = new Set(); // positions of blocks he placed this session
        this.home = null;
        try { if (existsSync(file)) this.home = JSON.parse(readFileSync(file, 'utf8')); } catch { this.home = null; }
    }

    set(pos, dimension, radius = this.home?.radius || DEFAULT_RADIUS) {
        this.home = { x: Math.floor(pos.x), y: Math.floor(pos.y), z: Math.floor(pos.z), dimension, radius, set_at: new Date().toISOString() };
        mkdirSync(path.dirname(this.file), { recursive: true });
        writeFileSync(this.file, JSON.stringify(this.home, null, 2));
        return this.home;
    }

    inside(p) {
        const h = this.home;
        if (!h || !p) return false;
        if (h.dimension && normDim(this.getDimension()) !== normDim(h.dimension)) return false;
        const dx = p.x - h.x, dz = p.z - h.z;
        return dx * dx + dz * dz <= h.radius * h.radius && p.y >= h.y - 10 && p.y <= h.y + 40;
    }

    key(p) { return `${Math.floor(p.x)},${Math.floor(p.y)},${Math.floor(p.z)}`; }

    // true when this block is home ground he should leave alone
    protects(block) {
        if (!block || !GROUND.has(block.name)) return false;
        // mineflayer's findBlocks first asks about a block type with no place
        // (to skip whole chunk sections). That crashed here, so every search
        // for stone, dirt or sand failed and he couldn't see them at all.
        if (!block.position) return false;
        if (this.isBuilding()) return false;
        if (this.placed.has(this.key(block.position))) return false;
        if (!this.inside(block.position)) return false;
        if (STONE.has(block.name)) {
            const h = this.home, p = block.position;
            const dx = p.x - h.x, dz = p.z - h.z;
            return dx * dx + dz * dz <= STONE_RADIUS * STONE_RADIUS && p.y >= h.y - STONE_DEPTH;
        }
        return true;
    }

    whereInstead(name) {
        return STONE.has(name)
            ? `Mine ${name} at least ${STONE_RADIUS + 1} blocks from home, or in a cave or deeper down.`
            : `Get ${name} at least ${this.home.radius + 1} blocks from home.`;
    }
}

const normDim = d => String(d || 'overworld').replace(/^minecraft:/, '');

let patched = false;
// Extra rules from elsewhere (the helper plugin): block => true to leave it alone,
// pos => true to not place there.
export const breakGuards = [];
export const placeGuards = [];
let activeZone = null;

function patchMovements() {
    if (patched) return;
    patched = true;
    const Base = pf.Movements;
    class HomeMovements extends Base {
        constructor(...args) {
            super(...args);
            this.exclusionAreasPlace.push(block => (activeZone?.inside(block.position) && !activeZone.isBuilding()) ? PLACE_AVOID_WEIGHT : 0);
            this.exclusionAreasPlace.push(block => placeGuards.some(g => g(block.position)) ? PLACE_AVOID_WEIGHT * 10 : 0);
        }
        safeToBreak(block) {
            if (activeZone?.protects(block)) return false;
            if (breakGuards.some(g => g(block))) return false;
            return super.safeToBreak(block);
        }
    }
    pf.Movements = HomeMovements;
}

export async function installHomeZone(agent, botDir) {
    const bot = agent.bot;
    const zone = new HomeZone(path.join(botDir, 'home.json'), {
        getDimension: () => bot.game?.dimension,
        isBuilding: () => !!agent.juniperBuilding,
    });
    agent.juniperHome = zone;
    activeZone = zone;
    patchMovements();
    // existing Movements objects (set before this ran) get replaced on the next action
    try { bot.pathfinder?.setMovements?.(new pf.Movements(bot)); } catch { }

    bot.on('blockPlaced', (_old, block) => { if (block?.position) zone.placed.add(zone.key(block.position)); });

    const dig = bot.dig.bind(bot);
    bot.dig = async function (block, ...rest) {
        if (zone.protects(block)) {
            throw new Error(`That ${block.name} is the ground around your home, so you leave it alone. ${zone.whereInstead(block.name)}`);
        }
        return dig(block, ...rest);
    };

    bot.on('sleep', () => {
        if (!zone.home && bot.entity) {
            const h = zone.set(bot.entity.position, bot.game?.dimension);
            console.log(`[home] home set at his bed: ${h.x} ${h.y} ${h.z}`);
        }
    });
    return zone;
}

export function homeCommands() {
    return [
        {
            name: '!setHome',
            description: 'Mark where you are standing as your home (the middle of your base). You will not dig up the ground or leave pillars within about 24 blocks of it, so your base stays tidy.',
            perform: async function (agent) {
                const zone = agent.juniperHome;
                if (!zone || !agent.bot.entity) return 'You cannot set a home right now.';
                const h = zone.set(agent.bot.entity.position, agent.bot.game?.dimension);
                return `Home set at ${h.x}, ${h.y}, ${h.z}. You keep the ground within ${h.radius} blocks tidy.`;
            }
        },
        {
            name: '!home',
            description: 'Walk back to your home.',
            perform: async function (agent) {
                const h = agent.juniperHome?.home;
                if (!h) return 'You have no home set yet. Use !setHome when you are at your base.';
                const skills = await import('../agent/library/skills.js');
                await agent.actions.runAction('action:goHome', async () => {
                    await skills.goToPosition(agent.bot, h.x, h.y, h.z, 2);
                });
                return null;
            }
        },
    ];
}
