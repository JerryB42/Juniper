// What Juniper can see around him, so he isn't blind.
//
// Kai: "if stone is right in front of him he's blind" and "give him a lot more
// information when he decides to do something, as many blocks as possible".
//
//  - scanAround() reads the loaded world around him straight from the chunk
//    data: 48 blocks out each way, 32 down and 24 up. Whole sections of air or
//    of one block are counted without looking at each block, and it pauses
//    between columns so the game connection never stalls. It runs again when
//    he has walked 6 blocks or after 20 seconds, never more often.
//  - aroundText() turns that into a short list by kind (ores, wood, stone and
//    ground, water and lava, useful blocks, food), each with how many there are
//    and where the nearest one is. It goes into every decision, in a part of
//    the prompt that is cached while it doesn't change, so it costs little.
//  - frontText() is what is right in front of him and at his feet, fresh
//    every time.
//  - collectWrapper() makes !collectBlocks use what is really there: the
//    nearest of the kind he asked for, a close variant when there is none (no
//    stone, but deepslate; no oak, but birch), and a plain reason when the
//    only ones nearby are the ground around his home.
import { Vec3 } from 'vec3';

export const SCAN = { radius: 48, below: 32, above: 24, moveBlocks: 6, maxAgeMs: 20_000 };

const AIR = /^(air|cave_air|void_air)$/;
const SKIP_OTHER = /^(air|cave_air|void_air|bedrock|short_grass|tall_grass|fern|large_fern|dead_bush|vine|.*_leaves|seagrass|tall_seagrass|kelp_plant|bubble_column|light)$/;

export const KINDS = [
    { title: 'Ores', test: n => /_ore$|^ancient_debris$|^raw_\w+_block$/.test(n) },
    { title: 'Wood', test: n => /_log$|_stem$|^bamboo_block$/.test(n) && !/^stripped_/.test(n) },
    { title: 'Stone and ground', test: n => /^(stone|cobblestone|mossy_cobblestone|deepslate|cobbled_deepslate|granite|diorite|andesite|tuff|calcite|dripstone_block|dirt|grass_block|coarse_dirt|rooted_dirt|podzol|mycelium|mud|clay|sand|red_sand|gravel|sandstone|red_sandstone|terracotta|snow_block|snow|ice|packed_ice|blue_ice|netherrack|blackstone|basalt|soul_sand|soul_soil|end_stone|obsidian|crying_obsidian|amethyst_block|budding_amethyst|glowstone|magma_block)$/.test(n) },
    { title: 'Water and lava', test: n => /^(water|lava)( \(still\))?$/.test(n) },
    { title: 'Useful', test: n => /^(crafting_table|furnace|blast_furnace|smoker|chest|trapped_chest|barrel|ender_chest|enchanting_table|anvil|chipped_anvil|damaged_anvil|smithing_table|brewing_stand|cauldron|water_cauldron|lava_cauldron|grindstone|stonecutter|loom|cartography_table|fletching_table|lectern|bookshelf|bell|composter|beehive|bee_nest|hay_block|spawner|trial_spawner|vault|nether_portal|end_portal_frame|end_portal|respawn_anchor|beacon|conduit|suspicious_sand|suspicious_gravel|decorated_pot|torch|wall_torch|lantern|campfire|.*_bed|.*_shulker_box|shulker_box|ladder|scaffolding)$/.test(n) },
    { title: 'Food and plants', test: n => /^(wheat|carrots|potatoes|beetroots|melon|pumpkin|carved_pumpkin|sugar_cane|sweet_berry_bush|cocoa|brown_mushroom|red_mushroom|bamboo|cactus|kelp|cave_vines_plant|cave_vines|nether_wart|chorus_flower|chorus_plant|dandelion|poppy|cornflower|oxeye_daisy|azure_bluet|allium|blue_orchid|lily_of_the_valley|.*_tulip|sunflower|lilac|rose_bush|peony|torchflower|pink_petals)$/.test(n) },
];

const wait = ms => new Promise(r => setTimeout(r, ms));

// stateId -> label ("stone", "water (still)") or null for air. Cached per registry.
const labelCache = new WeakMap();
function labeller(bot) {
    const reg = bot.registry;
    let m = labelCache.get(reg);
    if (!m) { m = new Map(); labelCache.set(reg, m); }
    return id => {
        let l = m.get(id);
        if (l !== undefined) return l;
        const b = reg.blocksByStateId?.[id];
        l = b?.name || null;
        if (l && AIR.test(l)) l = null;
        if (l === 'water' || l === 'lava') {
            // level 0 is a source block (one you can pick up with a bucket)
            const min = b.minStateId ?? id;
            if (id === min) l += ' (still)';
        }
        m.set(id, l);
        return l;
    };
}

