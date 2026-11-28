// Unit tests for animals, pets, horses and fishing.
// Run: node tests/addons/animals_units.mjs
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { EventEmitter } from 'node:events';
import vec3 from 'vec3';

const data = mkdtempSync(path.join(os.tmpdir(), 'juniper-animals-'));
process.env.JUNIPER_DATA = data;
const { Vec3 } = vec3;
const mcData = createRequire(import.meta.url)('minecraft-data')('1.21.6');
const A = await import('../../src/juniper/addons/animals.js');
const { findFarmSpot } = await import('../../src/juniper/addons/farming.js');

let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log('ok -', name); };
const ME = '11111111-2222-3333-4444-555555555555';

function world() {
    const blocks = new Map();
    const k = p => `${Math.floor(p.x)},${Math.floor(p.y)},${Math.floor(p.z)}`;
    const blockAt = p => {
        const b = blocks.get(k(p)) || { name: p.y < 64 ? 'grass_block' : 'air' };
        return { name: b.name, position: new Vec3(Math.floor(p.x), Math.floor(p.y), Math.floor(p.z)), getProperties: () => b.props || {} };
    };
    return { blocks, blockAt, set: (x, y, z, name, props) => blocks.set(`${x},${y},${z}`, { name, props }) };
}
let nextId = 10;
function animal(name, pos, m = {}) {
    const keys = mcData.entitiesByName[name].metadataKeys;
    const metadata = [];
    for (const [key, v] of Object.entries(m)) metadata[keys.indexOf(key)] = v;
    return { id: nextId++, name, position: new Vec3(...pos), height: 1.4, metadata };
}
function bot(w, inv = {}, ents = []) {
    const b = new EventEmitter();
    b.username = 'Junie_Lantern';
    b.player = { uuid: ME };
    b.entity = { position: new Vec3(0, 64, 0) };
    b.game = { dimension: 'overworld' };
    b.registry = mcData;
    b.blockAt = w.blockAt;
    b.inv = { ...inv };
    b.inventory = { items: () => Object.entries(b.inv).filter(([, c]) => c > 0).map(([name, count]) => ({ name, count })) };
    b.entities = Object.fromEntries(ents.map(e => [e.id, e]));
    b.held = null; b.used = [];
    b.activateEntity = async e => { b.used.push([b.held, e.id]); b.onUse?.(e); };
    b.activateBlock = async blk => { b.blocksUsed = (b.blocksUsed || []).concat([blk.name]); const cur = w.blocks.get(`${blk.position.x},${blk.position.y},${blk.position.z}`); if (cur?.props) cur.props.open = !cur.props.open; };
    b.unequip = async () => { b.held = null; };
    b.lookAt = async () => { };
    b.findBlocks = ({ matching, count = 100 }) => [...w.blocks.entries()].filter(([, v]) => matching({ name: v.name })).map(([key]) => new Vec3(...key.split(',').map(Number))).slice(0, count);
    return b;
}
const skills = (w, b) => ({
    goToPosition: async (_b, x, y, z) => { b.entity.position = new Vec3(x, y, z); },
    equip: async (_b, name) => { if (!b.inv[name]) return false; b.held = name; return true; },
    placeBlock: async (_b, name, x, y, z) => { if (!b.inv[name]) return false; b.inv[name]--; w.set(x, y, z, name, /gate/.test(name) ? { open: false } : undefined); return true; },
    pickupNearbyItems: async () => true,
});

await t('animals: metadata is read by name (baby, tamed, sheared, mine)', () => {
    const b = bot(world());
    assert.equal(A.isBaby(b, animal('cow', [0, 64, 0], { baby: true })), true);
    assert.equal(A.isBaby(b, animal('cow', [0, 64, 0])), false);
    const wolf = animal('wolf', [0, 64, 0], { flags: 0x05, owneruuid: ME });
    assert.ok(A.isTamed(b, wolf) && A.isSitting(b, wolf) && A.isMine(b, wolf));
    assert.equal(A.isMine(b, animal('wolf', [0, 64, 0], { flags: 0x04, owneruuid: '9999' })), false);
    assert.ok(A.isSheared(b, animal('sheep', [0, 64, 0], { wool: 0x10 | 3 })));
    assert.ok(A.isTamed(b, animal('horse', [0, 64, 0], { flags: 0x02 })));
    assert.ok(A.isSaddled(b, animal('horse', [0, 64, 0], { flags: 0x06 })));
});

