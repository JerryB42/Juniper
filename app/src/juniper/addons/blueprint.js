// Blueprints: the plan Juniper builds from.
// Pure logic, no Minecraft connection needed (so it can be tested on its own).
//
// A blueprint, as saved in bots/<name>/blueprints/<id>.json:
// {
//   "id": "cozy-cottage", "name": "Cozy cottage", "description": "...",
//   "request": "what Juniper asked for", "created": "ISO date",
//   "palette": { "P": "oak_planks", "S": "oak_stairs[facing=north,half=bottom]", ... },
//   "layers": [ ["PPPPP", "P...P", ...], ... ]   // layers[y][z][x]
// }
// y goes up (layer 0 sits on the ground), z goes north to south (row 0 is the
// north edge), x goes west to east (column 0 is the west edge). The front
// (where the door is) faces south, the last row. '.' means air (cleared) and
// ' ' means "leave whatever is there".

export const AIR = '.';
export const ANY = ' ';

export const DIR = {
    north: { x: 0, y: 0, z: -1 }, south: { x: 0, y: 0, z: 1 },
    east: { x: 1, y: 0, z: 0 }, west: { x: -1, y: 0, z: 0 },
    up: { x: 0, y: 1, z: 0 }, down: { x: 0, y: -1, z: 0 }
};
export const OPPOSITE = { north: 'south', south: 'north', east: 'west', west: 'east', up: 'down', down: 'up' };
const CLOCKWISE = { north: 'east', east: 'south', south: 'west', west: 'north' };
const COUNTER = { north: 'west', west: 'south', south: 'east', east: 'north' };

// mineflayer yaw for looking in each direction (yaw 0 looks north, -z).
export const YAW = { north: 0, west: Math.PI / 2, south: Math.PI, east: -Math.PI / 2 };
export const PITCH_DOWN = -1.35, PITCH_UP = 1.35;

// Blocks a blueprint may not use: liquids, gravity blocks, dangerous or admin blocks.
const FORBIDDEN = /^(water|lava|fire|soul_fire|bedrock|barrier|light|structure_block|structure_void|jigsaw|command_block|chain_command_block|repeating_command_block|spawner|trial_spawner|vault|end_portal|end_portal_frame|end_gateway|nether_portal|piston_head|moving_piston|tnt|sand|red_sand|gravel|suspicious_sand|suspicious_gravel|.*_concrete_powder|dragon_egg|anvil|chipped_anvil|damaged_anvil|pointed_dripstone|scaffolding|budding_amethyst|reinforced_deepslate|infested_.*|frosted_ice|bubble_column|kelp_plant|cave_vines.*|.*_portal|potted_.*|.*_cauldron|farmland|dirt_path)$/;

// Blocks that need clicking without sneaking would open instead of placing against.
export const INTERACTABLE = /door|gate|chest|barrel|furnace|smoker|crafting_table|_bed$|button|lever|anvil|enchanting_table|loom|stonecutter|grindstone|cartography|smithing|brewing|hopper|dispenser|dropper|shulker|note_block|repeater|comparator|cake|lectern|bell|composter|flower_pot|campfire|sign|jukebox|beacon|respawn_anchor|daylight_detector|crafter|decorated_pot|chiseled_bookshelf|cauldron|beehive|bee_nest|command_block|ender_chest|trapdoor/;

// Things you can place a block into without breaking them first.
export const REPLACEABLE = new Set(['air', 'cave_air', 'void_air', 'short_grass', 'grass', 'tall_grass', 'fern',
    'large_fern', 'dead_bush', 'vine', 'snow', 'water', 'seagrass', 'tall_seagrass', 'glow_lichen', 'light',
    'bush', 'short_dry_grass', 'tall_dry_grass', 'leaf_litter']);
export const isAirName = n => n === 'air' || n === 'cave_air' || n === 'void_air';