// The one value of a single-block section, or undefined if it holds many kinds.
function singleValue(section) {
    const d = section?.data;
    if (!d) return undefined;
    if (d.constructor?.name === 'SingleValueContainer' && typeof d.value === 'number') return d.value;
    return undefined;
}
function sectionPalette(section) {
    const p = section?.data?.palette || section?.palette;
    return Array.isArray(p) ? p : null;
}

/** Reads the loaded blocks around him. Async: it yields between columns. */
export async function scanAround(bot, opts = {}) {
    const o = { ...SCAN, ...opts };
    const me = bot.entity.position.floored();
    const minY = Math.max(bot.game?.minY ?? -64, me.y - o.below);
    const maxY = Math.min((bot.game?.minY ?? -64) + (bot.game?.height ?? 384) - 1, me.y + o.above);
    const label = labeller(bot);
    const types = new Map();   // label -> { count, d2, x, y, z }
    const add = (name, n, x, y, z) => {
        const dx = x - me.x, dy = y - me.y, dz = z - me.z;
        const d2 = dx * dx + dy * dy + dz * dz;
        const t = types.get(name);
        if (!t) types.set(name, { count: n, d2, x, y, z });
        else { t.count += n; if (d2 < t.d2) { t.d2 = d2; t.x = x; t.y = y; t.z = z; } }
    };
    const x0 = me.x - o.radius, x1 = me.x + o.radius, z0 = me.z - o.radius, z1 = me.z + o.radius;
    let columns = 0, missing = 0;
    const started = Date.now();
    const v = new Vec3(0, 0, 0);
    const worldMinY = bot.game?.minY ?? -64;
    for (let cx = Math.floor(x0 / 16); cx <= Math.floor(x1 / 16); cx++) {
        for (let cz = Math.floor(z0 / 16); cz <= Math.floor(z1 / 16); cz++) {
            columns++;
            const col = bot.world?.getColumn?.(cx, cz);
            if (!col) { missing++; continue; }
            const bx0 = Math.max(x0, cx * 16), bx1 = Math.min(x1, cx * 16 + 15);
            const bz0 = Math.max(z0, cz * 16), bz1 = Math.min(z1, cz * 16 + 15);
            for (let sy = Math.floor((minY - worldMinY) / 16); sy <= Math.floor((maxY - worldMinY) / 16); sy++) {
                const section = col.sections?.[sy];
                const sy0 = Math.max(minY, worldMinY + sy * 16), sy1 = Math.min(maxY, worldMinY + sy * 16 + 15);
                if (sy1 < sy0) continue;
                if (col.sections && !section) continue;   // empty section: all air
                const single = singleValue(section);
                if (single !== undefined) {
                    const name = label(single);
                    if (!name) continue;
                    // the whole box is this block: count it, nearest point of the box
                    const n = (bx1 - bx0 + 1) * (sy1 - sy0 + 1) * (bz1 - bz0 + 1);
                    const clamp = (a, lo, hi) => Math.max(lo, Math.min(hi, a));
                    add(name, n, clamp(me.x, bx0, bx1), clamp(me.y, sy0, sy1), clamp(me.z, bz0, bz1));
                    continue;
                }
                const pal = sectionPalette(section);
                if (pal && pal.every(id => !label(id))) continue;   // only air
                for (let y = sy0; y <= sy1; y++) {
                    v.y = y;
                    for (let x = bx0; x <= bx1; x++) {
                        v.x = x - cx * 16;
                        for (let z = bz0; z <= bz1; z++) {
                            v.z = z - cz * 16;
                            const name = label(col.getBlockStateId(v));
                            if (name) add(name, 1, x, y, z);
                        }
                    }
                }
            }
            if (columns % 4 === 0) await wait(0);   // let the game connection breathe
        }
    }
    return { at: { x: me.x, y: me.y, z: me.z }, dimension: String(bot.game?.dimension || ''), at_ms: Date.now(), took_ms: Date.now() - started,
        columns, missing, types, opts: o };
}

const DIRS = ['south', 'south-west', 'west', 'north-west', 'north', 'north-east', 'east', 'south-east'];
export function direction(dx, dy, dz) {
    const flat = Math.hypot(dx, dz);
    const parts = [];
    if (flat >= 1) parts.push(DIRS[(Math.round(Math.atan2(-dx, dz) / (Math.PI / 4)) + 8) % 8]);
    if (Math.abs(dy) >= 2) parts.push(dy > 0 ? `${Math.round(dy)} up` : `${Math.round(-dy)} down`);
    return parts.join(', ') || 'right here';
}

