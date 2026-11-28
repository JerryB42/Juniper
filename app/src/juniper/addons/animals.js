// Animals, pets, horses and fishing, done the way a player does them:
// feed two adults to breed them, build a fenced pen near home and lead
// animals into it, shear sheep, milk cows, tame a wolf or a cat and have
// them sit at home, tame and saddle a horse, and fish with a rod.
// Riding a horse is not here: his body (Mineflayer) cannot steer one yet,
// so he leads a horse on a lead instead.
//   bots/<name>/pens.json   [{ x, y, z, size, gate: {x,y,z}, dimension }]
import path from 'node:path';
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import Vec3 from 'vec3';

export const DEFAULTS = { enabled: true, breedCooldownMinutes: 5, maxMinutes: 6, fishMinutes: 8, penSize: 7 };

// what each animal eats (to breed, tame or tempt), best first
export const FOOD = {
    cow: ['wheat'], mooshroom: ['wheat'], sheep: ['wheat'], goat: ['wheat'],
    pig: ['carrot', 'potato', 'beetroot'], chicken: ['wheat_seeds', 'melon_seeds', 'pumpkin_seeds', 'beetroot_seeds'],
    rabbit: ['carrot', 'golden_carrot', 'dandelion'], horse: ['golden_carrot', 'golden_apple'], donkey: ['golden_carrot', 'golden_apple'],
    llama: ['hay_block'], fox: ['sweet_berries', 'glow_berries'], turtle: ['seagrass'], frog: ['slime_ball'], armadillo: ['spider_eye'],
    camel: ['cactus'], panda: ['bamboo'], cat: ['cod', 'salmon'], wolf: ['cooked_beef', 'beef', 'cooked_porkchop', 'porkchop', 'cooked_chicken', 'chicken', 'cooked_mutton', 'mutton', 'rotten_flesh'],
    bee: ['dandelion', 'poppy', 'cornflower', 'oxeye_daisy', 'azure_bluet'],
};
export const TAME_FOOD = { wolf: ['bone'], cat: ['cod', 'salmon'], parrot: ['wheat_seeds', 'melon_seeds', 'pumpkin_seeds', 'beetroot_seeds'] };
const HORSES = new Set(['horse', 'donkey', 'mule']);
const kindOf = s => {
    const k = String(s || '').toLowerCase().trim().replace(/\s+/g, '_').replace(/s$/, '');
    return { sheep: 'sheep', cows: 'cow', chickens: 'chicken', pigs: 'pig', wolve: 'wolf', wolves: 'wolf', pupp: 'wolf', dog: 'wolf', kitten: 'cat', kitty: 'cat', bunny: 'rabbit', bunnie: 'rabbit', hen: 'chicken' }[k] || k;
};
const normDim = d => String(d || 'overworld').replace(/^minecraft:/, '');
const count = (bot, name) => bot.inventory.items().filter(i => i.name === name).reduce((a, i) => a + i.count, 0);
const firstHeld = (bot, names) => names.find(n => count(bot, n) > 0) || null;
const uuidKey = u => String(u?.uuid || u || '').replace(/-/g, '').toLowerCase();

// Entity metadata by name, so new Minecraft versions with shifted slots still work.
export function meta(bot, e, key) {
    const keys = bot.registry?.entitiesByName?.[e?.name]?.metadataKeys;
    const i = keys ? keys.indexOf(key) : -1;
    return i >= 0 ? e.metadata?.[i] : undefined;
}
export const isBaby = (bot, e) => meta(bot, e, 'baby') === true;
export const isTamed = (bot, e) => !!((meta(bot, e, 'flags') ?? 0) & (HORSES.has(e?.name) ? 0x02 : 0x04));
export const isSitting = (bot, e) => !!((meta(bot, e, 'flags') ?? 0) & 0x01);
export const isSheared = (bot, e) => !!((meta(bot, e, 'wool') ?? 0) & 0x10);
export const isSaddled = (bot, e) => !!((meta(bot, e, 'flags') ?? 0) & 0x04);
export const isMine = (bot, e) => {
    const o = uuidKey(meta(bot, e, 'owneruuid'));
    return !!o && o === uuidKey(bot.player?.uuid || bot.players?.[bot.username]?.uuid);
};

