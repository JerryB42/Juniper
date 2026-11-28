// Unit tests for the learning features: skill library, lessons from failures,
// map memory, the long road (goal ladder) and build review fixes.
// Run: node tests/addons/learning_units.mjs
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdtempSync } from 'node:fs';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import vec3 from 'vec3';

const data = mkdtempSync(path.join(os.tmpdir(), 'juniper-learn-'));
process.env.JUNIPER_DATA = data;
process.env.JUNIPER_DAILY_BUDGET = '3';
const require = createRequire(import.meta.url);
const mcData = require('minecraft-data')('1.21.6');
const { Vec3 } = vec3;

const { SkillLibrary, matchScore, parseCodeSummary, looksLikeItWorked } = await import('../../src/juniper/addons/skill_library.js');
const { Failures, installFailureWatch, guessCause, MARK } = await import('../../src/juniper/addons/failures.js');
const { MapMemory } = await import('../../src/juniper/addons/map_memory.js');
const { GoalLadder } = await import('../../src/juniper/addons/goal_ladder.js');
const { Builder } = await import('../../src/juniper/addons/builder.js');
const { Designer } = await import('../../src/juniper/addons/designer.js');
const { BlueprintStore } = await import('../../src/juniper/addons/blueprint_store.js');

let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log('ok -', name); };
const dir = name => path.join(data, 'bots', name);

// ---------------------------------------------------------------- skill library
const summary = (code, out) => 'Agent wrote this code: \n```' + code + '```\nCode Output:\n' + out;
await t('skill library: keeps code that worked, not code that failed', () => {
    const lib = new SkillLibrary(dir('S1'));
    assert.equal(lib.learn('build a small dirt shelter', summary('await skills.placeBlock(bot, "dirt", 1, 2, 3);', 'Placed dirt.')).wins, 1);
    assert.equal(lib.learn('mine 5 iron ore', summary('await skills.collectBlock(bot, "iron_ore", 5);', 'Error: no iron nearby')), null);
    assert.equal(lib.learn('anything', 'Code generation failed after 5 attempts.'), null);
    assert.equal(lib.skills.length, 1);
    // the same task again just counts another win
    lib.learn('build a small dirt shelter', summary('await skills.placeBlock(bot, "dirt", 4, 5, 6);', 'Placed dirt.'));
    assert.equal(lib.skills.length, 1);
    assert.equal(lib.skills[0].wins, 2);
    assert.match(lib.skills[0].code, /4, 5, 6/);
    // kept across restarts and offered for a similar task
    const again = new SkillLibrary(dir('S1'));
    const p = again.promptFor('build a dirt shelter for the night');
    assert.match(p, /Code you wrote before that worked/);
    assert.match(p, /placeBlock/);
    assert.equal(again.promptFor('go fishing in the river'), '');
    assert.ok(matchScore('build a small dirt shelter', 'build a dirt shelter') >= 0.5);
    assert.deepEqual(parseCodeSummary(summary('x()', 'ok')), { code: 'x()', output: 'ok' });
    assert.equal(looksLikeItWorked('Collected 5 oak_log.'), true);
    assert.equal(looksLikeItWorked('Failed to craft'), false);
    assert.match(again.listText(), /dirt shelter \(worked 2x\)/);
});

await t('skill library: stays small', () => {
    const lib = new SkillLibrary(dir('S2'), { maxSkills: 3 });
    for (const w of ['alpha', 'bravo', 'charlie', 'delta', 'echo']) lib.learn(`craft ${w} thing`, summary(`// ${w}\nawait x();`, 'done'));
    assert.equal(lib.skills.length, 3);
});

