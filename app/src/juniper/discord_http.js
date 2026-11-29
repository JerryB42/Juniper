// Juniper's side of the Discord link. Discord itself runs as its own service
// (juniper-discord, in the repo's discord/ folder), so a Discord problem can
// never touch his Minecraft connection, and Discord keeps working while he
// restarts. This object talks to that service over localhost HTTP and looks,
// to DiscordBridge, exactly like the old child process:
//   bridge -> here: send({type:'start'}) | send({type:'send', id, text})
//   here -> bridge: 'message' {type:'ready'|'kai'|'sent'|'fatal'} and 'exit'
import { EventEmitter } from 'node:events';

const sleep = ms => new Promise(r => setTimeout(r, ms));

export class DiscordHttpLink extends EventEmitter {
    constructor({ port = Number(process.env.JUNIPER_DISCORD_PORT) || 8092, fetchImpl = globalThis.fetch } = {}) {
        super();
        this.base = `http://127.0.0.1:${port}`;
        this.fetch = fetchImpl;
        this.running = false;
        this.ready = false;
    }

    send(msg) {
        if (msg?.type === 'start' && !this.running) { this.running = true; this.loop(); }
        else if (msg?.type === 'send') this.deliver(msg);
        return true;
    }

    kill() { this.running = false; }

    async loop() {
        let failures = 0;
        while (this.running) {
            try {
                if (!this.ready) {
                    const h = await (await this.fetch(`${this.base}/health`)).json();
                    if (!h.discord) throw new Error('Discord service is up but not connected to Discord yet');
                    this.ready = true;
                    this.emit('message', { type: 'ready', tag: h.tag || 'bot' });
                }
                const r = await this.fetch(`${this.base}/inbox?wait=25000`, { signal: AbortSignal.timeout(35_000) });
                const { messages = [] } = await r.json();
                for (const m of messages) this.emit('message', { type: 'kai', text: m.text, ...(m.file ? { file: m.file } : {}) });
                failures = 0;
            } catch (err) {
                failures++;
                if (this.ready && failures >= 3) {
                    this.ready = false;
                    console.warn('[juniper] lost the Discord service:', err.message);
                    this.running = false;
                    this.emit('exit', 1); // the bridge reconnects with backoff
                    return;
                }
                await sleep(Math.min(5000 * failures, 30_000));
            }
        }
    }

    // A picture for Kai (JPEG or PNG buffer). Resolves { ok, error }.
    async sendImage(caption, buf) {
        try {
            const r = await this.fetch(`${this.base}/send-image`, {
                method: 'POST', headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ caption, image: Buffer.from(buf).toString('base64') }), signal: AbortSignal.timeout(40_000),
            });
            const j = await r.json().catch(() => ({}));
            return { ok: !!j.ok, error: j.error };
        } catch (err) { return { ok: false, error: err.message }; }
    }

    async deliver({ id, text }) {
        try {
            const r = await this.fetch(`${this.base}/send`, {
                method: 'POST', headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ text }), signal: AbortSignal.timeout(25_000),
            });
            const j = await r.json().catch(() => ({}));
            this.emit('message', { type: 'sent', id, ok: !!j.ok, error: j.error });
        } catch (err) {
            this.emit('message', { type: 'sent', id, ok: false, error: err.message });
        }
    }
}