export function nearby(bot, kind, radius = 16, filter = () => true) {
    const me = bot.entity.position;
    return Object.values(bot.entities || {})
        .filter(e => e && e !== bot.entity && e.name === kind && e.position && e.position.distanceTo(me) <= radius && filter(e))
        .sort((a, b) => a.position.distanceTo(me) - b.position.distanceTo(me));
}

async function reach(bot, skills, e, d = 2.5) {
    if (bot.entity.position.distanceTo(e.position) > d + 0.5) await skills.goToPosition(bot, e.position.x, e.position.y, e.position.z, d);
    await bot.lookAt?.(e.position.offset(0, (e.height || 1) * 0.6, 0), true)?.catch?.(() => { });
}
const wait = ms => new Promise(r => setTimeout(r, ms));

// ------------------------------------------------------------------ pens
export class PenBook {
    constructor(botDir) {
        this.file = path.join(botDir, 'pens.json');
        this.pens = [];
        try { if (existsSync(this.file)) this.pens = JSON.parse(readFileSync(this.file, 'utf8')); } catch { this.pens = []; }
        if (!Array.isArray(this.pens)) this.pens = [];
    }
    save() { try { mkdirSync(path.dirname(this.file), { recursive: true }); writeFileSync(this.file + '.tmp', JSON.stringify(this.pens)); renameSync(this.file + '.tmp', this.file); } catch { } }
    add(pen) { this.pens.push(pen); this.save(); }
    inside(pen, p) { return p.x >= pen.x + 1 && p.x < pen.x + pen.size - 1 && p.z >= pen.z + 1 && p.z < pen.z + pen.size - 1 && Math.abs(p.y - pen.y - 1) < 3; }
    nearest(pos, dimension) {
        return this.pens.filter(p => normDim(p.dimension) === normDim(dimension))
            .sort((a, b) => Math.hypot(a.x - pos.x, a.z - pos.z) - Math.hypot(b.x - pos.x, b.z - pos.z))[0] || null;
    }
    promptLine(bot) {
        if (!bot?.entity || !this.pens.length) return '';
        const lines = [];
        for (const pen of this.pens.filter(p => normDim(p.dimension) === normDim(bot.game?.dimension))) {
            if (Math.hypot(pen.x - bot.entity.position.x, pen.z - bot.entity.position.z) > 96) continue;
            const kinds = {};
            for (const e of Object.values(bot.entities || {})) if (e?.position && e.type !== 'player' && FOOD[e.name] && this.inside(pen, e.position.floored())) kinds[e.name] = (kinds[e.name] || 0) + 1;
            const what = Object.entries(kinds).map(([k, v]) => `${v} ${k}`).join(', ');
            lines.push(`your pen at ${pen.x}, ${pen.z}${what ? ` has ${what}` : ' is empty'}`);
        }
        return lines.length ? `Animals: ${lines.join('; ')}.` : '';
    }
}

const FENCE = /_fence$/, GATE = /_fence_gate$/;

// The fence ring: every edge block of the square, with a gate in the middle of the south side.
export function penLayout(o, size) {
    const posts = [], gate = new Vec3(o.x + Math.floor(size / 2), o.y + 1, o.z + size - 1);
    for (let i = 0; i < size; i++) for (let j = 0; j < size; j++) {
        if (i !== 0 && j !== 0 && i !== size - 1 && j !== size - 1) continue;
        const p = new Vec3(o.x + i, o.y + 1, o.z + j);
        if (!p.equals(gate)) posts.push(p);
    }
    return { posts, gate };
}

