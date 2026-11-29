// Building like a builder: a spot first, then one thing to build, then finish it.
// Run: node tests/addons/build_plan_test.mjs
import assert from 'node:assert/strict';
import { planBuildCommand, placeHereAllowed, codeIsABuilding, keptSpot } from '../../src/juniper/addons/build_plan.js';

// loose blocks
for (const ok of ['torch', 'crafting_table', 'furnace', 'chest', 'red_bed', 'lantern', 'oak_sapling', 'minecraft:barrel'])
    assert.ok(placeHereAllowed(ok), ok);
for (const no of ['oak_planks', 'cobblestone', 'dirt', 'glass', 'stone_bricks', 'oak_log', 'oak_stairs'])
    assert.ok(!placeHereAllowed(no), no);
assert.ok(codeIsABuilding('build a small house next to the lake'));
assert.ok(codeIsABuilding('make walls and a roof out of oak planks'));
assert.ok(!codeIsABuilding('dig a tunnel to the cave'));
assert.ok(!codeIsABuilding('collect 10 oak logs'));
assert.ok(!codeIsABuilding('pillar up out of the hole'));

// a fake world: flat ground, a home, one schematic, one half-built design
const Vec3 = class { constructor(x, y, z) { Object.assign(this, { x, y, z }); } floored() { return this; } };
function setup({ half = false } = {}) {
    const moves = [];
    const bot = { entity: { position: new Vec3(200, 64, 200) }, game: { dimension: 'overworld' }, interrupt_code: false };
    const store = {
        list: () => [{ id: 'lighthouse', name: 'lighthouse', source: { type: 'schematic', file: 'lighthouse.schem' } },
                     { id: 'fox-cottage', name: 'fox cottage' }, { id: 'old-hut', name: 'old hut' }],
        builds: () => ({ 'old-hut': { status: 'done' }, ...(half ? { 'fox-cottage': { status: 'building', origin: { x: 5, y: 64, z: 9 } } } : {}) }),
    };
    const sites = [];
    const builder = { store, findSite: bp => { sites.push(bp.layers.length); return { origin: new Vec3(10, 64, 20), turns: 0 }; } };
    const state = {};
    const cmd = planBuildCommand(state, {
        getBuilder: async () => builder,
        listSchematics: () => [{ file: 'lighthouse.schem' }, { file: 'windmill.litematic' }],
        goTo: async (b, x, y, z) => { moves.push([x, z]); b.entity.position = new Vec3(x, y, z); },
    });
    const agent = { bot, juniperHome: { home: { x: 0, y: 64, z: 0, dimension: 'overworld' } } };
    return { cmd, agent, state, moves, sites, bot };
}

let t = setup();
let out = await t.cmd.perform(t.agent);
assert.deepEqual(t.moves[0], [0, 0], 'far from home: walks home first');
assert.deepEqual(t.moves[1], [15, 25], 'then onto the middle of the spot');
assert.match(out, /good spot to build/);
assert.match(out, /schematic you haven't built yet: lighthouse, windmill/);
assert.match(out, /your own designs you haven't built: lighthouse|your own designs you haven't built: fox cottage/);
assert.ok(!/old hut/.test(out), 'finished builds are not offered again');
assert.match(out, /Don't start anything else/);
assert.equal(t.state.buildSpot.x, 15);
assert.ok(keptSpot(t.state, t.bot), 'the spot is kept');
t.bot.game.dimension = 'the_nether';
assert.equal(keptSpot(t.state, t.bot), null, 'not in another dimension');
t.bot.game.dimension = 'overworld';
t.state.buildSpot.at -= 4 * 3600_000;
assert.equal(keptSpot(t.state, t.bot), null, 'not after a few hours');

t = setup({ half: true });
out = await t.cmd.perform(t.agent);
assert.match(out, /half-built build: "fox cottage" at 5, 64, 9[\s\S]*!buildBlueprint\("fox cottage"\)/);
assert.equal(t.moves.length, 0, 'finishing comes first, no new spot');

console.log('ok - he picks a spot, then one thing to build, finishes what he started, and puts no loose blocks down');
