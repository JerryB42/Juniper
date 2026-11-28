// Scaffold cleanup: dirt, cobblestone and the like that Juniper places to get
// somewhere (pillaring up, bridging a gap, a stray block) are remembered, and
// he takes them down again like a tidy player: right after the action that
// placed them, and again whenever he is idle. On top of his own pillar he digs
// down through it; for an old pillar too tall to reach he climbs onto it and
// digs down. Never inside a protected area, never a block something else now
// rests on, and never the middle of a bridge over a drop while he stands on it.
//   bots/<name>/scaffold.json   [{ x, y, z, name, at, dimension }]
import path from 'node:path';
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import pf from 'mineflayer-pathfinder';
import Vec3 from 'vec3';

export const DEFAULTS = { enabled: true, auto: true, afterActions: true, sweep: true, maxTracked: 400, perCleanup: 40, maxSeconds: 75, walkRadius: 16, keepHours: 72, idleDelayMs: 1500, minPlaceCost: 3 };
const FALLBACK = ['dirt', 'cobblestone', 'netherrack', 'cobbled_deepslate', 'stone', 'andesite', 'diorite', 'granite', 'deepslate', 'tuff', 'blackstone', 'end_stone'];
const normDim = d => String(d || 'overworld').replace(/^minecraft:/, '');
const key = p => `${p.x},${p.y},${p.z}`;

const DIRT_FAMILY = new Set(['dirt', 'grass_block', 'coarse_dirt', 'podzol', 'mycelium']);

export class ScaffoldTracker {
    constructor(botDir, cfg = {}, { now = () => Date.now() } = {}) {
        this.cfg = { ...DEFAULTS, ...cfg };
        this.file = path.join(botDir, 'scaffold.json');
        this.now = now;
        this.blocks = [];
        try { if (existsSync(this.file)) this.blocks = JSON.parse(readFileSync(this.file, 'utf8')); } catch { this.blocks = []; }
        if (!Array.isArray(this.blocks)) this.blocks = [];
        this.prune();
    }

    save() {
        try {
            mkdirSync(path.dirname(this.file), { recursive: true });
            writeFileSync(this.file + '.tmp', JSON.stringify(this.blocks));
            renameSync(this.file + '.tmp', this.file);
        } catch { }
    }

    prune() {
        const cut = this.now() - this.cfg.keepHours * 3600_000;
        this.blocks = this.blocks.filter(b => Date.parse(b.at) >= cut);
        if (this.blocks.length > this.cfg.maxTracked) this.blocks.splice(0, this.blocks.length - this.cfg.maxTracked);
    }

    // A dirt block of his can grow grass on top; it's still his.
    same(now, was) {
        if (!now || !was) return false;
        if (now === was) return true;
        const fam = n => (DIRT_FAMILY.has(n) ? 'dirt' : (this.aliases?.[n] || n));
        return fam(now) === fam(was);
    }
    track(pos, name, dimension, extra = {}) {
        const p = { x: Math.floor(pos.x), y: Math.floor(pos.y), z: Math.floor(pos.z) };
        if (this.blocks.some(b => key(b) === key(p))) return false;
        this.blocks.push({ ...p, name, at: new Date(this.now()).toISOString(), dimension: normDim(dimension), ...extra });
        this.prune();
        this.save();
        return true;
    }
    at(p) { return this.blocks.find(b => b.x === p.x && b.y === p.y && b.z === p.z) || null; }

    drop(p) {
        const n = this.blocks.length;
        this.blocks = this.blocks.filter(b => key(b) !== key(p));
        if (this.blocks.length !== n) this.save();
    }

    near(pos, dimension, radius) {
        const dim = normDim(dimension);
        return this.blocks.filter(b => b.dimension === dim && Math.hypot(b.x - pos.x, b.y - pos.y, b.z - pos.z) <= radius);
    }

