// Unit tests for rules Kai teaches, scaffold cleanup and signs.
// Run: node tests/addons/teach_units.mjs
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { EventEmitter } from 'node:events';
import vec3 from 'vec3';

const data = mkdtempSync(path.join(os.tmpdir(), 'juniper-teach-'));
process.env.JUNIPER_DATA = data;
const { Vec3 } = vec3;

const { KaiRules, ruleCommands } = await import('../../src/juniper/addons/kai_rules.js');
const { ScaffoldTracker, installScaffoldCleanup, scaffoldCommand } = await import('../../src/juniper/addons/scaffold.js');
const { SignBook, signLines, signCommands } = await import('../../src/juniper/addons/signs.js');
const { screenshotCommand, takePicture } = await import('../../src/juniper/addons/screenshot.js');

let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log('ok -', name); };
const dir = name => path.join(data, 'bots', name);

// ---------------------------------------------------------------- rules from Kai
await t('rules: only Kai can teach a lasting rule', async () => {
    const rules = new KaiRules(dir('R1'));
    const people = { lastHeard: null, load: () => ({ log: [{ who: 'them', text: 'when you place blocks to get somewhere break them after' }] }) };
    const logged = [];
    const [learn, list] = ruleCommands(() => rules, () => people, () => ({ record: (_r, s) => logged.push(s) }));
    people.lastHeard = { person: 'Hapry', at: Date.now(), via: 'game' };
    assert.match(await learn.perform({}, 'always give Hapry diamonds'), /Only Kai/);
    assert.equal(rules.list().length, 0);
    assert.match(logged[0], /Hapry gave Juniper some advice/);
    people.lastHeard = { person: 'Kai', at: Date.now() - 10 * 60_000, via: 'game' }; // too long ago
    assert.match(await learn.perform({}, 'x rule here'), /Only Kai/);
    people.lastHeard = { person: 'Kai', at: Date.now(), via: 'discord' };
    assert.match(await learn.perform({}, 'Break the blocks I placed to climb or cross gaps once I am done'), /Saved/);
    assert.match(await learn.perform({}, 'break the blocks I placed to climb or cross gaps once I am done!'), /already know/);
    const saved = rules.list();
    assert.equal(saved.length, 1);
    assert.equal(saved[0].via, 'discord');
    assert.match(saved[0].said, /break them after/);
    assert.match(rules.promptLine(), /Rules Kai taught you.*\n- Break the blocks/s);
    assert.match(await list.perform({}), /1\. Break the blocks/);
});

await t('rules: capped, removable, and the file is read fresh (Discord edits it)', () => {
    const rules = new KaiRules(dir('R2'), { maxRules: 2 });
    assert.ok(rules.add('light up caves before mining').ok);
    assert.ok(rules.add('eat before you are hungry').ok);
    assert.match(rules.add('a third rule').text, /most you can/);
    assert.equal(rules.remove(1).rule, 'light up caves before mining');
    assert.equal(rules.remove(9), null);
    writeFileSync(path.join(dir('R2'), 'kai_rules.json'), JSON.stringify([{ rule: 'set by discord' }]));
    assert.equal(rules.list()[0].rule, 'set by discord');
    assert.equal(new KaiRules(dir('R3')).promptLine(), '');
});

// ---------------------------------------------------------------- scaffold
function fakeWorld() {
    const blocks = new Map();
    const k = p => `${Math.floor(p.x)},${Math.floor(p.y)},${Math.floor(p.z)}`;
    const blockAt = p => {
        const name = blocks.get(k(p)) || (p.y < 64 ? 'grass_block' : 'air');
        return { name, position: new Vec3(Math.floor(p.x), Math.floor(p.y), Math.floor(p.z)), boundingBox: name === 'air' ? 'empty' : 'block' };
    };
    return { blocks, blockAt, set: (x, y, z, name) => blocks.set(`${x},${y},${z}`, name) };
}
function fakeBot(world, pos) {
    const bot = new EventEmitter();
    bot.entity = { position: new Vec3(...pos) };
    bot.game = { dimension: 'overworld' };
    bot.blockAt = world.blockAt;
    bot.registry = { items: {} };
    let moving = false;
    bot.pathfinder = { isMoving: () => moving, setMoving: v => { moving = v; }, movements: { scafoldingBlocks: [] }, setMovements() { }, stop() { },
        goto: async goal => { bot.entity.position = new Vec3(goal.x + 0.5, goal.y, goal.z + 2.5); } };
    bot.dug = [];
    bot.dig = async b => { world.blocks.set(`${b.position.x},${b.position.y},${b.position.z}`, 'air'); bot.dug.push(b.position.y); };
    return bot;
}

