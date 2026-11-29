// Juniper's only model provider: Claude, through @anthropic-ai/sdk.
// - caches the long system prompt (most turns re-read it at 0.1x price)
// - low effort by default for fast, cheap chat on Haiku
// - every call goes through the spend meter, with a daily budget
import Anthropic from '@anthropic-ai/sdk';
import { strictFormat } from '../utils/text.js';
import { getKey } from '../utils/keys.js';
import * as spend from '../juniper/spend.js';

const DEFAULT_MODEL = 'claude-haiku-5-5';
// The chat prompt has an unchanging part (who he is, the command list) and a
// part that changes every turn (stats, inventory, memory). [[NOW]] splits them,
// so the unchanging part is cached and read back fast and cheap each turn.
export const NOW_MARKER = '[[NOW]]';

// What he sees around him sits between [[NOW]] and [[LIVE]]. It only changes
// when he has walked a few blocks or every 20 seconds, so it is cached as well.
export const LIVE_MARKER = '[[LIVE]]';

export function splitSystem(text, { aroundLines = 0 } = {}) {
    if (typeof text !== 'string') return text;
    const i = text.indexOf(NOW_MARKER);
    if (i < 0) return text;
    const fixed = text.slice(0, i).trimEnd();
    let now = text.slice(i + NOW_MARKER.length).trim();
    const blocks = [{ type: 'text', text: fixed, cache_control: { type: 'ephemeral' } }];
    const j = now.indexOf(LIVE_MARKER);
    if (j >= 0) {
        let around = now.slice(0, j).trim();
        now = now.slice(j + LIVE_MARKER.length).trim();
        if (aroundLines > 0) around = around.split('\n').slice(0, aroundLines + 1).join('\n');
        if (around) blocks.push({ type: 'text', text: around, cache_control: { type: 'ephemeral' } });
    }
    if (now) blocks.push({ type: 'text', text: now });
    return blocks;
}
// Haiku answers faster with thinking off; kept off for plain chat only.
let thinkingOffWorks = true;
// Parameters the 5.5 models reject or that old Mindcraft profiles used to set.
const DROP = new Set(['temperature', 'top_p', 'top_k', 'thinking', 'purpose']);

export class Claude {
    static prefix = 'anthropic';

    constructor(model_name, url, params) {
        this.model_name = model_name || DEFAULT_MODEL;
        const given = params || {};
        this.purpose = given.purpose || 'chat';
        this.params = Object.fromEntries(Object.entries(given).filter(([k]) => !DROP.has(k)));
        const config = { apiKey: getKey('ANTHROPIC_API_KEY'), maxRetries: 3, timeout: 120_000 };
        if (url) config.baseURL = url;
        this.anthropic = new Anthropic(config);
    }

    // Spending rules:
    //   under the daily budget          -> everything runs
    //   over budget, under budget + $0.50 -> only answers to a player who just spoke
    //   over 1.5x budget                -> nothing until tomorrow (Tokyo time)
    allowed(messages) {
        const spent = spend.spentToday();
        const budget = spend.dailyBudget();
        if (spent < budget) return true;
        if (spent >= budget + 0.5) return false; // past the cap, only answers to a person, and only a little more
        const last = messages[messages.length - 1];
        return last?.role === 'user' && typeof last.content === 'string' && !last.content.startsWith('SYSTEM');
    }

    async sendRequest(turns, systemMessage, { purpose } = {}) {
        const messages = strictFormat(turns);
        if (!this.allowed(messages)) {
            console.log(`[spend] daily budget used up ($${spend.spentToday().toFixed(2)}), skipping ${purpose || this.purpose} call`);
            return '';
        }
        const body = {
            model: this.model_name,
            max_tokens: 4096,
            system: splitSystem(systemMessage, { aroundLines: String(purpose || this.purpose).startsWith('planning') ? 18 : 0 }),
            messages,
            cache_control: { type: 'ephemeral' },
            output_config: { effort: 'low' },
            ...this.params,
        };
        const kind = purpose || this.purpose;
        if (kind === 'chat' && thinkingOffWorks && /haiku/.test(this.model_name)) body.thinking = { type: 'disabled' };
        const started = Date.now();
        try {
            let resp;
            try { resp = await this.anthropic.messages.create(body); }
            catch (err) {
                if (err?.status === 400 && body.thinking && /thinking/i.test(String(err.message))) {
                    thinkingOffWorks = false;
                    delete body.thinking;
                    resp = await this.anthropic.messages.create(body);
                } else throw err;
            }
            if (kind === 'chat') {
                const u = resp.usage || {};
                console.log(`[claude] chat answer in ${Date.now() - started} ms (cached ${u.cache_read_input_tokens || 0} of ${(u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0)} prompt tokens)`);
            }
            spend.record(this.model_name, resp.usage, purpose || this.purpose);
            if (resp.stop_reason === 'refusal') {
                console.warn('[claude] request declined:', resp.stop_details?.category);
                return '';
            }
            const text = resp.content.filter(b => b.type === 'text').map(b => b.text).join('').trim();
            if (!text) console.warn('[claude] no text in response, stop_reason =', resp.stop_reason);
            return text;
        } catch (err) {
            console.error('[claude] request failed:', err?.status || '', err?.message || err);
            return '';
        }
    }

    async sendVisionRequest(turns, systemMessage, imageBuffer) {
        const imageMessages = [...turns, {
            role: 'user',
            content: [
                { type: 'text', text: String(systemMessage).replace(NOW_MARKER, '') },
                { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: imageBuffer.toString('base64') } },
            ],
        }];
        return this.sendRequest(imageMessages, systemMessage, { purpose: 'vision' });
    }

    async embed() {
        throw new Error('Embeddings are not supported by Claude.');
    }
}
