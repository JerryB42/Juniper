// juniper practice, without a server: the steps sent to the helper plugin,
// pausing and resuming his own plans, always ending (things put back), and
// the request / status / report files.
// Run: node tests/practice_units.mjs
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import vec3 from 'vec3';

const data = mkdtempSync(path.join(os.tmpdir(), 'juniper-practice-'));
process.env.JUNIPER_DATA = data;
const Vec3 = vec3.Vec3 || vec3;
const { runPractice, startPracticeWatch, practicePaths, PracticeWorld } = await import('../src/juniper/practice.js');
const { pickDrills, DRILLS } = await import('../src/juniper/practice_drills.js');
const { ServerLink } = await import('../src/juniper/server_link.js');

let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log('ok -', name); };
const wait = ms => new Promise(r => setTimeout(r, ms));

// A pretend server + helper plugin: answers each step and changes the pretend world.
function fakeWorld({ failOn = null, silentOn = null } = {}) {
    const blocks = new Map(), sent = [];
    const bot = {
        entity: { position: new Vec3(10, 64, 10) }, game: { dimension: 'minecraft:overworld' },
        inventory: { list: [], items() { return this.list; } }, entities: {},
        blockAt: p => ({ name: blocks.get(`${p.x},${p.y},${p.z}`) || 'air', position: p }),
        waitForTicks: async () => { }, waitForChunksToLoad: async () => { },
        modes: { on: { hunting: true, torch_placing: true, item_collecting: true, elbow_room: false }, isOn(m) { return !!this.on[m]; }, setOn(m, v) { this.on[m] = v; } },
        pathfinder: { stop() { } },
    };
    const link = new ServerLink(mkdtempSync(path.join(os.tmpdir(), 'jl-')));
    link.connected = true;
    const saved = { at: bot.entity.position.clone(), inv: [{ name: 'diamond', count: 3 }] };
    bot.inventory.list = [...saved.inv];
    let practicing = false;
    link.sendPractice = msg => {
        sent.push(msg);
        if (msg.op === silentOn) return;
        setTimeout(() => {
            const reply = { type: 'practice', id: msg.id, op: msg.op, ok: true };
            const inside = ['give', 'clear', 'fill', 'spawn', 'tp', 'xp'];
            if (msg.op === failOn) { reply.ok = false; reply.error = 'nope'; }
            // like the real plugin: these only work once he is in the practice world
            else if (inside.includes(msg.op) && bot.game.dimension !== 'minecraft:juniper_practice') { reply.ok = false; reply.error = 'not in the practice world'; }
            else switch (msg.op) {
                case 'start': practicing = true; bot.inventory.list = []; break;
                case 'arena': Object.assign(reply, { x: 5000 + msg.n * 64, y: -60, z: 0 }); bot.entity.position = new Vec3(5000 + msg.n * 64 + 0.5, -60, 0.5); bot.game.dimension = 'minecraft:juniper_practice'; break;
                case 'give': bot.inventory.list.push({ name: msg.item, count: msg.count }); break;
                case 'clear': bot.inventory.list = []; break;
                case 'end': practicing = false; bot.entity.position = saved.at.clone(); bot.inventory.list = [...saved.inv]; bot.game.dimension = 'minecraft:overworld'; break;
            }
            for (const fn of link.practiceListeners) fn(reply);
        }, 5);
    };
    const sp = { active: true, isActive() { return this.active; }, async pause() { this.active = false; }, start() { this.active = true; } };
    const agent = { bot, self_prompter: sp, history: { lines: [], add(r, m) { this.lines.push(m); } },
        actions: { stops: 0, async stop() { this.stops++; }, async runAction(label, fn) { await fn(); return { success: true }; } } };
    const skills = { placeBlock: async (b, name, x, y, z) => { blocks.set(`${x},${y},${z}`, name); return true; } };
    return { bot, link, agent, skills, sent, blocks, isPracticing: () => practicing };
}