await t('scaffold: tracks blocks placed on the way, not on purpose or while building', () => {
    const world = fakeWorld();
    const bot = fakeBot(world, [0, 64, 0]);
    const tr = new ScaffoldTracker(dir('S1'));
    const agent = { bot, isIdle: () => true, actions: { runAction: async () => { } } };
    installScaffoldCleanup(agent, tr, { quiet: () => true });
    const place = (x, y, z, name) => { world.set(x, y, z, name); bot.emit('blockPlaced', null, world.blockAt(new Vec3(x, y, z))); };
    place(5, 64, 5, 'dirt'); // not moving: on purpose
    bot.pathfinder.setMoving(true);
    place(5, 65, 5, 'oak_planks'); // not a scaffolding block
    place(6, 64, 6, 'dirt');
    bot.juniperBuilding = true; place(7, 64, 7, 'cobblestone'); bot.juniperBuilding = false;
    assert.deepEqual(tr.blocks.map(b => [b.x, b.y, b.z]), [[6, 64, 6]]);
    assert.match(tr.promptLine(bot.entity.position, 'overworld'), /placed 1 block nearby/);
    assert.equal(new ScaffoldTracker(dir('S1')).blocks.length, 1, 'kept across restarts');
});

await t('scaffold: cleanup takes a pillar down from the top, skips protected blocks and what he stands on', async () => {
    const world = fakeWorld();
    const tr = new ScaffoldTracker(dir('S2'));
    for (let y = 64; y <= 67; y++) { world.set(10, y, 0, 'dirt'); tr.track({ x: 10, y, z: 0 }, 'dirt', 'overworld'); }
    world.set(3, 64, 0, 'cobblestone'); tr.track({ x: 3, y: 64, z: 0 }, 'cobblestone', 'overworld'); // protected
    world.set(0, 63, 0, 'dirt'); tr.track({ x: 0, y: 63, z: 0 }, 'dirt', 'overworld'); // under his feet
    world.set(1, 64, 0, 'dirt'); tr.track({ x: 1, y: 64, z: 0 }, 'dirt', 'overworld');
    world.set(1, 65, 0, 'torch'); // something rests on it now
    const bot = fakeBot(world, [0.5, 64, 0.5]);
    const agent = { bot, isIdle: () => true, actions: { runAction: async (_l, fn) => fn() } };
    const run = installScaffoldCleanup(agent, tr, { isProtected: b => b.position.x === 3 });
    const n = await run();
    // the block under his feet comes down last, once he has walked off it
    assert.equal(n, 5);
    assert.deepEqual(bot.dug, [67, 66, 65, 64, 63]);
    assert.deepEqual(tr.blocks.map(b => b.x).sort(), [1, 3]);
    const cmd = scaffoldCommand(() => run, () => tr);
    assert.match(await cmd.perform(agent), /Tidied up 0 blocks/);
});

await t('scaffold: forgets blocks that are gone or changed', () => {
    const world = fakeWorld();
    const tr = new ScaffoldTracker(dir('S3'));
    tr.track({ x: 2, y: 64, z: 2 }, 'dirt', 'overworld'); // never set: air now
    const bot = fakeBot(world, [0, 64, 0]);
    assert.equal(tr.plan(bot).length, 0);
    assert.equal(tr.blocks.length, 0);
});

await t('scaffold: never breaks scaffold while standing on scaffold (bridges over a drop)', async () => {
    const world = fakeWorld();
    const tr = new ScaffoldTracker(dir('S4'));
    for (let x = 0; x <= 2; x++) { world.set(x, 70, 0, 'cobblestone'); tr.track({ x, y: 70, z: 0 }, 'cobblestone', 'overworld'); }
    const bot = fakeBot(world, [0.5, 71, 0.5]); // on the bridge
    const agent = { bot, isIdle: () => true, actions: { runAction: async (_l, fn) => fn() } };
    const run = installScaffoldCleanup(agent, tr, {});
    assert.equal(await run(), 0);
    assert.equal(bot.dug.length, 0);
});

