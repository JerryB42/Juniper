// Things that make Juniper feel like a person playing, not a bot:
//  - he stops for a moment before a chat message (a very short "typing"
//    beat) while he stands still and faces who he is talking to.
//    Danger (a mob close by, getting hurt, lava, falling) cuts the typing short.
//  - he looks around when he is not busy: at players nearby, at animals, at
//    the view.
//  - social cues: a crouch-nod when someone says hi or joins.
//  - he only speaks out loud when he means to (replies, or !chat), and !chat
//    is rate-limited so he never posts every little update.

import { smoothLookAt, smoothLook } from './smooth.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const rand = (a, b) => a + Math.random() * (b - a);

// --- typing -----------------------------------------------------------------

export function typingDelayMs(text, { rng = Math.random } = {}) {
    const chars = String(text || '').length;
    // Kai: "make him respond in like 0.7 seconds". Speed comes first now: just a
    // tiny beat so he still stops and faces you, then the line goes out.
    // (The model's answer itself takes most of the 0.7 s.)
    return Math.round(Math.min(300, 60 + rng() * 60 + chars * 2));
}

export function inDanger(bot, startHealth) {
    const e = bot?.entity;
    if (!e) return false;
    if (typeof startHealth === 'number' && typeof bot.health === 'number' && bot.health < startHealth) return 'hurt';
    if (e.isInLava) return 'lava';
    if (e.velocity && e.velocity.y < -0.9) return 'falling';
    const near = bot.nearestEntity?.(x => x !== e && (x.type === 'hostile' || x.kind === 'Hostile mobs') && x.position.distanceTo(e.position) < 5);
    if (near) return `a ${near.name} nearby`;
    return false;
}

// Holds every movement key up while he types. The pathfinder keeps its goal,
// so whatever he was doing carries on as soon as the message is sent.
function freezeControls(bot) {
    const orig = bot.setControlState;
    bot.clearControlStates();
    bot.setControlState = function (control, state) {
        if (state === false) return orig.call(this, control, false);
    };
    return () => { bot.setControlState = orig; };
}

let chain = Promise.resolve();

// Sends one chat message the way a player would. Messages queue up in order.
export function humanChat(agent, message, { send, faceUsername } = {}) {
    const bot = agent.bot;
    const doSend = send || (m => bot.chat(m));
    const job = chain.then(async () => {
        if (!bot?.entity || process.env.JUNIPER_NO_TYPING) return doSend(message);
        const delay = typingDelayMs(message);
        const startHealth = bot.health;
        const unfreeze = freezeControls(bot);
        agent.juniperTyping = true;
        try {
            const who = faceUsername && bot.players?.[faceUsername]?.entity;
            if (who) smoothLookAt(bot, who.position.offset(0, who.height ?? 1.6, 0)).catch(() => { });
            const until = Date.now() + delay;
            while (Date.now() < until) {
                const danger = inDanger(bot, startHealth);
                if (danger) { console.log(`[human] stopped typing early: ${danger}`); break; }
                await sleep(150);
            }
        } finally {
            unfreeze();
            agent.juniperTyping = false;
        }
        return doSend(message);
    });
    chain = job.catch(() => { });
    return job;
}

// --- when he may speak unprompted --------------------------------------------

export class ChatBudget {
    constructor({ quietGapMs = 4 * 60_000, convoGapMs = 4_000, convoWindowMs = 2 * 60_000, now = () => Date.now() } = {}) {
        Object.assign(this, { quietGapMs, convoGapMs, convoWindowMs, now });
        this.lastSpoke = -Infinity;
        this.lastHeard = -Infinity;
        this.recent = [];
    }
    heard() { this.lastHeard = this.now(); }
    spoke(text) {
        this.lastSpoke = this.now();
        this.recent.push({ t: this.lastSpoke, text: norm(text) });
        this.recent = this.recent.filter(r => this.lastSpoke - r.t < 30 * 60_000);
    }
    // Returns null if he may speak, or a reason why not.
    check(text) {
        const t = this.now();
        if (this.recent.some(r => r.text === norm(text))) return 'you already said that';
        const inConvo = t - this.lastHeard < this.convoWindowMs;
        const gap = inConvo ? this.convoGapMs : this.quietGapMs;
        if (t - this.lastSpoke < gap) return 'you spoke a moment ago';
        return null;
    }
}
const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9 ]/g, '').trim();

// Strips the bot-ish bits a model sometimes adds: *narration*, "Juniper:" prefixes.
// Sentences that are his reasoning about what to say, not something he says:
// "Hapry said hi, so I'll say hello back." / "I should greet them." / "Let me reply."
const REPORTED = /^(?:[A-Za-z0-9_]{3,16}|the player|a player|someone|they|he|she)\s+(?:just\s+)?(?:said|says|asked|asks|wants|wanted|greeted|greets|is asking|is greeting|told me|joined|waved|mentioned|replied)\b/i;
const SO_I = /\b(?:so I(?:'ll| will| should| need to| can|'m going to)?|I'll|I will|I should|I need to|let me|I'm going to)\b/i;
const META = /^(?:so\s+)?(?:I(?:'ll| will| should| need to|'m going to| want to)|let me|time to|better)\s+(?:just\s+)?(?:say|reply|respond|greet|answer|wave back|say hello|say hi)\b/i;
const MENTIONS_SPEECH = /\b(?:say|reply|respond|greet|answer|hello back|hi back|wave back|chat)\b/i;
export function isThoughtSentence(sentence) {
    const t = String(sentence || '').trim();
    if (!t) return false;
    if (REPORTED.test(t) && SO_I.test(t)) return true;
    if (META.test(t) && MENTIONS_SPEECH.test(t)) return true;
    return false;
}
export function dropThoughts(text) {
    const parts = String(text || '').match(/[^.!?]+[.!?]*\s*/g) || [];
    return parts.filter(p => !isThoughtSentence(p)).join('').trim();
}