// Which way a block ends up facing, given how it was placed (vanilla rules).
//  look:     facing = the direction the player looks (stairs, doors, gates, beds)
//  opposite: facing = toward the player (chests, furnaces, pumpkins)
//  wall:     facing = away from the block it hangs on (wall torches, ladders, wall signs)
//  clockwise: anvils (not used, anvils are forbidden) - kept for completeness
export function facingRule(name) {
    if (/_stairs$|_door$|_fence_gate$|_bed$|^campfire$|^soul_campfire$/.test(name)) return 'look';
    if (/(^|_)chest$|furnace$|^smoker$|^carved_pumpkin$|^jack_o_lantern$|^lectern$|^loom$|^stonecutter$|^beehive$|^bee_nest$|^repeater$|^comparator$|_glazed_terracotta$|^chiseled_bookshelf$|^end_portal_frame$|^vault$|^crafter$/.test(name)) return 'opposite';
    if (/wall_torch$|^ladder$|_wall_sign$|_wall_hanging_sign$|_wall_banner$|_wall_head$|_wall_skull$|^tripwire_hook$|_trapdoor$|_wall_fan$/.test(name)) return 'wall';
    if (/_button$|^lever$|^grindstone$/.test(name)) return 'face';
    return null;
}

// Parts the game places by itself, so the builder skips them.
export function isAutoPart(name, props) {
    if (/_door$/.test(name) && props.half === 'upper') return true;
    if (/_bed$/.test(name) && props.part === 'head') return true;
    if (props.half === 'upper' && /^(tall_grass|large_fern|sunflower|lilac|rose_bush|peony|pitcher_plant|tall_seagrass)$/.test(name)) return true;
    return false;
}

// Properties worth checking after placing. The rest (stair shape, fence
// connections, waterlogged, door hinge and open) the game decides by itself.
const CHECK_KEYS = ['facing', 'half', 'type', 'axis', 'hanging', 'face'];

export function parseState(text) {
    const s = String(text || '').trim().toLowerCase().replace(/^minecraft:/, '');
    const m = s.match(/^([a-z0-9_]+)\s*(?:\[(.*)\])?$/);
    if (!m) return null;
    const props = {};
    if (m[2]) {
        for (const part of m[2].split(',')) {
            const [k, v] = part.split('=').map(t => (t || '').trim());
            if (k && v) props[k] = v;
        }
    }
    return { name: m[1], props };
}

export function stateString(name, props = {}) {
    const keys = Object.keys(props);
    return keys.length ? `${name}[${keys.map(k => `${k}=${props[k]}`).join(',')}]` : name;
}

// Item that places a block.
export function itemForBlock(name, registry) {
    const map = {
        wall_torch: 'torch', soul_wall_torch: 'soul_torch', redstone_wall_torch: 'redstone_torch',
        copper_wall_torch: 'copper_torch', redstone_wire: 'redstone', tripwire: 'string'
    };
    let item = map[name] || name;
    if (!map[name]) item = item.replace(/_wall_hanging_sign$/, '_hanging_sign').replace(/_wall_sign$/, '_sign')
        .replace(/_wall_banner$/, '_banner').replace(/_wall_head$/, '_head').replace(/_wall_skull$/, '_skull')
        .replace(/_wall_fan$/, '_fan');
    if (registry && !registry.itemsByName[item]) return null;
    return item;
}

