// Trips: Juniper goes on adventures when he wants to, like a player does.
// He checks his bag (!packForTrip), sets out in a direction (!explore), and
// stops when he finds something worth a look, gets hurt or hungry, or it
// starts to get dark (he is a little scared of the dark). Then he chooses:
// look around, loot a chest in a ruin (!lootChest), head home (!home), or
// sleep out on his own bed and pick it up in the morning (!packUpBed).
// Places he finds go into his map memory as usual; the trip goes into his
// day log, so it turns up in his diary and dreams.
//   bots/<name>/trips.json   { current, history: [...] }
import path from 'node:path';
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import pf from 'mineflayer-pathfinder';
import Vec3 from 'vec3';

export const DEFAULTS = { enabled: true, maxDistance: 500, hop: 20, maxMinutes: 12, lowHealth: 8, lowFood: 6, homeMargin: 48 };

const S = Math.SQRT1_2;
export const DIRS = { north: [0, -1], south: [0, 1], east: [1, 0], west: [-1, 0], northeast: [S, -S], northwest: [-S, -S], southeast: [S, S], southwest: [-S, S] };
// worth stopping for when he walks past one
export const LANDMARKS = new Set(['village', 'trial chamber', 'desert temple', 'jungle temple', 'buried ruins', 'mineshaft', 'spawner', 'nether portal', 'end portal', 'diamonds', 'emeralds', 'cave']);
const CHESTS = /^(chest|trapped_chest|barrel)$/;
const normDim = d => String(d || 'overworld').replace(/^minecraft:/, '');

export function compass(dx, dz) {
    if (Math.hypot(dx, dz) < 1) return 'right here';
    const a = (Math.atan2(dx, -dz) * 180 / Math.PI + 360) % 360; // 0 = north, 90 = east
    return ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'][Math.round(a / 45) % 8];
}

export class TripLog {
    constructor(botDir, cfg = {}, { now = () => Date.now() } = {}) {
        this.cfg = { ...DEFAULTS, ...cfg };
        this.file = path.join(botDir, 'trips.json');
        this.now = now;
        this.current = null; this.history = [];
        try {
            if (existsSync(this.file)) { const d = JSON.parse(readFileSync(this.file, 'utf8')); this.current = d.current || null; this.history = Array.isArray(d.history) ? d.history : []; }
        } catch { }
    }
    save() {
        try {
            mkdirSync(path.dirname(this.file), { recursive: true });
            writeFileSync(this.file + '.tmp', JSON.stringify({ current: this.current, history: this.history }, null, 1));
            renameSync(this.file + '.tmp', this.file);
        } catch { }
    }
    start(goal, pos, dimension, { homeBed = null } = {}) {
        this.current = { goal: String(goal || 'look around').slice(0, 120), startedAt: new Date(this.now()).toISOString(), from: pos ? { x: Math.round(pos.x), y: Math.round(pos.y), z: Math.round(pos.z) } : null, dimension: normDim(dimension), farthest: 0, found: [], directions: [], homeBed };
        this.save();
        return this.current;
    }
    noteFound(text) { if (this.current && !this.current.found.includes(text)) { this.current.found.push(String(text).slice(0, 100)); this.current.found = this.current.found.slice(-20); this.save(); } }
    noteDistance(d) { if (this.current && d > this.current.farthest) { this.current.farthest = Math.round(d); this.save(); } }
    end(story = '', how = 'ended') {
        const t = this.current;
        if (!t) return null;
        const done = { ...t, endedAt: new Date(this.now()).toISOString(), how, story: String(story || '').slice(0, 300) };
        delete done.homeBed;
        this.history.push(done);
        this.history = this.history.slice(-30);
        this.current = null;
        this.save();
        return done;
    }
    recentDirections(n = 4) { return this.history.slice(-n).flatMap(t => t.directions || []); }