// ---------------------------------------------------------------- failures
await t('failures: deaths and getting stuck are noted with a cause, and go to the dream', async () => {
    const logged = [];
    const dayLog = { record: (who, text) => logged.push(text) };
    let now = Date.parse('2026-11-28T12:00:00Z');
    const f = new Failures(dir('F1'), { dayLog, now: () => now });
    const bot = new EventEmitter();
    bot.entity = { position: new Vec3(10.4, 63, -5.6) };
    bot.game = { dimension: 'minecraft:overworld' };
    bot.time = { timeOfDay: 18000 };
    bot.blockAt = () => ({ name: 'soul_sand' });
    const unstuck = { name: 'unstuck', max_stuck_time: 20, stuck_time: 0, update: async function () { this.stuck_time += 5; if (this.stuck_time > this.max_stuck_time) this.stuck_time = 0; } };
    const agent = { name: 'Junie_Lantern', bot, actions: { currentActionLabel: 'action:collectBlocks' } };
    installFailureWatch(agent, f, { unstuck });
    bot.emit('messagestr', 'Junie_Lantern was blown up by Creeper', 'system', { translate: 'death.attack.explosion.player' });
    bot.emit('messagestr', 'Hapry was blown up by Creeper', 'system', { translate: 'death.attack.explosion.player' }); // not him
    for (let i = 0; i < 5; i++) await unstuck.update(agent);
    assert.equal(f.list.length, 2, JSON.stringify(f.list));
    assert.equal(f.list[0].kind, 'death');
    assert.match(f.list[0].cause, /creeper/);
    assert.match(f.list[0].doing, /collect blocks, at night/);
    assert.deepEqual(f.list[0].where, { x: 10, y: 63, z: -6, dimension: 'overworld' });
    assert.equal(f.list[1].kind, 'stuck');
    assert.match(f.list[1].what, /standing on soul_sand/);
    assert.ok(logged.every(l => l.startsWith(MARK)));
    const line = f.promptLine();
    assert.match(line, /Trouble you had since you last slept/);
    assert.match(line, /You died at 10, 63, -6 while doing collect blocks, at night: was blown up by Creeper\. Likely cause: a creeper/);
    // the same death twice in a row is one failure
    bot.emit('messagestr', 'Junie_Lantern was blown up by Creeper', 'system', { translate: 'death.attack.explosion.player' });
    assert.equal(f.list.length, 2);
    // after he dreams, they leave his prompt (the lessons hold them now), but are kept on file
    f.markSlept();
    assert.equal(f.promptLine(), '');
    assert.equal(new Failures(dir('F1')).list.length, 2);
    assert.equal(guessCause('fell from a high place'), 'he fell too far; dig down in steps or place blocks, never jump from high up');
    assert.equal(guessCause('was killed by magic'), '');
});

// ---------------------------------------------------------------- map memory
function fakeWorld(blocks) {
    // blocks: { 'x,y,z': name }
    const bot = new EventEmitter();
    bot.registry = mcData;
    bot.entity = { position: new Vec3(0, 64, 0) };
    bot.game = { dimension: 'overworld' };
    bot.entities = {};
    bot.blockAt = p => { const k = `${p.x},${p.y},${p.z}`; return blocks[k] ? { name: blocks[k], position: p } : { name: 'stone', position: p }; };
    bot.findBlocks = ({ matching, maxDistance, count }) => {
        const ids = new Set([].concat(matching));
        return Object.entries(blocks).filter(([, name]) => ids.has(mcData.blocksByName[name]?.id))
            .map(([k]) => new Vec3(...k.split(',').map(Number)))
            .filter(p => p.distanceTo(bot.entity.position) <= maxDistance).slice(0, count);
    };
    return bot;
}

await t('map memory: notes ores, portals and villages once, forgets mined ore', () => {
    const blocks = { '5,20,3': 'diamond_ore', '6,20,3': 'deepslate_diamond_ore', '-10,60,4': 'iron_ore', '12,64,-8': 'nether_portal', '13,65,-8': 'nether_portal' };
    for (let i = 0; i < 5; i++) blocks[`-4,${50 + i},2`] = 'cave_air'; // a few pockets of cave air are not a cave
    const bot = fakeWorld(blocks);
    bot.entities = { 1: { name: 'villager', position: new Vec3(20, 64, 20) }, 2: { name: 'villager', position: new Vec3(22, 64, 21) } };
    const map = new MapMemory(dir('M1'), { scanRadius: 48 });
    const found = map.scan(bot);
    assert.deepEqual(found.map(p => p.kind).sort(), ['diamonds', 'iron', 'nether portal', 'village']);
    assert.equal(map.places.find(p => p.kind === 'diamonds').count, 2);
    assert.equal(map.scan(bot).length, 0, 'the same places are not new twice');
    const line = map.promptLine(bot.entity.position, 'overworld', { home: { x: 1, y: 64, z: 1, dimension: 'overworld' } });
    assert.match(line, /^Places you know, nearest first/);
    assert.match(line, /home 1 blocks away/);
    assert.match(line, /diamonds "diamonds"/);
    // he mines the diamonds while standing next to them
    delete blocks['5,20,3']; delete blocks['6,20,3'];
    bot.entity.position = new Vec3(5, 21, 3);
    map.scan(bot);
    assert.ok(!map.has('diamonds'), 'mined-out diamonds are forgotten');
    assert.ok(map.has('iron'), 'iron far away is still remembered');
    // kept across restarts
    const again = new MapMemory(dir('M1'));
    assert.ok(again.has('village') && again.has('nether portal'));
    assert.match(again.listText(new Vec3(0, 64, 0), 'overworld'), /village "village" at 20, 64, 20/);
    assert.equal(again.forget('village'), true);
    assert.ok(!new MapMemory(dir('M1')).has('village'));
});