await t('the drill list', async () => {
    assert.deepEqual(pickDrills({ real: false }), ['pillar', 'oldPillar', 'bridge', 'walkAround', 'mineStone', 'chopTree', 'placeTorch', 'walkOut']);
    for (const d of ['craft', 'smelt', 'farm', 'pen', 'breed', 'tame', 'fish', 'enchant', 'anvil', 'brew', 'portal', 'tunnel']) assert.ok(pickDrills().includes(d) && DRILLS[d].real, d);
    assert.deepEqual(pickDrills({ only: 'fish, craft' }), ['craft', 'fish']);
});

await t('a run: pauses his plans, sends the steps, puts everything back, resumes', async () => {
    const f = fakeWorld();
    const r = await runPractice(f.agent, { runs: 2, only: 'placeTorch' }, { link: f.link, skills: f.skills });
    assert.equal(r.error, null);
    assert.equal(r.pass, 2); assert.equal(r.runs, 2);
    assert.deepEqual(f.sent.map(m => m.op), ['start', 'arena', 'give', 'clear', 'arena', 'give', 'end']);
    assert.deepEqual(f.sent.filter(m => m.op === 'arena').map(m => m.n), [0, 1], 'a fresh patch each time');
    assert.deepEqual(f.sent.find(m => m.op === 'give'), { id: 3, op: 'give', item: 'torch', count: 4 });
    assert.ok(f.sent.every((m, i) => m.id === i + 1), 'numbered steps');
    assert.equal(f.isPracticing(), false);
    assert.deepEqual(f.bot.inventory.list, [{ name: 'diamond', count: 3 }], 'his things are back');
    assert.equal(f.agent.self_prompter.active, true, 'his own plans resumed');
    assert.equal(f.agent.juniperPracticing, false);
    assert.deepEqual(f.bot.modes.on, { hunting: true, torch_placing: true, item_collecting: true, elbow_room: false }, 'modes back as they were');
    assert.equal(f.link.practiceListeners.size, 0);
    assert.match(r.report, /Passed 2 of 2/);
    assert.match(r.report, /placeTorch\s+2\/2 \(100%\)/);
});

await t('modes that would get in the way are off during the run', async () => {
    const f = fakeWorld();
    let during = null;
    f.skills.placeBlock = async (b, name, x, y, z) => { during = { ...f.bot.modes.on, practicing: f.agent.juniperPracticing, plans: f.agent.self_prompter.active }; f.blocks.set(`${x},${y},${z}`, name); return true; };
    await runPractice(f.agent, { runs: 1, only: 'placeTorch' }, { link: f.link, skills: f.skills });
    assert.deepEqual(during, { hunting: false, torch_placing: false, item_collecting: false, elbow_room: false, practicing: true, plans: false });
});

await t('a failing drill is counted, and the run still ends cleanly', async () => {
    const f = fakeWorld();
    f.skills.placeBlock = async () => { throw new Error('no reach'); };
    const r = await runPractice(f.agent, { runs: 1, only: 'placeTorch' }, { link: f.link, skills: f.skills });
    assert.equal(r.pass, 0);
    assert.match(r.report, /FAIL - error: no reach/);
    assert.equal(f.sent.at(-1).op, 'end');
    assert.equal(f.isPracticing(), false);
});

await t('if the plugin refuses to start, nothing is left half done', async () => {
    const f = fakeWorld({ failOn: 'start' });
    const r = await runPractice(f.agent, { runs: 1, only: 'placeTorch' }, { link: f.link, skills: f.skills });
    assert.match(r.error, /nope/);
    assert.equal(f.sent.at(-1).op, 'end', 'still asks for his things back');
    assert.equal(f.agent.self_prompter.active, true);
});