    promptLine(pos, home) {
        const t = this.current;
        if (!t) {
            const last = this.history.at(-1);
            return last ? `Your last trip: ${last.goal}${last.found?.length ? ` (you found ${last.found.slice(0, 3).join(', ')})` : ''}.` : '';
        }
        let where = '';
        if (home && pos) where = `, ${Math.round(Math.hypot(home.x - pos.x, home.z - pos.z))} blocks from home, which is to the ${compass(home.x - pos.x, home.z - pos.z)}`;
        return `You are on a trip (${t.goal})${where}.${t.found.length ? ` So far you found: ${t.found.slice(-4).join(', ')}.` : ''} Head back with !home when you like, and when the trip is over, sum it up with !endTrip("what happened").`;
    }
}

// What he is carrying for a trip, and what is missing.
export function packList(bot) {
    const items = bot.inventory.items();
    const n = re => items.filter(i => re.test(i.name)).reduce((a, i) => a + i.count, 0);
    const foods = bot.registry?.foodsByName || {};
    let food = 0, points = 0;
    for (const i of items) if (foods[i.name] && !/rotten_flesh|spider_eye|poisonous|pufferfish/.test(i.name)) { food += i.count; points += (foods[i.name].foodPoints || 2) * i.count; }
    const torches = n(/^torch$/), bed = items.find(i => /_bed$/.test(i.name));
    const weapon = items.find(i => /_(sword|axe)$/.test(i.name)), pick = items.find(i => /_pickaxe$/.test(i.name));
    const armor = [5, 6, 7, 8].filter(s => bot.inventory.slots?.[s]).length;
    const free = bot.inventory.emptySlotCount?.() ?? 0;
    const have = [], need = [];
    (food >= 8 && points >= 30 ? have : need).push(food ? `${food} food` : 'no food');
    (torches >= 16 ? have : need).push(`${torches} torches`);
    (bed ? have : need).push(bed ? 'a bed' : 'no bed');
    (weapon ? have : need).push(weapon ? `a ${weapon.name.replaceAll('_', ' ')}` : 'no sword');
    (pick ? have : need).push(pick ? `a ${pick.name.replaceAll('_', ' ')}` : 'no pickaxe');
    if (armor) have.push(`${armor} armor piece${armor > 1 ? 's' : ''} on`);
    (free >= 8 ? have : need).push(`${free} free slots`);
    const tips = [];
    if (food < 8 || points < 30) tips.push('cook some meat or bring bread');
    if (torches < 16) tips.push('craft torches from coal and sticks');
    if (!bed) tips.push('a bed (3 wool and 3 planks) lets you sleep out');
    if (!weapon) tips.push('craft a sword');
    if (!pick) tips.push('bring a pickaxe');
    if (free < 8) tips.push('put things you do not need in a chest');
    const life = `Health ${Math.round(bot.health ?? 20)}/20, hunger ${Math.round(bot.food ?? 20)}/20.`;
    return `You have: ${have.join(', ') || 'nothing useful'}. ${need.length ? `Missing or low: ${need.join(', ')}. Ideas: ${tips.join('; ')}.` : 'You are ready to go!'} ${life} You decide whether to set out now or get ready first.`;
}

async function eatSomething(bot, skills) {
    const foods = bot.registry?.foodsByName || {};
    const food = bot.inventory.items().filter(i => foods[i.name] && !/rotten_flesh|spider_eye|poisonous|pufferfish|golden_apple/.test(i.name))
        .sort((a, b) => (foods[b.name].foodPoints || 0) - (foods[a.name].foodPoints || 0))[0];
    if (!food) return false;
    try { await skills.consume(bot, food.name); return true; } catch { return false; }
}

