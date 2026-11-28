// Unit tests for trips (exploring, looting, sleeping out) and farming.
// Run: node tests/addons/trips_farm_units.mjs
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdtempSync } from 'node:fs';
import { EventEmitter } from 'node:events';
import vec3 from 'vec3';

const data = mkdtempSync(path.join(os.tmpdir(), 'juniper-trips-'));
process.env.JUNIPER_DATA = data;
const { Vec3 } = vec3;
const F = await import('../../src/juniper/addons/farming.js');
const T = await import('../../src/juniper/addons/trips.js');

let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log('ok -', name); };
const dir = name => path.join(data, 'bots', name);

// A flat world: grass at y 63, air above, plus whatever a test sets.
function world() {
    const blocks = new Map();
    const k = p => `${Math.floor(p.x)},${Math.floor(p.y)},${Math.floor(p.z)}`;
    const blockAt = p => {
        const b = blocks.get(k(p)) || { name: p.y < 64 ? 'grass_block' : 'air' };
        const position = new Vec3(Math.floor(p.x), Math.floor(p.y), Math.floor(p.z));
        return { name: b.name, position, boundingBox: b.name === 'air' ? 'empty' : 'block', getProperties: () => ({ age: b.age ?? 0 }) };
    };
    const set = (x, y, z, name, age) => blocks.set(`${x},${y},${z}`, { name, age });
    return { blocks, blockAt, set };
}
function bot(w, pos, inv = {}) {
    const b = new EventEmitter();
    b.username = 'Junie_Lantern';
    b.entity = { position: new Vec3(...pos) };
    b.game = { dimension: 'overworld' };
    b.time = { timeOfDay: 2000 };
    b.health = 20; b.food = 20;
    b.blockAt = w.blockAt;
    b.players = {};
    b.registry = { foodsByName: { bread: { foodPoints: 5 }, cooked_beef: { foodPoints: 8 } } };
    b.inv = { ...inv };
    b.inventory = {
        items: () => Object.entries(b.inv).filter(([, c]) => c > 0).map(([name, count]) => ({ name, count })),
        emptySlotCount: () => 20, slots: [],
    };
    b.findBlocks = ({ matching, count = 100 }) => [...w.blocks.entries()]
        .filter(([, v]) => (typeof matching === 'function' ? matching({ name: v.name }) : false))
        .map(([key]) => new Vec3(...key.split(',').map(Number))).slice(0, count);
    b.activateBlock = async () => { };
    b.pathfinder = { setMovements() { }, stop() { }, goto: async g => { b.entity.position = new Vec3(g.x, 64, g.z); } };
    return b;
}
// skills that act on the fake world
function skills(w, b) {
    return {
        tillAndSow: async (_b, x, y, z, seed) => {
            if (!b.inv[seed]) return false;
            b.inv[seed]--; w.set(x, y, z, 'farmland');
            w.set(x, y + 1, z, Object.entries(F.CROPS).find(([, c]) => c.seed === seed)?.[0] || seed, 0);
            return true;
        },
        breakBlockAt: async (_b, x, y, z) => { const crop = w.blockAt({ x, y, z }).name; w.set(x, y, z, 'air'); if (crop === 'wheat') { b.inv.wheat = (b.inv.wheat || 0) + 1; b.inv.wheat_seeds = (b.inv.wheat_seeds || 0) + 2; } return true; },
        placeBlock: async (_b, name, x, y, z) => { w.set(x, y, z, name); return true; },
        pickupNearbyItems: async () => true,
        equip: async () => true,
        goToPosition: async (_b, x, y, z) => { b.entity.position = new Vec3(x, y, z); },
        consume: async (_b, name) => { b.inv[name]--; b.food = 20; },
    };
}

// ---------------------------------------------------------------- farming
await t('farming: a farm by the water near home, then harvest and replant', async () => {
    const w = world();
    for (let x = 5; x <= 7; x++) w.set(x, 63, 10, 'water');
    const b = bot(w, [0.5, 64, 0.5], { wooden_hoe: 1, wheat_seeds: 9 });
    const sk = skills(w, b);
    const book = new F.FarmBook(dir('F1'));
    const out = await F.makeFarm({ bot: b }, book, sk, { crop: 'wheat', size: 3, home: { x: 0, y: 64, z: 0 } });
    assert.match(out, /farm of 9 wheat.*next to water/);
    assert.equal(book.plots.length, 9);
    assert.ok(book.plots.every(p => Math.hypot(p.x, p.z) >= 4), 'not on top of the house');
    assert.match(book.promptLine(b), /9 plots/);
    assert.doesNotMatch(book.promptLine(b), /ready/);
    assert.match(await F.tendFarm({ bot: b }, book, sk), /still growing/);
    for (const p of book.plots.slice(0, 4)) w.set(p.x, p.y + 1, p.z, 'wheat', 7);
    assert.match(book.promptLine(b), /4 ready to harvest/);
    assert.match(await F.tendFarm({ bot: b }, book, sk), /harvested 4, replanted 4/);
    assert.equal(b.inv.wheat, 4);
    assert.equal(book.survey(b).ripe.length, 0);
    // Kai built over a plot: it is dropped, not dug up
    const p0 = book.plots[0]; w.set(p0.x, p0.y + 1, p0.z, 'oak_planks');
    await F.tendFarm({ bot: b }, book, sk, { useBoneMeal: true });
    assert.equal(book.plots.length, 8);
    assert.equal(new F.FarmBook(dir('F1')).plots.length, 8, 'kept across restarts');
});

