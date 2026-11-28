import assert from 'node:assert';
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import os from 'node:os'; import path from 'node:path';
const A = process.argv[2];
const { DayLog, Lessons, Dreamer, formatDay, parseDreamReply } = await import(A + '/dreams.js');
const { Sleeper } = await import(A + '/sleep.js');
const { DiscordBridge } = await import(A + '/discord_bridge.js');
const { cleanForDiscord, splitForDiscord } = await import(A + '/discord_text.js');
const wait = ms => new Promise(r => setTimeout(r, ms));
const dir = mkdtempSync(path.join(os.tmpdir(), 'jt-'));

// ---- Dreamer
const dayLog = new DayLog(dir); const lessons = new Lessons(dir, 12);
for (let i = 0; i < 30; i++) dayLog.record(i % 2 ? 'Junie_Lantern' : 'system', `event number ${i}: placed oak planks for the cottage wall`, 'Junie_Lantern');
let calls = [];
const client = { messages: { create: async body => {
    calls.push(body);
    if (body.output_config) { const e = new Error('400 output_config: Extra inputs are not permitted'); e.status = 400; throw e; }
    return { stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: 'x' }, { type: 'text', text: 'Here: {"dream_summary":"He dreamed of a glowing lighthouse.","diary":"I dreamed the cottage grew a lighthouse.","lessons":["Planks come from logs.","Torches keep the dark away."],"new_lessons":["Torches keep the dark away."]}' }] };
} } };
const cfg = { model: 'claude-sonnet-5-5', minMinutesBetweenDreams: 60, timezone: 'Asia/Tokyo', maxLessons: 12, personality: 'brave' };
const agent = { history: { memory: 'mem' }, self_prompter: { prompt: 'build' } };
const dreamer = new Dreamer({ agent, cfg, dayLog, lessons, botDir: dir, getKey: () => 'k', client });
const [r1, r2] = [dreamer.dream({ kind: 'bed', mcDay: 4 }), dreamer.dream({})];
assert.strictEqual(r1, r2, 'concurrent dreams share one call');
const res = await r1;
assert.equal(calls.length, 2, 'retried once without output_config');
assert.equal(calls[1].messages.at(-1).role, 'user');
assert.equal(res.summary, 'He dreamed of a glowing lighthouse.');
const diary = readFileSync(path.join(dir, 'dream_diary.md'), 'utf8');
assert(diary.startsWith("# Juniper's Dream Diary") && diary.includes('## Night 1') && diary.includes('Minecraft day 4'));
assert.deepEqual(lessons.list(), ['Planks come from logs.', 'Torches keep the dark away.']);
assert(existsSync(path.join(dir, 'dreams/lessons.md')));
assert.equal(dayLog.takePending().length, 0, 'pending cleared');
assert.equal(await dreamer.dream({}), null, 'cooldown');
// failure keeps log
const dir2 = mkdtempSync(path.join(os.tmpdir(), 'jt-'));
const dl2 = new DayLog(dir2);
for (let i = 0; i < 30; i++) dl2.record('Kai', `long message ${i} about building a cottage by the lake`, 'J');
const bad = new Dreamer({ agent, cfg, dayLog: dl2, lessons: new Lessons(dir2), botDir: dir2, getKey: () => 'k',
    client: { messages: { create: async () => ({ stop_reason: 'refusal', content: [] }) } } });
assert.equal(await bad.dream({}), null);
assert.equal(dl2.takePending().length, 1, 'day kept after failed dream');
assert.throws(() => parseDreamReply('nope'));
const big = Array.from({ length: 3000 }, (_, i) => ({ t: 0, who: 'J', text: 'x'.repeat(20) + i }));
const ft = formatDay(big, 'Asia/Tokyo'); assert(ft.length <= 40100 && ft.startsWith('(the earlier'));
console.log('dreams ok');

// ---- Discord text
assert.equal(cleanForDiscord('I built it! !goal("x") *used goToPlayer*'), 'I built it!');
assert(splitForDiscord('a '.repeat(3000)).every(p => p.length <= 1900));