// Chests out in the world that are not his or Kai's: far from home, never
// opened before, not protected, and nobody else around.
export function wildChests(bot, { home, chests, isProtected = () => false, homeFactor = 3, radius = 24 } = {}) {
    let pos = [];
    try { pos = bot.findBlocks({ matching: b => !!b && CHESTS.test(b.name), maxDistance: radius, count: 20 }); } catch { }
    const me = bot.entity.position;
    const others = Object.values(bot.players || {}).filter(p => p?.entity && p.username !== bot.username && p.entity.position.distanceTo(me) < 48);
    if (others.length) return [];
    return pos.map(p => bot.blockAt(p)).filter(b => {
        if (!b) return false;
        if (home && normDim(home.dimension) === normDim(bot.game?.dimension) && Math.hypot(b.position.x - home.x, b.position.z - home.z) < (home.radius || 24) * homeFactor) return false;
        if (chests?.chests?.[chests.key?.(b.position)]) return false;
        return !isProtected(b);
    }).sort((a, b) => me.distanceTo(a.position) - me.distanceTo(b.position));
}

export async function explore(agent, { direction, distance, log, map, home, skills, interrupted = () => false, dayLog = null }) {
    const bot = agent.bot, cfg = log.cfg;
    let name = String(direction || '').toLowerCase().replace(/[\s_-]+/g, '');
    if (!DIRS[name]) {
        if (name && !/^(any|random|anywhere|new|somewhere)$/.test(name)) return 'Pick a direction: north, south, east, west, northeast, northwest, southeast, southwest, or "any" for somewhere new.';
        const recent = new Set(log.recentDirections());
        const fresh = Object.keys(DIRS).filter(d => !recent.has(d));
        const pool = fresh.length ? fresh : Object.keys(DIRS);
        name = pool[Math.floor(Math.random() * pool.length)];
    }
    const [ux, uz] = DIRS[name];
    distance = Math.max(32, Math.min(cfg.maxDistance, Math.round(Number(distance) || 150)));
    if (!log.current) {
        log.start(`exploring ${name}`, bot.entity.position, bot.game?.dimension, { homeBed: agent.memory_bank?.recallPlace?.('bed') || null });
        try { dayLog?.record('system', `Juniper set out on a trip, exploring ${name}.`); } catch { }
    }
    if (!log.current.directions.includes(name)) { log.current.directions.push(name); log.save(); }
    const start = bot.entity.position.clone();
    const known = new Set((map?.places || []).map(p => p.name));
    let fails = 0, side = 0, stop = null, found = [];
    const overworld = normDim(bot.game?.dimension) === 'overworld';
    try { bot.pathfinder.setMovements(new pf.Movements(bot)); } catch { }
    for (; ;) {
        if (interrupted()) { stop = 'interrupted'; break; }
        const t = bot.time?.timeOfDay ?? 6000;
        if (overworld && t >= 11800 && t < 23200) { stop = 'dark'; break; }
        if ((bot.health ?? 20) <= cfg.lowHealth) { stop = 'hurt'; break; }
        if ((bot.food ?? 20) <= cfg.lowFood && !(await eatSomething(bot, skills))) { stop = 'hungry'; break; }
        if ((bot.food ?? 20) <= 14) await eatSomething(bot, skills);
        const p = bot.entity.position;
        const along = (p.x - start.x) * ux + (p.z - start.z) * uz;
        if (along >= distance - 3) { stop = 'done'; break; }
        const step = Math.min(along + cfg.hop, distance);
        const tx = start.x + ux * step - uz * side, tz = start.z + uz * step + ux * side;
        try {
            await Promise.race([
                bot.pathfinder.goto(new pf.goals.GoalNearXZ(Math.round(tx), Math.round(tz), 3)),
                new Promise((_, rej) => setTimeout(() => rej(new Error('slow')), 30_000)),
            ]);
            fails = 0;
        } catch {
            try { bot.pathfinder.stop(); } catch { }
            if (interrupted()) { stop = 'interrupted'; break; }
            fails++;
            side = [8, -8, 16, -16][fails - 1] ?? side;
            if (fails >= 4) { stop = 'blocked'; break; }
        }
        if (home && normDim(home.dimension) === normDim(bot.game?.dimension)) log.noteDistance(Math.hypot(bot.entity.position.x - home.x, bot.entity.position.z - home.z));
        try { map?.scan(bot); } catch { }
        found = (map?.places || []).filter(q => !known.has(q.name));
        if (found.some(q => LANDMARKS.has(q.kind))) { stop = 'found'; break; }
    }
    try { bot.pathfinder.stop(); } catch { }
    if (stop === 'interrupted') return null;
    const p = bot.entity.position;
    const walked = Math.round(Math.hypot(p.x - start.x, p.z - start.z));
    for (const q of found) log.noteFound(`${q.kind} at ${q.x}, ${q.z}`);
    const parts = [`You walked ${walked} blocks ${name}.`];
    if (found.length) parts.push(`You found: ${found.slice(0, 5).map(q => `${q.kind} "${q.name}" at ${q.x}, ${q.y}, ${q.z}`).join('; ')}.`);
    else parts.push('Nothing new to remember on the way.');
    const chests = wildChests(bot, { home, chests: agent.juniperChests });
    if (chests.length) parts.push(`There ${chests.length > 1 ? `are ${chests.length} chests` : 'is a chest'} nearby that nobody seems to use (!lootChest to look inside).`);
    parts.push({
        dark: 'It is getting dark. Put up your own bed if you have one (go to bed as usual; take it with you in the morning with !packUpBed), or head home with !home.',
        hurt: 'You are hurt. Back off, eat, and think about heading home with !home.',
        hungry: 'You are hungry and have nothing to eat. Find food or head home.',
        blocked: 'The way is blocked (water, cliffs or walls). Try another direction or go around.',
        found: 'You stopped to have a look. You choose what to do next: explore it, carry on, or head home.',
        done: 'You went as far as you planned. Carry on, look around, or head back.',
    }[stop] || '');
    if (home && normDim(home.dimension) === normDim(bot.game?.dimension)) {
        const d = Math.round(Math.hypot(home.x - p.x, home.z - p.z));
        parts.push(`Home is ${d} blocks to the ${compass(home.x - p.x, home.z - p.z)}.`);
    }
    return parts.filter(Boolean).join(' ');
}

