// Tests juniper report: secrets come out, failures and events are counted.
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { scrub, buildReport, classify } from '../src/juniper/report.mjs';

// secrets out
const fakeKey = 'sk-ant-api03-' + 'x'.repeat(40);
const fakeDiscord = 'M' + 'a'.repeat(25) + '.' + 'b'.repeat(6) + '.' + 'c'.repeat(30);
const dirty = `key ${fakeKey} token=${fakeDiscord} "password": "hunter2" Authorization: Bearer abcdefghijklmnopqrstuv mail kai@example.com ip 189.31.39.202`;
const clean = scrub(dirty);
for (const bad of [fakeKey, fakeDiscord, 'hunter2', 'abcdefghijklmnopqrstuv', 'kai@example.com', '189.31.39.202']) assert.ok(!clean.includes(bad), `${bad} left in: ${clean}`);
assert.match(scrub('at 12 64 -30, health 20'), /12 64 -30/, 'coordinates stay');
console.log('ok - keys, tokens, passwords, emails and IPs are taken out');

// classify
assert.equal(classify('Agent executed: !collectBlocks and got: Failed to collect oak_log: no path').failed, true);
assert.equal(classify('Agent executed: !craftRecipe and got: Successfully crafted 4 oak_planks').failed, false);
assert.equal(classify('Agent died:  Junie_Lantern fell from a high place').kind, 'death');
assert.equal(classify('[event] stuck at (1, 64, 2) during action:goToPosition').kind, 'stuck');
assert.equal(classify('received message from Kai : hi').kind, 'heard');
assert.equal(classify('received message from system : You just woke up.').kind, 'prompt');
console.log('ok - actions, failures, deaths, stuck and chat are told apart');

// a whole report
const log = [
    '2026-11-28T10:00:00+0900 srv node[1]: received message from system : You just woke up. Think about your day.',
    '2026-11-28T10:00:02+0900 srv node[1]: [thought] I want to gather wood for the cottage.',
    '2026-11-28T10:00:03+0900 srv node[1]: Agent executed: !collectBlocks and got: Collected 4 oak_log.',
    '2026-11-28T10:01:00+0900 srv node[1]: Agent executed: !collectBlocks and got: Failed to collect stone: no path',
    '2026-11-28T10:02:00+0900 srv node[1]: [event] stuck at (5, 70, 5) during action:goToPosition',
    '2026-11-28T10:03:00+0900 srv node[1]: Agent died:  Junie_Lantern was slain by Zombie',
    `2026-11-28T10:04:00+0900 srv node[1]: [claude] using key ${fakeKey}`,
    '2026-11-28T10:05:00+0900 srv node[1]: received message from Kai : how is the cottage going?',
    '2026-11-28T10:05:02+0900 srv node[1]: Junie_Lantern full response to Kai: ""Good! I got some logs.""',
    '2026-11-28T10:05:03+0900 srv node[1]: some noise line that is not interesting',
];
const data = mkdtempSync(path.join(os.tmpdir(), 'juniper-report-'));
writeFileSync(path.join(data, 'heartbeat.json'), JSON.stringify({ time: '2026-11-28T10:05:00Z', connected: true, position: { x: 1, y: 64, z: 2 }, health: 20, food: 18 }));
const text = buildReport(log, { dataDir: data, hours: 3, version: 'v0.1.0' });
assert.match(text, /covering the last 3 hour/);
assert.match(text, /Version: v0\.1\.0/);
assert.match(text, /in the world at 1 64 2/);
assert.match(text, /Actions: 2, failed: 1\. Deaths: 1\. Got stuck: 1\./);
assert.match(text, /!collectBlocks\s+2 \/ 1/);
assert.match(text, /== Problems[\s\S]*10:01:00 !collectBlocks failed: Failed to collect stone/);
assert.match(text, /\[heard\] received message from Kai/);
assert.ok(!text.includes(fakeKey), 'key left in report');
assert.ok(!text.includes('noise line'), 'noise kept');
console.log('ok - report has the summary, problems and timeline');

// the program writes a file and keeps only the newest ones
const input = path.join(data, 'in.log');
writeFileSync(input, log.join('\n'));
const r = spawnSync(process.execPath, ['src/juniper/report.mjs', '--input', input, '--data', data, '--hours', '2'], { encoding: 'utf8' });
assert.equal(r.status, 0, r.stderr);
const f = r.stdout.trim();
assert.match(f, /reports\/juniper-report-\d{8}T\d{4}\.txt$/);
assert.match(readFileSync(f, 'utf8'), /== Summary/);
console.log('ok - juniper report writes the file');

// a huge log stays small
const big = Array.from({ length: 40000 }, (_, n) => `2026-11-28T10:00:00+0900 srv node[1]: [thought] thinking hard about thing number ${n} ${'z'.repeat(40)}`);
const bigText = buildReport(big, { hours: 6 });
assert.ok(Buffer.byteLength(bigText) <= 620_000, `report is ${Buffer.byteLength(bigText)} bytes`);
assert.match(bigText, /older lines cut/);
assert.match(bigText, /thing number 39999/);
console.log('ok - a long day still makes a small file');
console.log('REPORT TESTS OK');
