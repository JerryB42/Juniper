// `juniper practice`: Juniper runs his own skills over and over in a small flat
// practice world inside Kai's server (made by the Juniper Helper plugin, loaded
// only for the run) and writes down how often each one works.
//
// How a run goes:
//  1. `juniper practice [runs] [--only a,b]` writes <data>/practice_request.json
//  2. here, his own plans pause, and the plugin saves his things and his spot
//  3. each drill (practice_drills.js) gets a fresh patch, is set up with a few
//     everyday items, and runs his real skill; no Claude calls are made
//  4. the plugin puts his things and spot back, his plans resume, and the
//     results go to <data>/reports/practice-*.txt and <data>/practice_status.json
// `juniper practice stop` (or <data>/practice_stop.json) ends it after the
// current drill. If anything breaks, the plugin still puts his things back,
// at the latest when he next joins.
import path from 'node:path';
import { existsSync, readFileSync, writeFileSync, mkdirSync, readdirSync, unlinkSync, renameSync } from 'node:fs';
import vec3 from 'vec3';
import { dataPath } from './paths.js';
import { DRILLS, pickDrills, summarize } from './practice_drills.js';

const Vec3 = vec3.Vec3 || vec3;
const wait = ms => new Promise(r => setTimeout(r, ms));
const KEEP_REPORTS = 10;
const QUIET_MODES = ['hunting', 'torch_placing', 'item_collecting', 'elbow_room', 'idle_staring'];

function readJson(f) { try { return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : null; } catch { return null; } }
function writeJson(f, v) { mkdirSync(path.dirname(f), { recursive: true }); writeFileSync(f + '.tmp', JSON.stringify(v, null, 2)); renameSync(f + '.tmp', f); }
const countOf = (bot, name) => bot.inventory.items().filter(i => i.name === name).reduce((a, i) => a + i.count, 0);

// One step at a time to the plugin, each answered on juniper:events.
export class PracticeWorld {
    constructor(link, bot, { timeoutMs = 15000 } = {}) {
        this.link = link; this.bot = bot; this.timeoutMs = timeoutMs;
        this.nextId = 1; this.waiting = new Map(); this.arenaNo = 0; this.origin = null;
        this.onReply = msg => {
            const w = this.waiting.get(msg.id);
            if (!w) return;
            this.waiting.delete(msg.id);
            clearTimeout(w.timer);
            if (msg.ok) w.resolve(msg); else w.reject(new Error(msg.error || 'the server said no'));
        };
        link.practiceListeners.add(this.onReply);
    }
    close() { this.link.practiceListeners.delete(this.onReply); }

    step(op, args = {}) {
        if (!this.link.sendPractice) return Promise.reject(new Error('the practice channel is not open'));
        const id = this.nextId++;
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => { this.waiting.delete(id); reject(new Error(`no answer from the helper plugin for "${op}"`)); }, this.timeoutMs);
            this.waiting.set(id, { resolve, reject, timer });
            try { this.link.sendPractice({ id, op, ...args }); } catch (err) { clearTimeout(timer); this.waiting.delete(id); reject(err); }
        });
    }

    async ticks(n = 4) { try { await this.bot.waitForTicks(n); } catch { await wait(n * 50); } }

    async start() { await this.step('start'); await this.ticks(4); }
    async end() { await this.step('end'); await this.ticks(10); }

    async arena() {
        const r = await this.step('arena', { n: this.arenaNo++ });
        const o = { x: r.x, y: r.y, z: r.z };
        const until = Date.now() + 10_000;
        while (Date.now() < until) {
            const p = this.bot.entity?.position;
            if (p && Math.abs(p.x - (o.x + 0.5)) < 1.5 && Math.abs(p.z - (o.z + 0.5)) < 1.5) break;
            await wait(200);
        }
        try { await this.bot.waitForChunksToLoad(); } catch { }
        await this.ticks(10);
        this.origin = o;
        if (!this.dimension) this.dimension = this.bot.game?.dimension || null; // the practice world's name, as the server tells it
        return o;
    }

    async give(item, count = 1) {
        const before = countOf(this.bot, item);
        await this.step('give', { item, count });
        for (let i = 0; i < 30 && countOf(this.bot, item) < before + count; i++) await wait(100);
    }
    async clear() {
        // the plugin only clears inside the practice world, and start() has
        // already emptied his pockets, so nothing to do before the first patch
        if (!this.origin) return;
        await this.step('clear');
        for (let i = 0; i < 30 && this.bot.inventory.items().length; i++) await wait(100);
    }
    async fill(x1, y1, z1, x2, y2, z2, block) { await this.step('fill', { x1, y1, z1, x2, y2, z2, block }); await this.ticks(4); }
    async spawn(kind, x, y, z, count = 1) {
        await this.step('spawn', { kind, x, y, z, count });
        for (let i = 0; i < 30 && !Object.values(this.bot.entities).some(e => e.name === kind && e.position.distanceTo(new Vec3(x, y, z)) < 6); i++) await wait(100);
        await this.ticks(10);
    }
    async tp(x, y, z) { await this.step('tp', { x, y, z }); await this.ticks(8); }
    async xp(level) {
        await this.step('xp', { level });
        for (let i = 0; i < 30 && (this.bot.experience?.level ?? -1) !== level; i++) await wait(100);
    }
}

