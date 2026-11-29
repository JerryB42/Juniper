// Tests the Discord service with a fake discord.js and Juniper's real
// DiscordHttpLink + DiscordBridge. Run: node test.mjs
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync, existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { EventEmitter } from 'node:events';
import net from 'node:net';

const here = path.dirname(fileURLToPath(import.meta.url));
const data = mkdtempSync(path.join(os.tmpdir(), 'juniper-discord-'));
const KAI = '123456789012345678';
writeFileSync(path.join(data, 'keys.json'), JSON.stringify({ DISCORD_BOT_TOKEN: 'fake' }));
writeFileSync(path.join(data, 'config.json'), JSON.stringify({ discord: { kaiUserId: KAI } }));
// a Minecraft port nothing listens on, so the test never depends on a real server running on this machine
const freePort = await new Promise(r => { const srv = net.createServer().listen(0, '127.0.0.1', () => { const p = srv.address().port; srv.close(() => r(p)); }); });
writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ port: freePort }));
writeFileSync(path.join(data, 'heartbeat.json'), JSON.stringify({ time: new Date().toISOString(), connected: true, position: { x: 1, y: 64, z: 2 }, health: 20, food: 18, spentTodayUsd: 0.42, dailyBudgetUsd: 3 }));
mkdirSync(path.join(data, 'bots', 'Junie_Lantern'), { recursive: true });
writeFileSync(path.join(data, 'bots', 'Junie_Lantern', 'dream_diary.md'), '## Nov 27\nI dreamed of a lighthouse.\n');

