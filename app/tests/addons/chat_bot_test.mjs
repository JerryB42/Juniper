// Real mineflayer bot on 1.21.6: after 25 signed messages, the checksum it sends must match the server's order.
import mc from 'minecraft-protocol';
import { createRequire } from 'node:module';
import crypto from 'node:crypto';
const require = createRequire(import.meta.url);
const VERSION = '1.21.6';
const mcData = require('minecraft-data')(VERSION);
const Chunk = require('prismarine-chunk')(VERSION);
const { Vec3 } = require('vec3');
const G = process.argv[2] ? await import(process.argv[2]) : null;
const port = 27000 + Math.floor(Math.random() * 1000);
const server = mc.createServer({ 'online-mode': false, version: VERSION, port, host: '127.0.0.1' });
let bot, expected;
server.on('playerJoin', async client => {
  client.on('chat_message', p => {
    console.log(`server got "${p.message}" checksum=${p.checksum} expected=${expected} -> ${p.checksum === expected ? 'OK' : 'MISMATCH (Paper would kick)'}`);
    process.exit(p.checksum === expected ? 0 : 2);
  });
  client.write('login', { ...mcData.loginPacket, entityId: 1 });
  const chunk = new Chunk({ minY: -64, worldHeight: 384 });
  client.write('map_chunk', { x: 0, z: 0, heightmaps: { type: 'compound', name: '', value: {} }, chunkData: chunk.dump(), blockEntities: [], skyLightMask: [], blockLightMask: [], emptySkyLightMask: [], emptyBlockLightMask: [], skyLight: [], blockLight: [] });
  client.write('position', { teleportId: 1, x: 8.5, y: 64, z: 8.5, dx: 0, dy: 0, dz: 0, yaw: 0, pitch: 0, flags: {} });
  await new Promise(r => setTimeout(r, 1000));
  const seen = bot._client._lastSeenMessages;
  for (let i = 0; i < 25; i++) seen.push(crypto.randomBytes(256));   // as if 25 signed chats arrived
  expected = (await import(new URL('../build/addons/juniper/chat_guard.js', import.meta.url))).correctChecksum(seen);
  bot.chat('Hi Hapry!');
});
server.on('listening', () => {
  const mf = require('mineflayer');
  bot = mf.createBot({ host: '127.0.0.1', port, username: 'Junie_Lantern', version: VERSION, auth: 'offline' });
  if (G) G.installChatChecksumFix(bot);
});
setTimeout(() => { console.log('TIMEOUT'); process.exit(3); }, 15000);
