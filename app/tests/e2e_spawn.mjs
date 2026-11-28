// End-to-end check of the whole program, with no real Minecraft or Claude:
//  - a tiny 1.21.6 test server (minecraft-protocol, offline mode)
//  - a fake Claude API that always answers "Good morning! I'm awake."
//  - Juniper (main.js) with a temporary data folder
// Passes when Juniper joins, says his line in chat, the spend meter counted
// the call and the heartbeat file says he is connected.
import mc from 'minecraft-protocol';
import nbtMod from 'prismarine-nbt';
const nbt = nbtMod;
import http from 'node:http';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const APP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VERSION = '1.21.6';
const mcData = require('minecraft-data')(VERSION);
const Chunk = require('prismarine-chunk')(VERSION);
const rnd = (base) => base + Math.floor(Math.random() * 1000);
const mcPort = rnd(27000), apiPort = rnd(28000), mindPort = rnd(29000);
const data = mkdtempSync(path.join(os.tmpdir(), 'juniper-e2e-'));
const LINE = "Good morning! I'm awake.";
// After Kai says hi, answer the way Haiku did on the real server: a reasoning
// line first, then the real reply through !chat. Only the reply may reach chat.
const LEAKY = `Kai said hi, so I'll say hello back. !chat("${LINE}")`;
let kaiSpoke = false;
// After Kai speaks: first answer with only an action (he went silent like this on
// the real server), then, once asked for words, with the leaky reasoning + !chat.
const reply = (body) => {
    if (!kaiSpoke || String(body.system || '').includes('summar')) return LINE;
    const all = JSON.stringify(body.messages || []);
    return all.includes('waiting for your answer') ? LEAKY : '!savedPlaces';
};

let apiCalls = 0;
const api = http.createServer((req, res) => {
    let body = '';
    req.on('data', c => body += c);
    req.on('end', () => {
        apiCalls++;
        const parsed = JSON.parse(body || '{}');
        const ok = parsed.cache_control?.type === 'ephemeral' && parsed.output_config?.effort;
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({
            id: 'msg_test', type: 'message', role: 'assistant', model: parsed.model,
            content: [{ type: 'text', text: ok ? reply(parsed) : 'MISSING CACHE OR EFFORT' }],
            stop_reason: 'end_turn', stop_sequence: null,
            usage: { input_tokens: 1000, output_tokens: 20, cache_read_input_tokens: 4000, cache_creation_input_tokens: 0 },
        }));
    });
}).listen(apiPort, '127.0.0.1');

writeFileSync(path.join(data, 'keys.json'), JSON.stringify({ ANTHROPIC_API_KEY: 'test-key' }));
const local = (m) => ({ ...m, url: `http://127.0.0.1:${apiPort}` });
const profile = JSON.parse(readFileSync(path.join(APP, 'profiles', 'juniper.json'), 'utf8'));
writeFileSync(path.join(data, 'profile.local.json'), JSON.stringify({
    model: local(profile.model), code_model: local(profile.code_model), vision_model: local(profile.vision_model),
}));
writeFileSync(path.join(data, 'config.json'), JSON.stringify({ discord: { enabled: false }, bedtime: { enabled: false }, dreams: { enabled: false } }));
writeFileSync(path.join(data, 'settings.json'), JSON.stringify({
    host: '127.0.0.1', port: mcPort, auth: 'offline', minecraft_version: VERSION, mindserver_port: mindPort,
    allow_vision: false, init_message: 'You just woke up. Think about your day.',
}));

let juniper;
const finish = (code, msg) => {
    console.log(msg);
    try { juniper?.kill('SIGKILL'); } catch { }
    process.exit(code);
};

const server = mc.createServer({ 'online-mode': false, version: VERSION, port: mcPort, host: '127.0.0.1' });
server.on('playerJoin', client => {
    console.log(`server: ${client.username} joined`);
    let saidHiAt = 0;
    client.on('chat_message', p => {
        console.log(`server: chat "${p.message}" (${saidHiAt ? Date.now() - saidHiAt : '-'} ms after Kai said hi)`);
        if (!saidHiAt) finish(2, 'FAIL: he spoke in chat on his own (thoughts must stay private)');
        if (Date.now() - saidHiAt < 1200) finish(2, 'FAIL: no typing delay');
        if (p.message.includes('MISSING')) finish(2, 'FAIL: request had no prompt caching or effort');
        if (/so I'll|!chat/.test(p.message)) finish(2, `FAIL: his reasoning leaked into chat: "${p.message}"`);
        if (!p.message.includes("I'm awake")) return;
        setTimeout(() => {
            const spend = JSON.parse(readFileSync(path.join(data, 'spend.json'), 'utf8'));
            const day = Object.values(spend.days)[0];
            const hb = existsSync(path.join(data, 'heartbeat.json')) ? JSON.parse(readFileSync(path.join(data, 'heartbeat.json'), 'utf8')) : {};
            if (!(day?.usd > 0)) finish(2, 'FAIL: spend meter recorded nothing');
            if (!hb.connected) finish(2, 'FAIL: heartbeat does not say connected');
            if (!existsSync(path.join(data, 'bots', 'Junie_Lantern'))) finish(2, 'FAIL: bot folder not in the data folder');
            finish(0, `PASS: joined, spoke, spend $${day.usd.toFixed(5)} over ${day.calls} call(s), heartbeat ok`);
        }, 25_000); // heartbeat runs every 20s
    });
    client.write('login', { ...mcData.loginPacket, entityId: 1 });
    const chunk = new Chunk({ minY: -64, worldHeight: 384 });
    for (let x = 0; x < 16; x++) for (let z = 0; z < 16; z++) chunk.setBlockStateId({ x, y: 63, z }, mcData.blocksByName.grass_block.defaultState);
    client.write('map_chunk', { x: 0, z: 0, heightmaps: { type: 'compound', name: '', value: {} }, chunkData: chunk.dump(), blockEntities: [], skyLightMask: [], blockLightMask: [], emptySkyLightMask: [], emptyBlockLightMask: [], skyLight: [], blockLight: [] });
    client.write('position', { teleportId: 1, x: 8.5, y: 64, z: 8.5, dx: 0, dy: 0, dz: 0, yaw: 0, pitch: 0, flags: {} });
    client.write('spawn_position', { location: { x: 8, y: 64, z: 8 }, angle: 0 });
    client.write('update_health', { health: 20, food: 20, foodSaturation: 5 });
    // Kai says hi 20 seconds in, as a plain chat line
    setTimeout(() => {
        saidHiAt = Date.now();
        kaiSpoke = true;
        client.write('system_chat', { content: nbt.comp({ text: nbt.string('<Kai> hi Juniper, how are you?') }), isActionBar: false });
    }, 20_000);
});
server.on('listening', () => {
    juniper = spawn(process.execPath, [path.join(APP, 'main.js')], {
        env: { ...process.env, JUNIPER_DATA: data }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    const log = (d) => process.stdout.write(String(d).split('\n').filter(l => l.trim()).map(l => '  juniper| ' + l).join('\n') + '\n');
    juniper.stdout.on('data', log);
    juniper.stderr.on('data', log);
});
setTimeout(() => finish(3, `FAIL: timed out (${apiCalls} API calls)`), 150_000);