export function roughCount(n) {
    if (n < 100) return String(n);
    const p = Math.pow(10, Math.floor(Math.log10(n)) - 1);
    return 'about ' + (Math.round(n / p) * p).toLocaleString('en-US');
}

/**
 * The scan as a short list for his prompt. maxPerKind keeps each kind short;
 * { compact: true } is the smaller version for the planning brain.
 */
export function aroundText(scan, { compact = false } = {}) {
    if (!scan) return '';
    const o = scan.opts || SCAN;
    const rows = [...scan.types.entries()].map(([name, t]) => ({ name, ...t, d: Math.sqrt(t.d2) }));
    const used = new Set();
    const line = r => {
        const d = Math.max(0, Math.round(r.d));
        const where = d <= 1 ? 'right next to you' : `nearest ${d} blocks away at ${r.x} ${r.y} ${r.z} (${direction(r.x - scan.at.x, r.y - scan.at.y, r.z - scan.at.z)})`;
        return `- ${r.name}: ${roughCount(r.count)}, ${where}`;
    };
    const out = [`WHAT IS AROUND YOU (the loaded world up to ${o.radius} blocks out, ${o.below} down and ${o.above} up, seen from ${scan.at.x} ${scan.at.y} ${scan.at.z}). ` +
        'Trust this list: these blocks are really there. !collectBlocks always goes to the nearest one of a kind; use the places here with !goToCoordinates.'];
    const perKind = compact ? 3 : 8;
    for (const k of KINDS) {
        const list = rows.filter(r => !used.has(r.name) && k.test(r.name)).sort((a, b) => a.d - b.d);
        if (!list.length) continue;
        list.forEach(r => used.add(r.name));
        // the closest few, plus the big ones he may want lots of
        const pick = list.slice(0, perKind);
        out.push(`${k.title}:`);
        for (const r of pick) out.push(line(r));
        if (list.length > pick.length) out.push(`- and ${list.length - pick.length} more kinds farther away (${list.slice(pick.length, pick.length + 6).map(r => r.name).join(', ')})`);
    }
    if (!compact) {
        const other = rows.filter(r => !used.has(r.name) && !SKIP_OTHER.test(r.name)).sort((a, b) => a.d - b.d).slice(0, 10);
        if (other.length) out.push('Other blocks close by: ' + other.map(r => `${r.name} (${Math.round(r.d)} away)`).join(', ') + '.');
    }
    if (scan.missing > scan.columns / 3) out.push('Part of the world around you has not loaded yet, so there may be more than this.');
    return out.join('\n');
}

/** What is right in front of him and at his feet, read fresh. */
export function frontText(bot) {
    try {
        const out = [];
        const look = bot.blockAtCursor?.(5);
        if (look && !AIR.test(look.name)) {
            const p = look.position, me = bot.entity.position;
            out.push(`You are looking at ${look.name} at ${p.x} ${p.y} ${p.z}, ${Math.round(me.distanceTo(p.offset(0.5, 0.5, 0.5)))} blocks away.`);
        }
        const f = bot.entity.position.floored();
        const yaw = bot.entity.yaw || 0;
        const dx = Math.round(-Math.sin(yaw)), dz = Math.round(-Math.cos(yaw));
        const ahead = [0, 1].map(dy => bot.blockAt(f.offset(dx, dy, dz))?.name).filter(n => n && !AIR.test(n));
        if (ahead.length) out.push(`In front of you (${direction(dx, 0, dz)}): ${[...new Set(ahead)].join(' and ')}.`);
        const under = bot.blockAt(f.offset(0, -1, 0))?.name;
        if (under) out.push(`You are standing on ${under}.`);
        return out.join(' ');
    } catch { return ''; }
}

