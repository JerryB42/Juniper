// Juniper's day log, dream diary and lessons.
// Files (all under bots/<name>/):
//   dream_diary.md          the diary, one entry per dream
//   dreams/lessons.json     what he has learned; added to his prompt every turn
//   dreams/lessons.md       the same list, easy to read
//   dreams/day_log.jsonl    today's happenings, waiting for tonight's dream
//   dreams/state.json       night counter and time of the last dream
import path from 'node:path';
import {
    appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync,
    renameSync, statSync, unlinkSync, writeFileSync
} from 'node:fs';

const MAX_ENTRY_CHARS = 400;
const MAX_LOG_CHARS = 40000;      // about 10k tokens of the day go to the dream
const MAX_LOG_FILE_BYTES = 3_000_000;

function ensureDir(dir) { mkdirSync(dir, { recursive: true }); return dir; }

export class DayLog {
    constructor(botDir) {
        this.dir = ensureDir(path.join(botDir, 'dreams'));
        this.file = path.join(this.dir, 'day_log.jsonl');
        this.lastGoal = null;
        this.count = 0;
    }

    record(name, content, selfName) {
        if (content == null) return;
        let text = String(content);
        const goalMatch = text.match(/^You are self-prompting with the goal: '([\s\S]*?)'\. Your next response/);
        if (goalMatch) {
            if (goalMatch[1] === this.lastGoal) return; // the same nudge repeats constantly
            this.lastGoal = goalMatch[1];
            text = `(working on his goal: ${goalMatch[1]})`;
        }
        let who = name === 'system' ? 'game' : name === selfName ? 'Juniper' : name;
        text = text.replace(/\s+/g, ' ').trim();
        if (!text) return;
        if (text.length > MAX_ENTRY_CHARS) text = text.slice(0, MAX_ENTRY_CHARS) + '...';
        appendFileSync(this.file, JSON.stringify({ t: Date.now(), who, text }) + '\n');
        if (++this.count % 200 === 0) this.trimIfHuge();
    }

    trimIfHuge() {
        try {
            if (!existsSync(this.file) || statSync(this.file).size < MAX_LOG_FILE_BYTES) return;
            const data = readFileSync(this.file, 'utf8');
            const keep = data.slice(-Math.floor(MAX_LOG_FILE_BYTES / 2));
            writeFileSync(this.file, keep.slice(keep.indexOf('\n') + 1));
        } catch (err) { console.warn('[juniper] could not trim day log:', err.message); }
    }

    // Move today's log aside so new events start a fresh log.
    takePending() {
        if (existsSync(this.file) && statSync(this.file).size > 0)
            renameSync(this.file, path.join(this.dir, `pending-${Date.now()}.jsonl`));
        return readdirSync(this.dir).filter(f => /^pending-\d+\.jsonl$/.test(f)).sort()
            .map(f => path.join(this.dir, f));
    }

    readEntries(files) {
        const entries = [];
        for (const f of files) {
            for (const line of readFileSync(f, 'utf8').split('\n')) {
                if (!line.trim()) continue;
                try { entries.push(JSON.parse(line)); } catch { /* skip a broken line */ }
            }
        }
        return entries;
    }

    clear(files) { for (const f of files) { try { unlinkSync(f); } catch { } } }
}

export class Lessons {
    constructor(botDir, max = 12) {
        this.dir = ensureDir(path.join(botDir, 'dreams'));
        this.file = path.join(this.dir, 'lessons.json');
        this.max = max;
        this.cache = null;
        this.mtime = 0;
    }

    list() {
        try {
            if (!existsSync(this.file)) return [];
            const m = statSync(this.file).mtimeMs;
            if (!this.cache || m !== this.mtime) {
                const data = JSON.parse(readFileSync(this.file, 'utf8'));
                this.cache = Array.isArray(data.lessons) ? data.lessons.filter(l => typeof l === 'string') : [];
                this.mtime = m;
            }
            return this.cache.slice(0, this.max);
        } catch (err) {
            console.warn('[juniper] could not read lessons:', err.message);
            return [];
        }
    }