    // Which tracked blocks to break now, best first: highest first (so a
    // pillar comes down from the top), then nearest. Leaves out the column he
    // stands on, protected blocks, blocks that are something else now, and
    // blocks with something other than air or more scaffold on top.
    // A bridge block hangs over a drop: under it (through more of his blocks)
    // there is no ground. Bridges stay unless he is asked: they are his way back.
    isBridge(bot, b) {
        // a lone block hanging in the air joins nothing: that's a leftover, not a bridge
        const joins = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dz]) => {
            const n = bot.blockAt(new Vec3(b.x + dx, b.y, b.z + dz));
            return n && n.boundingBox === 'block';
        });
        if (!joins) return false;
        for (let y = b.y - 1; y >= b.y - 64; y--) {
            const p = { x: b.x, y, z: b.z };
            if (this.at(p)) continue;
            const under = bot.blockAt(new Vec3(p.x, p.y, p.z));
            return !(under && under.boundingBox === 'block');
        }
        return true;
    }

    plan(bot, { isProtected = () => false, bridges = true, radius = this.cfg.walkRadius } = {}) {
        const me = bot.entity.position;
        const out = [];
        for (const b of this.near(me, bot.game?.dimension, radius)) {
            const block = bot.blockAt(new Vec3(b.x, b.y, b.z));
            if (!block) continue;
            if (!this.same(block.name, b.name)) { this.drop(b); continue; } // already gone or changed by someone
            if (b.x === Math.floor(me.x) && b.z === Math.floor(me.z) && b.y < me.y) continue; // what he stands on (descend() takes that)
            if (b.skipUntil && b.skipUntil > this.now()) continue;
            if (!bridges && this.isBridge(bot, b)) continue;
            if (isProtected(block)) continue;
            // only the top of a column: never leave a block of his hanging in the air
            const above = bot.blockAt(new Vec3(b.x, b.y + 1, b.z));
            if (above && !/^(air|cave_air|void_air)$/.test(above.name)) continue;
            out.push({ b, block });
        }
        out.sort((p, q) => (q.b.y - p.b.y) || (me.distanceTo(p.block.position) - me.distanceTo(q.block.position)));
        return out.slice(0, this.cfg.perCleanup);
    }

    promptLine(pos, dimension) {
        if (!pos) return '';
        const n = this.near(pos, dimension, 48).length;
        if (!n) return '';
        return `You placed ${n} block${n > 1 ? 's' : ''} nearby just to climb or cross gaps. You take them down by yourself after each thing you do, or right away with !cleanUpScaffold.`;
    }
}

// Names of the blocks the pathfinder uses as scaffolding.
function scaffoldNames(bot) {
    const ids = bot.pathfinder?.movements?.scafoldingBlocks || [];
    const names = new Set(ids.map(id => bot.registry?.items?.[id]?.name).filter(Boolean));
    for (const n of FALLBACK) names.add(n);
    return names;
}

const AIR = /^(air|cave_air|void_air)$/;
const isAir = b => !b || AIR.test(b.name);
const standable = b => b && b.boundingBox === 'block' && !/lava|water|magma|fire|cactus|campfire/.test(b.name);
const feetBlockPos = bot => bot.entity.position.offset(0, -0.3, 0).floored();
const wait = ms => new Promise(r => setTimeout(r, ms));
const dbg = (...a) => { if (process.env.SCAFFOLD_DEBUG) console.log('[scaffold]', ...a); };
const reachOf = (bot, pos) => bot.entity.position.offset(0, 1.6, 0).distanceTo(pos.offset(0.5, 0.5, 0.5));

async function digIt(bot, block) {
    try { await bot.tool?.equipForBlock?.(block); } catch { }
    await bot.dig(block, true);
}

async function waitLanded(bot, fromY) {
    for (let t = 0; t < 20; t++) {
        await wait(100);
        if (bot.entity.position.y < fromY - 0.5 && bot.entity.onGround !== false) return;
    }
}

function noWorkMovements(bot) {
    try {
        const m = new pf.Movements(bot);
        m.canDig = false; m.scafoldingBlocks = []; m.allow1by1towers = false; m.allowParkour = false;
        return m;
    } catch { return null; }
}