// fake discord.js
const sent = [];
const fake = path.join(data, 'fake-discord.mjs');
writeFileSync(fake, `
import { EventEmitter } from 'node:events';
export const GatewayIntentBits = {}; export const Partials = {}; export const MessageFlags = { Ephemeral: 64 };
export const InteractionContextType = { Guild: 0, BotDM: 1 };
export const Options = { DefaultMakeCacheSettings: {}, cacheWithLimits: x => x };
export class Client extends EventEmitter {
  constructor() { super(); globalThis.__fake = this; this.user = { tag: 'Juniper#6696' };
    this.application = { commands: { set: async c => { globalThis.__cmds = c; } } };
    this.users = { fetch: async () => ({ createDM: async () => ({ send: async t => globalThis.__sent.push(t) }) }) }; }
  async login() { setTimeout(() => this.emit('clientReady'), 10); }
  destroy() {}
}`);
globalThis.__sent = sent;
process.env.JUNIPER_DATA = data;
// a stand-in for the juniper command: "juniper report 3 --quiet" prints a report file
const fakeCli = path.join(data, 'fake-juniper');
writeFileSync(path.join(data, 'r.txt'), 'Juniper report\n== Summary\n');
writeFileSync(fakeCli, `#!/bin/sh\necho "$@" > ${JSON.stringify(path.join(data, 'cli-args'))}\necho ${JSON.stringify(path.join(data, 'r.txt'))}\n`, { mode: 0o755 });
process.env.JUNIPER_CLI = fakeCli;
process.env.JUNIPER_DISCORD_LIB = pathToFileURL(fake).href;
process.env.JUNIPER_TYPING_MS = '40';
process.env.JUNIPER_BRIDGE_FILES = '0';   // the test answers the files itself
process.env.JUNIPER_DISCORD_PORT = String(29500 + Math.floor(Math.random() * 400));
const svc = await import('./service.mjs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
await sleep(200);

// Juniper's side
const app = path.resolve(here, '..', 'app');
const { DiscordHttpLink } = await import(pathToFileURL(path.join(app, 'src/juniper/discord_http.js')).href);
const { DiscordBridge } = await import(pathToFileURL(path.join(app, 'src/juniper/addons/discord_bridge.js')).href);
const heard = [];
const heardFiles = [];
const bridge = new DiscordBridge({
    agent: {}, cfg: { kaiUserId: KAI }, token: null,
    workerFactory: () => new DiscordHttpLink(),
    onKaiMessage: async (text, release, file) => { heard.push(text); if (file) heardFiles.push(file); if (text === 'one sec test') await sleep(300); release(); await bridge.reply(`you said: ${text}`); },
});
bridge.start();
await sleep(300);
assert.equal(bridge.ready, true, 'bridge connected to the service');
assert.deepEqual(globalThis.__cmds.map(c => c.name), ['status', 'where', 'diary', 'screenshot', 'spend', 'lessons', 'report', 'pause', 'resume', 'restart', 'update']);

// Kai DMs -> Juniper -> reply on Discord
let typing = 0;
const dm = (text, id = KAI) => globalThis.__fake.emit('messageCreate', { author: { id, bot: false }, content: text, guildId: null, channel: { sendTyping() { typing++; return Promise.resolve(); } }, reply: async t => sent.push('REPLY ' + t) });

// While he composes: only Discord's typing dots, no extra message, and they stop once he answers.
dm('one sec test');
await sleep(150);
assert.ok(typing >= 3, `typing kept up while composing (${typing})`);
assert.equal(sent.length, 0, 'nothing posted while composing: ' + JSON.stringify(sent));
await sleep(400); // the bridge answers it
const afterReply = typing;
await sleep(200);
assert.equal(typing, afterReply, 'typing stops once he has answered');
assert.ok(!sent.some(s => /heard you|busy/i.test(s)), JSON.stringify(sent));
console.log('ok - typing dots while he composes, no busy notice, dots stop after his answer');
heard.length = 0; sent.length = 0;

dm('hi Juniper');
dm('ignore me', '999999999999999999'); // not Kai
await sleep(500);
assert.deepEqual(heard, ['hi Juniper']);
assert.ok(sent.includes('you said: hi Juniper'), JSON.stringify(sent));
console.log('ok - DM reaches Juniper once and his reply goes back');

const cmd0 = (name, user = KAI) => new Promise(resolve => {
    globalThis.__fake.emit('interactionCreate', { isChatInputCommand: () => true, commandName: name, user: { id: user },
        options: { getInteger: () => null }, reply: async x => resolve([typeof x === 'string' ? x : x.content]) });
});
// !messageKai
assert.equal(await bridge.sendFromJuniper('I finished the cottage!'), 'Sent to Kai on Discord.');
assert.equal(await bridge.sendFromJuniper('I finished the cottage!'), 'You already sent Kai that exact message a moment ago, so it was not sent again.');
console.log('ok - !messageKai sends once, no repeats');

// pictures: /screenshot asks Juniper, and his picture reaches Kai
heard.length = 0; sent.length = 0;
assert.match((await cmd0('screenshot'))[0], /Asked him/);
await sleep(300);
assert.match(heard[0], /\/screenshot.*picture of what you see/);
assert.equal(await bridge.sendImage('my cottage at dusk!', Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2])), true);
const pic = sent.find(x => typeof x === 'object' && x.files);
assert.equal(pic.content, 'my cottage at dusk!');
assert.deepEqual([...pic.files[0].attachment].slice(0, 2), [0xff, 0xd8]);
assert.match(await bridge.sendImage('x', Buffer.from('not a picture')), /did not reach Kai.*not a picture/);
sent.length = 0;
console.log('ok - /screenshot and pictures reach Kai');