export async function lootChest(agent, { home, skills, isProtected, dayLog = null } = {}) {
    const bot = agent.bot;
    const list = wildChests(bot, { home, chests: agent.juniperChests, isProtected });
    if (!list.length) return 'There is no chest near you that is free to loot. You never take from chests near home, ones you opened before, protected ones, or when another player is around.';
    const block = list[0], p = block.position;
    if (bot.entity.position.distanceTo(p) > 3.5) await skills.goToPosition(bot, p.x, p.y, p.z, 2);
    if (bot.interrupt_code) return null;
    let win;
    try { win = await bot.openContainer(bot.blockAt(p) || block); } catch (err) { return `The chest would not open (${err.message}).`; }
    const took = {};
    try {
        for (const it of win.containerItems()) {
            if ((bot.inventory.emptySlotCount?.() ?? 0) < 1) break;
            try { await win.withdraw(it.type, null, it.count); took[it.name] = (took[it.name] || 0) + it.count; } catch { }
        }
    } finally { try { win.close(); } catch { } }
    await new Promise(r => setTimeout(r, 300));
    try { agent.juniperChests?.forget(p); } catch { } // not one of his own chests
    const got = Object.entries(took).map(([k, v]) => `${v} ${k.replaceAll('_', ' ')}`);
    if (!got.length) return 'The chest was empty.';
    try { dayLog?.record('system', `Juniper found a chest at ${p.x}, ${p.y}, ${p.z} and took ${got.join(', ')}.`); } catch { }
    return `You looted the chest and got: ${got.join(', ')}.`;
}