await t('farming: needs a hoe and seeds, and knows its crops', async () => {
    const w = world(), b = bot(w, [0, 64, 0], { wheat_seeds: 3 });
    const book = new F.FarmBook(dir('F2'));
    assert.match(await F.makeFarm({ bot: b }, book, skills(w, b), { crop: 'wheat' }), /need a hoe/);
    b.inv.stone_hoe = 1;
    assert.match(await F.makeFarm({ bot: b }, book, skills(w, b), { crop: 'carrots' }), /no carrot to plant/);
    assert.match(await F.makeFarm({ bot: b }, book, skills(w, b), { crop: 'cactus' }), /not one of them/);
    assert.equal(F.cropFor('Potato'), 'potatoes');
    // protected ground is skipped
    const spot = F.findFarmSpot(b, { center: { x: 0, y: 64, z: 0 }, size: 2, isProtected: p => p.x < 10 });
    assert.ok(spot.cells.every(c => c.x >= 10));
});

await t('farming: harvest leaves the plants to grow back', async () => {
    const w = world();
    for (const y of [64, 65, 66]) w.set(3, y, 0, 'sugar_cane');
    w.set(0, 64, 3, 'pumpkin'); w.set(1, 64, 3, 'attached_pumpkin_stem');
    w.set(0, 64, -5, 'pumpkin'); // a decoration, not on a stem
    w.set(-3, 64, 0, 'sweet_berry_bush', 1); w.set(-3, 64, 2, 'sweet_berry_bush', 3);
    const b = bot(w, [0, 64, 0]);
    assert.deepEqual(F.harvestTargets(b, 'sugar_cane').map(x => x.position.y), [66, 65]);
    assert.equal(F.harvestTargets(b, 'pumpkins').length, 1);
    assert.equal(F.harvestTargets(b, 'sweet berries').length, 1);
    assert.equal(F.harvestTargets(b, 'pumpkin', { isProtected: () => true }).length, 0);
    assert.equal(F.harvestTargets(b, 'diamonds'), null);
    assert.match(await F.harvest({ bot: b }, skills(w, b), 'sugar_cane'), /harvested 2 sugar cane/);
    assert.equal(w.blockAt({ x: 3, y: 64, z: 0 }).name, 'sugar_cane', 'the bottom stays');
});

await t('farming: !plant finds a fitting spot', async () => {
    const w = world();
    const b = bot(w, [0.5, 64, 0.5], { sugar_cane: 2, oak_sapling: 1, pumpkin_seeds: 1 });
    const sk = skills(w, b);
    assert.match(await F.plant({ bot: b }, sk, 'sugar_cane'), /no good spot.*next to water/);
    w.set(2, 63, 0, 'water');
    assert.match(await F.plant({ bot: b }, sk, 'sugar_cane'), /planted sugar cane/);
    assert.match(await F.plant({ bot: b }, sk, 'oak_sapling'), /planted oak sapling/);
    assert.match(await F.plant({ bot: b }, sk, 'pumpkin_seeds'), /need a hoe/);
    assert.match(await F.plant({ bot: b }, sk, 'wheat_seeds'), /makeFarm/);
});

// ---------------------------------------------------------------- trips
await t('trips: compass and packing list', () => {
    assert.equal(T.compass(0, -10), 'north');
    assert.equal(T.compass(10, 10), 'southeast');
    assert.equal(T.compass(-10, 0), 'west');
    const b = bot(world(), [0, 64, 0], { bread: 3 });
    const p = T.packList(b);
    assert.match(p, /Missing or low: .*3 food.*0 torches.*no bed.*no sword/);
    b.inv = { cooked_beef: 10, torch: 32, red_bed: 1, iron_sword: 1, iron_pickaxe: 1 };
    assert.match(T.packList(b), /ready to go/);
});

