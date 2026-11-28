// Juniper's only model provider: Claude, through @anthropic-ai/sdk.
// - caches the long system prompt (most turns re-read it at 0.1x price)
// - low effort by default for fast, cheap chat on Haiku
// - every call goes through the spend meter, with a daily budget
import Anthropic from '@anthropic-ai/sdk';
import { strictFormat } from '../utils/text.js';
import { getKey } from '../utils/keys.js';
import * as spend from '../juniper/spend.js';

const DEFAULT_MODEL = 'claude-haiku-5-5';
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
    //   over budget, under 1.5x budget  -> only answers to a player who just spoke
    //   over 1.5x budget                -> nothing until tomorrow (Tokyo time)
    allowed(messages) {
        const spent = spend.spentToday();
        const budget = spend.dailyBudget();
        if (spent < budget) return true;
        if (spent >= budget * 1.5) return false;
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
            system: systemMessage,
            messages,
            cache_control: { type: 'ephemeral' },
            output_config: { effort: 'low' },
            ...this.params,
        };
        try {
            const resp = await this.anthropic.messages.create(body);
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
                { type: 'text', text: systemMessage },
                { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: imageBuffer.toString('base64') } },
            ],
        }];
        return this.sendRequest(imageMessages, systemMessage, { purpose: 'vision' });
    }

    async embed() {
        throw new Error('Embeddings are not supported by Claude.');
    }
}