// ---- DiscordBridge (worker faked over an EventEmitter)
import('node:events');
const { EventEmitter } = await import('node:events');
const sent = []; let worker; let spawns = 0;
const workerFactory = () => {
    spawns++;
    worker = new EventEmitter();
    worker.kill = () => worker.emit('exit', null);
    worker.send = m => {
        if (m.type === 'start') { assert.equal(m.token, 't'); setTimeout(() => worker.emit('message', { type: 'ready', tag: 'Junie#1' }), 5); }
        if (m.type === 'send') { sent.push(m.text); setTimeout(() => worker.emit('message', { type: 'sent', id: m.id, ok: true }), 1); }
    };
    return worker;
};
const handled = [];
const ag = { handleMessage: async (s, m) => { handled.push([s, m]); await wait(20); } };
const br = new DiscordBridge({ agent: ag, cfg: { kaiUserId: '123456789012345678', repeatWindowMinutes: 30 }, token: 't', workerFactory });
assert.match(await br.sendFromJuniper('early'), /not connected/);
br.start(); await wait(20); assert(br.ready);
worker.emit('message', { type: 'kai', text: 'hi Junie' });
worker.emit('message', { type: 'kai', text: 'second' });
await wait(100);
assert.deepEqual(handled.map(h => h[1]), ['hi Junie', 'second']);
assert.equal(handled[0][0], 'Kai (Discord)');
assert.equal(await br.sendFromJuniper('I finished the cottage!'), 'Sent to Kai on Discord.');
assert.match(await br.sendFromJuniper('i finished the cottage'), /already sent/);
for (let i = 0; i < 19; i++) await br.sendFromJuniper('msg ' + i);
assert.match(await br.sendFromJuniper('one too many'), /paused/);
// worker crash -> restart later; fatal -> stays off
br.restartDelay = 10; worker.emit('exit', 1); assert(!br.ready); await wait(50); assert.equal(spawns, 2);
worker.emit('message', { type: 'fatal', error: 'An invalid token was provided.' }); await wait(30); assert.equal(spawns, 2);
console.log('discord ok, sent', sent.length);

// ---- Sleeper
const dir3 = mkdtempSync(path.join(os.tmpdir(), 'jt-'));
const Vec = (x, y, z) => ({ x, y, z, offset: (a, b, c) => Vec(x + a, y + b, z + c), floored() { return this; },
    distanceTo: p => Math.hypot(x - p.x, y - p.y, z - p.z) });
let sleeping = false; const events = [];
const bot = { time: { timeOfDay: 13000, day: 7 }, entity: { position: Vec(0, 64, 0) }, game: { dimension: 'overworld' },
    thunderState: 0, isSleeping: false,
    modes: { pause: m => events.push('pause ' + m) },
    findBlocks: ({ matching }) => matching({ name: 'red_bed' }) ? [Vec(3, 64, 0)] : [],
    blockAt: p => ({ name: 'red_bed', position: p }),
    sleep: async () => { events.push('sleep'); bot.isSleeping = true; },
    inventory: { items: () => [] } };
assert.equal(bot.findBlocks({ matching: b => b.name.endsWith('_bed') }).length, 1);
let sp = { active: true, prompt: 'build lighthouse', paused: false,
    isActive() { return this.active }, isPaused() { return this.paused },
    pause: async function () { this.active = false; this.paused = true; events.push('sp pause') },
    start(g) { this.active = true; this.paused = false; events.push('sp start ' + g) } };
const sagent = { bot, self_prompter: sp, memory_bank: { rememberPlace: (...a) => events.push('remember ' + a[0]) },
    actions: { currentActionLabel: '', runAction: async (label, fn) => { events.push(label); await fn(); } },
    handleMessage: async (s, m) => events.push('msg ' + m) };
const fakeDreamer = { dream: async () => ({ summary: 'A lighthouse.', newLessons: ['Torches help.'] }) };
const sl = new Sleeper({ agent: sagent, cfg: { startAtTick: 12000 }, dreamer: fakeDreamer, botDir: dir3,
    skills: { goToPosition: async () => events.push('walk') }, world: {}, canMessageKai: () => true });
await new Promise(r => { import('node:fs').then(fs => { fs.mkdirSync(path.join(dir3, 'dreams'), { recursive: true }); r(); }); });
await sl.tick(); await wait(50);
assert(events.includes('sp pause') && events.includes('action:bedtime') && events.includes('sleep') && events.includes('remember bed'), events.join(','));
bot.time.timeOfDay = 23500; bot.isSleeping = false;
await wait(1100); await sl.tick(); await wait(50);
const morning = events.find(e => e.startsWith('msg Good morning'));
assert(morning && morning.includes('A lighthouse.') && morning.includes('!messageKai'), events.join(' | '));
assert(events.includes('sp start build lighthouse'));
// a busy-for-Kai night: no bedtime
events.length = 0; bot.time.timeOfDay = 13000; sagent.actions.currentActionLabel = 'action:followPlayer';
await sl.tick(); await wait(20); assert(!events.includes('action:bedtime'));
// nether: rest by light
events.length = 0; sagent.actions.currentActionLabel = ''; bot.game.dimension = 'the_nether';
bot.findBlocks = ({ matching }) => matching({ name: 'lantern' }) ? [Vec(2, 64, 2)] : [];
sl.night = null; sl.tick(); await wait(50);
assert(events.includes('walk') && !events.includes('sleep'), events.join(','));
bot.time.timeOfDay = 1000; await wait(1100); await sl.tick(); await wait(50);
sl.stop();
console.log('sleep ok');
console.log('ALL UNIT TESTS OK');
process.exit(0);