export function practicePaths() {
    return {
        request: dataPath('practice_request.json'),
        stop: dataPath('practice_stop.json'),
        status: dataPath('practice_status.json'),
        reports: path.dirname(dataPath('reports', 'x')),
    };
}

function writeReport(text) {
    const dir = practicePaths().reports;
    mkdirSync(dir, { recursive: true });
    const old = readdirSync(dir).filter(f => /^practice-\d{8}T\d{4}\.txt$/.test(f)).sort();
    for (const f of old.slice(0, Math.max(0, old.length - (KEEP_REPORTS - 1)))) { try { unlinkSync(path.join(dir, f)); } catch { } }
    const file = path.join(dir, `practice-${new Date().toISOString().replace(/[-:]/g, '').slice(0, 13)}.txt`);
    writeFileSync(file, text);
    return file;
}

// Pauses his own life, runs the drills, and always gives everything back.
export async function runPractice(agent, { runs = 2, only = '', shouldStop = () => false, onProgress = () => { } } = {}, deps = {}) {
    const bot = agent.bot;
    const link = deps.link || agent.juniperServer;
    if (!link?.connected) return { error: "the Juniper Helper plugin isn't answering. Run: juniper plugin, then restart the server in AMP" };
    if (!bot?.entity) return { error: 'he is not in the world right now' };
    runs = Math.max(1, Math.min(10, Math.round(Number(runs) || 2)));
    const names = pickDrills({ only, real: true });
    if (!names.length) return { error: `no drills called "${only}". Drills: ${pickDrills().join(', ')}` };

    const world = deps.world || new PracticeWorld(link, bot, deps.worldOpts);
    const sp = agent.self_prompter;
    const wasActive = !!sp?.isActive?.();
    const modes = {};
    const startDim = bot.game?.dimension;
    let practiceDim = null;
    const results = {};
    const started = new Date();
    let error = null, stopped = false, done = 0;
    const total = names.length * runs;

    agent.juniperPracticing = true;
    console.log(`[practice] starting: ${names.join(', ')} x${runs}`);
    try {
        if (wasActive) await sp.pause(); else await agent.actions?.stop?.();
        for (const m of QUIET_MODES) {
            try { if (bot.modes?.isOn?.(m)) { modes[m] = true; bot.modes.setOn(m, false); } } catch { }
        }
        await world.start();

        const inPractice = () => {
            if (practiceDim && practiceDim !== startDim) return bot.game?.dimension === practiceDim;
            return (bot.entity?.position?.x ?? 0) > 4900;
        };
        const c = {
            real: true, bot, agent, skills: deps.skills, w: world,
            tracker: deps.tracker, tidy: deps.tidy || (async () => { }),
            at: (x, y, z) => bot.blockAt(new Vec3(x, y, z)),
            count: name => countOf(bot, name),
            settle: (ms = 1500) => wait(ms),
            action: null,
        };
        outer: for (const name of names) {
            const d = DRILLS[name];
            const r = results[name] = { pass: 0, runs: 0, notes: [], ok: [] };
            const minutes = d.minutes || 3;
            c.action = (label, fn) => agent.actions.runAction(label, fn, { timeout: minutes });
            for (let i = 0; i < runs; i++) {
                if (shouldStop()) { stopped = true; break outer; }
                onProgress({ drill: name, run: i + 1, runs, done, total });
                let ok = false, note = '';
                try {
                    await world.clear();
                    let timer;
                    try {
                        [ok, note] = await Promise.race([
                            d.run(c),
                            new Promise(res => { timer = setTimeout(() => res([false, `took over ${minutes} min`]), (minutes + 0.5) * 60_000); })
                        ]);
                    } finally { clearTimeout(timer); }
                } catch (e) { note = 'error: ' + (e?.message || e); }
                try { await agent.actions.stop(); } catch { }
                try { bot.pathfinder?.stop(); } catch { }
                if (!practiceDim) practiceDim = world.dimension || null;
                r.runs++; r.ok.push(!!ok); r.notes.push(note);
                if (ok) r.pass++;
                done++;
                console.log(`[practice] ${ok ? 'pass' : 'FAIL'} ${name} #${i + 1}: ${note}`);
                if (!inPractice()) { error = 'he left the practice world in the middle (maybe he died), so the run stopped'; break outer; }
            }
        }
    } catch (e) {
        error = e?.message || String(e);
        console.warn('[practice]', error);
    } finally {
        let back = false;
        for (let i = 0; i < 3 && !back; i++) {
            try { await world.end(); back = true; } catch (e) { console.warn('[practice] could not end:', e.message); await wait(2000); }
        }
        if (!back) error = (error ? error + '. ' : '') + 'The plugin did not confirm the end; his things go back when he next joins, or with /junie practice end';
        world.close?.();
        for (const m of Object.keys(modes)) { try { bot.modes.setOn(m, true); } catch { } }
        // forget scaffold he placed in the practice world
        try {
            if (deps.tracker && practiceDim && practiceDim !== startDim) {
                const dim = String(practiceDim).replace(/^minecraft:/, '');
                deps.tracker.blocks = deps.tracker.blocks.filter(b => b.dimension !== dim);
                deps.tracker.save();
            }
        } catch { }
        agent.juniperPracticing = false;
        if (wasActive && !agent.juniperPaused) { try { sp.start(); } catch { } }
        console.log('[practice] finished');
    }

    const s = summarize(results);
    const lines = [
        `Juniper practice, ${started.toISOString()} to ${new Date().toISOString()}.`,
        `In the practice world inside the server, ${runs} run(s) of each drill${only ? ` (only ${only})` : ''}.`,
        `Passed ${s.pass} of ${s.runs}.${stopped ? ' Stopped early.' : ''}${error ? ` Problem: ${error}.` : ''}`,
        '', '== Pass rates', ...s.lines, '', '== Every run',
    ];
    for (const [name, r] of Object.entries(results)) r.notes.forEach((n, i) => lines.push(`${name} #${i + 1}: ${r.ok[i] ? 'pass' : 'FAIL'} - ${n}`));
    lines.push('', 'Drills: ' + Object.entries(DRILLS).map(([n, d]) => `${n} (${d.what})`).join(', ') + '.');
    const report = lines.join('\n') + '\n';
    return { results, report, error, stopped, pass: s.pass, runs: s.runs, summary: s.lines };
}

