// Spend meter: counts what every Claude call costs, per day (Tokyo time),
// and stops non-essential thinking once the daily budget is used up.
import { readFileSync, writeFileSync, renameSync, existsSync } from 'fs';
import { dataPath } from './paths.js';

// USD per million tokens. cache_write = 5-minute cache write.
const PRICES = {
    'claude-haiku-5-5':  { input: 0.10, output: 0.50, cache_read: 0.01, cache_write: 0.125 },
    'claude-sonnet-5-5': { input: 2.00, output: 10.0, cache_read: 0.10, cache_write: 2.50 },
};
const FALLBACK = PRICES['claude-sonnet-5-5'];
// Claude's web search tool: $10 per 1,000 searches, on top of the tokens.
export const WEB_SEARCH_USD = 0.01;

const TZ = process.env.JUNIPER_TZ || 'Asia/Tokyo';
const FILE = () => dataPath('spend.json');

export function today(now = new Date()) {
    return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

export function dailyBudget() {
    const v = parseFloat(process.env.JUNIPER_DAILY_BUDGET);
    return Number.isFinite(v) && v > 0 ? v : 6.0;
}

// The share of the day's budget the stronger planning brain (Sonnet) may use.
// Past it, his plans come from the everyday brain (Haiku) for the rest of the day.
export function planningBudget() {
    const v = parseFloat(process.env.JUNIPER_PLANNING_BUDGET);
    const cap = Math.max(0, dailyBudget() - 1.5);
    return Number.isFinite(v) && v >= 0 ? Math.min(v, cap) : Math.min(4.5, cap);
}

// What one kind of call (chat, planning, code, vision...) cost today.
export function spentOn(purpose) {
    const by = load().days[today()]?.by || {};
    let t = 0;
    for (const [k, v] of Object.entries(by)) if (k.startsWith(purpose + ':')) t += v;
    return t;
}

function load() {
    try {
        if (existsSync(FILE())) return JSON.parse(readFileSync(FILE(), 'utf8'));
    } catch (e) { console.warn('[spend] could not read spend.json, starting fresh:', e.message); }
    return { days: {} };
}

function save(state) {
    // keep 60 days of history
    const keys = Object.keys(state.days).sort();
    while (keys.length > 60) delete state.days[keys.shift()];
    const tmp = FILE() + '.tmp';
    writeFileSync(tmp, JSON.stringify(state, null, 2));
    renameSync(tmp, FILE());
}

export function costOf(model, usage) {
    const p = PRICES[model] || FALLBACK;
    const u = usage || {};
    const uncached = u.input_tokens || 0;
    return (uncached * p.input
        + (u.cache_read_input_tokens || 0) * p.cache_read
        + (u.cache_creation_input_tokens || 0) * p.cache_write
        + (u.output_tokens || 0) * p.output) / 1e6
        + (u.server_tool_use?.web_search_requests || 0) * WEB_SEARCH_USD;
}

export function record(model, usage, purpose = 'chat') {
    const state = load();
    const d = today();
    const day = state.days[d] ||= { usd: 0, calls: 0, by: {} };
    const usd = costOf(model, usage);
    day.usd += usd;
    day.calls += 1;
    const key = `${purpose}:${model}`;
    day.by[key] = (day.by[key] || 0) + usd;
    save(state);
    return usd;
}

export function spentToday() {
    return load().days[today()]?.usd || 0;
}

export function overBudget() {
    return spentToday() >= dailyBudget();
}

export function summary(days = 7) {
    const state = load();
    return Object.keys(state.days).sort().slice(-days).map(d => ({ day: d, usd: +state.days[d].usd.toFixed(3), calls: state.days[d].calls }));
}
