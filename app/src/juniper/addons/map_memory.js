// Map memory: places Juniper has found, with coordinates, kept across
// restarts. Every few seconds he glances around for ores worth remembering,
// portals, spawners, villages and caves. His home and chests come from their
// own memories. Places also go into Mindcraft's saved places, so he can walk
// back with !goToRememberedPlace("name").
//   bots/<name>/places.json
import path from 'node:path';
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';

export const DEFAULTS = { enabled: true, scanSeconds: 15, scanRadius: 24, maxPlaces: 200, inPrompt: 6 };

// block -> [kind, how close two finds must be to count as one place]
const BLOCKS = {
    diamond_ore: ['diamonds', 8], deepslate_diamond_ore: ['diamonds', 8],
    iron_ore: ['iron', 10], deepslate_iron_ore: ['iron', 10],
    gold_ore: ['gold', 10], deepslate_gold_ore: ['gold', 10], nether_gold_ore: ['nether gold', 12],
    emerald_ore: ['emeralds', 10], deepslate_emerald_ore: ['emeralds', 10],
    lapis_ore: ['lapis', 10], deepslate_lapis_ore: ['lapis', 10],
    redstone_ore: ['redstone', 10], deepslate_redstone_ore: ['redstone', 10],
    ancient_debris: ['ancient debris', 8],
    obsidian: ['obsidian', 16],
    nether_portal: ['nether portal', 12], end_portal_frame: ['end portal', 24],
    spawner: ['spawner', 12], bell: ['village', 64],
    trial_spawner: ['trial chamber', 40], vault: ['trial chamber', 40],
    suspicious_sand: ['buried ruins', 24], suspicious_gravel: ['buried ruins', 24],
    tripwire_hook: ['jungle temple', 24], chiseled_sandstone: ['desert temple', 24],
    cobweb: ['mineshaft', 40],
    nether_brick_fence: ['nether fortress', 64], nether_bricks: ['nether fortress', 64],
    gilded_blackstone: ['bastion', 64], polished_blackstone_bricks: ['bastion', 64],
    crying_obsidian: ['ruined portal', 24],
    end_gateway: ['end gateway', 16], purpur_block: ['end city', 64],
    bee_nest: ['bees', 24], conduit: ['conduit', 16], beacon: ['beacon', 16], lodestone: ['lodestone', 8],
    cave_air: ['cave', 48],
};
const STRUCTURES = new Set(['trial chamber', 'buried ruins', 'jungle temple', 'desert temple', 'mineshaft', 'spawner', 'village', 'nether fortress', 'bastion', 'ruined portal', 'end city', 'stronghold']);
const COMMON = new Set(['iron', 'redstone', 'lapis', 'gold', 'obsidian']); // keep fewer of these

const normDim = d => String(d || 'overworld').replace(/^minecraft:/, '');
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

export class MapMemory {
    constructor(botDir, cfg = {}, { now = () => Date.now() } = {}) {
        this.cfg = { ...DEFAULTS, ...cfg };
        this.file = path.join(botDir, 'places.json');
        this.now = now;
        this.places = [];
        try { if (existsSync(this.file)) this.places = JSON.parse(readFileSync(this.file, 'utf8')); } catch { this.places = []; }
        if (!Array.isArray(this.places)) this.places = [];
        this.dirty = false;
    }

    save() {
        if (!this.dirty) return;
        mkdirSync(path.dirname(this.file), { recursive: true });
        const tmp = this.file + '.tmp';
        writeFileSync(tmp, JSON.stringify(this.places, null, 1));
        renameSync(tmp, this.file);
        this.dirty = false;
    }

    // Add or refresh a place. Returns { place, isNew }.
    note(kind, pos, dimension = 'overworld', { merge = 12, count = 1, label = '' } = {}) {
        const dim = normDim(dimension);
        const p = { x: Math.round(pos.x), y: Math.round(pos.y), z: Math.round(pos.z) };
        const at = new Date(this.now()).toISOString();
        const old = this.places.find(q => q.kind === kind && q.dimension === dim && dist(q, p) <= merge);
        if (old) {
            old.seen = at;
            if (count > (old.count || 1)) old.count = count;
            this.dirty = true;
            return { place: old, isNew: false };
        }
        const same = this.places.filter(q => q.kind === kind).length;
        const name = (kind.replace(/\s+/g, '_') + (same ? '_' + (same + 1) : '')).slice(0, 30);
        const place = { name, kind, ...p, dimension: dim, found: at, seen: at, count, label: String(label || '').slice(0, 60) };
        this.places.push(place);
        this.trim();
        this.dirty = true;
        return { place, isNew: true };
    }

