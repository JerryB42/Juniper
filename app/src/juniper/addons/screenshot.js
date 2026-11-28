// Pictures for Kai: when Kai asks (on Discord, with /screenshot, or in game
// chat), Juniper takes a picture of what he sees and sends it to Kai's
// Discord with a short caption in his own words. Only for Kai, and a few
// minutes apart at most a handful a day, so it never floods.
// The picture comes from the same renderer he uses to look at his builds:
// real block textures, but simpler than the game (flat light, no shadows,
// plain sky, simple mobs).
import path from 'node:path';
import { readFileSync, unlinkSync } from 'node:fs';

export const DEFAULTS = { enabled: true, perDay: 20, minSecondsApart: 20, kaiWindowMinutes: 3 };

// Renders one frame from his eyes. Returns a JPEG buffer.
export async function takePicture(agent, { importCamera = () => import('../../agent/vision/camera.js') } = {}) {
    const vi = agent.vision_interpreter;
    let camera = vi?.camera, temp = false;
    const fp = vi?.fp || `./bots/${agent.name}/screenshots/`;
    if (!camera) {
        // Vision is off: make a camera for this one picture and let it go after.
        const { Camera } = await importCamera();
        camera = new Camera(agent.bot, fp);
        temp = true;
        await new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('the camera took too long to start')), 30_000); camera.once('ready', () => { clearTimeout(t); res(); }); });
    }
    try {
        const name = await camera.capture();
        const file = path.join(fp, `${name}.jpg`);
        const buf = readFileSync(file);
        try { unlinkSync(file); } catch { }
        return buf;
    } finally {
        if (temp) {
            try { camera.worldView?.removeListenersFromBot?.(agent.bot); } catch { }
            try { camera.renderer?.dispose?.(); } catch { }
        }
    }
}

export function screenshotCommand({ getBridge, getPeople, cfg = {}, take = takePicture, now = () => Date.now() }) {
    const c = { ...DEFAULTS, ...cfg };
    let last = 0, day = '', count = 0;
    return {
        name: '!sendScreenshot',
        description: 'Take a picture of what you see right now and send it to Kai on Discord, with a short caption in your own words. ' +
            'Only when Kai asks for a picture or screenshot. Look at what is worth showing first.',
        params: { 'caption': { type: 'string', description: 'A short caption, like "my cottage at sunset!"' } },
        perform: async function (agent, caption) {
            const heard = getPeople()?.lastHeard;
            if (!heard || heard.person !== 'Kai' || now() - heard.at > c.kaiWindowMinutes * 60_000)
                return 'Pictures are only for Kai, when he asks for one.';
            const bridge = getBridge();
            if (!bridge?.ready) return 'Discord is not connected right now, so you cannot send Kai a picture.';
            const today = new Date(now()).toISOString().slice(0, 10);
            if (today !== day) { day = today; count = 0; }
            if (count >= c.perDay) return `You already sent Kai ${c.perDay} pictures today.`;
            if (now() - last < c.minSecondsApart * 1000) return 'You just sent a picture. Wait a little before the next one.';
            let buf;
            try { buf = await take(agent); }
            catch (err) { console.warn('[juniper] screenshot failed:', err.message); return `Your camera did not work just now (${err.message}). Tell Kai.`; }
            const sent = await bridge.sendImage(String(caption || '').slice(0, 300), buf);
            if (sent !== true) return sent;
            last = now(); count++;
            console.log(`[juniper] sent Kai a picture (${Math.round(buf.length / 1024)} KB)`);
            return 'Sent Kai the picture on Discord.';
        }
    };
}

export const SCREENSHOT_HINT = 'When Kai asks you for a picture, a pic or a screenshot (in game or on Discord), turn toward what is worth showing and use !sendScreenshot("short caption in your own words"). It goes to his Discord.';