export async function buildPen(agent, book, skills, findSpot, { size, home, isProtected, interrupted = () => false }) {
    const bot = agent.bot;
    size = Math.max(4, Math.min(12, Math.round(Number(size) || DEFAULTS.penSize)));
    const fenceItem = bot.inventory.items().find(i => FENCE.test(i.name));
    const gateItem = bot.inventory.items().find(i => GATE.test(i.name));
    const need = 4 * (size - 1) - 1;
    const have = fenceItem ? count(bot, fenceItem.name) : 0;
    if (have < need || !gateItem) {
        return `A ${size} by ${size} pen needs ${need} fences and a fence gate. You have ${have} fences${gateItem ? ' and a gate' : ' and no gate'}. ` +
            'Craft them: !craftRecipe("oak_fence") (4 planks and 2 sticks make 3) and !craftRecipe("oak_fence_gate") (4 sticks and 2 planks).';
    }
    const spot = findSpot(bot, { center: home || bot.entity.position, size, isProtected, keepClear: home ? { x: home.x, z: home.z, r: 5 } : null });
    if (!spot) return 'There is no flat open ground near home big enough for a pen. Try a smaller one.';
    const o = spot.cells.reduce((a, c) => ({ x: Math.min(a.x, c.x), y: c.y, z: Math.min(a.z, c.z) }), { x: Infinity, y: 0, z: Infinity });
    const { posts, gate } = penLayout(new Vec3(o.x, o.y, o.z), size);
    let placed = 0;
    for (const p of posts) {
        if (interrupted()) break;
        const name = bot.inventory.items().find(i => FENCE.test(i.name))?.name;
        if (!name) break;
        try { if (await skills.placeBlock(bot, name, p.x, p.y, p.z, 'bottom', true)) placed++; } catch { }
    }
    let gateOk = false;
    if (!interrupted()) try { gateOk = await skills.placeBlock(bot, gateItem.name, gate.x, gate.y, gate.z, 'bottom', true); } catch { }
    if (placed < posts.length * 0.8) return `You put up ${placed} of ${posts.length} fences, then got stuck. Try again or pick another spot.`;
    book.add({ x: o.x, y: o.y, z: o.z, size, gate: { x: gate.x, y: gate.y, z: gate.z }, dimension: normDim(bot.game?.dimension) });
    return `You built a ${size} by ${size} pen at ${o.x}, ${o.y + 1}, ${o.z}${gateOk ? ' with a gate on the south side' : ', but the gate did not go in'}. Bring animals with !bringToPen("cow", 2).`;
}

async function setGate(bot, gate, open) {
    const b = bot.blockAt(new Vec3(gate.x, gate.y, gate.z));
    if (!b || !GATE.test(b.name)) return false;
    const isOpen = b.getProperties?.().open === true || b.getProperties?.().open === 'true';
    if (isOpen !== open) { try { await bot.activateBlock(b); } catch { return false; } }
    return true;
}

export async function bringToPen(agent, book, skills, kind, n, { interrupted = () => false } = {}) {
    const bot = agent.bot;
    kind = kindOf(kind);
    const pen = book.nearest(bot.entity.position, bot.game?.dimension);
    if (!pen) return 'You have no pen yet. Build one with !buildPen(7).';
    n = Math.max(1, Math.min(6, Math.round(Number(n) || 2)));
    const outside = nearby(bot, kind, 32, e => !book.inside(pen, e.position.floored()));
    if (!outside.length) return `There are no ${kind}s near you outside the pen.`;
    const leads = count(bot, 'lead');
    const food = firstHeld(bot, FOOD[kind] || []);
    if (!leads && !food) return `To bring a ${kind}, you need a lead (4 string and a slime ball) or ${FOOD[kind]?.[0] || 'its food'} to hold so it follows you.`;
    let leashed = 0;
    if (leads) {
        for (const e of outside.slice(0, Math.min(n, leads))) {
            if (interrupted()) return null;
            try { await reach(bot, skills, e); await skills.equip(bot, 'lead'); await bot.activateEntity(e); leashed++; } catch { }
        }
    } else {
        await skills.equip(bot, food);
    }
    const g = pen.gate;
    await skills.goToPosition(bot, g.x, g.y, g.z + 2, 1);
    await setGate(bot, g, true);
    const mid = { x: pen.x + Math.floor(pen.size / 2), y: pen.y + 1, z: pen.z + Math.floor(pen.size / 2) };
    await skills.goToPosition(bot, mid.x, mid.y, mid.z, 1);
    if (leashed) {
        // tie them all to a fence post on the inside
        const post = bot.blockAt(new Vec3(pen.x, pen.y + 1, mid.z));
        if (post) { await skills.goToPosition(bot, pen.x + 1, pen.y + 1, mid.z, 1); try { await bot.activateBlock(post); } catch { } }
    } else await wait(6000);
    await skills.goToPosition(bot, g.x, g.y, g.z + 2, 1);
    await setGate(bot, g, false);
    await wait(500);
    const inPen = nearby(bot, kind, 48, e => book.inside(pen, e.position.floored())).length;
    return leashed ? `You led ${leashed} ${kind}${leashed > 1 ? 's' : ''} into the pen on leads and tied them to the fence. The pen has ${inPen} ${kind}s now.`
        : `You walked into the pen holding ${food}. ${inPen} ${kind}${inPen === 1 ? ' is' : 's are'} in the pen now; any that did not follow can come next time.`;
}

