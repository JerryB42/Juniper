// Juniper's Discord connection, in a small process of its own.
// It only talks to Discord. Everything Juniper thinks and says happens in his
// main process, which sends and receives messages over IPC:
//   parent -> worker: {type:'start', token, kaiUserId, channelId} | {type:'send', id, text}
//   worker -> parent: {type:'ready', tag} | {type:'kai', text} | {type:'sent', id, ok, error}
//                     | {type:'fatal', error}
// Keeping discord.js out of the Minecraft process means nothing it does can
// touch the bot's connection.
import { splitForDiscord } from './discord_text.js';

const LIB = process.env.JUNIPER_DISCORD_LIB || 'discord.js'; // tests swap in a fake
let client = null;
let cfg = null;

const tell = msg => { try { if (process.connected) process.send(msg); } catch { } };

// Juniper's main process went away: nothing left to do.
process.on('disconnect', () => process.exit(0));
process.on('uncaughtException', err => { console.error('[juniper-discord]', err); process.exit(1); });
process.on('unhandledRejection', err => { console.error('[juniper-discord]', err); process.exit(1); });

function isFromKai(msg) {
    if (!msg || msg.author?.bot) return false;
    if (msg.author?.id !== cfg.kaiUserId) return false;
    if (cfg.channelId) return msg.channelId === cfg.channelId || !msg.guildId;
    return !msg.guildId; // DMs only
}

async function target() {
    if (cfg.channelId) return await client.channels.fetch(cfg.channelId);
    const user = await client.users.fetch(cfg.kaiUserId);
    return await user.createDM();
}

async function start(msg) {
    cfg = { kaiUserId: String(msg.kaiUserId), channelId: msg.channelId ? String(msg.channelId) : '' };
    let djs;
    try { djs = await import(LIB); }
    catch { tell({ type: 'fatal', error: 'discord.js is not installed, run addons/juniper/install.sh' }); return; }
    const { Client, GatewayIntentBits, Partials, Options } = djs;
    client = new Client({
        intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages,
            GatewayIntentBits.DirectMessages, GatewayIntentBits.MessageContent],
        partials: [Partials.Channel],
        makeCache: Options.cacheWithLimits({
            ...Options.DefaultMakeCacheSettings,
            MessageManager: 10, PresenceManager: 0, ReactionManager: 0,
            GuildMemberManager: 20, ThreadManager: 0, VoiceStateManager: 0
        })
    });
    client.once('clientReady', () => tell({ type: 'ready', tag: client.user?.tag || 'bot' }));
    client.on('error', err => console.warn('[juniper-discord] error:', err.message));
    client.on('messageCreate', m => {
        if (!isFromKai(m)) return;
        const text = String(m.content || '').trim();
        if (!text) return;
        try { m.channel?.sendTyping?.(); } catch { }
        tell({ type: 'kai', text });
    });
    try {
        await client.login(msg.token);
    } catch (err) {
        const text = String(err?.message || err);
        // A wrong token or a missing intent will not fix itself by retrying.
        if (err?.code === 'TokenInvalid' || /token|disallowed intents|4004|4014/i.test(text))
            tell({ type: 'fatal', error: text });
        else console.error('[juniper-discord] login failed:', text);
        process.exit(1);
    }
}

async function send({ id, text }) {
    try {
        if (!client?.isReady?.()) throw new Error('not connected');
        const channel = await target();
        for (const part of splitForDiscord(text)) await channel.send(part);
        tell({ type: 'sent', id, ok: true });
    } catch (err) {
        tell({ type: 'sent', id, ok: false, error: String(err?.message || err) });
    }
}

process.on('message', msg => {
    if (msg?.type === 'start' && !client) start(msg);
    else if (msg?.type === 'send') send(msg);
});
