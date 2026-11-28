// Lets Kai pause and resume Juniper from outside (Discord /pause, `juniper pause`)
// by writing <data>/control.json. Paused: he stops his own goal and any action,
// but still answers when someone talks to him.
import { readFileSync, existsSync, statSync } from 'fs';
import { dataPath } from './paths.js';

export function readControl() {
    const file = dataPath('control.json');
    try { if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8')); } catch { }
    return {};
}

export function startControlWatch(getAgent, { everyMs = 3000 } = {}) {
    const file = dataPath('control.json');
    let lastMtime = 0;
    const check = async () => {
        let mtime = 0;
        try { mtime = existsSync(file) ? statSync(file).mtimeMs : 0; } catch { }
        if (mtime === lastMtime) return;
        lastMtime = mtime;
        const agent = getAgent();
        if (!agent?.self_prompter || !agent.bot?.entity) { lastMtime = 0; return; } // try again once he has spawned
        const want = !!readControl().paused;
        if (want && !agent.juniperPaused) {
            agent.juniperPaused = true;
            console.log('[control] paused by Kai');
            if (agent.self_prompter.isActive()) await agent.self_prompter.pause();
            else await agent.actions.stop();
            agent.history?.add('system', 'Kai paused you for now. Stay where you are and relax until he resumes you. You can still talk.');
        } else if (!want && agent.juniperPaused) {
            agent.juniperPaused = false;
            console.log('[control] resumed by Kai');
            if (agent.self_prompter.isPaused()) agent.self_prompter.start();
        }
    };
    const timer = setInterval(() => check().catch(e => console.warn('[control]', e.message)), everyMs);
    timer.unref();
    return () => clearInterval(timer);
}
