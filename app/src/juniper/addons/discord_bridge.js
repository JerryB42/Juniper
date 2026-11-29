// Juniper's Discord link, on his side. The Discord connection itself runs in a
// separate small process (discord_worker.js), so it can never disturb his
// Minecraft connection; this file talks to it over IPC.
//  - Kai's DMs to the bot (or messages in one chosen channel) reach Juniper like
//    a whisper from "Kai (Discord)"; his replies go back to Discord.
//  - Juniper can message Kai whenever he wants with !messageKai("...").
//  - No cap on how much he writes. The only guards stop a bug from sending the
//    same message over and over.
import path from 'node:path';
import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DISCORD_SOURCE, cleanForDiscord } from './discord_text.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const BURST_LIMIT = 20;            // messages per minute that can only mean a loop
const BURST_PAUSE_MS = 5 * 60_000;
const SEND_TIMEOUT_MS = 30_000;

export class DiscordBridge {
    constructor({ agent, cfg, token, workerFactory = null, onKaiMessage = null }) {
        this.agent = agent;
        // (text, release) => Promise. release() lets the next message in early,
        // once Juniper has answered, even if he is still busy with an action.
        this.onKaiMessage = onKaiMessage || (async text => { await agent.handleMessage(DISCORD_SOURCE, text, 1); });
        this.cfg = cfg;
        this.token = token;
        this.workerFactory = workerFactory;
        this.worker = null;
        this.ready = false;
        this.stopped = false;
        this.restartDelay = 30_000;
        this.recent = new Map();    // normalized text -> last sent time
        this.sentTimes = [];
        this.pausedUntil = 0;
        this.queue = Promise.resolve();
        this.pending = new Map();
        this.nextId = 1;
    }

    spawnWorker() {
        if (this.workerFactory) return this.workerFactory();
        const env = { ...process.env };
        delete env.NODE_OPTIONS; // the worker must not load Juniper's add-ons
        return fork(path.join(here, 'discord_worker.js'), [], {
            env, execArgv: ['--max-old-space-size=128'], stdio: ['ignore', 'inherit', 'inherit', 'ipc']
        });
    }

    start() {
        if (this.stopped) return;
        const w = this.worker = this.spawnWorker();
        w.on('message', msg => this.onWorkerMessage(msg));
        w.on('error', err => console.warn('[juniper] Discord process error:', err.message));
        w.on('exit', code => this.onWorkerExit(w, code));
        w.send({ type: 'start', token: this.token, kaiUserId: this.cfg.kaiUserId, channelId: this.cfg.channelId || '' });
    }

    stop() {
        this.stopped = true;
        try { this.worker?.kill(); } catch { }
    }

    onWorkerExit(w, code) {
        if (w !== this.worker) return;
        this.ready = false;
        this.worker = null;
        for (const [, p] of this.pending) p('Discord would not send that message right now.');
        this.pending.clear();
        if (this.stopped) return;
        console.warn(`[juniper] Discord process stopped (code ${code}), trying again in ${Math.round(this.restartDelay / 1000)} s.`);
        setTimeout(() => this.start(), this.restartDelay).unref?.();
        this.restartDelay = Math.min(this.restartDelay * 2, 10 * 60_000);
    }

    onWorkerMessage(msg) {
        if (!msg || typeof msg !== 'object') return;
        if (msg.type === 'ready') {
            this.ready = true;
            this.restartDelay = 30_000;
            console.log(`[juniper] Discord connected as ${msg.tag}`);
        } else if (msg.type === 'fatal') {
            console.error('[juniper] Discord is off:', msg.error,
                '(check DISCORD_BOT_TOKEN in keys.json and the Message Content intent in the developer portal)');
            this.stop();
        } else if (msg.type === 'sent') {
            const done = this.pending.get(msg.id);
            if (done) { this.pending.delete(msg.id); done(msg.ok ? true : 'Discord would not send that message right now.'); }
            if (!msg.ok) console.warn('[juniper] Discord send failed:', msg.error);
        } else if (msg.type === 'kai') {
            this.onKai(String(msg.text || '').trim(), msg.file || null);
        }
    }

    onKai(text, file = null) {
        if (!text && !file) return;
        // One Discord message at a time, in order. The next one starts as soon as
        // Juniper has answered this one, so a long action never blocks Kai.
        this.queue = this.queue.then(() => new Promise(resolve => {
            let released = false;
            const release = () => { if (!released) { released = true; resolve(); } };
            console.log('[juniper] Discord from Kai:', text);
            Promise.resolve()
                .then(() => this.onKaiMessage(text, release, file))
                .catch(err => console.error('[juniper] could not handle Discord message:', err))
                .finally(release);
        }));
    }

    // Juniper's own messages (!messageKai). Returns a line for his history.
    async sendFromJuniper(message) {
        const text = cleanForDiscord(message);
        if (!text) return 'That message was empty, so nothing was sent.';
        const key = text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
        const windowMs = (Number(this.cfg.repeatWindowMinutes) || 30) * 60_000;
        const last = this.recent.get(key);
        if (last && Date.now() - last < windowMs) return 'You already sent Kai that exact message a moment ago, so it was not sent again.';
        const sent = await this.send(text);
        if (sent !== true) return sent;
        this.recent.set(key, Date.now());
        for (const [k, t] of this.recent) if (Date.now() - t > windowMs) this.recent.delete(k);
        return 'Sent to Kai on Discord.';
    }

    // Replies to Kai's Discord messages.
    async reply(text) {
        const sent = await this.send(text);
        if (sent !== true) console.warn('[juniper]', sent);
    }

    // A picture for Kai. Returns true or a line for his history.
    async sendImage(caption, buf) {
        if (!this.ready || !this.worker) return 'Discord is not connected right now, so Kai did not get the picture.';
        if (typeof this.worker.sendImage !== 'function') return 'Pictures cannot be sent on this Discord link.';
        const r = await this.worker.sendImage(cleanForDiscord(caption || ''), buf);
        return r.ok ? true : `The picture did not reach Kai${r.error ? ` (${r.error})` : ''}.`;
    }

    send(text) {
        if (!this.ready || !this.worker) return Promise.resolve('Discord is not connected right now, so Kai did not get that.');
        const now = Date.now();
        if (now < this.pausedUntil) return Promise.resolve('Discord messages are paused for a few minutes because too many went out at once.');
        this.sentTimes = this.sentTimes.filter(t => now - t < 60_000);
        if (this.sentTimes.length >= BURST_LIMIT) {
            this.pausedUntil = now + BURST_PAUSE_MS;
            console.warn('[juniper] Discord burst guard tripped, pausing sends for 5 minutes.');
            return Promise.resolve('Discord messages are paused for a few minutes because too many went out at once.');
        }
        this.sentTimes.push(now);
        const id = this.nextId++;
        return new Promise(resolve => {
            const timer = setTimeout(() => {
                if (this.pending.delete(id)) resolve('Discord did not answer in time, so Kai may not have got that.');
            }, SEND_TIMEOUT_MS);
            this.pending.set(id, r => { clearTimeout(timer); resolve(r); });
            try { this.worker.send({ type: 'send', id, text }); }
            catch { this.pending.delete(id); clearTimeout(timer); resolve('Discord would not send that message right now.'); }
        });
    }
}