    forget(name) {
        const i = this.places.findIndex(q => q.name === name);
        if (i < 0) return false;
        this.places.splice(i, 1); this.dirty = true; this.save();
        return true;
    }

    trim() {
        if (this.places.length <= this.cfg.maxPlaces) return;
        // drop common ore spots first, oldest first
        const order = [...this.places].sort((a, b) => (COMMON.has(b.kind) - COMMON.has(a.kind)) || String(a.seen).localeCompare(String(b.seen)));
        const drop = new Set(order.slice(0, this.places.length - this.cfg.maxPlaces));
        this.places = this.places.filter(q => !drop.has(q));
    }

    nearest(pos, dimension = 'overworld', n = this.cfg.inPrompt, filter = () => true) {
        const dim = normDim(dimension);
        return this.places.filter(q => q.dimension === dim && filter(q))
            .map(q => ({ q, d: pos ? dist(q, pos) : 0 })).sort((a, b) => a.d - b.d).slice(0, n);
    }

    has(kind, dimension = null) { return this.places.some(q => q.kind === kind && (!dimension || q.dimension === normDim(dimension))); }

    // One glance around. bot needs findBlocks/blockAt/entities. Returns new places.
    scan(bot, registry = bot.registry) {
        if (!bot?.entity) return [];
        const dim = bot.game?.dimension;
        const idOf = n => registry.blocksByName[n]?.id;
        const ids = Object.keys(BLOCKS).filter(n => n !== 'cave_air').map(idOf).filter(id => id != null);
        // count: 60 can fill up with one kind; structures get their own look
        const found = [];
        let positions = [];
        try { positions = bot.findBlocks({ matching: ids, maxDistance: this.cfg.scanRadius, count: 60 }); } catch { positions = []; }
        const structIds = Object.keys(BLOCKS).filter(n => STRUCTURES.has(BLOCKS[n][0])).map(idOf).filter(id => id != null);
        if (structIds.length) { try { positions = positions.concat(bot.findBlocks({ matching: structIds, maxDistance: this.cfg.scanRadius, count: 40 })); } catch { } }
        // Caves on their own, so lots of cave air never crowds out the ores.
        const caveId = idOf('cave_air');
        if (caveId != null) {
            try { positions = positions.concat(bot.findBlocks({ matching: caveId, maxDistance: 16, count: 20 })); } catch { }
        }
        const groups = new Map(), seen = new Set();
        for (const pos of positions) {
            const k = `${pos.x},${pos.y},${pos.z}`;
            if (seen.has(k)) continue;
            seen.add(k);
            const b = bot.blockAt(pos);
            const spec = b && BLOCKS[b.name];
            if (!spec) continue;
            const [kind, merge] = spec;
            if (!groups.has(kind)) groups.set(kind, { merge, list: [] });
            groups.get(kind).list.push(pos);
        }
        for (const [kind, { merge, list }] of groups) {
            if (kind === 'cave' && list.length < 12) continue; // a few pockets of cave air are not a cave
            if (kind === 'obsidian' && list.length < 4) continue;
            // a few of these turn up in builds or by chance; a real structure has many
            if (kind === 'desert temple' && list.length < 4) continue;
            if (kind === 'mineshaft' && list.length < 5) continue;
            if ((kind === 'nether fortress' || kind === 'bastion') && list.length < 6) continue;
            // the closest block of the group stands for it
            const here = bot.entity.position;
            const best = list.reduce((a, b) => (a.distanceTo(here) <= b.distanceTo(here) ? a : b));
            const r = this.note(kind, best, dim, { merge, count: list.length });
            if (r.isNew) found.push(r.place);
        }
        // Ore he mined out (or a portal that was broken): gone when he is close and it is not there any more.
        const me = bot.entity.position;
        const GONE = new Set(['diamonds', 'iron', 'gold', 'nether gold', 'emeralds', 'lapis', 'redstone', 'ancient debris', 'obsidian', 'nether portal', 'spawner']);
        const before = this.places.length;
        this.places = this.places.filter(q => {
            if (!GONE.has(q.kind) || q.dimension !== normDim(dim) || dist(q, me) > Math.min(12, this.cfg.scanRadius - 4)) return true;
            const g = groups.get(q.kind);
            return !!g && g.list.some(b => dist(b, q) <= g.merge);
        });
        if (this.places.length !== before) this.dirty = true;
        // Villages: villagers count too (bells are not always in sight).
        const villagers = Object.values(bot.entities || {}).filter(e => e?.name === 'villager' && e.position && e.position.distanceTo(bot.entity.position) < 48);
        if (villagers.length >= 2) {
            const r = this.note('village', villagers[0].position, dim, { merge: 64, count: villagers.length });
            if (r.isNew) found.push(r.place);
        }
        this.save();
        return found;
    }

