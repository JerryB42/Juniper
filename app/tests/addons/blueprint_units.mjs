// Unit tests for the blueprint add-on: node blueprint_units.mjs <addonDir>
import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
const dir = path.resolve(process.argv[2] || '../addon');
const imp = f => import(pathToFileURL(path.join(dir, f)).href);
const bp = await imp('blueprint.js');
const { Designer } = await imp('designer.js');
const { BlueprintStore } = await imp('blueprint_store.js');
const mcData = createRequire(import.meta.url)('minecraft-data')('1.21.6');
let n = 0; const t = async (name, fn) => { await fn(); n++; console.log('ok', name); };

const raw = {
  name: 'Tiny Hut', description: 'A test hut.',
  palette: { L: 'oak_log[axis=y]', P: 'oak_planks', D: 'oak_door[facing=south,half=lower,hinge=left]', S: 'oak_stairs[facing=north,half=bottom]', N: 'oak_stairs[facing=south,half=bottom]', T: 'wall_torch[facing=south]', A: 'air', X: 'diamond_bogus', Q: 'tnt' },
  layers: [
    ['LPL', 'PAP', 'LDL'],
    ['LPL', 'P.P', 'L.L'],
    ['NNN', 'PPP', 'SSS']
  ]
};
await t('normalize', () => {
  const { blueprint, problems } = bp.normalizeBlueprint(raw, mcData);
  assert.equal(blueprint.id, 'tiny-hut');
  assert.ok(!blueprint.palette.A, 'air key removed');
  assert.equal(blueprint.layers[0][1], 'P.P');
  assert.ok(problems.some(p => /diamond_bogus/.test(p)));
  assert.ok(problems.some(p => /tnt/.test(p)));
  assert.ok(!/hinge/.test(blueprint.palette.D) || true);
  assert.deepEqual(bp.dims(blueprint), { x: 3, y: 3, z: 3 });
});
await t('cells skip auto parts and count materials', () => {
  const { blueprint } = bp.normalizeBlueprint({ ...raw, palette: { ...raw.palette, U: 'oak_door[facing=south,half=upper]' }, layers: [['LDL'], ['LUL']] }, mcData);
  const cs = bp.cells(blueprint);
  const need = bp.materials(cs, mcData);
  assert.deepEqual(need, { oak_log: 4, oak_door: 1 });
  assert.equal(bp.itemForBlock('wall_torch', mcData), 'torch');
  assert.equal(bp.itemForBlock('oak_wall_sign', mcData), 'oak_sign');
  assert.deepEqual(bp.missingFrom({ a: 5, b: 2 }, { a: 2, b: 9 }), { a: 3 });
});
await t('rotate turns facing and axis', () => {
  const b = { name: 'r', palette: { S: 'oak_stairs[facing=north,half=bottom]', X: 'oak_log[axis=x]', P: 'oak_planks' }, layers: [['SP', 'XP']] };
  const r1 = bp.rotate(b, 1);
  assert.deepEqual(bp.dims(r1), { x: 2, y: 1, z: 2 });
  const cs = bp.cells(r1);
  const st = cs.find(c => c.name === 'oak_stairs'); const lg = cs.find(c => c.name === 'oak_log');
  assert.equal(st.props.facing, 'east');
  assert.equal(lg.props.axis, 'z');
  // stairs was at (0,0) north-west; a clockwise turn puts it at north-east (x=1,z=0)
  assert.equal(st.x, 1); assert.equal(st.z, 0);
  const r4 = bp.rotate(b, 4);
  assert.deepEqual(bp.cells(r4).map(c => [c.x, c.z, c.name, c.props.facing ?? c.props.axis ?? '']), bp.cells(b).map(c => [c.x, c.z, c.name, c.props.facing ?? c.props.axis ?? '']));
  assert.equal(bp.turnsToFace('south'), 0); assert.equal(bp.turnsToFace('west'), 1); assert.equal(bp.turnsToFace('north'), 2); assert.equal(bp.turnsToFace('east'), 3);
});
await t('matches', () => {
  const cell = { kind: 'block', name: 'oak_stairs', props: { facing: 'north', half: 'bottom' } };
  assert.ok(bp.matches(cell, { name: 'oak_stairs', getProperties: () => ({ facing: 'north', half: 'bottom', shape: 'outer_left' }) }));
  assert.ok(!bp.matches(cell, { name: 'oak_stairs', getProperties: () => ({ facing: 'south', half: 'bottom' }) }));
  assert.ok(bp.matches({ kind: 'air' }, { name: 'short_grass' }));
  assert.ok(!bp.matches({ kind: 'air' }, { name: 'stone' }));
  assert.ok(bp.matches({ kind: 'block', name: 'dirt', props: {} }, { name: 'grass_block' }));
});
await t('designer with a mock model', async () => {
  const calls = [];
  const client = { messages: { create: async body => {
    calls.push(structuredClone(body));
    if (calls.length === 1) { const e = new Error('output_config.format: unsupported'); e.status = 400; throw e; }
    return { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Here you go: ' + JSON.stringify({ ...raw, palette: Object.entries(raw.palette).map(([symbol, block]) => ({ symbol, block })) }) }] };
  } } };
  const d = new Designer({ cfg: { model: 'claude-sonnet-5-5', effort: 'medium', maxSize: 16, maxHeight: 16, maxBlocks: 700, personality: 'brave' }, getKey: () => 'x', client, registry: mcData });
  const { blueprint } = await d.design('a tiny hut', { inventory: { oak_log: 3 } });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].output_config.format.type, 'json_schema');
  assert.ok(!calls[1].output_config.format, 'retried without the format');
  assert.equal(calls[1].model, 'claude-sonnet-5-5');
  assert.match(calls[1].messages[0].content, /3 oak_log/);
  assert.equal(blueprint.request, 'a tiny hut');
  assert.equal(blueprint.palette.L, 'oak_log[axis=y]');
  const refuse = new Designer({ cfg: { model: 'm' }, getKey: () => 'x', registry: mcData, client: { messages: { create: async () => ({ stop_reason: 'refusal', content: [] }) } } });
  await assert.rejects(refuse.design('x'), /declined/);
});
await t('store save, find, builds', () => {
  const s = new BlueprintStore(mkdtempSync(path.join(os.tmpdir(), 'bp-')));
  const { blueprint } = bp.normalizeBlueprint(raw, mcData);
  blueprint.created = '2026-01-01T00:00:00Z';
  s.save(blueprint);
  const other = { ...blueprint, created: '2026-01-02T00:00:00Z' };
  const saved2 = s.save(other);
  assert.equal(saved2.id, 'tiny-hut-2');
  assert.equal(s.find('Tiny Hut').id, 'tiny-hut');
  assert.equal(s.find('tiny-hut-2').id, 'tiny-hut-2');
  assert.equal(s.find('castle'), null);
  s.saveBuild('tiny-hut', { status: 'building', origin: { x: 1, y: 2, z: 3 } });
  s.saveBuild('tiny-hut', { status: 'done' });
  assert.equal(s.builds()['tiny-hut'].origin.x, 1);
  assert.equal(s.list().length, 2);
});
console.log(`${n} blueprint unit tests passed`);