async function walkTo(bot, goal, ms, movements) {
    try { if (movements) bot.pathfinder.setMovements(movements); } catch { }
    try {
        await Promise.race([bot.pathfinder.goto(goal), wait(ms).then(() => { throw new Error('too long'); })]);
        return true;
    } catch (e) { dbg('walk failed', e?.message); try { bot.pathfinder.stop(); } catch { } return false; }
}

// Standing on his own scaffold: take down tracked blocks beside him at this
// height (the tower he climbed with, the start of a bridge), then dig out the
// block under him and drop one block, like a player coming down a pillar.
// Stops where the block under him has nothing solid below it (a bridge over
// a drop): walking off comes first then.
export async function descend(bot, tracker, { isProtected = () => false, interrupted = () => false } = {}) {
    let broke = 0;
    for (let step = 0; step < 80 && !interrupted(); step++) {
        // still dropping after the last dig: let him land first
        for (let t = 0; t < 25 && isAir(bot.blockAt(feetBlockPos(bot))); t++) await wait(80);
        const fp = feetBlockPos(bot);
        const under = bot.blockAt(fp);
        const t = tracker.at(fp);
        if (!t || !under || !tracker.same(under.name, t.name)) break;
        if (isProtected(under)) break;
        const below = bot.blockAt(fp.offset(0, -1, 0));
        if (!standable(below)) break; // a bridge, or lava under: don't drop
        // neighbours first, highest first, while they are still in reach from up here
        const side = tracker.near(fp, bot.game?.dimension, 5)
            .filter(b => b !== t && b.y >= fp.y && !(b.x === fp.x && b.z === fp.z))
            .sort((a, b) => b.y - a.y);
        for (const b of side) {
            if (interrupted()) break;
            const block = bot.blockAt(new Vec3(b.x, b.y, b.z));
            if (!block || !tracker.same(block.name, b.name)) { tracker.drop(b); continue; }
            if (reachOf(bot, block.position) > 4.4 || isProtected(block)) continue;
            const above = bot.blockAt(new Vec3(b.x, b.y + 1, b.z));
            if (!isAir(above) && !tracker.at({ x: b.x, y: b.y + 1, z: b.z })) continue;
            try { await digIt(bot, block); tracker.drop(b); broke++; } catch { }
        }
        const y0 = bot.entity.position.y;
        try { await digIt(bot, under); } catch { break; }
        tracker.drop(t);
        broke++;
        await waitLanded(bot, y0);
    }
    return broke;
}

// Off a bridge: walk to the nearest real ground without placing or digging.
async function stepOffScaffold(bot, tracker) {
    const fp = feetBlockPos(bot);
    if (!tracker.at(fp)) return true;
    const spots = [];
    for (let dx = -8; dx <= 8; dx++) for (let dz = -8; dz <= 8; dz++) for (let dy = -3; dy <= 3; dy++) {
        const p = fp.offset(dx, dy, dz);
        if (tracker.at(p)) continue;
        const b = bot.blockAt(p), a1 = bot.blockAt(p.offset(0, 1, 0)), a2 = bot.blockAt(p.offset(0, 2, 0));
        if (standable(b) && isAir(a1) && isAir(a2)) spots.push(p);
    }
    spots.sort((a, b) => a.distanceTo(fp) - b.distanceTo(fp));
    for (const p of spots.slice(0, 3)) {
        if (await walkTo(bot, new pf.goals.GoalBlock(p.x, p.y + 1, p.z), 12_000, noWorkMovements(bot))) return true;
    }
    return false;
}

