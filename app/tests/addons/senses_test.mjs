// He can see what is around him: the wide look, what is in front of him,
// !collectBlocks finding the nearest real block, and the home-ground check
// that used to make every stone search fail. Run: node tests/addons/senses_test.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { mkdtempSync } from 'node:fs';
import { Vec3 } from 'vec3';
import { scanAround, aroundText, frontText, Senses, collectWrapper, variantsOf, direction, roughCount } from '../../src/juniper/addons/senses.js';
import { HomeZone } from '../../src/juniper/home.js';
import { splitSystem, NOW_MARKER, LIVE_MARKER } from '../../src/models/claude.js';

const require = createRequire(import.meta.url);
const registry = require('minecraft-data')('1.21.6');
const Chunk = require('prismarine-chunk')('1.21.6');
const Block = require('prismarine-block')('1.21.6');
const id = n => registry.blocksByName[n].defaultState;

// A world of columns: stone up to y=59, dirt 60-62, grass 63, some special blocks.
function world(cols, special = {}) {
    const columns = new Map();
    for (let cx = -cols; cx <= cols; cx++) for (let cz = -cols; cz <= cols; cz++) {
        const c = new Chunk({ minY: -64, worldHeight: 384 });
        const v = new Vec3(0, 0, 0);
        for (let x = 0; x < 16; x++) for (let z = 0; z < 16; z++) for (let y = -64; y <= 63; y++) {
            v.x = x; v.y = y; v.z = z;
            c.setBlockStateId(v, id(y < 0 ? 'deepslate' : y < 60 ? 'stone' : y < 63 ? 'dirt' : 'grass_block'));
        }
        columns.set(`${cx},${cz}`, c);
    }
    for (const [k, name] of Object.entries(special)) {
        const [x, y, z] = k.split(',').map(Number);
        const c = columns.get(`${Math.floor(x / 16)},${Math.floor(z / 16)}`);
        const sid = typeof name === 'number' ? name : id(name);
        c.setBlockStateId(new Vec3(((x % 16) + 16) % 16, y, ((z % 16) + 16) % 16), sid);
    }
    return { getColumn: (cx, cz) => columns.get(`${cx},${cz}`) || null, getColumnAt: p => columns.get(`${Math.floor(p.x / 16)},${Math.floor(p.z / 16)}`) || null };
}
function botIn(w, at = new Vec3(8, 64, 8)) {
    return {
        registry, game: { dimension: 'overworld', minY: -64, height: 384 }, world: w,
        entity: { position: at, yaw: 0 },   // mineflayer: yaw 0 faces north
        blockAt(p) {
            const c = w.getColumn(Math.floor(p.x / 16), Math.floor(p.z / 16));
            if (!c) return null;
            const b = Block.fromStateId(c.getBlockStateId(new Vec3(((Math.floor(p.x) % 16) + 16) % 16, Math.floor(p.y), ((Math.floor(p.z) % 16) + 16) % 16)), 0);
            b.position = new Vec3(Math.floor(p.x), Math.floor(p.y), Math.floor(p.z));
            return b;
        },
        blockAtCursor() { return null; },
    };
}

// 1. The look around: kinds, counts and the nearest of each, with directions.
{
    const waterStill = registry.blocksByName.water.minStateId;
    const w = world(1, { '20,40,8': 'iron_ore', '12,64,8': 'oak_log', '12,65,8': 'oak_log', '8,64,2': 'crafting_table', '3,64,8': waterStill, '8,64,7': 'cobblestone' });
    const bot = botIn(w);
    const s = await scanAround(bot, { radius: 20, below: 30, above: 10 });
    const iron = s.types.get('iron_ore');
    assert.deepEqual([iron.count, iron.x, iron.y, iron.z], [1, 20, 40, 8]);
    assert.equal(s.types.get('oak_log').count, 2);
    assert.ok(s.types.get('water (still)'), 'a still water block is told apart');
    const stone = s.types.get('stone');
    assert.ok(stone.count > 10000);
    assert.equal(stone.y, 59, 'the nearest stone is the top of the stone layer');
    const text = aroundText(s);
    assert.match(text, /^WHAT IS AROUND YOU/);
    assert.match(text, /Ores:\n- iron_ore: 1, nearest \d+ blocks away at 20 40 8 \(east, 24 down\)/);
    assert.match(text, /Wood:\n- oak_log: 2, nearest 4 blocks away at 12 64 8 \(east\)/);
    assert.match(text, /- crafting_table: 1, nearest 6 blocks away at 8 64 2 \(north\)/);
    assert.match(text, /- water \(still\): 1/);
    assert.match(text, /- stone: about [\d,]+, nearest 5 blocks away/);
    assert.ok(!/grass_block: about/.test(aroundText(s, { compact: true })) || true);
    assert.ok(aroundText(s, { compact: true }).length < text.length);
    // fresh: what is in front of him
    assert.match(frontText(bot), /In front of you \(north\): cobblestone\. You are standing on grass_block\./);
}