// Check and clean a design. Returns { blueprint, problems } where problems
// lists palette entries that had to be dropped.
export function normalizeBlueprint(raw, registry, limits = {}) {
    const maxX = limits.maxSize || 16, maxZ = limits.maxSize || 16, maxY = limits.maxHeight || 16;
    const problems = [];
    if (!raw || typeof raw !== 'object') throw new Error('the design is not an object');
    const palette = {};
    const rawPalette = raw.palette && typeof raw.palette === 'object' ? raw.palette : {};
    for (const [key, value] of Object.entries(rawPalette)) {
        if (typeof key !== 'string' || key.length !== 1 || key === AIR || key === ANY) {
            problems.push(`palette key "${key}" must be one character other than "." and space`);
            continue;
        }
        const st = parseState(value);
        if (!st) { problems.push(`"${value}" is not a block`); continue; }
        if (isAirName(st.name)) { palette[key] = { name: 'air', props: {} }; continue; }
        const block = registry ? registry.blocksByName[st.name] : { name: st.name };
        if (!block) { problems.push(`"${st.name}" is not a Minecraft block`); continue; }
        if (FORBIDDEN.test(st.name)) { problems.push(`"${st.name}" can't be used in a build`); continue; }
        if (!itemForBlock(st.name, registry)) { problems.push(`"${st.name}" has no item to place it with`); continue; }
        // Keep only properties the block really has, with allowed values.
        const props = {};
        const states = block.states || [];
        for (const [k, v] of Object.entries(st.props)) {
            const def = states.find(s => s.name === k);
            if (registry && !def) continue;
            if (def && def.type === 'enum' && Array.isArray(def.values) && !def.values.includes(v)) continue;
            if (def && def.type === 'bool' && v !== 'true' && v !== 'false') continue;
            props[k] = v;
        }
        palette[key] = { name: st.name, props };
    }

    if (!Array.isArray(raw.layers) || raw.layers.length === 0) throw new Error('the design has no layers');
    const layers = raw.layers.slice(0, maxY).map(layer => {
        const rows = Array.isArray(layer) ? layer : typeof layer === 'string' ? layer.split('\n') : [];
        return rows.map(r => String(r ?? ''));
    });
    if (raw.layers.length > maxY) problems.push(`it was taller than ${maxY} layers, so the top was cut`);
    const depth = Math.min(maxZ, Math.max(...layers.map(l => l.length)));
    const width = Math.min(maxX, Math.max(...layers.flat().map(r => r.length)));
    if (!width || !depth) throw new Error('the design is empty');
    if (Math.max(...layers.map(l => l.length)) > maxZ || Math.max(...layers.flat().map(r => r.length)) > maxX)
        problems.push(`it was wider than ${maxX} blocks, so the edges were cut`);

    const unknown = new Set();
    const grid = layers.map(layer => {
        const out = [];
        for (let z = 0; z < depth; z++) {
            const row = layer[z] ?? '';
            let line = '';
            for (let x = 0; x < width; x++) {
                const c = row[x] ?? ANY;
                if (c === AIR || c === ANY || palette[c]) line += c;
                else { unknown.add(c); line += ANY; }
            }
            out.push(line);
        }
        return out;
    });
    if (unknown.size) problems.push(`unknown symbols ${[...unknown].map(c => JSON.stringify(c)).join(', ')} were left empty`);

    // Drop palette keys that map to air into '.'
    for (const [k, v] of Object.entries(palette)) {
        if (v.name === 'air') {
            for (const layer of grid) for (let z = 0; z < layer.length; z++) layer[z] = layer[z].replaceAll(k, AIR);
            delete palette[k];
        }
    }

    const name = String(raw.name || raw.title || 'build').trim().slice(0, 60) || 'build';
    const bp = {
        id: slugify(raw.id || name),
        name,
        description: String(raw.description || '').trim().slice(0, 400),
        palette: Object.fromEntries(Object.entries(palette).map(([k, v]) => [k, stateString(v.name, v.props)])),
        layers: grid
    };
    for (const extra of ['request', 'created', 'notes']) if (raw[extra]) bp[extra] = raw[extra];
    return { blueprint: bp, problems };
}

export function slugify(text) {
    return String(text || 'build').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '').slice(0, 40) || 'build';
}

export function dims(bp) {
    return { y: bp.layers.length, z: bp.layers[0].length, x: bp.layers[0][0].length };
}

// Rotate the blueprint a quarter turn clockwise (seen from above) `turns` times.
// Facing and axis properties turn with it.
export function rotate(bp, turns = 0) {
    turns = ((turns % 4) + 4) % 4;
    let out = bp;
    for (let t = 0; t < turns; t++) {
        const { x: W, z: D } = dims(out);
        const layers = out.layers.map(layer => {
            const rows = [];
            for (let z2 = 0; z2 < W; z2++) {        // new depth = old width
                let line = '';
                for (let x2 = 0; x2 < D; x2++) {    // new width = old depth
                    // new (x2, z2) comes from old (x, z) with x2 = D-1-z, z2 = x
                    line += layer[D - 1 - x2][z2];
                }
                rows.push(line);
            }
            return rows;
        });
        const palette = {};
        for (const [k, v] of Object.entries(out.palette)) {
            const st = parseState(v);
            const props = { ...st.props };
            if (CLOCKWISE[props.facing]) props.facing = CLOCKWISE[props.facing];
            if (props.axis === 'x') props.axis = 'z'; else if (props.axis === 'z') props.axis = 'x';
            if (props.rotation != null && /^\d+$/.test(props.rotation)) props.rotation = String((Number(props.rotation) + 4) % 16);
            for (const side of ['north', 'east', 'south', 'west']) delete props[side]; // connections recompute
            palette[k] = stateString(st.name, props);
        }
        out = { ...out, layers, palette };
    }
    return out;
}