/** Keeps one fresh scan for an agent. */
export class Senses {
    constructor(bot, opts = {}) { this.bot = bot; this.opts = { ...SCAN, ...opts }; this.scan = null; this.running = null; this.text = ''; this.compactText = ''; }
    stale() {
        const s = this.scan, p = this.bot.entity?.position;
        if (!s || !p) return true;
        if (s.dimension !== String(this.bot.game?.dimension || '')) return true;
        if (Date.now() - s.at_ms > this.opts.maxAgeMs) return true;
        return Math.hypot(p.x - s.at.x, p.y - s.at.y, p.z - s.at.z) >= this.opts.moveBlocks;
    }
    /** A fresh scan if the old one is stale; a scan already running is shared. */
    async refresh(force = false) {
        if (!this.bot.entity) return this.scan;
        if (!force && !this.stale()) return this.scan;
        if (!this.running) {
            this.running = scanAround(this.bot, this.opts).then(s => {
                this.scan = s;
                this.text = aroundText(s);
                this.compactText = aroundText(s, { compact: true });
                if (s.took_ms > 250) console.log(`[senses] the look around took ${s.took_ms} ms`);
                return s;
            }).catch(err => { console.warn('[senses] look around failed:', err.message); return this.scan; })
              .finally(() => { this.running = null; });
        }
        return this.running;
    }
    /** Nearest matching block from the last scan: { name, x, y, z, d } or null. */
    nearest(test) {
        if (!this.scan) return null;
        let best = null;
        for (const [name, t] of this.scan.types) if (test(name) && (!best || t.d2 < best.d2)) best = { name, ...t };
        return best ? { name: best.name, x: best.x, y: best.y, z: best.z, d: Math.sqrt(best.d2) } : null;
    }
}

// ------------------------------------------------------------ !collectBlocks
const LOG = /_log$/;
export function variantsOf(type) {
    const t = String(type || '');
    if (t === 'stone') return ['cobblestone', 'deepslate', 'cobbled_deepslate'];
    if (t === 'cobblestone') return ['stone', 'deepslate', 'cobbled_deepslate'];
    if (t === 'deepslate' || t === 'cobbled_deepslate') return ['stone', 'cobblestone'];
    if (t === 'dirt') return ['grass_block', 'coarse_dirt', 'rooted_dirt', 'podzol'];
    if (t === 'sand') return ['red_sand'];
    if (t === 'red_sand') return ['sand'];
    if (LOG.test(t) && !/^stripped_/.test(t)) return ['oak_log', 'birch_log', 'spruce_log', 'jungle_log', 'acacia_log', 'dark_oak_log', 'mangrove_log', 'cherry_log', 'pale_oak_log'].filter(n => n !== t);
    if (/_ore$/.test(t) && !/^deepslate_/.test(t)) return ['deepslate_' + t];
    if (/^deepslate_.*_ore$/.test(t)) return [t.replace(/^deepslate_/, '')];
    return [];
}

const NONE = /No (more )?\S+ nearby to collect/;

/**
 * Wraps !collectBlocks' perform(agent, type, num).
 * deps: senses(agent) -> Senses, homeProtects(agent, name) -> bool (some of
 * that kind near him is home ground), findNearest(bot, names, dist) -> block|null
 */
export function collectWrapper(orig, deps) {
    const wrapped = async function (agent, type, num, ...rest) {
        const bot = agent.bot;
        // a world that is still loading looks empty: give it a moment
        try {
            if (bot?.entity && !bot.world?.getColumnAt?.(bot.entity.position) && typeof bot.waitForChunksToLoad === 'function')
                await Promise.race([bot.waitForChunksToLoad(), wait(5000)]);
        } catch { }
        let used = type;
        let note = '';
        const has = name => { try { return !!deps.findNearest(bot, [name], 64); } catch { return false; } };
        if (!has(type) && !(type === 'cobblestone' && has('stone')) && !(type === 'dirt' && has('grass_block'))) {
            const alt = variantsOf(type).find(has);
            if (alt) { used = alt; note = `There is no ${type} close by, so you collected ${alt} instead, which is the nearest kind like it. `; }
        }
        let r = await orig.call(this, agent, used, num, ...rest);
        if (typeof r === 'string' && NONE.test(r) && deps.homeProtects?.(agent, used)) {
            r += ` The ${used} right around your home is the ground you keep tidy, so you skip it. ${agent.juniperHome?.whereInstead?.(used) || ''}`;
        } else if (typeof r === 'string' && NONE.test(r)) {
            try {
                const s = await deps.senses?.(agent)?.refresh(true);
                const near = s && deps.senses(agent).nearest(n => n === used || variantsOf(used).includes(n));
                if (near) r += ` You can see ${near.name} at ${near.x} ${near.y} ${near.z}, ${Math.round(near.d)} blocks away, but you couldn't get to it from here. Walk closer with !goToCoordinates first.`;
            } catch { }
        }
        return note + (typeof r === 'string' ? r : '');
    };
    wrapped.__juniper = true;
    return wrapped;
}
