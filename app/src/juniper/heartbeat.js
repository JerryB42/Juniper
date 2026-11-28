// Writes <data>/heartbeat.json every 20 seconds so `juniper status`, the
// watchdog and Discord's /status can see how Juniper is doing without
// talking to the running program.
import { writeFileSync, renameSync } from 'fs';
import { dataPath } from './paths.js';
import * as spend from './spend.js';

export function startHeartbeat(getAgent, { everyMs = 20_000 } = {}) {
    const file = dataPath('heartbeat.json');
    const beat = () => {
        const agent = getAgent();
        const bot = agent?.bot;
        const pos = bot?.entity?.position;
        const state = {
            time: new Date().toISOString(),
            pid: process.pid,
            name: agent?.name || null,
            connected: !!(bot && bot.entity && !bot._client?.ended),
            dimension: bot?.game?.dimension || null,
            position: pos ? { x: Math.round(pos.x), y: Math.round(pos.y), z: Math.round(pos.z) } : null,
            health: bot?.health ?? null,
            food: bot?.food ?? null,
            gameTime: bot?.time?.timeOfDay ?? null,
            action: agent?.actions?.currentActionLabel || null,
            goal: agent?.self_prompter?.prompt || null,
            paused: !!agent?.juniperPaused,
            practicing: !!agent?.juniperPracticing,
            spentTodayUsd: +spend.spentToday().toFixed(3),
            dailyBudgetUsd: spend.dailyBudget(),
        };
        try {
            writeFileSync(file + '.tmp', JSON.stringify(state, null, 2));
            renameSync(file + '.tmp', file);
        } catch (e) { console.warn('[heartbeat]', e.message); }
    };
    beat();
    const timer = setInterval(beat, everyMs);
    timer.unref();
    return () => clearInterval(timer);
}
