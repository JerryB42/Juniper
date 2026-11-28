// Scaffold cleanup: blocks Juniper places only to get somewhere (pillaring up,
// bridging a gap) are remembered, and when he has nothing else going on he
// breaks the ones he can reach, like a tidy player would. Never inside a
// protected area, never the block he stands on, never a block something else
// now rests on, and never while he stands on scaffold himself. So the top of
// a tall pillar or the middle of a long bridge can stay behind.
//   bots/<name>/scaffold.json   [{ x, y, z, name, at, dimension }]
import path from 'node:path';
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import pf from 'mineflayer-pathfinder';
import Vec3 from 'vec3';

export const DEFAULTS = { enabled: true, auto: true, maxTracked: 200, perCleanup: 24, maxSeconds: 60, walkRadius: 16, keepHours: 3, idleDelayMs: 4000 };
const FALLBACK = ['dirt', 'cobblestone', 'netherrack', 'cobbled_deepslate', 'stone', 'andesite', 'diorite', 'granite', 'deepslate', 'tuff', 'blackstone', 'end_stone'];
const normDim = d => String(d || 'overworld').replace(/^minecraft:/, '');
const key = p => `${p.x},${p.y},${p.z}`;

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

    track(pos, name, dimension) {
        const p = { x: Math.floor(pos.x), y: Math.floor(pos.y), z: Math.floor(pos.z) };
        if (this.blocks.some(b => key(b) === key(p))) return;
        this.blocks.push({ ...p, name, at: new Date(this.now()).toISOString(), dimension: normDim(dimension) });
        this.prune();
        this.save();
    }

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
    plan(bot, { isProtected = () => false } = {}) {
        const me = bot.entity.position;
        const out = [];
        for (const b of this.near(me, bot.game?.dimension, this.cfg.walkRadius)) {
            const block = bot.blockAt(new Vec3(b.x, b.y, b.z));
            if (!block) continue;
            if (block.name !== b.name) { this.drop(b); continue; } // already gone or changed by someone
            if (b.x === Math.floor(me.x) && b.z === Math.floor(me.z) && b.y < me.y) continue; // what he stands on
            if (isProtected(block)) continue;
            const above = bot.blockAt(new Vec3(b.x, b.y + 1, b.z));
            const tracked = this.blocks.some(t => t.x === b.x && t.y === b.y + 1 && t.z === b.z);
            if (above && !tracked && !/^(air|cave_air|void_air)$/.test(above.name)) continue;
            out.push({ b, block });
        }
        out.sort((p, q) => (q.b.y - p.b.y) || (me.distanceTo(p.block.position) - me.distanceTo(q.block.position)));
        return out.slice(0, this.cfg.perCleanup);
    }

    promptLine(pos, dimension) {
        if (!pos) return '';
        const n = this.near(pos, dimension, 48).length;
        if (!n) return '';
        return `You placed ${n} block${n > 1 ? 's' : ''} nearby just to climb or cross gaps. You tidy them up by yourself when you have a moment, or right away with !cleanUpScaffold.`;
    }
}

// Names of the blocks the pathfinder uses as scaffolding.
function scaffoldNames(bot) {
    const ids = bot.pathfinder?.movements?.scafoldingBlocks || [];
    const names = new Set(ids.map(id => bot.registry?.items?.[id]?.name).filter(Boolean));
    for (const n of FALLBACK) names.add(n);
    return names;
}

