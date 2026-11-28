// Real mineflayer 4.33.0 bot vs a local minecraft-protocol server. The server
// hits the bot with a knockback (entity_velocity) and checks every movement
// packet the bot sends for NaN/Infinity, like Paper does.
import mc from 'minecraft-protocol';
import mineflayer from 'mineflayer';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const VERSION = process.env.MCV || '1.21.4';
const mcData = require('minecraft-data')(VERSION);
const Chunk = require('prismarine-chunk')(VERSION);
const { Vec3 } = require('vec3');
const guardPath = process.argv[2];
const port = 25000 + Math.floor(Math.random() * 1000);

const server = mc.createServer({ 'online-mode': false, version: VERSION, port, host: '127.0.0.1' });
let bad = 0, moves = 0, gotHit = false;
server.on('playerJoin', async client => {
    client.on('packet', (data, meta) => {
        if (['position', 'position_look', 'look'].includes(meta.name)) {
            moves++;
            for (const k of ['x', 'y', 'z', 'yaw', 'pitch'])
                if (k in data && !Number.isFinite(data[k])) { bad++; if (bad === 1) console.log('SERVER: invalid move packet', meta.name, JSON.stringify(data, (kk, v) => typeof v === 'number' && !Number.isFinite(v) ? String(v) : v)); }
        }
    });
    const login = { ...mcData.loginPacket, entityId: 1 };
    client.write('login', login);
    const chunk = new Chunk({ minY: -64, worldHeight: 384 });
    for (let x = 0; x < 16; x++) for (let z = 0; z < 16; z++) chunk.setBlockType(new Vec3(x, 63, z), mcData.blocksByName.stone.id);
    for (const [cx, cz] of [[0, 0], [-1, 0], [0, -1], [-1, -1]]) {
        client.write('map_chunk', {
            x: cx, z: cz, heightmaps: chunk.dumpHeightmap ? chunk.dumpHeightmap() : { type: 'compound', name: '', value: {} },
            chunkData: chunk.dump(), blockEntities: [], skyLightMask: [], blockLightMask: [], emptySkyLightMask: [], emptyBlockLightMask: [], skyLight: [], blockLight: []
        });
    }
    client.write('position', { teleportId: 1, x: 8.5, y: 64, z: 8.5, dx: 0, dy: 0, dz: 0, yaw: 0, pitch: 0, flags: {} });
    await new Promise(r => setTimeout(r, 1500));
    console.log('SERVER: knockback');
    gotHit = true;
    client.write('entity_velocity', { entityId: 1, velocity: { x: 3000, y: 3200, z: 0 } });
    await new Promise(r => setTimeout(r, 1500));
    console.log(`RESULT moves=${moves} bad=${bad}`);
    process.exit(bad ? 2 : 0);
});
server.on('listening', async () => {
    if (guardPath) {
        const g = await import(guardPath);
        const mf = require('mineflayer');
        const orig = mf.createBot;
        mf.createBot = opts => { const b = orig(opts); g.installMovementGuard(b); g.installVelocityFix?.(b); return b; };
    }
    const bot = require('mineflayer').createBot({ host: '127.0.0.1', port, username: 'Junie_Lantern', version: VERSION, auth: 'offline' });
    bot.on('error', e => console.log('BOT error', e.message));
    bot.on('kicked', r => console.log('BOT kicked', r));
    bot.once('spawn', () => console.log('BOT spawned at', bot.entity.position.toString()));
});
setTimeout(() => { console.log('TIMEOUT moves=' + moves); process.exit(3); }, 15000);