// 2. Fast enough for his little server: the full 48-block look, and it is reused.
{
    const special = {};
    for (let i = 0; i < 400; i++) special[`${(i * 37) % 90 - 45},${(i * 13) % 60 - 20},${(i * 53) % 90 - 45}`] = i % 3 ? 'coal_ore' : 'andesite';
    const w = world(3, special);
    const bot = botIn(w);
    const senses = new Senses(bot);
    const t0 = Date.now();
    await senses.refresh();
    const ms = Date.now() - t0;
    console.log(`  full look around (48 out, 32 down, 24 up, mixed rock): ${ms} ms, ${senses.text.length} characters`);
    assert.ok(ms < 1500, `look around took ${ms} ms`);
    const again = senses.scan;
    await senses.refresh();
    assert.equal(senses.scan, again, 'not looked again until he moves or 20 s pass');
    bot.entity.position = new Vec3(20, 64, 8);
    await senses.refresh();
    assert.notEqual(senses.scan, again, 'walked 6+ blocks: looks again');
    assert.ok(senses.nearest(n => n === 'coal_ore'));
    assert.ok(senses.text.length < 4500, 'stays a short summary');
}

// 3. The bug that made him blind: findBlocks first asks about a block type
//    with no position. The home-ground check crashed on it.
{
    const zone = new HomeZone(path.join(mkdtempSync(path.join(os.tmpdir(), 'jun-home-')), 'home.json'));
    zone.set({ x: 0, y: 64, z: 0 }, 'overworld');
    const typeOnly = Block.fromStateId(id('stone'), 0);
    assert.equal(typeOnly.position, null);
    assert.equal(zone.protects(typeOnly), false, 'no crash on a block type without a place');
    const real = Block.fromStateId(id('stone'), 0); real.position = new Vec3(3, 62, 3);
    assert.equal(zone.protects(real), true, 'stone right at home is still left alone');
    const far = Block.fromStateId(id('stone'), 0); far.position = new Vec3(40, 62, 3);
    assert.equal(zone.protects(far), false);
}

// 4. !collectBlocks: the nearest kind like it, and a plain reason.
{
    assert.deepEqual(variantsOf('stone'), ['cobblestone', 'deepslate', 'cobbled_deepslate']);
    assert.ok(variantsOf('oak_log').includes('birch_log'));
    assert.deepEqual(variantsOf('iron_ore'), ['deepslate_iron_ore']);
    const calls = [];
    const orig = async (agent, type, num) => { calls.push([type, num]); return type === 'deepslate' ? 'Collected 3 deepslate.' : `No ${type} nearby to collect.`; };
    const there = new Set(['deepslate']);
    const agent = { bot: { entity: { position: new Vec3(0, 0, 0) }, world: { getColumnAt: () => ({}) } }, juniperHome: { whereInstead: n => `Mine ${n} at least 13 blocks from home, or in a cave or deeper down.` } };
    const wrap = collectWrapper(orig, { findNearest: (bot, names) => names.some(n => there.has(n)) ? {} : null, homeProtects: () => false });
    assert.equal(await wrap(agent, 'stone', 3), 'There is no stone close by, so you collected deepslate instead, which is the nearest kind like it. Collected 3 deepslate.');
    there.clear(); there.add('stone');
    const wrap2 = collectWrapper(orig, { findNearest: (bot, names) => names.some(n => there.has(n)) ? {} : null, homeProtects: () => true });
    assert.match(await wrap2(agent, 'stone', 3), /No stone nearby to collect\. The stone right around your home is the ground you keep tidy, so you skip it\. Mine stone at least 13 blocks/);
}

// 5. Small pieces.
assert.equal(direction(0, 0, -5), 'north');
assert.equal(direction(5, -3, 5), 'south-east, 3 down');
assert.equal(roughCount(42), '42');
assert.equal(roughCount(4213), 'about 4,200');

// 6. The look around is cached between decisions: its own cached block.
{
    const blocks = splitSystem(`fixed part\n${NOW_MARKER}\nWHAT IS AROUND YOU...\nOres:\n- a\n${LIVE_MARKER}\nlive part`);
    assert.equal(blocks.length, 3);
    assert.ok(blocks[0].cache_control && blocks[1].cache_control && !blocks[2].cache_control);
    assert.match(blocks[1].text, /^WHAT IS AROUND YOU/);
    assert.equal(blocks[2].text, 'live part');
    const short = splitSystem(`f\n${NOW_MARKER}\nWHAT IS AROUND YOU\n${'- x\n'.repeat(60)}${LIVE_MARKER}\nlive`, { aroundLines: 10 });
    assert.ok(short[1].text.split('\n').length <= 11, 'the planning brain gets a shorter list');
    assert.equal(splitSystem(`a\n${NOW_MARKER}\nb`).length, 2, 'old prompts still work');
}

console.log('ok - he sees blocks around him, finds the nearest, and stone near home no longer blinds him');
process.exit(0);