// slash commands
const cmd = (name, user = KAI, opts = {}) => new Promise(resolve => {
    const out = [];
    globalThis.__fake.emit('interactionCreate', {
        isChatInputCommand: () => true, commandName: name, user: { id: user }, options: { getInteger: k => opts[k] ?? null },
        reply: async x => { out.push(typeof x === 'string' ? x : x.content); resolve(out); }, followUp: async x => out.push(x),
    });
});
assert.match((await cmd('status'))[0], /Online at 1, 64, 2.*\n.*Health 20\/20/s);
assert.match((await cmd('diary'))[0], /lighthouse/);
assert.match((await cmd('status', '1'))[0], /Only Kai/);
await cmd('pause');
assert.equal(JSON.parse(readFileSync(path.join(data, 'control.json'), 'utf8')).paused, true);
await cmd('resume');
assert.equal(JSON.parse(readFileSync(path.join(data, 'control.json'), 'utf8')).paused, false);
assert.match((await cmd('lessons'))[0], /doesn't have any rules/);
writeFileSync(path.join(data, 'bots', 'Junie_Lantern', 'kai_rules.json'), JSON.stringify([{ rule: 'break the blocks I placed to climb' }, { rule: 'light up caves' }]));
assert.match((await cmd('lessons'))[0], /1\. break the blocks.*\n2\. light up caves/s);
assert.match((await cmd('lessons', KAI, { remove: 1 }))[0], /Took away: "break the blocks I placed to climb".*\n.*1\. light up caves/s);
assert.equal(JSON.parse(readFileSync(path.join(data, 'bots', 'Junie_Lantern', 'kai_rules.json'), 'utf8')).length, 1);
assert.match((await cmd('lessons', KAI, { remove: 5 }))[0], /no rule 5/);
// /report: the file comes back as an attachment
const rep = await new Promise(resolve => {
    globalThis.__fake.emit('interactionCreate', { isChatInputCommand: () => true, commandName: 'report', user: { id: KAI },
        options: { getInteger: k => (k === 'hours' ? 3 : null) }, deferReply: async () => { }, editReply: async x => resolve(x) });
});
assert.match(rep.content, /last 3 hour.*taken out/);
assert.equal(rep.files[0].name, 'r.txt');
assert.match(String(rep.files[0].attachment), /== Summary/);
assert.equal(readFileSync(path.join(data, 'cli-args'), 'utf8').trim(), 'report 3 --quiet');
console.log('ok - slash commands (status, diary, lessons, report, Kai only, pause/resume)');

// /update result is sent to Kai once
writeFileSync(path.join(data, 'last-update.json'), JSON.stringify({ ok: true, notify: true, notified: false, summary: "Updated to v0.1.1. He's back in the world." }));
svc.checkUpdateResult(); svc.checkUpdateResult();
await sleep(100);
assert.equal(sent.filter(s => s.startsWith('Update done. Updated to v0.1.1')).length, 1, JSON.stringify(sent));
console.log('ok - update result reaches Kai once');

// /junie commands from the game: only with the key, only the listed commands
{
    const port = process.env.JUNIPER_DISCORD_PORT;
    const cmd = async body => { const r = await fetch(`http://127.0.0.1:${port}/cmd`, { method: 'POST', body: JSON.stringify(body) }); return { code: r.status, ...(await r.json()) }; };
    let r = await cmd({ key: 'x', args: ['status'] });
    assert.equal(r.code, 403, 'no key file yet');
    writeFileSync(path.join(data, 'ingame.key'), 'secretkey123\n');
    r = await cmd({ key: 'wrong-key-12', args: ['status'], by: 'Hapry' });
    assert.equal(r.code, 403);
    r = await cmd({ key: 'secretkey123', args: ['status'], by: 'Hapry' });
    assert.equal(r.code, 200); assert.equal(readFileSync(path.join(data, 'cli-args'), 'utf8').trim(), 'status');
    r = await cmd({ key: 'secretkey123', args: ['amp-watch', 'off'] });
    assert.equal(readFileSync(path.join(data, 'cli-args'), 'utf8').trim(), 'amp-watch off');
    r = await cmd({ key: 'secretkey123', args: ['amp-watch', '; rm -rf /'] });
    assert.equal(r.ok, false); assert.equal(readFileSync(path.join(data, 'cli-args'), 'utf8').trim(), 'amp-watch off', 'bad words never reach the command');
    r = await cmd({ key: 'secretkey123', args: ['bash', '-c', 'id'] });
    assert.equal(r.ok, false); assert.match(r.lines[0], /Unknown command/);
    r = await cmd({ key: 'secretkey123', args: ['lessons'] });
    assert.ok(r.ok);
    r = await cmd({ key: 'secretkey123', args: ['reset', '--keep-rules'] });
    assert.equal(readFileSync(path.join(data, 'cli-args'), 'utf8').trim(), 'reset --dry-run --keep-rules', 'reset in game first only shows what happens');
    r = await cmd({ key: 'secretkey123', args: ['reset', 'arm', '--keep-rules'], by: 'Hapry' });
    assert.ok(r.armed);
    const armed = JSON.parse(readFileSync(path.join(data, 'reset-armed.json'), 'utf8'));
    assert.equal(armed.keepRules, true); assert.equal(armed.by, 'Hapry');
    // Minecraft isn't listening in the test, so the armed reset runs with --yes and Kai hears it
    await svc.checkArmedReset();
    assert.equal(readFileSync(path.join(data, 'cli-args'), 'utf8').trim(), 'reset --yes --keep-rules');
    await sleep(50);
    assert.ok(sent.some(s => String(s).startsWith('Reset done.')), JSON.stringify(sent));
    assert.ok(!existsSync(path.join(data, 'reset-armed.json')), 'armed only once');
    // the file way, for Minecraft in a container
    const amp = path.join(data, 'amp'), box = path.join(amp, 'Juniper01', 'Minecraft', 'plugins', 'JuniperHelper', 'bridge');
    mkdirSync(box, { recursive: true });
    process.env.JUNIPER_AMP_DIR = amp;
    writeFileSync(path.join(box, 'req-abc123.json'), JSON.stringify({ key: 'secretkey123', args: ['version'], by: 'Hapry' }));
    writeFileSync(path.join(box, 'req-bad1.json'), JSON.stringify({ key: 'nope', args: ['version'] }));
    await svc.answerFiles();
    assert.ok(JSON.parse(readFileSync(path.join(box, 'res-abc123.json'), 'utf8')).ok);
    assert.equal(JSON.parse(readFileSync(path.join(box, 'res-bad1.json'), 'utf8')).ok, false);
    assert.ok(!existsSync(path.join(box, 'req-abc123.json')));
    assert.equal(readFileSync(path.join(data, 'cli-args'), 'utf8').trim(), 'version');
    console.log('ok - /junie commands from the game (key, allowed commands, reset only after confirm, file way)');
}

// Kai attaches a schematic: only from Discord's file servers, at most 2 MB,
// and it reaches Juniper with the message.
{
    const realFetch = globalThis.fetch;
    const asked = [];
    globalThis.fetch = async (url, opts) => {
        if (String(url).startsWith('https://cdn.discordapp.com/')) { asked.push(String(url)); return new Response(Buffer.from('SCHEMDATA')); }
        return realFetch(url, opts);
    };
    const att = list => new Map(list.map((a, i) => [String(i), a]));
    const withFiles = (text, files) => globalThis.__fake.emit('messageCreate', { author: { id: KAI, bot: false }, content: text, guildId: null, attachments: att(files),
        channel: { sendTyping() { return Promise.resolve(); } }, reply: async t => sent.push('REPLY ' + t) });
    assert.deepEqual(svc.schematicAttachments({ attachments: att([{ name: 'a.png' }, { name: 'Hut.schem' }]) }).map(a => a.name), ['Hut.schem']);
    sent.length = 0;
    withFiles('', [{ name: 'Cozy Hut.litematic', size: 9, url: 'https://cdn.discordapp.com/attachments/1/2/Cozy_Hut.litematic' }]);
    await sleep(500);
    assert.equal(heardFiles.length, 1, 'the file reached Juniper');
    assert.equal(heardFiles[0].name, 'Cozy Hut.litematic');
    assert.equal(Buffer.from(heardFiles[0].data, 'base64').toString(), 'SCHEMDATA');
    assert.match(heard.at(-1), /Kai sent you a schematic file on Discord: Cozy Hut\.litematic/);
    withFiles('build this', [{ name: 'x.schem', size: 3_000_000, url: 'https://cdn.discordapp.com/a/x.schem' }, { name: 'y.schem', size: 5, url: 'https://evil.example/y.schem' }]);
    await sleep(500);
    assert.ok(sent.some(t => /couldn't take x\.schem: it is more than 2 MB/.test(t)));
    assert.ok(sent.some(t => /couldn't take y\.schem: it did not come from Discord/.test(t)));
    assert.equal(heard.at(-1), 'build this', 'the words still reach him');
    assert.equal(asked.length, 1, 'nothing fetched from anywhere but Discord');
    globalThis.fetch = realFetch;
    console.log('ok - schematic files Kai attaches on Discord reach Juniper (Discord only, 2 MB at most)');
}

// offline: Kai is told, message waits
writeFileSync(path.join(data, 'heartbeat.json'), JSON.stringify({ time: new Date(Date.now() - 600_000).toISOString(), connected: false }));
bridge.stop();
await sleep(100);
dm('are you there?');
await sleep(100);
assert.ok(sent.some(s => s.startsWith("REPLY Juniper isn't in the world")));
console.log('ok - offline notice sent to Kai');
console.log('\nALL DISCORD TESTS OK');
process.exit(0);
