// Fake discord.js: after login, Kai DMs the bot on a schedule from JUNIPER_FAKE_DMS.
import { EventEmitter } from 'node:events';
export const GatewayIntentBits = { Guilds: 1, GuildMessages: 2, DirectMessages: 4, MessageContent: 8 };
export const Partials = { Channel: 1 };
export const Options = { cacheWithLimits: o => o, DefaultMakeCacheSettings: {} };
const t0 = Date.now();
const dm = { sendTyping() {}, send: async t => process.stderr.write(`DISCORD-OUT@${Date.now() - t0}:${t}\n`) };
export class Client extends EventEmitter {
    user = { tag: 'Juniper#6696' };
    isReady() { return true; }
    async login() {
        setTimeout(() => this.emit('clientReady'), 10);
        for (const [ms, text] of JSON.parse(process.env.JUNIPER_FAKE_DMS || '[]'))
            setTimeout(() => this.emit('messageCreate', { author: { id: '123456789012345678', bot: false }, content: text, guildId: null, channel: dm }), ms);
    }
    users = { fetch: async () => ({ createDM: async () => dm }) };
}
