// Tests the Discord service with a fake discord.js and Juniper's real
// DiscordHttpLink + DiscordBridge. Run: node test.mjs
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { EventEmitter } from 'node:events';

const here = path.dirname(fileURLToPath(import.meta.url));
const data = mkdtempSync(path.join(os.tmpdir(), 'juniper-discord-'));
const KAI = '123456789012345678';
writeFileSync(path.join(data, 'keys.json'), JSON.stringify({ DISCORD_BOT_TOKEN: 'fake' }));
writeFileSync(path.join(data, 'config.json'), JSON.stringify({ discord: { kaiUserId: KAI } }));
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
process.env.JUNIPER_DISCORD_PORT = String(29500 + Math.floor(Math.random() * 400));
const svc = await import('./service.mjs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
await sleep(200);

// Juniper's side
const app = path.resolve(here, '..', 'app');
const { DiscordHttpLink } = await import(pathToFileURL(path.join(app, 'src/juniper/discord_http.js')).href);
const { DiscordBridge } = await import(pathToFileURL(path.join(app, 'src/juniper/addons/discord_bridge.js')).href);
const heard = [];
const bridge = new DiscordBridge({
    agent: {}, cfg: { kaiUserId: KAI }, token: null,
    workerFactory: () => new DiscordHttpLink(),
    onKaiMessage: async (text, release) => { heard.push(text); if (text === 'one sec test') await sleep(300); release(); await bridge.reply(`you said: ${text}`); },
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