await t('trips: explore stops at a village, logs it, and points home', async () => {
    const w = world(), b = bot(w, [0, 64, 0], { bread: 5 });
    const log = new T.TripLog(dir('T1'));
    const map = { places: [], scan(bb) { if (bb.entity.position.x > 60 && !this.places.length) this.places.push({ name: 'village', kind: 'village', x: 70, y: 64, z: 0 }); } };
    const agent = { bot: b, memory_bank: { recallPlace: () => [0, 64, 0] } };
    const out = await T.explore(agent, { direction: 'east', distance: 200, log, map, home: { x: 0, y: 64, z: 0, radius: 24 }, skills: skills(w, b) });
    assert.match(out, /walked 80 blocks east.*village "village".*stopped to have a look.*Home is 80 blocks to the west/);
    assert.equal(log.current.goal, 'exploring east');
    assert.deepEqual(log.current.homeBed, [0, 64, 0]);
    assert.match(log.promptLine(b.entity.position, { x: 0, z: 0 }), /on a trip.*80 blocks from home.*west.*village at 70, 0/);
    // dusk: he stops and thinks about a bed
    b.time.timeOfDay = 12500;
    assert.match(await T.explore(agent, { direction: 'east', distance: 200, log, map, home: { x: 0, y: 64, z: 0 }, skills: skills(w, b) }), /walked 0 blocks.*getting dark/);
    b.time.timeOfDay = 3000;
    // hungry with nothing to eat
    b.food = 4; b.inv = {};
    assert.match(await T.explore(agent, { direction: 'north', distance: 50, log, map, home: null, skills: skills(w, b) }), /hungry/);
    b.food = 20;
    assert.match(await T.explore(agent, { direction: 'up', log, skills: skills(w, b) }), /Pick a direction/);
    // he eats on the way when he can
    b.food = 5; b.inv = { bread: 2 };
    assert.match(await T.explore(agent, { direction: 'south', distance: 40, log, map, home: null, skills: skills(w, b) }), /walked 40 blocks south.*as far as you planned/);
    assert.equal(b.inv.bread, 1);
});

await t('trips: only chests nobody uses can be looted', async () => {
    const w = world(), b = bot(w, [200, 64, 0]);
    w.set(205, 64, 0, 'chest'); w.set(20, 64, 0, 'chest');
    const home = { x: 0, y: 64, z: 0, radius: 24, dimension: 'overworld' };
    assert.equal(T.wildChests(b, { home }).length, 1, 'the one at home is left alone');
    const known = { chests: { 'k': 1 }, key: () => 'k' };
    assert.equal(T.wildChests(b, { home, chests: known }).length, 0, 'one he opened before is not loot');
    assert.equal(T.wildChests(b, { home, isProtected: () => true }).length, 0);
    b.players = { Hapry: { username: 'Hapry', entity: { position: new Vec3(210, 64, 0) } } };
    assert.equal(T.wildChests(b, { home }).length, 0, 'not with another player around');
    b.players = {};
    const items = [{ type: 1, name: 'iron_ingot', count: 3 }, { type: 2, name: 'bread', count: 2 }];
    b.openContainer = async () => ({ containerItems: () => items, withdraw: async () => { }, close() { } });
    const forgot = [];
    const out = await T.lootChest({ bot: b, juniperChests: { forget: p => forgot.push(p) } }, { home, skills: skills(w, b) });
    assert.match(out, /got: 3 iron ingot, 2 bread/);
    assert.equal(forgot.length, 1, 'a looted chest is not listed as his own');
});

await t('trips: end by themselves at home; on a trip he sleeps out', async () => {
    const w = world(), b = bot(w, [300, 64, 0]);
    const home = { x: 0, y: 64, z: 0, radius: 24, dimension: 'overworld' };
    const log = new T.TripLog(dir('T2'));
    log.start('find a village', b.entity.position, 'overworld', { homeBed: [1, 64, 1] });
    log.noteDistance(300); log.noteFound('village at 300, 0');
    const logged = [], places = {};
    const agent = { bot: b, memory_bank: { rememberPlace: (n, ...p) => { places[n] = p; } } };
    const { tick } = T.installTrips(agent, log, { getHome: () => home, dayLog: { record: (_r, s) => logged.push(s) }, everySeconds: 3600 });
    assert.equal(agent.juniperOnTrip(), true);
    b.emit('wake');
    await new Promise(r => setTimeout(r, 1700));
    assert.deepEqual(places.bed, [1, 64, 1], 'home bed is the bed again after sleeping out');
    tick();
    assert.ok(log.current, 'still out');
    b.entity.position = new Vec3(5, 64, 5);
    assert.equal(agent.juniperOnTrip(), false);
    tick();
    assert.equal(log.current, null);
    assert.equal(log.history.at(-1).how, 'came home');
    assert.match(logged[0], /came home from his trip \(find a village\), after going 300 blocks out\. He found village/);
    assert.match(log.promptLine(), /last trip: find a village/);
});

await t('trips: commands are wired and !endTrip remembers the story', async () => {
    const log = new T.TripLog(dir('T3'));
    const cmds = T.tripCommands({ getLog: () => log, getMap: () => null, getHome: () => null, getSkills: () => ({}) });
    const by = Object.fromEntries(cmds.map(c => [c.name, c]));
    for (const c of ['!packForTrip', '!startTrip', '!explore', '!lootChest', '!packUpBed', '!endTrip', '!trips']) assert.ok(by[c], c);
    const agent = { bot: bot(world(), [0, 64, 0]) };
    assert.match(await by['!startTrip'].perform(agent, 'see the ocean'), /Trip started/);
    assert.match(await by['!startTrip'].perform(agent, 'again'), /already on a trip/);
    assert.match(await by['!endTrip'].perform(agent, 'saw dolphins'), /remember/);
    assert.match(await by['!trips'].perform(agent), /see the ocean.*saw dolphins/);
});

console.log(`${n} trips and farming tests passed`);
process.exit(0);