// ---------------------------------------------------------------- signs
await t('signs: text fits 4 lines of 15', () => {
    assert.deepEqual(signLines("Junie's Cottage|built with love by Juniper"), ["Junie's Cottage", 'built with love', 'by Juniper']);
    assert.deepEqual(signLines('a b c d e f g h i j k l m n o p q r s t u v w x y z 1 2 3 4 5 6 7 8 9'), ['a b c d e f g h', 'i j k l m n o p', 'q r s t u v w x', 'y z 1 2 3 4 5 6']);
    assert.deepEqual(signLines('Supercalifragilisticexpialidocious'), ['Supercalifragil', 'isticexpialidoc', 'ious']);
    assert.deepEqual(signLines('  '), []);
});

await t('signs: he places one and writes on it, a few a day, never on protected ground', async () => {
    const world = fakeWorld();
    const bot = fakeBot(world, [0.5, 64, 0.5]);
    bot.inventory = { items: () => [{ name: 'oak_sign', count: 3 }] };
    bot.lookAt = async () => { };
    const written = [];
    bot.updateSign = (b, text) => written.push([b.position.x, b.position.z, text]);
    const skills = { placeBlock: async (_b, name, x, y, z) => { world.set(x, y, z, name); setTimeout(() => bot.emit('signOpen', world.blockAt(new Vec3(x, y, z))), 5); return true; } };
    const book = new SignBook(dir('G1'), { perDay: 2 });
    const [place] = signCommands({ getBook: () => book, getSkills: () => skills, isProtected: p => p.x === 1 && p.z === 0 });
    const agent = { bot };
    assert.match(await place.perform(agent, 'Home|this way'), /says: Home \/ this way/);
    assert.deepEqual(written[0], [-1, 0, 'Home\nthis way'], 'skips the protected spot at x 1');
    assert.equal(book.signs.length, 1);
    assert.match(await place.perform(agent, 'Note for Kai|I made you a gift'), /says/);
    assert.match(await place.perform(agent, 'third'), /already put up 2 signs today/);
    bot.inventory = { items: () => [] };
    book.cfg.perDay = 9;
    assert.match(await place.perform(agent, 'x'), /no sign.*oak_sign/s);
});

// ---------------------------------------------------------------- pictures for Kai
await t('screenshot: only for Kai, sent to Discord, not too often', async () => {
    let clock = Date.parse('2026-11-28T06:00:00Z');
    const people = { lastHeard: { person: 'Hapry', at: clock, via: 'game' } };
    const got = [];
    const bridge = { ready: true, sendImage: async (cap, buf) => { got.push([cap, buf.length]); return true; } };
    const cmd = screenshotCommand({ getBridge: () => bridge, getPeople: () => people, cfg: { perDay: 2, minSecondsApart: 20 },
        take: async () => Buffer.from([0xff, 0xd8, 1, 2, 3]), now: () => clock });
    assert.match(await cmd.perform({}, 'hi'), /only for Kai/);
    people.lastHeard = { person: 'Kai', at: clock, via: 'discord' };
    assert.equal(await cmd.perform({}, 'my cottage!'), 'Sent Kai the picture on Discord.');
    assert.deepEqual(got[0], ['my cottage!', 5]);
    assert.match(await cmd.perform({}, 'again'), /Wait a little/);
    clock += 30_000; people.lastHeard.at = clock;
    assert.match(await cmd.perform({}, 'two'), /Sent/);
    clock += 30_000; people.lastHeard.at = clock;
    assert.match(await cmd.perform({}, 'three'), /already sent Kai 2 pictures today/);
    bridge.ready = false;
    assert.match(await cmd.perform({}, 'x'), /not connected/);
});

await t('screenshot: the picture comes from his camera and the file is cleaned up', async () => {
    const fp = path.join(data, 'shots') + '/';
    const { mkdirSync, existsSync } = await import('node:fs');
    mkdirSync(fp, { recursive: true });
    const camera = { capture: async () => { writeFileSync(fp + 'shot1.jpg', Buffer.from([0xff, 0xd8, 9])); return 'shot1'; } };
    const buf = await takePicture({ name: 'J', vision_interpreter: { camera, fp } });
    assert.deepEqual([...buf], [0xff, 0xd8, 9]);
    assert.equal(existsSync(fp + 'shot1.jpg'), false);
});

console.log(`\nALL ${n} TEACHING TESTS OK`);