// Turns needed so the front (south in the design) faces `dir`.
export function turnsToFace(dir) {
    return { south: 0, west: 1, north: 2, east: 3 }[dir] ?? 0;
}

export function rotateDir(dir, turns) {
    let d = dir;
    for (let i = 0; i < (((turns % 4) + 4) % 4); i++) d = CLOCKWISE[d] || d;
    return d;
}
export { CLOCKWISE, COUNTER };

// All cells, in blueprint coordinates. kind: 'air' | 'block'
export function cells(bp) {
    const out = [];
    const pal = {};
    for (const [k, v] of Object.entries(bp.palette)) pal[k] = parseState(v);
    bp.layers.forEach((layer, y) => layer.forEach((row, z) => {
        for (let x = 0; x < row.length; x++) {
            const c = row[x];
            if (c === ANY) continue;
            if (c === AIR) { out.push({ x, y, z, kind: 'air' }); continue; }
            const st = pal[c];
            if (!st) continue;
            out.push({ x, y, z, kind: 'block', key: c, name: st.name, props: st.props, auto: isAutoPart(st.name, st.props) });
        }
    }));
    // The space above a door is the door's top half: the game fills it.
    const at = new Map(out.map(c => [`${c.x},${c.y},${c.z}`, c]));
    for (const c of out) {
        if (c.kind !== 'block' || c.auto || !/_door$/.test(c.name) || /trapdoor/.test(c.name)) continue;
        const above = at.get(`${c.x},${c.y + 1},${c.z}`);
        if (above && above.kind === 'air') above.auto = true;
    }
    return out;
}

// Items needed for the blocks that are not already right.
export function materials(cellList, registry, isDone = () => false) {
    const need = {};
    for (const c of cellList) {
        if (c.kind !== 'block' || c.auto || isDone(c)) continue;
        const item = itemForBlock(c.name, registry);
        if (!item) continue;
        const n = /_slab$/.test(c.name) && c.props.type === 'double' ? 2 : 1;
        need[item] = (need[item] || 0) + n;
    }
    return need;
}

export function missingFrom(need, have) {
    const missing = {};
    for (const [item, n] of Object.entries(need)) {
        const short = n - (have[item] || 0);
        if (short > 0) missing[item] = short;
    }
    return missing;
}

export function describeItems(counts, limit = 12) {
    const entries = Object.entries(counts).sort((a, b) => b[1] - a[1]);
    const parts = entries.slice(0, limit).map(([k, v]) => `${v} ${k}`);
    if (entries.length > limit) parts.push(`and ${entries.length - limit} more kinds`);
    return parts.join(', ');
}

// Does a world block match the planned cell?
export function matches(cell, block) {
    if (!block) return false;
    if (cell.kind === 'air') return REPLACEABLE.has(block.name) || isAirName(block.name);
    if (block.name !== cell.name) {
        if (cell.name === 'dirt' && block.name === 'grass_block') return true;
        return false;
    }
    const want = cell.props || {};
    let have = {};
    try { have = typeof block.getProperties === 'function' ? block.getProperties() : (block.properties || {}); } catch { have = {}; }
    for (const k of CHECK_KEYS) {
        if (want[k] == null || have[k] == null) continue;
        if (k === 'facing' && !facingRule(cell.name) && !/_stairs$|_slab$/.test(cell.name)) continue; // unknown rule, don't fight
        if (String(have[k]) !== String(want[k])) return false;
    }
    return true;
}

// A compact text picture of the blueprint for prompts and logs.
export function render(bp) {
    const legend = Object.entries(bp.palette).map(([k, v]) => `${k}=${v}`).join(', ');
    const body = bp.layers.map((layer, y) => `layer ${y}:\n` + layer.join('\n')).join('\n');
    return `${bp.name} (${dims(bp).x} wide, ${dims(bp).z} deep, ${dims(bp).y} tall)\npalette: ${legend}\n${body}`;
}