// Watches for `juniper practice` and runs it once he is in the world.
export function startPracticeWatch(getAgent, getDeps, { everyMs = 3000 } = {}) {
    const p = practicePaths();
    let busy = false;
    const check = async () => {
        if (busy || !existsSync(p.request)) return;
        const agent = getAgent();
        if (!agent?.bot?.entity) return;
        const req = readJson(p.request) || {};
        try { unlinkSync(p.request); } catch { }
        try { unlinkSync(p.stop); } catch { }
        const id = String(req.id || Date.now());
        if (req.at && Date.now() - Date.parse(req.at) > 60 * 60_000) { writeJson(p.status, { id, state: 'failed', error: 'that practice request was more than an hour old, so it was skipped' }); return; }
        busy = true;
        const status = { id, state: 'running', started: new Date().toISOString() };
        writeJson(p.status, status);
        try {
            const r = await runPractice(agent, {
                runs: req.runs, only: req.only,
                shouldStop: () => existsSync(p.stop),
                onProgress: pr => writeJson(p.status, { ...status, ...pr }),
            }, getDeps(agent));
            if (r.report) {
                const file = writeReport(r.report);
                writeJson(p.status, { ...status, state: r.error ? 'failed' : 'done', finished: new Date().toISOString(), report: file, pass: r.pass, runs: r.runs, summary: r.summary, error: r.error || null, stopped: !!r.stopped });
                try { agent.history?.add('system', `You just practised your skills in the practice world and passed ${r.pass} of ${r.runs} drills. You are back where you were with all your things.`); } catch { }
            } else writeJson(p.status, { ...status, state: 'failed', error: r.error });
        } catch (e) {
            writeJson(p.status, { ...status, state: 'failed', error: e?.message || String(e) });
        } finally {
            try { unlinkSync(p.stop); } catch { }
            busy = false;
        }
    };
    const timer = setInterval(() => check().catch(e => console.warn('[practice]', e.message)), everyMs);
    timer.unref?.();
    return () => clearInterval(timer);
}
