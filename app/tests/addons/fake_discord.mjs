// Stand-in for discord.js inside the forked worker.
import { EventEmitter } from 'node:events';
export const GatewayIntentBits = { Guilds: 1, GuildMessages: 2, DirectMessages: 4, MessageContent: 8 };
export const Partials = { Channel: 1 };
export const Options = { cacheWithLimits: o => o, DefaultMakeCacheSettings: {} };
export class Client extends EventEmitter {
    constructor(opts) { super(); this.opts = opts; this.user = { tag: 'Juniper#6696' }; this._ready = false; }
    isReady() { return this._ready; }
    async login(token) {
        if (token === 'bad') { const e = new Error('An invalid token was provided.'); e.code = 'TokenInvalid'; throw e; }
        this._ready = true;
        setTimeout(() => {
            this.emit('clientReady');
            const dm = { sendTyping() {}, send: async t => process.stderr.write(`FAKE-DISCORD-SENT:${t}\n`) };
            this.emit('messageCreate', { author: { id: '999', bot: false }, content: 'stranger', guildId: null, channel: dm });
            this.emit('messageCreate', { author: { id: '123456789012345678', bot: false }, content: 'hello from Kai', guildId: null, channel: dm });
        }, 20);
    }
    users = { fetch: async () => ({ createDM: async () => ({ send: async t => process.stderr.write(`FAKE-DISCORD-SENT:${t}\n`) }) }) };
}