// A tall pillar of his, out of reach from the ground: stand beside it, tower
// up next to it the way players do (jump, put a block under your feet), step
// across onto its top, and dig down. The tower beside comes down on the way.
async function towerStep(bot, item) {
    const y0 = bot.entity.position.y;
    const ref = bot.blockAt(bot.entity.position.offset(0, -0.5, 0).floored());
    if (!ref || ref.boundingBox !== 'block') return false;
    const head = bot.blockAt(bot.entity.position.offset(0, 2.2, 0).floored());
    if (!isAir(head)) return false;
    await bot.equip(item, 'hand');
    await bot.look(bot.entity.yaw, -Math.PI / 2, true);
    bot.setControlState('jump', true);
    for (let t = 0; t < 30 && bot.entity.position.y < y0 + 1.05; t++) await wait(25);
    bot.setControlState('jump', false);
    try { await bot.placeBlock(ref, new Vec3(0, 1, 0)); } catch { }
    for (let t = 0; t < 20 && !(bot.entity.onGround && bot.entity.position.y > y0 + 0.9); t++) await wait(50);
    return bot.entity.position.y > y0 + 0.9;
}

// a few blocks over flat ground: just walk there, no path search
async function stepTo(bot, p, ms = 4000) {
    const done = () => { const q = bot.entity.position; return Math.floor(q.x) === p.x && Math.floor(q.z) === p.z; };
    if (done()) return true;
    const t0 = Date.now();
    bot.setControlState('forward', true);
    try {
        while (Date.now() - t0 < ms && !done()) {
            await bot.lookAt(new Vec3(p.x + 0.5, bot.entity.position.y + 1.6, p.z + 0.5), true);
            await wait(40);
        }
    } finally { bot.clearControlStates(); }
    for (let t = 0; t < 8; t++) await wait(40);
    return done();
}

async function climbOnto(bot, b, tracker, names) {
    // the pillar's foot: follow his blocks down to the ground
    let foot = b.y;
    while (tracker.at({ x: b.x, y: foot - 1, z: b.z })) foot--;
    const item = bot.inventory.items().find(i => names.has(i.name) && i.count >= (b.y - foot + 2));
    if (!item) { dbg('no blocks to climb with'); return false; }
    const sides = [[1, 0], [-1, 0], [0, 1], [0, -1]]
        .map(([dx, dz]) => new Vec3(b.x + dx, foot, b.z + dz))
        .filter(p => standable(bot.blockAt(p.offset(0, -1, 0))) && isAir(bot.blockAt(p)) && isAir(bot.blockAt(p.offset(0, 1, 0))))
        .sort((p, q) => p.distanceTo(bot.entity.position) - q.distanceTo(bot.entity.position));
    for (const side of sides) {
        const near = Math.abs(side.x - bot.entity.position.x) + Math.abs(side.z - bot.entity.position.z) <= 5 && Math.abs(side.y - bot.entity.position.y) < 0.6;
        const there = (near && await stepTo(bot, side)) || await walkTo(bot, new pf.goals.GoalBlock(side.x, side.y, side.z), 12_000, noWorkMovements(bot));
        if (!there) continue;
        dbg('beside', side, 'tower to', b.y + 1);
        for (let i = 0; i < 48 && Math.floor(bot.entity.position.y) < b.y + 1; i++) {
            if (!(await towerStep(bot, item))) break;
        }
        if (Math.floor(bot.entity.position.y) !== b.y + 1) return false;
        // step across onto the pillar's top
        await bot.lookAt(new Vec3(b.x + 0.5, b.y + 1.6, b.z + 0.5), true);
        bot.setControlState('forward', true);
        for (let t = 0; t < 30; t++) {
            await wait(30);
            const p = bot.entity.position;
            if (Math.floor(p.x) === b.x && Math.floor(p.z) === b.z) break;
        }
        bot.setControlState('forward', false);
        for (let t = 0; t < 10; t++) await wait(40);
        const p = bot.entity.position;
        // nudge into the middle so he doesn't slip off
        return Math.floor(p.x) === b.x && Math.floor(p.z) === b.z;
    }
    return false;
}