// ------------------------------------------------------------------ breeding and farm animals
export class BreedMemory {
    constructor(minutes = DEFAULTS.breedCooldownMinutes, now = () => Date.now()) { this.ms = minutes * 60_000; this.now = now; this.fed = new Map(); }
    ready(e) { return !this.fed.has(e.id) || this.now() - this.fed.get(e.id) > this.ms; }
    mark(e) { this.fed.set(e.id, this.now()); }
}

export async function breed(agent, skills, kind, mem, { interrupted = () => false } = {}) {
    const bot = agent.bot;
    kind = kindOf(kind);
    const foods = FOOD[kind];
    if (!foods) return `You do not know how to breed ${kind}.`;
    const food = firstHeld(bot, foods);
    if (!food) return `To breed ${kind}s you need ${foods.slice(0, 2).join(' or ')}.`;
    if (count(bot, food) < 2) return `You need at least 2 ${food} to breed two ${kind}s.`;
    const ready = nearby(bot, kind, 16, e => !isBaby(bot, e) && mem.ready(e) && (!HORSES.has(kind) && kind !== 'wolf' && kind !== 'cat' || isTamed(bot, e)));
    if (ready.length < 2) return `You need two grown-up ${kind}s near you that have not been fed lately${HORSES.has(kind) || kind === 'wolf' || kind === 'cat' ? ' (they have to be tamed first)' : ''}. ${ready.length ? 'There is only one.' : 'There are none.'}`;
    let fed = 0;
    for (const e of ready.slice(0, Math.floor(Math.min(ready.length, count(bot, food)) / 2) * 2).slice(0, 6)) {
        if (interrupted()) return null;
        try { await reach(bot, skills, e); await skills.equip(bot, food); await bot.activateEntity(e); mem.mark(e); fed++; } catch { }
    }
    const pairs = Math.floor(fed / 2);
    return pairs ? `You fed ${fed} ${kind}s, so ${pairs === 1 ? 'a baby' : `${pairs} babies`} should come along. Animals can breed again in about 5 minutes.` : `You could not feed the ${kind}s.`;
}

export async function shearSheep(agent, skills, { interrupted = () => false } = {}) {
    const bot = agent.bot;
    if (!count(bot, 'shears')) return 'You need shears (2 iron ingots) to shear sheep.';
    const sheep = nearby(bot, 'sheep', 16, e => !isBaby(bot, e) && !isSheared(bot, e)).slice(0, 8);
    if (!sheep.length) return 'There are no woolly sheep near you.';
    let n = 0;
    for (const e of sheep) {
        if (interrupted()) return null;
        try { await reach(bot, skills, e); await skills.equip(bot, 'shears'); await bot.activateEntity(e); n++; } catch { }
    }
    await wait(800);
    try { await skills.pickupNearbyItems?.(bot); } catch { }
    return n ? `You sheared ${n} sheep and picked up the wool. The wool grows back.` : 'You could not reach the sheep.';
}

export async function milkCow(agent, skills) {
    const bot = agent.bot;
    if (!count(bot, 'bucket')) return 'You need an empty bucket (3 iron ingots) to milk a cow.';
    const cow = nearby(bot, 'cow', 16, e => !isBaby(bot, e))[0] || nearby(bot, 'goat', 16, e => !isBaby(bot, e))[0];
    if (!cow) return 'There is no cow or goat near you.';
    const before = count(bot, 'milk_bucket');
    try { await reach(bot, skills, cow); await skills.equip(bot, 'bucket'); await bot.activateEntity(cow); } catch { }
    await wait(500);
    return count(bot, 'milk_bucket') > before ? 'You milked the cow. Milk takes away bad effects, and it goes into cake.' : 'The milking did not work. Try again closer.';
}