// A bed he put down himself, away from home.
function tripBed(agent, home) {
    const bot = agent.bot;
    let pos = [];
    try { pos = bot.findBlocks({ matching: b => !!b && /_bed$/.test(b.name), maxDistance: 6, count: 4 }); } catch { }
    const placed = agent.juniperHome?.placed;
    return pos.map(p => bot.blockAt(p)).find(b => b
        && (!home || Math.hypot(b.position.x - home.x, b.position.z - home.z) > (home.radius || 24) + 8)
        && (!placed || placed.has(agent.juniperHome.key(b.position)) || [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([x, z]) => placed.has(agent.juniperHome.key(b.position.offset(x, 0, z))))));
}

export async function packUpBed(agent, { home, skills, log }) {
    const bot = agent.bot;
    const bed = tripBed(agent, home);
    if (!bed) return 'There is no bed of yours right here to pack up (your bed at home stays where it is).';
    const ok = await skills.breakBlockAt(bot, bed.position.x, bed.position.y, bed.position.z);
    try { await skills.pickupNearbyItems?.(bot); } catch { }
    const hb = log?.current?.homeBed;
    if (hb) try { agent.memory_bank?.rememberPlace('bed', ...hb); } catch { }
    return ok ? 'You packed up your bed and can carry on.' : 'The bed would not come up.';
}

// Ends a trip by itself once he is back home, and puts his home bed back as
// "the bed" after he sleeps out.
export function installTrips(agent, log, { getHome, dayLog = null, everySeconds = 20 } = {}) {
    const bot = agent.bot;
    agent.juniperOnTrip = () => {
        const h = getHome();
        if (!log.current || !h || !bot.entity) return !!log.current;
        return Math.hypot(bot.entity.position.x - h.x, bot.entity.position.z - h.z) > (h.radius || 24) + log.cfg.homeMargin;
    };
    const tick = () => {
        try {
            const h = getHome(), t = log.current;
            if (!t || !h || !bot.entity || normDim(h.dimension) !== normDim(bot.game?.dimension)) return;
            const d = Math.hypot(bot.entity.position.x - h.x, bot.entity.position.z - h.z);
            if (d <= (h.radius || 24) && t.farthest >= (h.radius || 24) + log.cfg.homeMargin) {
                const done = log.end('', 'came home');
                const what = done.found.length ? ` He found ${done.found.slice(0, 5).join(', ')}.` : '';
                try { dayLog?.record('system', `Juniper came home from his trip (${done.goal}), after going ${done.farthest} blocks out.${what}`); } catch { }
                console.log(`[juniper] trip over: came home (${done.goal})`);
            }
        } catch { }
    };
    const timer = setInterval(tick, everySeconds * 1000); timer.unref?.();
    bot.once('end', () => clearInterval(timer));
    bot.on('wake', () => {
        const hb = log.current?.homeBed;
        if (!hb || !agent.juniperOnTrip()) return;
        // he slept out: next evening the bed to walk back to is still the one at home
        setTimeout(() => { try { agent.memory_bank?.rememberPlace('bed', ...hb); } catch { } }, 1500);
    });
    return { tick };
}

export const TRIP_HINT = 'Adventures: when you feel like exploring, check your bag with !packForTrip, then set out with !explore("north", 150) (any direction, or "any" for somewhere new). ' +
    'You stop by yourself when you find something, get hurt or hungry, or it gets dark. In ruins, temples, shipwrecks, mineshafts or villages you can open a chest with !lootChest. ' +
    'If you sleep out on your own bed, take it with you in the morning with !packUpBed. You choose where to go and when to come home.';