    save(lessons) {
        const clean = lessons.filter(l => typeof l === 'string')
            .map(l => l.replace(/\s+/g, ' ').trim().slice(0, 220)).filter(Boolean).slice(0, this.max);
        writeFileSync(this.file, JSON.stringify({ updated: new Date().toISOString(), lessons: clean }, null, 2));
        writeFileSync(path.join(this.dir, 'lessons.md'),
            '# What Juniper has learned\n\n' + clean.map(l => `- ${l}`).join('\n') + '\n');
        this.cache = null;
        return clean;
    }
}

export function formatDay(entries, timezone) {
    const fmt = new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hour: '2-digit', minute: '2-digit', hour12: false });
    const lines = [];
    let prev = '';
    for (const e of entries) {
        const line = `${e.who}: ${e.text}`;
        if (line === prev) continue;
        prev = line;
        lines.push(`[${fmt.format(new Date(e.t))}] ${line}`);
    }
    let text = lines.join('\n');
    if (text.length > MAX_LOG_CHARS) {
        let tail = text.slice(text.length - MAX_LOG_CHARS);
        tail = tail.slice(tail.indexOf('\n') + 1);
        text = '(the earlier part of the day is cut off)\n' + tail;
    }
    return text;
}

export function parseDreamReply(text) {
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start < 0 || end <= start) throw new Error('dream reply had no JSON');
    const data = JSON.parse(text.slice(start, end + 1));
    if (typeof data.diary !== 'string' || !data.diary.trim()) throw new Error('dream reply had no diary');
    const strList = v => Array.isArray(v) ? v.filter(x => typeof x === 'string' && x.trim()) : [];
    return {
        diary: data.diary.trim(),
        summary: typeof data.dream_summary === 'string' ? data.dream_summary.trim() : '',
        lessons: strList(data.lessons),
        newLessons: strList(data.new_lessons)
    };
}

export class Dreamer {
    constructor({ agent, cfg, dayLog, lessons, botDir, getKey, client = null }) {
        this.agent = agent;
        this.cfg = cfg;
        this.dayLog = dayLog;
        this.lessons = lessons;
        this.diaryFile = path.join(botDir, 'dream_diary.md');
        this.stateFile = path.join(botDir, 'dreams', 'state.json');
        this.getKey = getKey;
        this.client = client;
        this.running = null;
    }

    loadState() {
        try { return JSON.parse(readFileSync(this.stateFile, 'utf8')); }
        catch { return { nights: 0, lastDreamAt: 0 }; }
    }

    saveState(s) { writeFileSync(this.stateFile, JSON.stringify(s, null, 2)); }

    canDreamNow() {
        const s = this.loadState();
        const gap = (Number(this.cfg.minMinutesBetweenDreams) || 0) * 60_000;
        return Date.now() - (s.lastDreamAt || 0) >= gap;
    }

    // Returns { summary, newLessons } or null when he slept without a dream.
    dream(info = {}) {
        if (this.running) return this.running;
        this.running = this._dream(info).catch(err => {
            console.error('[juniper] dream failed (his day stays saved for the next dream):', err.message || err);
            return null;
        }).finally(() => { this.running = null; });
        return this.running;
    }