// Break the planned blocks. Returns how many came down.
export async function cleanUp(agent, tracker, { isProtected, interrupted = () => false, bridges = false, comeBack = false } = {}) {
    const bot = agent.bot;
    const until = Date.now() + tracker.cfg.maxSeconds * 1000;
    let broke = 0, tries = 0, climbs = 0;
    let start = bot.entity.position.clone();
    agent.juniperCleaning = true;
    try {
        // whatever was moving him has stopped; let him land first
        try { bot.pathfinder?.stop?.(); bot.clearControlStates?.(); } catch { }
        for (let t = 0; t < 10 && bot.entity.onGround === false; t++) await wait(100);
        broke += await descend(bot, tracker, { isProtected, interrupted });
        start = bot.entity.position.clone(); // down off his pillar is where he stays
        if (bridges && tracker.at(feetBlockPos(bot))) await stepOffScaffold(bot, tracker);
        for (; ;) {
            if (interrupted() || Date.now() > until || tries > tracker.cfg.perCleanup + 6) break;
            const next = tracker.plan(bot, { isProtected, bridges })[0];
            if (!next) break;
            tries++;
            const { b, block } = next;
            dbg('next', b.x, b.y, b.z, 'reach', reachOf(bot, block.position).toFixed(1), 'me', bot.entity.position.floored().toString());
            try {
                if (reachOf(bot, block.position) > 4.4) {
                    await walkTo(bot, new pf.goals.GoalNear(b.x, b.y, b.z, 2), 15_000, noWorkMovements(bot));
                }
                if (reachOf(bot, block.position) > 4.6) {
                    // the top of a pillar too tall to reach from the ground
                    const pillar = tracker.at({ x: b.x, y: b.y - 1, z: b.z });
                    if (pillar && climbs < 3 && !interrupted()) {
                        climbs++;
                        const up = await climbOnto(bot, b, tracker, scaffoldNames(bot));
                        dbg('climb', up, bot.entity.position.floored().toString());
                        if (up) {
                            broke += await descend(bot, tracker, { isProtected, interrupted });
                            if (tracker.at(feetBlockPos(bot))) await stepOffScaffold(bot, tracker);
                            continue;
                        }
                    }
                    throw new Error('out of reach');
                }
                // never break scaffold he is standing on over a drop
                const feet = feetBlockPos(bot);
                if (tracker.at(feet) && !standable(bot.blockAt(feet.offset(0, -1, 0)))) throw new Error('standing on a bridge');
                const fresh = bot.blockAt(block.position);
                if (!tracker.same(fresh?.name, b.name)) { tracker.drop(b); continue; }
                await digIt(bot, fresh);
                tracker.drop(b);
                broke++;
            } catch (e) {
                dbg('skip', b.x, b.y, b.z, e?.message);
                try { bot.pathfinder.stop(); } catch { }
                // could not reach it: leave it for later, but stop trying this one now
                b.skipUntil = Date.now() + 10 * 60_000;
                tracker.blocks = tracker.blocks.filter(x => x !== b).concat([b]);
                if (tries > 6 && !broke) break;
            }
            // a block that came down under him: land, and carry on from there
            if (tracker.at(feetBlockPos(bot))) broke += await descend(bot, tracker, { isProtected, interrupted });
        }
        // after an action: end up back where it left him
        if (comeBack && bot.entity.position.distanceTo(start) > 3 && !interrupted()) {
            await walkTo(bot, new pf.goals.GoalNear(Math.floor(start.x), Math.floor(start.y), Math.floor(start.z), 1), 20_000, noWorkMovements(bot));
        }
    } finally { agent.juniperCleaning = false; }
    if (broke) tracker.save();
    return broke;
}

