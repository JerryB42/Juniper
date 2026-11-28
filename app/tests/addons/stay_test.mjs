// !stay never lasts forever, and he still saves himself while staying.
// Run: node tests/addons/stay_test.mjs
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdtempSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

process.env.JUNIPER_DATA = mkdtempSync(path.join(os.tmpdir(), 'juniper-stay-'));
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const { installJuniperAddons, loadConfig } = await import('../../src/juniper/addons/index.js');
const cfg = loadConfig('/nonexistent.json');
cfg.stay = { maxMinutes: 0.02, kaiMaxMinutes: 0.04 };
cfg.discord.enabled = false;
const state = await installJuniperAddons(root, { config: cfg });
const commands = await import('../../src/agent/commands/index.js');
const stay = commands.getCommand('!stay');
const unpaused = [];
const labels = [];
const agent = { name: 'J', bot: { modes: { pause() { }, unpause(m) { unpaused.push(m); } }, interrupt_code: false, output: '' },
    actions: { runAction: async (label, fn) => { labels.push(label); await fn(); return { message: 'Stayed.' }; } } };

let t0 = Date.now();
assert.match(await stay.perform(agent, -1), /go back to your own plans/);
let took = Date.now() - t0;
assert.ok(took >= 1000 && took < 2500, `forever is capped (${took} ms)`);
assert.deepEqual(labels, ['action:stay']);
assert.deepEqual(unpaused, ['self_preservation']);

state.people = { lastHeard: { person: 'Kai', at: Date.now() } };
t0 = Date.now();
await stay.perform(agent, 100000);
took = Date.now() - t0;
assert.ok(took >= 2200 && took < 3500, `Kai's ask gets the longer cap (${took} ms)`);
assert.equal(await stay.perform(agent, 1), 'Stayed.', 'a short stay is left alone');
console.log('ok - !stay is capped and he still saves himself');
process.exit(0);