// ------------------------------------------------------------------ pets
export async function tame(agent, skills, kind, { interrupted = () => false } = {}) {
    const bot = agent.bot;
    kind = kindOf(kind);
    if (HORSES.has(kind)) return tameHorse(agent, skills, { interrupted });
    const foods = TAME_FOOD[kind];
    if (!foods) return `You can tame wolves (bones), cats (raw cod or salmon), parrots (seeds) and horses. Not ${kind}.`;
    const food = firstHeld(bot, foods);
    if (!food) return `To tame a ${kind} you need ${foods.slice(0, 2).join(' or ')}.`;
    const e = nearby(bot, kind, 20, x => !isTamed(bot, x) && !isBaby(bot, x))[0];
    if (!e) return `There is no wild ${kind} near you.`;
    for (let i = 0; i < 12 && count(bot, food); i++) {
        if (interrupted()) return null;
        try { await reach(bot, skills, e, 2); await skills.equip(bot, food); await bot.activateEntity(e); } catch { }
        await wait(1200);
        if (isTamed(bot, e)) return `You tamed the ${kind}! It is yours now. ${kind === 'wolf' ? 'It follows you and helps you fight.' : 'It follows you around.'} Have it wait at home with !petsSit(true).`;
    }
    return count(bot, food) ? `The ${kind} would not let you tame it yet${kind === 'cat' ? ' (cats are shy; move slowly and try again)' : ''}.` : `You ran out of ${food} before the ${kind} trusted you.`;
}

export async function petsSit(agent, skills, sit) {
    const bot = agent.bot;
    const want = sit === true || sit === 'true';
    const pets = ['wolf', 'cat', 'parrot'].flatMap(k => nearby(bot, k, 16, e => isTamed(bot, e) && isMine(bot, e)));
    if (!pets.length) return 'None of your pets are near you.';
    let n = 0;
    for (const e of pets) {
        if (isSitting(bot, e) === want) continue;
        try { await reach(bot, skills, e); await bot.unequip?.('hand'); await bot.activateEntity(e); n++; } catch { }
    }
    return want ? `${n ? `You told ${n} pet${n > 1 ? 's' : ''} to sit and wait here.` : 'Your pets are already sitting.'}` : `${n ? `${n} pet${n > 1 ? 's' : ''} will follow you now.` : 'Your pets are already following you.'}`;
}

// ------------------------------------------------------------------ horses
export async function tameHorse(agent, skills, { interrupted = () => false } = {}) {
    const bot = agent.bot;
    const horse = ['horse', 'donkey', 'mule'].flatMap(k => nearby(bot, k, 20, e => !isTamed(bot, e) && !isBaby(bot, e)))[0];
    if (!horse) return 'There is no wild horse, donkey or mule near you.';
    // a few treats first make it trust you sooner
    for (const t of ['golden_carrot', 'apple', 'sugar', 'wheat']) {
        if (!count(bot, t)) continue;
        try { await reach(bot, skills, horse); await skills.equip(bot, t); await bot.activateEntity(horse); } catch { }
        break;
    }
    for (let i = 0; i < 10; i++) {
        if (interrupted()) return null;
        try { await reach(bot, skills, horse, 2); await bot.unequip?.('hand'); bot.mount(horse); } catch { }
        await wait(4000);
        if (isTamed(bot, horse)) {
            try { if (bot.vehicle) bot.dismount(); } catch { }
            return `You tamed the ${horse.name}! Put a saddle on it with !saddleHorse, and lead it home on a lead with !bringToPen("${horse.name}", 1). (You cannot steer while riding yet.)`;
        }
        try { if (bot.vehicle) bot.dismount(); } catch { }
        await wait(800);
    }
    return `The ${horse.name} kept throwing you off. It takes patience; try again later, or feed it apples or sugar first.`;
}

export async function saddleHorse(agent, skills) {
    const bot = agent.bot;
    if (!count(bot, 'saddle')) return 'You need a saddle. They turn up in chests in dungeons, temples and villages, or from fishing.';
    const horse = ['horse', 'donkey', 'mule'].flatMap(k => nearby(bot, k, 16, e => isTamed(bot, e) && !isSaddled(bot, e)))[0];
    if (!horse) return 'There is no tamed horse without a saddle near you. Tame one first with !tameAnimal("horse").';
    try { await reach(bot, skills, horse); await skills.equip(bot, 'saddle'); await bot.activateEntity(horse); } catch { }
    await wait(600);
    return isSaddled(bot, horse) ? `You saddled your ${horse.name}.` : 'The saddle did not go on. Try again closer.';
}

// ------------------------------------------------------------------ fishing
const WATER = /^(water|bubble_column)$/;
export function findFishingWater(bot, radius = 14) {
    let pos = [];
    try { pos = bot.findBlocks({ matching: b => !!b && WATER.test(b.name), maxDistance: radius, count: 200 }); } catch { }
    const me = bot.entity.position;
    const open = pos.filter(p => {
        const above = bot.blockAt(p.offset(0, 1, 0));
        if (!above || !/^(air|cave_air)$/.test(above.name)) return false;
        let wet = 0;
        for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) if (WATER.test(bot.blockAt(p.offset(dx, 0, dz))?.name || '')) wet++;
        return wet >= 7;
    });
    open.sort((a, b) => Math.abs(a.distanceTo(me) - 5) - Math.abs(b.distanceTo(me) - 5));
    return open[0] || null;
}