await t('breeding: two grown-ups with the right food, then a cooldown', async () => {
    const w = world();
    const cows = [animal('cow', [3, 64, 0]), animal('cow', [4, 64, 1]), animal('cow', [5, 64, 0], { baby: true })];
    const b = bot(w, { wheat: 5 }, cows);
    const mem = new A.BreedMemory(5);
    assert.match(await A.breed({ bot: b }, skills(w, b), 'cows', mem), /fed 2 cows, so a baby/);
    assert.deepEqual(b.used.map(u => u[0]), ['wheat', 'wheat']);
    assert.ok(!b.used.some(u => u[1] === cows[2].id), 'the calf is not fed');
    assert.match(await A.breed({ bot: b }, skills(w, b), 'cow', mem), /have not been fed lately.*none/);
    assert.match(await A.breed({ bot: bot(w, {}, cows) }, skills(w, b), 'pig', new A.BreedMemory()), /carrot or potato/);
    const wolves = [animal('wolf', [2, 64, 0]), animal('wolf', [2, 64, 2])];
    const b2 = bot(w, { beef: 4 }, wolves);
    assert.match(await A.breed({ bot: b2 }, skills(w, b2), 'wolf', new A.BreedMemory()), /tamed first/);
});

await t('sheep and cows: shear the woolly ones, milk with a bucket', async () => {
    const w = world();
    const sheep = [animal('sheep', [2, 64, 0]), animal('sheep', [3, 64, 0], { wool: 0x10 }), animal('sheep', [4, 64, 0], { baby: true })];
    const b = bot(w, { shears: 1 }, sheep);
    assert.match(await A.shearSheep({ bot: b }, skills(w, b)), /sheared 1 sheep/);
    assert.match(await A.shearSheep({ bot: bot(w, {}, sheep) }, skills(w, b)), /need shears/);
    const b2 = bot(w, { bucket: 1 }, [animal('cow', [2, 64, 0])]);
    b2.onUse = () => { b2.inv.bucket--; b2.inv.milk_bucket = 1; };
    assert.match(await A.milkCow({ bot: b2 }, skills(w, b2)), /milked the cow/);
});

await t('pets: tame a wolf with bones, tell pets to sit, horses by riding', async () => {
    const w = world();
    const wolf = animal('wolf', [3, 64, 0]);
    const b = bot(w, { bone: 5 }, [wolf]);
    let tries = 0;
    b.onUse = e => { if (++tries === 2) { e.metadata = []; const keys = mcData.entitiesByName.wolf.metadataKeys; e.metadata[keys.indexOf('flags')] = 0x04; e.metadata[keys.indexOf('owneruuid')] = ME; } };
    assert.match(await A.tame({ bot: b }, skills(w, b), 'wolves'), /tamed the wolf/);
    b.onUse = e => { const i = mcData.entitiesByName.wolf.metadataKeys.indexOf('flags'); e.metadata[i] ^= 0x01; };
    assert.match(await A.petsSit({ bot: b }, skills(w, b), true), /told 1 pet to sit/);
    assert.match(await A.petsSit({ bot: b }, skills(w, b), 'true'), /already sitting/);
    assert.match(await A.tame({ bot: b }, skills(w, b), 'creeper'), /Not creeper/);

    const horse = animal('horse', [2, 64, 0]);
    const hb = bot(w, { apple: 1 }, [horse]);
    let rides = 0;
    hb.mount = () => { hb.vehicle = horse; if (++rides === 2) horse.metadata[mcData.entitiesByName.horse.metadataKeys.indexOf('flags')] = 0x02; };
    hb.dismount = () => { hb.vehicle = null; };
    assert.match(await A.tameHorse({ bot: hb }, skills(w, hb)), /tamed the horse.*saddleHorse/);
    assert.equal(hb.vehicle, null, 'he gets off after taming');
    hb.inv.saddle = 1;
    hb.onUse = e => { if (hb.held === 'saddle') e.metadata[mcData.entitiesByName.horse.metadataKeys.indexOf('flags')] |= 0x04; };
    assert.match(await A.saddleHorse({ bot: hb }, skills(w, hb)), /saddled your horse/);
});