await t('map memory: a real cave counts', () => {
    const blocks = {};
    for (let i = 0; i < 15; i++) blocks[`${i},40,0`] = 'cave_air';
    const map = new MapMemory(dir('M2'));
    const bot = fakeWorld(blocks);
    bot.entity.position = new Vec3(0, 42, 0);
    assert.deepEqual(map.scan(bot).map(p => p.kind), ['cave']);
});

// ---------------------------------------------------------------- goal ladder
await t('long road: where he stands, and steps stay reached', () => {
    const lad = new GoalLadder(dir('G1'));
    assert.match(lad.promptLine(), /just starting\. Next on the road: wood/);
    let fresh = lad.update({ inv: { oak_log: 4, stone_pickaxe: 1 } });
    assert.deepEqual(fresh.map(r => r.id), ['wood', 'stone']);
    fresh = lad.update({ inv: {}, advancements: [{ key: 'minecraft:story/smelt_iron' }] });
    assert.deepEqual(fresh.map(r => r.id), ['iron']);
    assert.equal(lad.next().id, 'diamond');
    lad.update({ dimension: 'minecraft:the_nether' }); // went to the Nether before finding diamonds
    assert.equal(lad.next().id, 'diamond', 'earlier steps are still next until done');
    const again = new GoalLadder(dir('G1'));
    assert.match(again.promptLine(), /done so far: wood, stone tools, iron, the Nether\. Next on the road: diamonds/);
    assert.match(again.promptLine(), /you choose what to do and when/);
    assert.match(again.promptLine(), /fully enchanted netherite armor/);
});

// ---------------------------------------------------------------- build review
await t('build review: a picture that looks off gives one fix, built in place, once', async () => {
    const reply = { looks_good: false, opinion: 'The roof has a gap on the left.', change: 'fill the gap in the roof on the west side' };
    const visionClient = { messages: { create: async () => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(reply) }] }) } };
    const d = new Designer({ cfg: { model: 'claude-sonnet-5-5' }, getKey: () => 'x', client: visionClient, registry: mcData });
    const r = await d.review({ name: 'Hut', description: 'A hut.' }, Buffer.from('jpeg'));
    assert.deepEqual(r, { looksGood: false, opinion: 'The roof has a gap on the left.', change: 'fill the gap in the roof on the west side' });
    const plainText = new Designer({ cfg: { model: 'm' }, getKey: () => 'x', registry: mcData, client: { messages: { create: async () => ({ content: [{ type: 'text', text: 'Looks lovely!' }] }) } } });
    assert.equal((await plainText.review({ name: 'Hut' }, Buffer.from('j'))).looksGood, true);

    // The fix: a same-size redesign saved over the old one, then built at the same spot.
    const store = new BlueprintStore(dir('R1'));
    const bp = store.save({ id: 'hut', name: 'Hut', created: '2026-11-28T00:00:00Z', description: 'A hut.', palette: { P: 'oak_planks' }, layers: [['PP', 'PP'], ['P.', '.P']] });
    store.saveBuild('hut', { status: 'done', origin: { x: 0, y: 64, z: 0 } });
    const asked = [];
    const fake = {
        cfg: { reviewFixesPerDay: 1 }, store, notes: [],
        designer: { design: async (req, ctx) => { asked.push({ req, ctx }); return { blueprint: { name: 'x', description: 'A hut.', palette: { P: 'oak_planks' }, layers: [['PP', 'PP'], ['PP', 'PP']] } }; } },
        interruptible: p => p, checkStop() { }, log() { }, note(x) { this.notes.push(x); },
        _build: async id => { fake.built = id; return 'You finished "Hut"!'; },
    };
    Object.setPrototypeOf(fake, Builder.prototype);
    const out = await fake.fixFromReview(bp, reply.change);
    assert.match(out, /You improved it: fill the gap.*You finished "Hut"!/);
    assert.equal(fake.built, 'hut');
    assert.equal(asked[0].ctx.existing.id, 'hut');
    assert.equal(store.load('hut').layers[1][0], 'PP');
    assert.equal(store.list().length, 1, 'the fix replaces the blueprint, no copy');
    assert.equal(store.builds().hut.status, 'building');
    // at most reviewFixesPerDay a day
    assert.equal(await fake.fixFromReview(store.load('hut'), 'another change'), null);
    // never for schematics, and never when the size would change
    fake.reviewDay = null;
    assert.equal(await fake.fixFromReview({ ...bp, source: { type: 'schematic' } }, 'x'), null);
    fake.designer.design = async () => ({ blueprint: { name: 'x', palette: { P: 'oak_planks' }, layers: [['PPP', 'PPP']] } });
    fake.reviewDay = null;
    assert.match(await fake.fixFromReview(store.load('hut'), 'make it wider'), /would change the size/);
});

console.log(`\nALL ${n} LEARNING TESTS OK`);