await t('an older plugin that never answers: clear message, plans resume', async () => {
    const f = fakeWorld({ silentOn: 'start' });
    const r = await runPractice(f.agent, { runs: 1, only: 'placeTorch' }, { link: f.link, skills: f.skills, world: new PracticeWorld(f.link, f.bot, { timeoutMs: 50 }) });
    assert.match(r.error, /no answer from the helper plugin for "start"/);
    assert.equal(f.agent.self_prompter.active, true);
    assert.equal(f.agent.juniperPracticing, false);
});

await t('no plugin connected, or a drill name that does not exist', async () => {
    const f = fakeWorld();
    f.link.connected = false;
    assert.match((await runPractice(f.agent, {}, { link: f.link })).error, /juniper plugin/);
    f.link.connected = true;
    assert.match((await runPractice(f.agent, { only: 'dance' }, { link: f.link })).error, /no drills called "dance"/);
    assert.equal(f.sent.length, 0, 'nothing sent');
});

await t('a stop request ends it after the current drill', async () => {
    const f = fakeWorld();
    let calls = 0;
    const r = await runPractice(f.agent, { runs: 5, only: 'placeTorch', shouldStop: () => ++calls > 2 }, { link: f.link, skills: f.skills });
    assert.equal(r.runs, 2);
    assert.equal(r.stopped, true);
    assert.match(r.report, /Stopped early/);
    assert.equal(f.sent.at(-1).op, 'end');
});

await t('if he leaves the practice world mid-run (say he died), the run stops', async () => {
    const f = fakeWorld();
    f.skills.placeBlock = async (b, name, x, y, z) => { f.bot.game.dimension = 'minecraft:overworld'; return true; };
    const r = await runPractice(f.agent, { runs: 3, only: 'placeTorch' }, { link: f.link, skills: f.skills });
    assert.match(r.error, /left the practice world/);
    assert.equal(r.runs, 1);
});

await t('scaffold he placed in the practice world is forgotten afterwards', async () => {
    const f = fakeWorld();
    const tracker = { blocks: [{ x: 1, dimension: 'overworld' }, { x: 2, dimension: 'juniper_practice' }], saved: 0, save() { this.saved++; } };
    await runPractice(f.agent, { runs: 1, only: 'placeTorch' }, { link: f.link, skills: f.skills, tracker });
    assert.deepEqual(tracker.blocks, [{ x: 1, dimension: 'overworld' }]);
});

await t('the request file starts a run; status and report files are written', async () => {
    const f = fakeWorld();
    const p = practicePaths();
    const stop = startPracticeWatch(() => f.agent, () => ({ link: f.link, skills: f.skills }), { everyMs: 20 });
    writeFileSync(p.request, JSON.stringify({ id: 'abc', runs: 1, only: 'placeTorch', at: new Date().toISOString() }));
    let s = null;
    for (let i = 0; i < 200; i++) { await wait(20); s = JSON.parse(readFileSync(p.status, 'utf8') || '{}'); if (s.state === 'done') break; }
    stop();
    assert.equal(s.id, 'abc'); assert.equal(s.state, 'done'); assert.equal(s.pass, 1); assert.equal(s.runs, 1);
    assert.ok(!existsSync(p.request), 'request used up');
    assert.match(readFileSync(s.report, 'utf8'), /Pass rates/);
    assert.match(f.agent.history.lines.at(-1), /passed 1 of 1/);
});

await t('an old request is skipped', async () => {
    const f = fakeWorld();
    const p = practicePaths();
    const stop = startPracticeWatch(() => f.agent, () => ({ link: f.link, skills: f.skills }), { everyMs: 20 });
    writeFileSync(p.request, JSON.stringify({ id: 'old', runs: 1, at: new Date(Date.now() - 2 * 3600_000).toISOString() }));
    let s = null;
    for (let i = 0; i < 100; i++) { await wait(20); s = JSON.parse(readFileSync(p.status, 'utf8')); if (s.id === 'old') break; }
    stop();
    assert.equal(s.state, 'failed'); assert.match(s.error, /more than an hour old/);
    assert.equal(f.sent.length, 0);
});

console.log(`\nALL ${n} PRACTICE TESTS OK`);