// Break the planned blocks. Returns how many came down.
export async function cleanUp(agent, tracker, { isProtected, interrupted = () => false } = {}) {
    const bot = agent.bot;
    const until = Date.now() + tracker.cfg.maxSeconds * 1000;
    let broke = 0, tries = 0;
    agent.juniperCleaning = true;
    try {
        for (; ;) {
            if (interrupted() || Date.now() > until || tries > tracker.cfg.perCleanup + 6) break;
            const next = tracker.plan(bot, { isProtected })[0];
            if (!next) break;
            tries++;
            const { b, block } = next;
            try {
                if (bot.entity.position.distanceTo(block.position.offset(0.5, 0.5, 0.5)) > 4.4) {
                    // walk over without digging or placing anything new
                    try {
                        const m = new pf.Movements(bot);
                        m.canDig = false; m.canPlaceOn = false; m.allow1by1towers = false; m.allowParkour = false;
                        bot.pathfinder.setMovements(m);
                    } catch { }
                    await Promise.race([
                        bot.pathfinder.goto(new pf.goals.GoalNear(b.x, b.y, b.z, 3)),
                        new Promise((_, rej) => setTimeout(() => rej(new Error('too far')), 15_000)),
                    ]);
                }
                if (bot.entity.position.distanceTo(block.position.offset(0.5, 0.5, 0.5)) > 4.6) throw new Error('out of reach');
                // Never while standing on scaffold himself: breaking a bridge from the
                // middle could strand him over a drop or lava.
                const feet = bot.entity.position.offset(0, -0.5, 0).floored();
                if (tracker.blocks.some(t => t.x === feet.x && t.y === feet.y && t.z === feet.z)) throw new Error('standing on scaffold');
                const fresh = bot.blockAt(block.position);
                if (fresh?.name !== b.name) { tracker.drop(b); continue; }
                try { await bot.tool?.equipForBlock?.(fresh); } catch { }
                await bot.dig(fresh, true);
                tracker.drop(b);
                broke++;
            } catch {
                try { bot.pathfinder.stop(); } catch { }
                // could not reach it: leave it for later, but stop trying this one now
                b.skipUntil = Date.now() + 10 * 60_000;
                tracker.blocks = tracker.blocks.filter(x => x !== b).concat([b]);
                if (tries > 4 && !broke) break;
            }
        }
    } finally { agent.juniperCleaning = false; }
    return broke;
}

// Watch for scaffolding and clean up when he is idle.
export function installScaffoldCleanup(agent, tracker, { isProtected = () => false, quiet = () => true, pickup = null } = {}) {
    const bot = agent.bot;
    let names = null;
    bot.on('blockPlaced', (_old, placed) => {
        try {
            if (!placed?.position || bot.juniperBuilding || agent.juniperBuilding) return;
            if (!bot.pathfinder?.isMoving?.()) return; // only blocks placed on the way somewhere
            names = names || scaffoldNames(bot);
            if (!names.has(placed.name)) return;
            tracker.track(placed.position, placed.name, bot.game?.dimension);
        } catch { }
    });
    // planned blocks that could not be reached are skipped for a while
    const origPlan = tracker.plan.bind(tracker);
    tracker.plan = (b, o) => origPlan(b, o).filter(x => !x.b.skipUntil || x.b.skipUntil < Date.now());

    const run = async () => {
        const broke = await cleanUp(agent, tracker, { isProtected, interrupted: () => !!bot.interrupt_code });
        if (broke && pickup) { try { await pickup(bot); } catch { } }
        return broke;
    };

    let timer = null;
    if (tracker.cfg.auto) bot.on('idle', () => {
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => {
            timer = null;
            try {
                if (!agent.isIdle?.() || agent.juniperCleaning || bot.juniperBuilding || !quiet()) return;
                if (!bot.entity || !tracker.plan(bot, { isProtected }).length) return;
                agent.actions.runAction('action:cleanUpScaffold', async () => {
                    const n = await run();
                    if (n) console.log(`[juniper] tidied up ${n} scaffold block${n > 1 ? 's' : ''}`);
                }).catch(() => { });
            } catch { }
        }, tracker.cfg.idleDelayMs);
        timer.unref?.();
    });
    return run;
}

export function scaffoldCommand(getRun, getTracker) {
    return {
        name: '!cleanUpScaffold',
        description: 'Break the blocks you placed nearby just to climb up or cross gaps (pillars and bridges), like a tidy player.',
        perform: async function (agent) {
            const run = getRun(), t = getTracker();
            if (!run || !t) return 'Scaffold cleanup is off.';
            if (!t.near(agent.bot.entity.position, agent.bot.game?.dimension, t.cfg.walkRadius).length) return 'There are no blocks of yours to tidy up nearby.';
            const n = await run();
            const left = t.near(agent.bot.entity.position, agent.bot.game?.dimension, t.cfg.walkRadius).length;
            return `Tidied up ${n} block${n === 1 ? '' : 's'}.${left ? ` ${left} more are out of reach from here.` : ''}`;
        }
    };
}