// Old pillars from before he kept track (or that he lost track of): a column
// of 3 or more dirt, cobblestone or netherrack blocks standing alone with air
// on all four sides is not something anyone builds, so he adds them to his
// list. Never protected blocks.
export const PILLAR_BLOCKS = new Set(['dirt', 'cobblestone', 'netherrack', 'cobbled_deepslate', 'coarse_dirt']);
export async function findOldPillars(bot, { center, radius = 40, isProtected = () => false, yieldEvery = 200 } = {}) {
    const c = (center || bot.entity.position).floored ? (center || bot.entity.position).floored() : new Vec3(Math.floor(center.x), Math.floor(center.y), Math.floor(center.z));
    const lone = p => [[1, 0], [-1, 0], [0, 1], [0, -1]].every(([dx, dz]) => isAir(bot.blockAt(p.offset(dx, 0, dz))));
    const found = [];
    let n = 0;
    for (let dx = -radius; dx <= radius; dx++) {
        for (let dz = -radius; dz <= radius; dz++) {
            if (dx * dx + dz * dz > radius * radius) continue;
            let run = [];
            for (let y = c.y + 40; y >= c.y - 24; y--) {
                const p = new Vec3(c.x + dx, y, c.z + dz);
                const b = bot.blockAt(p);
                if (b && PILLAR_BLOCKS.has(b.name) && lone(p)) { run.push(b); continue; }
                // the run ends: count it if it is tall and stands on something
                if (run.length >= 3 && isAir(bot.blockAt(run[0].position.offset(0, 1, 0))) && !run.some(x => isProtected(x))) found.push(...run);
                run = [];
            }
            if (++n % yieldEvery === 0) await new Promise(r => setImmediate(r));
        }
    }
    return found;
}