export function tidyChat(text, name) {
    let s = String(text || '').replace(/\s+/g, ' ').trim();
    s = s.replace(/\*[^*]{1,80}\*/g, '').trim();
    if (name) s = s.replace(new RegExp(`^(${name}|Juniper)\\s*:\\s*`, 'i'), '');
    s = dropThoughts(s);
    if (s.length > 220) {
        const cut = s.slice(0, 220);
        const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
        s = end > 60 ? cut.slice(0, end + 1) : cut.replace(/\s+\S*$/, '') + '...';
    }
    return s.trim();
}

// --- looking around and social cues -------------------------------------------

export function startLookingAround(agent) {
    const bot = agent.bot;
    let stopped = false;
    const loop = async () => {
        while (!stopped) {
            await sleep(rand(2000, 6500));
            try {
                if (!bot.entity || agent.juniperTyping) continue;
                if (!agent.isIdle?.() || bot.pathfinder?.isMoving?.()) continue;
                const me = bot.entity.position;
                const player = bot.nearestEntity(e => e.type === 'player' && e.position.distanceTo(me) < 12);
                const animal = bot.nearestEntity(e => (e.type === 'animal' || e.type === 'passive') && e.position.distanceTo(me) < 10);
                const roll = Math.random();
                if (player && roll < 0.6) {
                    await smoothLookAt(bot, player.position.offset(0, player.height ?? 1.6, 0));
                } else if (animal && roll < 0.8) {
                    await smoothLookAt(bot, animal.position.offset(0, animal.height ?? 0.8, 0));
                } else {
                    await smoothLook(bot, bot.entity.yaw + rand(-1.2, 1.2), rand(-0.35, 0.25));
                }
            } catch { /* looking is best-effort */ }
        }
    };
    loop();
    return () => { stopped = true; };
}

export async function crouchNod(bot, times = 2) {
    if (!bot?.entity) return;
    for (let i = 0; i < times; i++) {
        bot.setControlState('sneak', true);
        await sleep(rand(160, 260));
        bot.setControlState('sneak', false);
        await sleep(rand(160, 260));
    }
}

const GREETING = /^(hi|hey|hello|yo|sup|hiya|howdy|good (morning|evening|night))\b/i;

export function installSocialCues(agent) {
    const bot = agent.bot;
    bot.on('chat', (username, message) => {
        if (username === bot.username) return;
        agent.juniperChatBudget?.heard();
        const who = bot.players?.[username]?.entity;
        // Turn to whoever spoke straight away, so he feels responsive even
        // while his answer is still being thought up.
        if (who && !agent.juniperTyping && who.position.distanceTo(bot.entity.position) < 24) {
            smoothLookAt(bot, who.position.offset(0, who.height ?? 1.6, 0)).catch(() => { });
        }
        if (GREETING.test(String(message).trim()) && who && who.position.distanceTo(bot.entity.position) < 16) {
            setTimeout(() => crouchNod(bot).catch(() => { }), rand(300, 900));
        }
    });
    bot.on('playerJoined', (player) => {
        if (player.username === bot.username) return;
        setTimeout(() => {
            const who = bot.players?.[player.username]?.entity;
            if (who && who.position.distanceTo(bot.entity.position) < 16) crouchNod(bot).catch(() => { });
        }, rand(1500, 4000));
    });
}

// --- commands ---------------------------------------------------------------

export function humanCommands() {
    return [
        {
            name: '!chat',
            description: 'Say something out loud in game chat, unprompted, like a real player would. Only when it actually matters: greeting someone who just arrived, a creeper behind a friend, showing off a finished build, asking for help. Never use it to narrate what you are doing. Your thoughts while you work are private and nobody sees them.',
            params: { 'message': { type: 'string', description: 'A short, natural line in your own voice.' } },
            perform: async function (agent, message) {
                const budget = agent.juniperChatBudget;
                const text = tidyChat(message, agent.name);
                if (!text) return 'You decided not to say anything.';
                const why = budget?.check(text);
                if (why) return `You kept it to yourself (${why}). Carry on.`;
                budget?.spoke(text);
                await agent.openChat(text);
                return null;
            }
        },
        {
            name: '!emote',
            description: 'A small body-language gesture players use: "nod" (quick crouch twice, a friendly hi or yes), "look" (turn to face the nearest player), or "swing" (wave your arm).',
            params: { 'gesture': { type: 'string', description: 'nod, look or swing' } },
            perform: async function (agent, gesture) {
                const bot = agent.bot;
                const g = String(gesture || '').toLowerCase();
                if (g.includes('nod') || g.includes('crouch')) await crouchNod(bot);
                else if (g.includes('swing') || g.includes('wave')) { bot.swingArm('right'); await sleep(250); bot.swingArm('right'); }
                else {
                    const p = bot.nearestEntity(e => e.type === 'player');
                    if (p) await smoothLookAt(bot, p.position.offset(0, p.height ?? 1.6, 0));
                }
                return null;
            }
        },
    ];
}