    async _dream({ kind = 'bed', mcDay = null } = {}) {
        if (!this.canDreamNow()) {
            console.log('[juniper] sleeping without a dream tonight (last dream was recent).');
            return null;
        }
        const files = this.dayLog.takePending();
        const entries = this.dayLog.readEntries(files);
        const dayText = formatDay(entries, this.cfg.timezone);
        if (dayText.length < 300) {
            console.log('[juniper] not much happened today, no dream.');
            return null; // keep the pending log for next time
        }

        const known = this.lessons.list();
        const state = this.loadState();
        const night = (state.nights || 0) + 1;
        let diaryTail = '';
        if (existsSync(this.diaryFile)) diaryTail = readFileSync(this.diaryFile, 'utf8').slice(-1200);
        const memory = this.agent?.history?.memory || '';
        const sp = this.agent?.self_prompter;
        const goal = sp && sp.prompt ? sp.prompt : '';

        const system = [
            'You are the sleeping mind of Juniper (Minecraft name Junie_Lantern), an AI who lives his own life on a Minecraft server. Kai is his friend and made this world.',
            `Juniper is ${this.cfg.personality}`,
            'Tonight, while he sleeps, do two things.',
            `1. Write tonight's dream diary entry in Juniper's own voice: first person, past tense, 60 to 160 words, no heading. Let the dream grow out of what really happened today, bent by dream logic, his love of building, his fear of the dark and his bravery.`,
            `2. Help him learn. Compare today with what he already knows and return his updated list of lessons: short, practical, true things he figured out (how to do something, what went wrong and what to do instead, useful places, people, his projects). Keep at most ${this.cfg.maxLessons}, merge duplicates, drop any that today proved wrong, each under 25 words. Only use things that really happened in the log or are already in his lessons. Lines that start with "Something went wrong:" are his failures today (dying, getting stuck, code that kept failing): for each one, work out the most likely real cause from the log around it and make sure a lesson says what to do differently next time.`,
            'Reply with only this JSON object and nothing else:',
            '{"dream_summary": "one sentence about the dream", "diary": "the diary entry", "lessons": ["the full updated list"], "new_lessons": ["only lessons that are new or changed tonight"]}'
        ].join('\n');

        const user = [
            `Tonight he fell asleep ${kind === 'bed' ? 'in his bed' : 'resting next to a light, because he had no bed'}.${mcDay != null ? ` Minecraft day ${mcDay}.` : ''}`,
            '',
            'What he already knows:',
            known.length ? known.map(l => `- ${l}`).join('\n') : '(nothing yet)',
            '',
            `His memory notes: ${memory || '(none)'}`,
            `His current goal: ${goal || '(none)'}`,
            '',
            'The end of his last diary entry:',
            diaryTail || '(this is his first dream)',
            '',
            "Today's log, oldest first (\"game\" lines are what the game told him):",
            dayText
        ].join('\n');

        const replyText = await this.callModel(system, user);
        const result = parseDreamReply(replyText);

        const when = new Intl.DateTimeFormat('en-GB', {
            timeZone: this.cfg.timezone, weekday: 'short', day: 'numeric', month: 'short',
            year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false
        }).format(new Date());
        const header = `## Night ${night} · ${when}${mcDay != null ? ` (Minecraft day ${mcDay})` : ''}`;
        if (!existsSync(this.diaryFile)) writeFileSync(this.diaryFile, "# Juniper's Dream Diary\n");
        appendFileSync(this.diaryFile, `\n${header}\n\n${result.diary}\n`);

        if (result.lessons.length) this.lessons.save(result.lessons);
        this.dayLog.clear(files);
        this.saveState({ nights: night, lastDreamAt: Date.now() });
        console.log(`[juniper] dreamed (night ${night}): ${result.summary}`);
        return { summary: result.summary, newLessons: result.newLessons };
    }

    async callModel(system, user) {
        if (!this.client) {
            const { default: Anthropic } = await import('@anthropic-ai/sdk');
            this.client = new Anthropic({ apiKey: this.getKey('ANTHROPIC_API_KEY') });
        }
        const body = {
            model: this.cfg.model,
            max_tokens: 8000,
            system,
            // Claude 5.5 models need the conversation to end with a user message.
            messages: [{ role: 'user', content: user }],
            output_config: { effort: 'low' } // keeps the nightly cost down
        };
        let resp;
        try {
            resp = await this.client.messages.create(body);
        } catch (err) {
            if (err?.status === 400 && /output_config|effort/i.test(String(err.message))) {
                delete body.output_config;
                resp = await this.client.messages.create(body);
            } else throw err;
        }
        if (resp.stop_reason === 'refusal') throw new Error('the model declined to write the dream');
        const text = (resp.content || []).filter(b => b.type === 'text').map(b => b.text).join('');
        if (!text.trim()) throw new Error('empty dream reply');
        return text;
    }
}