    // Short lines for his prompt: the nearest places, plus home and chests.
    promptLine(pos, dimension, { home = null } = {}) {
        const near = this.nearest(pos, dimension);
        const parts = near.map(({ q, d }) => `${q.kind} "${q.name}" ${Math.round(d)} blocks away (${q.x}, ${q.y}, ${q.z})`);
        if (home && normDim(home.dimension) === normDim(dimension) && pos) parts.unshift(`home ${Math.round(dist(home, pos))} blocks away (${home.x}, ${home.y}, ${home.z})`);
        if (!parts.length) return '';
        return `Places you know, nearest first (walk back with !goToRememberedPlace("name"), !map lists all): ${parts.join('; ')}.`;
    }

    listText(pos, dimension, extra = []) {
        const all = this.nearest(pos, dimension, 40);
        const other = this.places.filter(q => q.dimension !== normDim(dimension));
        if (!all.length && !other.length && !extra.length) return 'You have not found any places worth remembering yet. Explore and they are noted as you go.';
        const lines = [...extra, ...all.map(({ q, d }) => `- ${q.kind} "${q.name}" at ${q.x}, ${q.y}, ${q.z} (${Math.round(d)} blocks away${q.count > 1 ? `, ${q.count} blocks seen` : ''})`)];
        if (other.length) lines.push(`Also ${other.length} places in other dimensions: ` + other.slice(0, 8).map(q => `${q.kind} "${q.name}" (${q.dimension})`).join(', '));
        return 'Places you know:\n' + lines.join('\n');
    }
}

// Glance around every few seconds; new places go into his saved places and day log.
export function startMapMemory(agent, map, { dayLog = null } = {}) {
    const bot = agent.bot;
    const tick = () => {
        try {
            const found = map.scan(bot);
            for (const p of found) {
                try { agent.memory_bank?.rememberPlace(p.name, p.x, p.y, p.z); } catch { }
                try { dayLog?.record('system', `Juniper found ${p.kind === 'cave' ? 'a cave' : p.kind === 'village' ? 'a village' : p.kind} at ${p.x}, ${p.y}, ${p.z} and remembered it as "${p.name}".`); } catch { }
                console.log(`[juniper] map: found ${p.kind} at ${p.x} ${p.y} ${p.z}`);
            }
        } catch (err) { console.warn('[juniper] map scan error:', err.message); }
    };
    const timer = setInterval(tick, map.cfg.scanSeconds * 1000);
    timer.unref?.();
    bot.once('end', () => clearInterval(timer));
    // Places from before a restart are walkable again with !goToRememberedPlace.
    try { for (const p of map.places) if (!agent.memory_bank?.recallPlace(p.name)) agent.memory_bank?.rememberPlace(p.name, p.x, p.y, p.z); } catch { }
    return timer;
}

export function mapCommands(getMap, getExtra = () => []) {
    return [{
        name: '!map',
        description: 'List the places you have found and remembered (ores, caves, villages, portals, spawners) with how far away they are.',
        perform: async function (agent) {
            const map = getMap();
            if (!map) return 'Your map memory is off.';
            return map.listText(agent.bot.entity?.position, agent.bot.game?.dimension, getExtra(agent));
        }
    }, {
        name: '!forgetPlace',
        description: 'Forget a place on your map, for example ore you have mined out or a place that is gone.',
        params: { 'name': { type: 'string', description: 'The place name from !map.' } },
        perform: async function (agent, name) {
            const map = getMap();
            if (!map) return 'Your map memory is off.';
            return map.forget(String(name || '').trim()) ? `Forgot "${name}".` : `There is no place called "${name}" on your map.`;
        }
    }];
}
