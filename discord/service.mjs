// juniper-discord: Juniper's Discord link, as its own small service.
//  - Kai's DMs (or messages in one chosen channel) wait in an inbox that
//    Juniper reads over localhost; his replies come back the same way.
//  - Kai-only slash commands: /status /where /diary /screenshot /spend /lessons /report /pause /resume /restart /update
//  - Keeps working while Juniper restarts or updates, and tells Kai when he is offline.
// Settings come from the data folder: keys.json (DISCORD_BOT_TOKEN) and
// config.json (discord.kaiUserId, discord.channelId).
import http from 'node:http';
import { readFileSync, writeFileSync, existsSync, renameSync } from 'node:fs';
import { execFile, spawn } from 'node:child_process';
import path from 'node:path';
import { splitForDiscord } from './discord_text.js';

const DATA = path.resolve(process.env.JUNIPER_DATA || '/srv/juniper/data');
const PORT = Number(process.env.JUNIPER_DISCORD_PORT) || 8092;
const LIB = process.env.JUNIPER_DISCORD_LIB || 'discord.js'; // tests swap in a fake
const JUNIPER_CLI = process.env.JUNIPER_CLI || '/usr/local/bin/juniper';
const BOT_NAME = 'Junie_Lantern';

const readJson = (f, fallback = {}) => { try { return JSON.parse(readFileSync(path.join(DATA, f), 'utf8')); } catch { return fallback; } };
const keys = readJson('keys.json');
const cfg = readJson('config.json').discord || {};
const token = keys.DISCORD_BOT_TOKEN || process.env.DISCORD_BOT_TOKEN;
const kaiUserId = String(cfg.kaiUserId || '');
const channelId = cfg.channelId ? String(cfg.channelId) : '';

if (!token || !/^\d{15,22}$/.test(kaiUserId)) {
    console.error('[discord] missing DISCORD_BOT_TOKEN in keys.json or discord.kaiUserId in config.json; Discord stays off.');
    // stay alive but idle so systemd does not restart-loop; /health says discord:false
}

// ---------------------------------------------------------------- inbox
const inbox = [];          // {id, text, at}
let waiters = [];          // pending long-polls
let nextId = 1;
const INBOX_MAX_AGE = 30 * 60_000;

function pushInbox(text) {
    inbox.push({ id: nextId++, text, at: Date.now() });
    while (inbox.length > 50) inbox.shift();
    const w = waiters; waiters = [];
    for (const fn of w) fn();
}

function takeInbox() {
    const now = Date.now();
    const out = inbox.filter(m => now - m.at < INBOX_MAX_AGE).map(({ id, text }) => ({ id, text }));
    inbox.length = 0;
    return out;
}

// ---------------------------------------------------------------- juniper state
function heartbeat() { return readJson('heartbeat.json', null); }
function juniperOnline() {
    const hb = heartbeat();
    return !!(hb && Date.now() - Date.parse(hb.time) < 90_000 && hb.connected);
}

function statusText() {
    const hb = heartbeat();
    if (!hb) return 'Juniper has not started yet.';
    const age = Math.round((Date.now() - Date.parse(hb.time)) / 1000);
    if (age > 90) return `Juniper's program is not running (last seen ${Math.round(age / 60)} min ago).`;
    if (!hb.connected) return 'Juniper is running but not in the world right now (reconnecting).';
    const p = hb.position ? `${hb.position.x}, ${hb.position.y}, ${hb.position.z}` : 'somewhere';
    const doing = hb.paused ? 'paused' : (hb.action ? hb.action.replace(/^action:/, '') : 'thinking or idle');
    return [
        `Online at ${p} (${String(hb.dimension || 'overworld').replace('minecraft:', '')}).`,
        `Health ${Math.round(hb.health ?? 0)}/20, food ${hb.food ?? '?'}/20. Doing: ${doing}.`,
        hb.goal ? `Goal: ${String(hb.goal).slice(0, 200)}` : null,
        `Claude today: $${hb.spentTodayUsd?.toFixed(2)} of $${hb.dailyBudgetUsd}.`,
    ].filter(Boolean).join('\n');
}