export function tripCommands({ getLog, getMap, getHome, getSkills, isProtected, dayLog = () => null, maxMinutes = DEFAULTS.maxMinutes }) {
    const run = async (agent, label, fn, minutes = 3) => {
        let out = null;
        const r = await agent.actions.runAction(label, async () => { out = await fn(() => !!agent.bot.interrupt_code); }, { timeout: minutes });
        if (r?.interrupted && !r?.timedout) return;
        if (r?.timedout) return 'That took a long time, so you stopped to look around. Carry on when you like.';
        return out ?? r?.message;
    };
    return [{
        name: '!packForTrip',
        description: 'Check what you are carrying before a trip (food, torches, bed, sword, pickaxe, free space) and what you might want to bring.',
        perform: async agent => packList(agent.bot)
    }, {
        name: '!startTrip',
        description: 'Start a trip with a goal in your own words, like "find a village" or "see what is past the mountains". Then use !explore to set out.',
        params: { 'goal': { type: 'string', description: 'What the trip is for, in your own words.' } },
        perform: async (agent, goal) => {
            const log = getLog(); if (!log) return 'Trips are off.';
            if (log.current) return `You are already on a trip (${log.current.goal}). Finish it with !endTrip first, or just carry on.`;
            log.start(goal, agent.bot.entity?.position, agent.bot.game?.dimension, { homeBed: agent.memory_bank?.recallPlace?.('bed') || null });
            try { dayLog()?.record('system', `Juniper set out on a trip: ${String(goal).slice(0, 120)}.`); } catch { }
            return `Trip started: ${goal}. Set out with !explore("direction", distance).`;
        }
    }, {
        name: '!explore',
        description: 'Walk out in a direction to explore (north, south, east, west, northeast, northwest, southeast, southwest, or "any" for somewhere new), up to a distance. ' +
            'You stop by yourself when you find something worth a look, get hurt or hungry, or it gets dark, and it tells you what you found and the way home.',
        params: {
            'direction': { type: 'string', description: 'north, south, east, west, northeast, northwest, southeast, southwest or any' },
            'distance': { type: 'int', description: 'How far to go, in blocks (32 to 500).', domain: [1, 1001] },
        },
        perform: async (agent, direction, distance) => {
            const log = getLog(); if (!log) return 'Trips are off.';
            return run(agent, 'action:explore', interrupted => explore(agent, { direction, distance, log, map: getMap(), home: getHome(agent), skills: getSkills(), interrupted, dayLog: dayLog() }), maxMinutes);
        }
    }, {
        name: '!lootChest',
        description: 'Open the nearest chest out in the world (in a ruin, temple, shipwreck, mineshaft or village) and take what is inside. Never chests near home, chests you opened before, or when another player is around.',
        perform: async agent => run(agent, 'action:lootChest', () => lootChest(agent, { home: getHome(agent), skills: getSkills(), isProtected, dayLog: dayLog() }))
    }, {
        name: '!packUpBed',
        description: 'Pick up the bed you put down to sleep out on a trip, so you can carry on with it.',
        perform: async agent => run(agent, 'action:packUpBed', () => packUpBed(agent, { home: getHome(agent), skills: getSkills(), log: getLog() }))
    }, {
        name: '!endTrip',
        description: 'Finish your trip and remember it: say in a sentence or two what happened, in your own words.',
        params: { 'story': { type: 'string', description: 'What happened on the trip, like "found a village by a river and got lost in a cave".' } },
        perform: async (agent, story) => {
            const log = getLog(); if (!log?.current) return 'You are not on a trip.';
            const done = log.end(story, 'ended');
            try { dayLog()?.record('system', `Juniper finished his trip (${done.goal}): ${String(story).slice(0, 200)}`); } catch { }
            return 'You finished your trip and will remember it.';
        }
    }, {
        name: '!trips',
        description: 'Remember your past trips: where you went and what you found.',
        perform: async () => {
            const log = getLog(); if (!log) return 'Trips are off.';
            const l = log.history.slice(-8);
            if (!l.length && !log.current) return 'You have not been on any trips yet.';
            const lines = l.map(t => `- ${String(t.startedAt).slice(0, 10)}: ${t.goal}${t.farthest ? `, ${t.farthest} blocks out` : ''}${t.found?.length ? `, found ${t.found.slice(0, 4).join(', ')}` : ''}${t.story ? `. ${t.story}` : ''}`);
            if (log.current) lines.push(`- Now: ${log.current.goal}`);
            return 'Your trips:\n' + lines.join('\n');
        }
    }];
}
