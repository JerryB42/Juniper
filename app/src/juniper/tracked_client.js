// An Anthropic client whose every call is counted by the spend meter.
// Used by the parts of Juniper that call Claude directly (dreams, blueprints).
import Anthropic from '@anthropic-ai/sdk';
import { getKey } from '../utils/keys.js';
import * as spend from './spend.js';

export function trackedClient(purpose) {
    let real = null;
    const client = () => {
        if (!real) real = new Anthropic({ apiKey: getKey('ANTHROPIC_API_KEY'), maxRetries: 3, timeout: 300_000 });
        return real;
    };
    return {
        messages: {
            async create(body, opts) {
                if (spend.spentToday() >= spend.dailyBudget()) {
                    throw new Error(`daily Claude budget used up ($${spend.spentToday().toFixed(2)} of $${spend.dailyBudget()}); try again tomorrow`);
                }
                const resp = await client().messages.create(body, opts);
                try { spend.record(body.model, resp.usage, purpose); } catch (e) { console.warn('[spend]', e.message); }
                return resp;
            },
        },
    };
}