// Watch for scaffolding and clean up after actions and when he is idle.
export function installScaffoldCleanup(agent, tracker, { isProtected = () => false, quiet = () => true, pickup = null, sweepCenter = null } = {}) {
    const bot = agent.bot;
    let names = null;
    const building = () => bot.juniperBuilding || agent.juniperBuilding;
    bot.on('blockPlaced', (_old, placed) => {
        try {
            if (!placed?.position || building()) return;
            names = names || scaffoldNames(bot);
            if (!names.has(placed.name)) return;
            // a single block he placed on purpose: tidy it later, not straight away
            const label = agent.actions?.currentActionLabel || '';
            const later = /placeHere/.test(label) ? { skipUntil: Date.now() + 10 * 60_000 } : {};
            tracker.track(placed.position, placed.name, bot.game?.dimension, later);
        } catch { }
    });
    // The pathfinder places blocks mid-jump, and when the server's answer comes
    // late no blockPlaced event fires. So also watch the world: air that turns
    // into the block he is holding, right next to him, is his.
    bot.on('blockUpdate', (old, now) => {
        try {
            if (!now?.position || building() || !bot.entity) return;
            if (old && !/^(air|cave_air|void_air|water|short_grass|tall_grass|snow)$/.test(old.name)) return;
            if (!now.name || !tracker.same(now.name, bot.heldItem?.name)) return;
            names = names || scaffoldNames(bot);
            if (!names.has(now.name)) return;
            if (bot.entity.position.distanceTo(now.position.offset(0.5, 0.5, 0.5)) > 5.5) return;
            const label = agent.actions?.currentActionLabel || '';
            const later = /placeHere/.test(label) ? { skipUntil: Date.now() + 10 * 60_000 } : {};
            tracker.track(now.position, now.name, bot.game?.dimension, later);
        } catch { }
    });

    // The pathfinder pillars and bridges whenever placing a block is cheap. Make
    // it cost more, so he walks round, uses stairs and ladders, or digs a step,
    // and only towers up when there is no other way.
    try {
        if (pf.Movements && !pf.Movements.__juniperPlaceCost) {
            const Orig = pf.Movements, min = tracker.cfg.minPlaceCost;
            class Movements extends Orig {
                constructor(...a) {
                    super(...a);
                    let cost = Math.max(this.placeCost ?? 1, min);
                    Object.defineProperty(this, 'placeCost', { get: () => cost, set: v => { cost = Math.max(Number(v) || 0, min); }, configurable: true, enumerable: true });
                }
            }
            Movements.__juniperPlaceCost = true;
            pf.Movements = Movements;
        }
    } catch { }

    const run = async (opts = {}) => {
        const broke = await cleanUp(agent, tracker, { isProtected, interrupted: () => !!bot.interrupt_code, ...opts });
        if (broke && pickup) { try { await pickup(bot); } catch { } }
        return broke;
    };
    const pending = () => {
        if (!bot.entity) return false;
        if (tracker.at(feetBlockPos(bot))) return true;
        return tracker.plan(bot, { isProtected, bridges: false }).length > 0;
    };

    // Right after each action (inside it, so nothing else starts first), take
    // down what is near. Not after building or cleaning, and not when he was
    // stopped on purpose.
    if (tracker.cfg.afterActions && agent.actions?.runAction && !agent.actions.__juniperScaffold) {
        const orig = agent.actions.runAction.bind(agent.actions);
        agent.actions.runAction = (label, fn, opts) => {
            if (/^mode:|cleanUpScaffold|build|blueprint|stay|placeHere/i.test(String(label))) return orig(label, fn, opts);
            return orig(label, async (...a) => {
                let err = null;
                try { await fn(...a); } catch (e) { err = e; }
                try {
                    if (!bot.interrupt_code && !building() && pending()) {
                        const n = await run({ comeBack: true });
                        if (n) console.log(`[juniper] took down ${n} block${n > 1 ? 's' : ''} I placed to get around`);
                    }
                } catch { }
                if (err) throw err;
            }, opts);
        };
        agent.actions.__juniperScaffold = true;
    }

    let timer = null;
    if (tracker.cfg.auto) bot.on('idle', () => {
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => {
            timer = null;
            try {
                if (!agent.isIdle?.() || agent.juniperCleaning || building() || !quiet()) return;
                if (!pending()) return;
                agent.actions.runAction('action:cleanUpScaffold', async () => {
                    const n = await run();
                    if (n) console.log(`[juniper] tidied up ${n} scaffold block${n > 1 ? 's' : ''}`);
                }).catch(() => { });
            } catch { }
        }, tracker.cfg.idleDelayMs);
        timer.unref?.();
    });

    // Once per version of this cleanup: look for old pillars near home.
    if (tracker.cfg.sweep) {
        const flag = path.join(path.dirname(tracker.file), 'scaffold_sweep_v1');
        const sweep = async () => {
            if (existsSync(flag) || !bot.entity) return;
            const center = sweepCenter?.() || bot.entity.position;
            if (center.dimension && normDim(center.dimension) !== normDim(bot.game?.dimension)) return;
            if (Math.hypot(center.x - bot.entity.position.x, center.z - bot.entity.position.z) > 48) return; // wait until he is near home
            try {
                const old = await findOldPillars(bot, { center, radius: 40, isProtected });
                let added = 0;
                for (const b of old) if (tracker.track(b.position, b.name, bot.game?.dimension, { old: true })) added++;
                writeFileSync(flag, new Date().toISOString());
                if (added) console.log(`[juniper] found ${added} old pillar block${added > 1 ? 's' : ''} to take down`);
            } catch { }
        };
        const iv = setInterval(() => { sweep().then(() => { if (existsSync(flag)) clearInterval(iv); }); }, 60_000);
        iv.unref?.();
        setTimeout(() => sweep(), 20_000).unref?.();
    }
    return run;
}

export function scaffoldCommand(getRun, getTracker) {
    return {
        name: '!cleanUpScaffold',
        description: 'Take down the blocks you placed nearby just to climb up or cross gaps (pillars and bridges), like a tidy player.',
        perform: async function (agent) {
            const run = getRun(), t = getTracker();
            if (!run || !t) return 'Scaffold cleanup is off.';
            if (!t.near(agent.bot.entity.position, agent.bot.game?.dimension, t.cfg.walkRadius).length) return 'There are no blocks of yours to tidy up nearby.';
            for (const b of t.blocks) delete b.skipUntil; // asked to: try them all again
            const n = await run({ bridges: true });
            const left = t.near(agent.bot.entity.position, agent.bot.game?.dimension, t.cfg.walkRadius).length;
            return `Tidied up ${n} block${n === 1 ? '' : 's'}.${left ? ` ${left} more are out of reach from here.` : ''}`;
        }
    };
}