export async function goFishing(agent, skills, { catches = 5, maxMinutes = DEFAULTS.fishMinutes, interrupted = () => false, biteSeconds = 45 } = {}) {
    const bot = agent.bot;
    if (!count(bot, 'fishing_rod')) return 'You need a fishing rod (3 sticks and 2 string).';
    const water = findFishingWater(bot);
    if (!water) return 'There is no open water near you to fish in. Find a pond, a river or the sea.';
    if (bot.entity.position.distanceTo(water) > 7) await skills.goToPosition(bot, water.x, water.y + 1, water.z, 4);
    catches = Math.max(1, Math.min(20, Math.round(Number(catches) || 5)));
    const before = Object.fromEntries(bot.inventory.items().map(i => [i.name, count(bot, i.name)]));
    const until = Date.now() + maxMinutes * 60_000;
    let got = 0, misses = 0;
    while (got < catches && Date.now() < until && !interrupted()) {
        if (!count(bot, 'fishing_rod')) break;
        try { await skills.equip(bot, 'fishing_rod'); await bot.lookAt(water.offset(0.5, 1, 0.5), true); } catch { }
        let timer;
        try {
            await Promise.race([bot.fish(), new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('no bite')), biteSeconds * 1000); })]);
            got++; misses = 0;
        } catch {
            try { bot.activateItem(); } catch { } // reel in
            if (++misses >= 3) break;
        } finally { clearTimeout(timer); }
        await wait(1200);
    }
    try { await skills.pickupNearbyItems?.(bot); } catch { }
    const caught = [];
    for (const i of bot.inventory.items()) {
        const d = count(bot, i.name) - (before[i.name] || 0);
        if (d > 0 && !caught.some(c => c.endsWith(i.name.replaceAll('_', ' ')))) caught.push(`${d} ${i.name.replaceAll('_', ' ')}`);
    }
    if (interrupted()) return null;
    if (!got) return 'Nothing bit. Try another spot, or come back later (rain helps).';
    return `You fished for a while and caught ${caught.join(', ') || `${got} things`}. Cook fish in a furnace before eating it.`;
}

export const ANIMAL_HINT = 'Animals: !breedAnimals("cow") feeds two grown-ups so they have a baby, !buildPen(7) puts up a fenced pen with a gate near home, !bringToPen("sheep", 2) leads animals in (leads, or holding their food), ' +
    '!shearSheep, !milkCow, !tameAnimal("wolf") (bones; cats like raw fish, horses take a few tries), !petsSit(true) has your pets wait, !saddleHorse, and !goFishing(5) with a rod.';