function lastDiaryEntry() {
    const f = path.join(DATA, 'bots', BOT_NAME, 'dream_diary.md');
    if (!existsSync(f)) return 'No dreams in his diary yet.';
    const text = readFileSync(f, 'utf8').trim();
    const parts = text.split(/\n(?=#{1,3} )/);
    return parts[parts.length - 1].slice(0, 1800);
}

function spendText() {
    const s = readJson('spend.json', { days: {} });
    const days = Object.keys(s.days).sort().slice(-7);
    if (!days.length) return 'No Claude spending recorded yet.';
    const lines = days.map(d => `${d}: $${s.days[d].usd.toFixed(2)} (${s.days[d].calls} calls)`);
    const total = days.reduce((a, d) => a + s.days[d].usd, 0);
    return `${lines.join('\n')}\nLast ${days.length} days: $${total.toFixed(2)}`;
}

function setPaused(paused) {
    const f = path.join(DATA, 'control.json');
    const cur = readJson('control.json');
    writeFileSync(f + '.tmp', JSON.stringify({ ...cur, paused, changed_at: new Date().toISOString() }, null, 2));
    renameSync(f + '.tmp', f);
}

function run(cmd, args, timeoutMs) {
    return new Promise(resolve => {
        execFile(cmd, args, { timeout: timeoutMs, maxBuffer: 1 << 20 }, (err, stdout, stderr) => {
            const out = (String(stdout) + String(stderr)).trim();
            resolve({ ok: !err, out: out.slice(-1500) });
        });
    });
}

// ---------------------------------------------------------------- discord
let client = null;
const seenIds = new Set(); // Discord can deliver the same message twice after a reconnect
let ready = false;
let tag = '';

async function target() {
    if (channelId) return await client.channels.fetch(channelId);
    const user = await client.users.fetch(kaiUserId);
    return await user.createDM();
}

async function sendImageToKai(caption, buf) {
    if (!ready) throw new Error('not connected to Discord');
    stopTyping();
    const ch = await target();
    await ch.send({ content: String(caption || '').slice(0, 1900), files: [{ attachment: buf, name: 'juniper.jpg' }] });
}

async function sendToKai(text) {
    if (!ready) throw new Error('not connected to Discord');
    stopTyping();
    const ch = await target();
    for (const part of splitForDiscord(text)) await ch.send(part);
}

// While Juniper is working out his answer, keep Discord's own "Juniper is
// typing..." dots showing, like a person would. No extra message is posted.
const TYPING_EVERY_MS = Number(process.env.JUNIPER_TYPING_MS) || 8000; // Discord shows it ~10 s
const TYPING_MAX_MS = 90_000;
let typingTimer = null;
function startTyping(channel) {
    stopTyping();
    const until = Date.now() + TYPING_MAX_MS;
    const tick = () => { try { channel?.sendTyping?.()?.catch?.(() => { }); } catch { } };
    tick();
    typingTimer = setInterval(() => { if (Date.now() > until) stopTyping(); else tick(); }, TYPING_EVERY_MS);
}
function stopTyping() { if (typingTimer) { clearInterval(typingTimer); typingTimer = null; } }

const COMMANDS = [
    ['status', 'How Juniper is doing right now'],
    ['where', 'Where Juniper is in the world'],
    ['diary', "Juniper's latest dream diary entry"],
    ['screenshot', 'Ask Juniper for a picture of what he sees'],
    ['spend', 'What Claude cost over the last week'],
    ['lessons', 'Rules you taught Juniper (add remove: a number to take one away)',
        [{ type: 4, name: 'remove', description: 'Number of the rule to take away', required: false, min_value: 1 }]],
    ['report', 'Get a file of his last few hours (decisions, failures, chat), keys taken out',
        [{ type: 4, name: 'hours', description: 'How many hours back (1 to 48, default 6)', required: false, min_value: 1, max_value: 48 }]],
    ['pause', 'Pause Juniper (he stops his own plans but still talks)'],
    ['resume', 'Let Juniper carry on with his life'],
    ['restart', "Restart Juniper's program"],
    ['update', 'Install the newest Juniper version from GitHub'],
];

// Rules Kai taught him (the same file Juniper reads: bots/<name>/kai_rules.json).
function lessonsText(remove = null) {
    const f = path.join(DATA, 'bots', BOT_NAME, 'kai_rules.json');
    let list = [];
    try { list = JSON.parse(readFileSync(f, 'utf8')); } catch { }
    if (!Array.isArray(list)) list = [];
    let note = '';
    if (remove != null) {
        if (remove < 1 || remove > list.length) return list.length ? `There is no rule ${remove}. He knows ${list.length}.` : "He doesn't have any rules from you yet.";
        const [gone] = list.splice(remove - 1, 1);
        writeFileSync(f + '.tmp', JSON.stringify(list, null, 1));
        renameSync(f + '.tmp', f);
        note = `Took away: "${gone.rule}".\n`;
    }
    if (!list.length) return note + "He doesn't have any rules from you yet. Tell him something in game or here, like \"when you pillar up, break the blocks after\", and he'll keep it.";
    return note + 'Rules you taught him:\n' + list.map((r, n) => `${n + 1}. ${r.rule}`).join('\n') + '\nUse /lessons remove: <number> to take one away.';
}

async function onCommand(i) {
    if (i.user.id !== kaiUserId) return i.reply({ content: 'Only Kai can use this.', flags: djs.MessageFlags.Ephemeral });
    switch (i.commandName) {
        case 'status': return i.reply(statusText());
        case 'where': {
            const hb = heartbeat();
            return i.reply(hb?.position ? `He's at ${hb.position.x}, ${hb.position.y}, ${hb.position.z}.` : "I can't tell right now.");
        }
        case 'diary': return i.reply(lastDiaryEntry());
        case 'screenshot': {
            if (!juniperOnline()) return i.reply("Juniper isn't in the world right now, so he can't take a picture.");
            pushInbox('(Kai used /screenshot on Discord) Can you send me a picture of what you see right now?');
            return i.reply("Asked him. He'll send it here in a moment.");
        }
        case 'spend': return i.reply(spendText());
        case 'lessons': return i.reply(lessonsText(i.options?.getInteger?.('remove') ?? null));
        case 'report': {
            await i.deferReply();
            const hours = i.options?.getInteger?.('hours') ?? 6;
            const r = await run(JUNIPER_CLI, ['report', String(hours), '--quiet'], 120_000);
            const file = r.out.split('\n').map(l => l.trim()).filter(l => l.endsWith('.txt')).pop();
            if (!r.ok || !file) return i.editReply(`Could not make the report:\n${r.out}`);
            try {
                const buf = readFileSync(file);
                return i.editReply({ content: `His last ${hours} hour(s). Keys, tokens, passwords, emails and IP addresses are taken out.`,
                    files: [{ attachment: buf, name: path.basename(file) }] });
            } catch (e) { return i.editReply(`The report was made but I couldn't attach it: ${e.message}`); }
        }
        case 'pause': setPaused(true); return i.reply('Paused. He will stop what he is doing and relax until you /resume.');
        case 'resume': setPaused(false); return i.reply('Resumed. He is back to his own plans.');
        case 'restart': {
            await i.reply('Restarting Juniper...');
            const r = await run('systemctl', ['restart', 'juniper'], 60_000);
            return i.followUp(r.ok ? 'Restarted. He will be back in the world in about a minute.' : `Restart failed:\n${r.out}`);
        }
        case 'update': {
            // The update restarts this service too, so it runs as its own systemd job
            // and writes last-update.json; watchUpdates() tells Kai how it went.
            const r = await run('systemd-run', ['--quiet', '--collect', `--unit=juniper-update-${Date.now()}`,
                JUNIPER_CLI, 'update', '--quiet', '--notify'], 30_000);
            return i.reply(r.ok ? "Checking GitHub for a new version. I'll message you here when it's done (a few minutes)."
                : `Could not start the update:\n${r.out}`);
        }
    }
}

let djs = null;

// Tells Kai how an update he started with /update went.
let updateTimer = null;
function checkUpdateResult() {
    const f = path.join(DATA, 'last-update.json');
    const r = readJson('last-update.json', null);
    if (!r || !r.notify || r.notified || !ready) return;
    writeFileSync(f + '.tmp', JSON.stringify({ ...r, notified: true }, null, 2));
    renameSync(f + '.tmp', f);
    const text = r.ok ? `Update done. ${r.summary || ''}`.trim() : `Update failed, Juniper is still on the version he had:\n${r.summary || 'see: juniper logs'}`;
    sendToKai(text).catch(err => console.warn('[discord] could not send the update result:', err.message));
}
function watchUpdates() {
    if (updateTimer) return;
    checkUpdateResult();
    updateTimer = setInterval(checkUpdateResult, 10_000);
    updateTimer.unref?.();
}

async function startDiscord() {
    if (!token || !/^\d{15,22}$/.test(kaiUserId)) return;
    djs = await import(LIB);
    const { Client, GatewayIntentBits, Partials, Options, Events } = djs;
    client = new Client({
        intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.DirectMessages, GatewayIntentBits.MessageContent],
        partials: [Partials.Channel],
        makeCache: Options.cacheWithLimits({
            ...Options.DefaultMakeCacheSettings,
            MessageManager: 10, PresenceManager: 0, ReactionManager: 0, GuildMemberManager: 20, ThreadManager: 0, VoiceStateManager: 0,
        }),
    });
    client.once(Events?.ClientReady || 'clientReady', async () => {
        ready = true;
        tag = client.user?.tag || 'bot';
        console.log(`[discord] connected as ${tag}`);
        try {
            const ctx = djs.InteractionContextType;
            await client.application.commands.set(COMMANDS.map(([name, description, options]) => ({
                name, description, ...(options ? { options } : {}), ...(ctx ? { contexts: [ctx.Guild, ctx.BotDM] } : {}),
            })));
        } catch (err) { console.warn('[discord] could not register slash commands:', err.message); }
        watchUpdates();
    });
    client.on('error', err => console.warn('[discord] error:', err.message));
    client.on(Events?.InteractionCreate || 'interactionCreate', i => {
        if (!i.isChatInputCommand?.()) return;
        onCommand(i).catch(err => console.warn('[discord] command failed:', err.message));
    });
    client.on(Events?.MessageCreate || 'messageCreate', m => {
        if (m.author?.bot || m.author?.id !== kaiUserId) return;
        if (m.id) { if (seenIds.has(m.id)) return; seenIds.add(m.id); if (seenIds.size > 200) seenIds.delete(seenIds.values().next().value); }
        if (channelId ? !(m.channelId === channelId || !m.guildId) : !!m.guildId) return;
        const text = String(m.content || '').trim();
        if (!text) return;
        pushInbox(text);
        if (juniperOnline()) startTyping(m.channel);
        else m.reply("Juniper isn't in the world right now (restarting, updating or the server is down). He'll read this when he's back.").catch(() => { });
    });
    await client.login(token);
}

// ---------------------------------------------------------------- local HTTP for Juniper
const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const json = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
    if (req.method === 'GET' && url.pathname === '/health') return json(200, { discord: ready, tag });
    if (req.method === 'GET' && url.pathname === '/inbox') {
        if (inbox.length) return json(200, { messages: takeInbox() });
        const wait = Math.min(Number(url.searchParams.get('wait')) || 0, 30_000);
        const timer = setTimeout(() => { waiters = waiters.filter(w => w !== done); json(200, { messages: takeInbox() }); }, wait);
        const done = () => { clearTimeout(timer); json(200, { messages: takeInbox() }); };
        waiters.push(done);
        req.on('close', () => { clearTimeout(timer); waiters = waiters.filter(w => w !== done); });
        return;
    }
    if (req.method === 'POST' && url.pathname === '/send') {
        let body = '';
        req.on('data', c => { body += c; if (body.length > 20_000) req.destroy(); });
        req.on('end', async () => {
            try {
                const { text } = JSON.parse(body || '{}');
                if (!text || typeof text !== 'string') return json(400, { ok: false, error: 'no text' });
                await sendToKai(text);
                json(200, { ok: true });
            } catch (err) { json(200, { ok: false, error: err.message }); }
        });
        return;
    }
    if (req.method === 'POST' && url.pathname === '/send-image') {
        const chunks = []; let size = 0;
        req.on('data', c => { size += c.length; if (size > 12_000_000) req.destroy(); else chunks.push(c); });
        req.on('end', async () => {
            try {
                const { caption = '', image } = JSON.parse(Buffer.concat(chunks).toString() || '{}');
                const buf = Buffer.from(String(image || ''), 'base64');
                // a JPEG or PNG, nothing else
                const jpeg = buf[0] === 0xff && buf[1] === 0xd8, png = buf[0] === 0x89 && buf[1] === 0x50;
                if (!buf.length || !(jpeg || png)) return json(400, { ok: false, error: 'not a picture' });
                await sendImageToKai(caption, buf);
                json(200, { ok: true });
            } catch (err) { json(200, { ok: false, error: err.message }); }
        });
        return;
    }
    json(404, { error: 'not found' });
});

server.listen(PORT, '127.0.0.1', () => console.log(`[discord] local link on 127.0.0.1:${PORT}`));
startDiscord().catch(err => {
    console.error('[discord] login failed:', err.message);
    // a bad token will not fix itself: stay up (so Juniper sees discord:false) and retry hourly
    setTimeout(() => process.exit(1), 60 * 60_000);
});
process.on('SIGTERM', () => { try { client?.destroy(); } catch { } process.exit(0); });

export { stopTyping, statusText, spendText, lastDiaryEntry, setPaused, takeInbox, pushInbox, checkUpdateResult };