await t('pens: a fence ring with a gate, then animals led in on leads', async () => {
    const w = world();
    const { posts, gate } = A.penLayout(new Vec3(0, 63, 0), 5);
    assert.equal(posts.length, 15);
    assert.deepEqual([gate.x, gate.z], [2, 4]);
    const book = new A.PenBook(path.join(data, 'P1'));
    const b = bot(w, { oak_fence: 10, oak_fence_gate: 1 });
    assert.match(await A.buildPen({ bot: b }, book, skills(w, b), findFarmSpot, { size: 5, home: { x: 0, y: 64, z: 0 } }), /needs 15 fences/);
    b.inv.oak_fence = 20;
    const out = await A.buildPen({ bot: b }, book, skills(w, b), findFarmSpot, { size: 5, home: { x: 0, y: 64, z: 0 } });
    assert.match(out, /built a 5 by 5 pen.*gate on the south side/);
    assert.equal(b.inv.oak_fence, 5);
    const pen = book.pens[0];
    assert.ok(Math.hypot(pen.x, pen.z) >= 5, 'not on top of home');
    assert.equal(new A.PenBook(path.join(data, 'P1')).pens.length, 1);

    const cows = [animal('cow', [pen.x + 10, 64, pen.z]), animal('cow', [pen.x + 11, 64, pen.z])];
    const b2 = bot(w, { lead: 2 }, cows);
    b2.blockAt = w.blockAt;
    b2.onUse = () => { };
    const res = await A.bringToPen({ bot: b2 }, book, skills(w, b2), 'cows', 2);
    assert.match(res, /led 2 cows into the pen on leads/);
    assert.deepEqual(b2.used.map(u => u[0]), ['lead', 'lead']);
    assert.equal(w.blockAt(pen.gate).getProperties().open, false, 'the gate is shut again');
    cows[0].position = new Vec3(pen.x + 2, pen.y + 1, pen.z + 2);
    assert.match(book.promptLine(b2), /pen at .* has 1 cow/);
});

await t('fishing: finds open water, casts, reels in when nothing bites', async () => {
    const w = world();
    for (let x = 4; x <= 8; x++) for (let z = -2; z <= 2; z++) w.set(x, 63, z, 'water');
    const b = bot(w, { fishing_rod: 1 });
    const spot = A.findFishingWater(b);
    assert.ok(spot && spot.x >= 5 && spot.x <= 7, 'open water, not the edge');
    let casts = 0;
    b.fish = async () => { casts++; if (casts === 2) throw new Error('nothing'); b.inv.cod = (b.inv.cod || 0) + 1; };
    b.activateItem = () => { };
    const out = await A.goFishing({ bot: b }, skills(w, b), { catches: 2, biteSeconds: 1 });
    assert.match(out, /caught 2 cod/);
    assert.match(await A.goFishing({ bot: bot(world(), { fishing_rod: 1 }) }, skills(w, b)), /no open water/);
    assert.match(await A.goFishing({ bot: bot(w) }, skills(w, b)), /need a fishing rod/);
});

await t('commands are all there', () => {
    const cmds = A.animalCommands({ getPens: () => null, getSkills: () => ({}), getHome: () => null, findSpot: findFarmSpot });
    assert.deepEqual(cmds.map(c => c.name), ['!breedAnimals', '!buildPen', '!bringToPen', '!shearSheep', '!milkCow', '!tameAnimal', '!petsSit', '!saddleHorse', '!goFishing']);
});

await t('hunting leaves animals in his pen and around home alone', async () => {
    let hunted = 0;
    const modes = { hunting: { update: async () => { hunted++; } } };
    const pens = { pens: [{ x: 100, y: 63, z: 0, size: 5, dimension: 'overworld' }] };
    let home = null;
    assert.ok(A.spareAnimals(modes, { getPens: () => pens, getHome: () => home }));
    assert.equal(A.spareAnimals(modes, { getPens: () => pens, getHome: () => home }), false, 'only once');
    const cow = animal('cow', [102, 64, 2]);
    const b = bot(world(), {}, [cow]);
    b.entity.position = new Vec3(104, 64, 2);
    await modes.hunting.update({ bot: b });
    assert.equal(hunted, 0, 'pen cow spared');
    cow.position = new Vec3(130, 64, 0); b.entity.position = new Vec3(131, 64, 0);
    await modes.hunting.update({ bot: b });
    assert.equal(hunted, 1, 'wild cow can be hunted');
    home = { x: 130, y: 64, z: 0, radius: 24, dimension: 'overworld' };
    await modes.hunting.update({ bot: b });
    assert.equal(hunted, 1, 'not around home');
});

console.log(`${n} animal tests passed`);
process.exit(0);