export function animalCommands({ getPens, getSkills, getHome, findSpot, isProtectedPos, cfg = DEFAULTS }) {
    const c = { ...DEFAULTS, ...cfg };
    const mem = new BreedMemory(c.breedCooldownMinutes);
    const run = async (agent, label, fn, minutes = c.maxMinutes) => {
        let out = null;
        const r = await agent.actions.runAction(label, async () => { out = await fn(() => !!agent.bot.interrupt_code); }, { timeout: minutes });
        if (r?.interrupted && !r?.timedout) return;
        if (r?.timedout) return 'That took a long time, so you stopped. You can carry on later.';
        return out ?? r?.message;
    };
    const kindParam = d => ({ type: 'string', description: d });
    return [{
        name: '!breedAnimals',
        description: 'Feed two grown-up animals of a kind so they have a baby (cows, sheep, pigs, chickens, rabbits, goats; tamed wolves, cats and horses too). You need their food.',
        params: { 'kind': kindParam('cow, sheep, pig, chicken, rabbit...') },
        perform: (agent, kind) => run(agent, 'action:breedAnimals', i => breed(agent, getSkills(), kind, mem, { interrupted: i }))
    }, {
        name: '!buildPen',
        description: 'Put up a square fenced pen with a gate near home for your animals. You need fences and a fence gate.',
        params: { 'size': { type: 'int', description: 'Width of the pen, 4 to 12 (7 is good).', domain: [4, 13] } },
        perform: (agent, size) => {
            const pens = getPens(); if (!pens) return 'Pens are off.';
            return run(agent, 'action:buildPen', i => buildPen(agent, pens, getSkills(), findSpot, { size, home: getHome(agent), isProtected: isProtectedPos, interrupted: i }));
        }
    }, {
        name: '!bringToPen',
        description: 'Bring animals into your pen: on leads if you have them, or by holding their food so they follow. Then close the gate.',
        params: { 'kind': kindParam('cow, sheep, pig, horse...'), 'count': { type: 'int', description: 'How many, 1 to 6.', domain: [1, 7] } },
        perform: (agent, kind, n) => {
            const pens = getPens(); if (!pens) return 'Pens are off.';
            return run(agent, 'action:bringToPen', i => bringToPen(agent, pens, getSkills(), kind, n, { interrupted: i }));
        }
    }, {
        name: '!shearSheep',
        description: 'Shear the woolly sheep near you for wool (needs shears). The wool grows back.',
        perform: agent => run(agent, 'action:shearSheep', i => shearSheep(agent, getSkills(), { interrupted: i }))
    }, {
        name: '!milkCow',
        description: 'Milk a cow (or goat) with an empty bucket.',
        perform: agent => run(agent, 'action:milkCow', () => milkCow(agent, getSkills()))
    }, {
        name: '!tameAnimal',
        description: 'Tame a wild animal so it is yours: a wolf with bones, a cat with raw cod or salmon, a parrot with seeds, or a horse, donkey or mule by riding it until it calms down.',
        params: { 'kind': kindParam('wolf, cat, parrot, horse, donkey or mule') },
        perform: (agent, kind) => run(agent, 'action:tameAnimal', i => tame(agent, getSkills(), kind, { interrupted: i }))
    }, {
        name: '!petsSit',
        description: 'Tell your tamed pets nearby to sit and wait here (true), or to get up and follow you again (false).',
        params: { 'sit': { type: 'boolean', description: 'true to sit and wait, false to follow' } },
        perform: (agent, sit) => run(agent, 'action:petsSit', () => petsSit(agent, getSkills(), sit))
    }, {
        name: '!saddleHorse',
        description: 'Put a saddle on your tamed horse.',
        perform: agent => run(agent, 'action:saddleHorse', () => saddleHorse(agent, getSkills()))
    }, {
        name: '!goFishing',
        description: 'Fish with a rod in open water nearby until you catch a few things (fish, and sometimes treasure like saddles, books or name tags).',
        params: { 'catches': { type: 'int', description: 'How many catches to aim for, 1 to 20.', domain: [1, 21] } },
        perform: (agent, catches) => run(agent, 'action:goFishing', i => goFishing(agent, getSkills(), { catches, maxMinutes: c.fishMinutes, interrupted: i }), c.fishMinutes + 1)
    }];
}

// His hunting mode leaves his own animals alone: nothing in a pen, and nothing
// around home (Kai's animals may live there too). He still hunts out in the wild.
const HUNTED = new Set(['chicken', 'cow', 'llama', 'mooshroom', 'pig', 'rabbit', 'sheep']);
export function spareAnimals(modes, { getPens, getHome }) {
    const hunt = modes?.hunting;
    if (!hunt || hunt.update.__juniperSpare) return false;
    const orig = hunt.update;
    hunt.update = async function (agent) {
        const bot = agent.bot, me = bot?.entity?.position;
        if (me) {
            const pens = getPens()?.pens || [], home = getHome(agent);
            const atHome = home && normDim(home.dimension) === normDim(bot.game?.dimension) && Math.hypot(me.x - home.x, me.z - home.z) < (home.radius || 24) + 8;
            if (atHome && Object.values(bot.entities || {}).some(e => e && HUNTED.has(e.name) && e.position?.distanceTo(me) < 10)) return;
            for (const e of Object.values(bot.entities || {})) {
                if (!e?.position || !HUNTED.has(e.name) || e.position.distanceTo(me) > 10) continue;
                const p = e.position.floored();
                if (pens.some(pen => normDim(pen.dimension) === normDim(bot.game?.dimension) && p.x >= pen.x - 1 && p.x <= pen.x + pen.size && p.z >= pen.z - 1 && p.z <= pen.z + pen.size)) return;
            }
        }
        return orig.call(this, agent);
    };
    hunt.update.__juniperSpare = true;
    return true;
}
