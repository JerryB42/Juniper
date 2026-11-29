// Wires Juniper's add-ons into Mindcraft's running agent.
// All touch points are listed here, so if a future Mindcraft update renames
// something, this is the one file to check:
//   Agent.prototype.startEvents    -> start the add-ons once the bot has spawned
//   Agent.prototype.routeResponse  -> send replies to Discord messages back to Discord
//   History.prototype.add          -> copy each turn into today's day log
//   Prompter.prototype.replaceStrings -> add learned lessons and Discord notes to his prompt
//   commands/index.js (via hooks.js) -> add the !messageKai, !buildBlueprint and !blueprints commands
//   mineflayer.createBot           -> knockback fix, movement guard, chat checksum fix
import path from 'node:path';
import { createRequire } from 'node:module';
import { readFileSync, existsSync } from 'node:fs';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { DayLog, Dreamer, Lessons } from './dreams.js';
import { Sleeper } from './sleep.js';
import { DISCORD_SOURCE, cleanForDiscord } from './discord_text.js';
import { installMovementGuard, installVelocityFix } from './movement_guard.js';
import { installChatChecksumFix } from './chat_guard.js';
import { BlueprintStore } from './blueprint_store.js';
import { dataPath } from '../paths.js';
import { trackedClient } from '../tracked_client.js';
import { ChatBudget, humanCommands, installSocialCues, startLookingAround } from '../human.js';
import { installHomeZone, homeCommands, breakGuards, placeGuards } from '../home.js';
import { installServerLink } from '../server_link.js';
import { installStuff, stuffCommands } from '../stuff.js';
import { applySmoothMotion } from '../smooth.js';
import { Researcher, DEFAULTS as RESEARCH_DEFAULTS } from './research.js';
import { People, DEFAULTS as PEOPLE_DEFAULTS } from './people.js';
import { DEFAULT_LIMITS as SCHEMATIC_LIMITS } from './schematic.js';
import { SkillLibrary, DEFAULTS as SKILL_DEFAULTS } from './skill_library.js';
import { Failures, installFailureWatch } from './failures.js';
import { MapMemory, startMapMemory, mapCommands, DEFAULTS as MAP_DEFAULTS } from './map_memory.js';
import { GoalLadder } from './goal_ladder.js';
import { KaiRules, ruleCommands, TEACH_HINT, DEFAULTS as RULE_DEFAULTS } from './kai_rules.js';
import { ScaffoldTracker, installScaffoldCleanup, scaffoldCommand, DEFAULTS as SCAFFOLD_DEFAULTS } from './scaffold.js';
import { SignBook, signCommands, SIGN_HINT, DEFAULTS as SIGN_DEFAULTS } from './signs.js';
import { screenshotCommand, SCREENSHOT_HINT, DEFAULTS as SCREENSHOT_DEFAULTS } from './screenshot.js';
import { TripLog, installTrips, tripCommands, TRIP_HINT, DEFAULTS as TRIP_DEFAULTS } from './trips.js';
import { FarmBook, farmCommands, findFarmSpot, FARM_HINT, DEFAULTS as FARM_DEFAULTS } from './farming.js';
import { PenBook, animalCommands, spareAnimals, ANIMAL_HINT, DEFAULTS as ANIMAL_DEFAULTS } from './animals.js';
import { magicCommands, magicPromptLine, MAGIC_HINT, DEFAULTS as MAGIC_DEFAULTS } from './magic.js';
import { NetherLog, netherCommands, NETHER_HINT, DEFAULTS as NETHER_DEFAULTS } from './nether.js';
import { MineBook, miningCommands, MINING_HINT, DEFAULTS as MINING_DEFAULTS } from './mining.js';
import { combatCommands, installGearCheck, installShieldGuard, installWaterLanding, COMBAT_HINT, DEFAULTS as COMBAT_DEFAULTS, shootAt, shootEntity } from './combat.js';
import { fortressCommands, FORTRESS_HINT, DEFAULTS as FORTRESS_DEFAULTS } from './fortress.js';
import { trialCommands, TRIAL_HINT, DEFAULTS as TRIAL_DEFAULTS } from './trials.js';
import { villageCommands, VILLAGE_HINT, DEFAULTS as VILLAGE_DEFAULTS } from './villages.js';
import { endCommands, END_HINT, DEFAULTS as END_DEFAULTS } from './the_end.js';
import { homeLifeCommands, HOME_LIFE_HINT, DEFAULTS as HOME_LIFE_DEFAULTS } from './home_life.js';
import { redstoneCommands, REDSTONE_HINT, DEFAULTS as REDSTONE_DEFAULTS } from './redstone_travel.js';
import { lateCommands, LATE_HINT, DEFAULTS as LATE_DEFAULTS } from './late_game.js';
import { startPracticeWatch } from '../practice.js';
import { listSchematics as listSchematicsSync } from './schematic.js';
import { Senses, frontText, collectWrapper } from './senses.js';
import { KeepBusy, idleIdea } from './keep_busy.js';
import { StuckWatch, GAVE_UP } from './stuck_watch.js';
import { planBuildCommand, placeHereAllowed, codeIsABuilding, NO_LOOSE_BLOCKS, keptSpot } from './build_plan.js';

const here = path.dirname(fileURLToPath(import.meta.url));

// add-ons that play the game; their commands all share the skills module
const PLAY_ADDONS = ['trips', 'farming', 'animals', 'magic', 'nether', 'mining', 'combat', 'fortress', 'trials', 'villages', 'end', 'homeLife', 'redstone', 'late'];

const DEFAULT_CONFIG = {
    dreams: {
        enabled: true,
        model: 'claude-sonnet-5-5',
        minMinutesBetweenDreams: 60,
        timezone: 'Asia/Tokyo',
        maxLessons: 12,
        personality: 'very creative but nervous and a little scared of the dark though hes brave and tries his best. He loves building new things and is proud of what he makes.'
    },
    bedtime: {
        enabled: true,
        startAtTick: 12000
    },
    discord: {
        enabled: true,
        kaiUserId: '',
        channelId: '',
        repeatWindowMinutes: 30
    },
    blueprints: {
        enabled: true,
        model: 'claude-sonnet-5-5',
        effort: 'medium',
        maxSize: 16,
        maxHeight: 16,
        maxBlocks: 700,
        startWhenMissingAtMost: 0.15,
        siteSearchRadius: 20,
        lookWhenDone: true,
        maxMinutes: 45,
        reach: 4.4,
        placeDelayMs: 120,
        reviewFixes: true,
        reviewFixesPerDay: 3
    },
    research: { ...RESEARCH_DEFAULTS },
    schematics: { enabled: true, folder: '', ...SCHEMATIC_LIMITS },
    schematicDownloads: { enabled: true, maxPerDay: 5, maxSearchesPerDay: 4 },
    people: { ...PEOPLE_DEFAULTS },
    skills: { ...SKILL_DEFAULTS },
    map: { ...MAP_DEFAULTS },
    ladder: { enabled: true, checkSeconds: 30 },
    failures: { enabled: true },
    senses: { enabled: true },   // the wide look around in every decision
    keepBusy: { enabled: true, idleSeconds: 25 },
    stuck: { enabled: true },
    rules: { ...RULE_DEFAULTS },
    scaffold: { ...SCAFFOLD_DEFAULTS },
    signs: { ...SIGN_DEFAULTS },
    screenshots: { ...SCREENSHOT_DEFAULTS },
    trips: { ...TRIP_DEFAULTS },
    farming: { ...FARM_DEFAULTS },
    animals: { ...ANIMAL_DEFAULTS },
    magic: { ...MAGIC_DEFAULTS },
    nether: { ...NETHER_DEFAULTS },
    mining: { ...MINING_DEFAULTS },
    combat: { ...COMBAT_DEFAULTS },
    fortress: { ...FORTRESS_DEFAULTS },
    trials: { ...TRIAL_DEFAULTS },
    villages: { ...VILLAGE_DEFAULTS },
    end: { ...END_DEFAULTS },
    homeLife: { ...HOME_LIFE_DEFAULTS },
    redstone: { ...REDSTONE_DEFAULTS },
    late: { ...LATE_DEFAULTS },
    // `juniper practice`: drills in the helper plugin's practice world, only when Kai starts one
    practice: { enabled: true },
    // !stay never lasts forever: he goes back to his own life after a while
    stay: { maxMinutes: 10, kaiMaxMinutes: 30 },
    // !followPlayer never lasts forever either, and stops when the player is out of sight
    follow: { maxMinutes: 10, kaiMaxMinutes: 30, lostSeconds: 10 }
};

export function loadConfig(file = dataPath('config.json')) {
    let user = {};
    if (existsSync(file)) {
        try { user = JSON.parse(readFileSync(file, 'utf8')); }
        catch (err) { console.error('[juniper] config.json is not valid JSON, using defaults:', err.message); }
    }
    const cfg = {};
    for (const key of Object.keys(DEFAULT_CONFIG))
        cfg[key] = { ...DEFAULT_CONFIG[key], ...(user[key] || {}) };
    if (!cfg.blueprints.personality) cfg.blueprints.personality = cfg.dreams.personality;
    cfg.people.aliases = { ...(DEFAULT_CONFIG.people.aliases || {}), ...((user.people || {}).aliases || {}) };
    return cfg;
}

const imp = (root, rel) => import(pathToFileURL(path.join(root, rel)).href);
let juniperModesRef = null; // Mindcraft's modes (for watching the unstuck mode)
const sensesOf = agent => (agent.juniperSenses?.bot === agent.bot ? agent.juniperSenses : (agent.juniperSenses = new Senses(agent.bot)));

export async function installJuniperAddons(root, overrides = {}) {
    const cfg = overrides.config || loadConfig();

    // 0. Before Mindcraft loads mineflayer: fix knockback and guard movement
    //    packets on every bot it creates, so a hit can't get him kicked.
    try {
        const mineflayer = createRequire(path.join(root, 'package.json'))('mineflayer');
        const origCreateBot = mineflayer.createBot;
        if (typeof origCreateBot === 'function' && !origCreateBot.__juniper) {
            mineflayer.createBot = function (...args) {
                const bot = origCreateBot.apply(this, args);
                try { installVelocityFix(bot); installMovementGuard(bot); installChatChecksumFix(bot); }
                catch (err) { console.warn('[juniper] movement guard error:', err.message); }
                return bot;
            };
            mineflayer.createBot.__juniper = true;
        }
    } catch (err) { console.warn('[juniper] could not find mineflayer for the movement guard:', err.message); }

    const { Agent } = await imp(root, 'src/agent/agent.js');
    const { History } = await imp(root, 'src/agent/history.js');
    const { Prompter } = await imp(root, 'src/models/prompter.js');
    const commands = await imp(root, 'src/agent/commands/index.js');
    const { getKey } = await imp(root, 'src/utils/keys.js');
    let Coder = null, juniperModes = null;
    try { ({ Coder } = await imp(root, 'src/agent/coder.js')); } catch (err) { console.warn('[juniper] skill library off (no coder):', err.message); }
    try { ({ juniperModes } = await imp(root, 'src/agent/modes.js')); juniperModesRef = juniperModes; } catch { }

    const state = { agent: null, bridge: null, dayLog: null, lessons: null, builder: null, people: null };

    // 1. Day log: remember everything that happens, for tonight's dream.
    const origAdd = History.prototype.add;
    History.prototype.add = async function (name, content) {
        try {
            if (!state.dayLog) state.dayLog = new DayLog(`./bots/${this.name}`);
            state.dayLog.record(name, content, this.name);
        } catch (err) { console.warn('[juniper] day log error:', err.message); }
        try {
            if (cfg.people.enabled) {
                if (!state.people) state.people = new People({ botDir: `./bots/${this.name}`, cfg: cfg.people, selfName: this.name,
                    client: overrides.anthropicClient || trackedClient('people') });
                state.people.observe(name, content);
            }
        } catch (err) { console.warn('[juniper] chat memory error:', err.message); }
        // Answering Kai on Discord with only an action and no words: he is asked
        // once for words first. If he still answers with only an action, don't
        // let it hold up Kai's next message. Nothing is posted to Discord for
        // this (no "heard you and is busy" notice).
        const turn = state.discordTurn;
        if (turn && !turn.replied && name === this.name && typeof content === 'string') {
            const m = content.match(/!(\w+)/);
            if (m && !content.slice(0, m.index).trim() && ++turn.actionsOnly >= 2) turn.release();
        }
        return origAdd.call(this, name, content);
    };

    // 1b. Skill library: code that worked is kept and offered again for similar tasks.
    if (Coder && cfg.skills.enabled && !Coder.prototype.generateCode.__juniper) {
        const origGen = Coder.prototype.generateCode;
        Coder.prototype.generateCode = async function (...args) {
            const task = this.agent?.juniperCodeTask || '';
            const result = await origGen.apply(this, args);
            try {
                if (typeof result === 'string' && task) {
                    const s = state.skillLib?.learn(task, result);
                    if (s) console.log(`[juniper] skill library: kept code for "${s.task.slice(0, 60)}"`);
                    if (/^Code generation failed/.test(result))
                        state.failures?.record({ kind: 'code', what: `the code for "${task.slice(0, 80)}" failed every try`, doing: 'writing code' });
                }
            } catch (err) { console.warn('[juniper] skill library error:', err.message); }
            return result;
        };
        Coder.prototype.generateCode.__juniper = true;
    }

    // 2. Prompt: what he learned in his dreams, and how Discord works.
    const origReplace = Prompter.prototype.replaceStrings;
    Prompter.prototype.replaceStrings = async function (prompt, ...rest) {
        const isConvo = prompt === this.profile.conversing;
        const isCoding = prompt === this.profile.coding;
        // A fresh look around (reused until he walks 6 blocks or 20 s pass).
        const senses = isConvo && cfg.senses?.enabled !== false && this.agent?.bot?.entity ? sensesOf(this.agent) : null;
        if (senses) { try { await senses.refresh(); } catch { } }
        if (this.agent) this.agent.__juniperInPrompt = true;
        let out;
        try { out = await origReplace.call(this, prompt, ...rest); }
        finally { if (this.agent) this.agent.__juniperInPrompt = false; }
        if (senses?.text && typeof out === 'string' && out.includes('[[NOW]]') && !out.includes('[[LIVE]]'))
            out = out.replace('[[NOW]]', '[[NOW]]\n' + senses.text.replaceAll('$', '') + '\n[[LIVE]]');
        if (isCoding && typeof out === 'string' && state.skillLib) {
            try {
                const lib = state.skillLib.promptFor(this.agent?.juniperCodeTask || '');
                if (lib) out += '\n\n' + lib.replaceAll('$', '');
            } catch { }
        }
        if (isCoding && typeof out === 'string' && state.rules) {
            const r = state.rules.promptLine();
            if (r) out += '\n\n' + r.replaceAll('$', '');
        }
        if (isConvo && typeof out === 'string') {
            const extra = buildPromptExtra(state, cfg);
            if (extra) {
                const marker = 'Conversation Begin:';
                const i = out.lastIndexOf(marker);
                out = i >= 0 ? out.slice(0, i) + extra + '\n' + out.slice(i) : out + '\n' + extra;
            }
        }
        return out;
    };

    // 3. Replies to a Discord message go back to Discord, not game chat.
    //    Only Juniper's direct answer to Kai's message gets here: each Discord
    //    message gets one turn (see handleKaiDM), so his later self-prompted
    //    updates are routed as 'system' and stay in game.
    const origRoute = Agent.prototype.routeResponse;
    Agent.prototype.routeResponse = async function (to_player, message) {
        if (to_player === DISCORD_SOURCE) {
            if (this.shut_up) return;
            if (/^\*.* used \w+\*$/.test(String(message || '').trim())) return; // "*Kai (Discord) used stop*"
            const text = cleanForDiscord(message);
            if (!text) return;
            if (!claimDiscordReply(state)) { console.log('[juniper] already answered this Discord message, not sending:', text); return; }
            if (state.bridge) await state.bridge.reply(text);
            return;
        }
        return origRoute.call(this, to_player, message);
    };

    // 4. !messageKai
    let addedCommand = false;
    if (cfg.discord.enabled && typeof commands.__juniperAddCommand === 'function') {
        addedCommand = commands.__juniperAddCommand({
            name: '!messageKai',
            description: 'Send Kai a message on Discord, even when he is not in Minecraft. Use it whenever something matters to you and you want Kai to know: you finished a build, a scary night, a dream, a question. Keep it short, in your own voice.',
            params: {
                'message': { type: 'string', description: 'What you want to tell Kai.' }
            },
            perform: async function (agent, message) {
                if (!state.bridge) return 'Discord is not connected, so Kai did not get that.';
                // While answering a Discord message, this IS the answer: one reply per message.
                if (!claimDiscordReply(state)) return 'You already answered Kai on Discord, so that was not sent. Carry on.';
                return await state.bridge.sendFromJuniper(message);
            }
        });
    } else if (cfg.discord.enabled) {
        console.warn('[juniper] could not add !messageKai (loader hook missing). Discord replies still work.');
    }

    // 5. !buildBlueprint and !blueprints: plan a build first, then build it from the plan.
    state.blueprintCommands = false;
    if (cfg.blueprints.enabled && typeof commands.__juniperAddCommand === 'function') {
        let actionsList = null;
        try { ({ actionsList } = await imp(root, 'src/agent/commands/actions.js')); } catch { }
        const buildCmd = {
            name: '!buildBlueprint',
            description: 'Build something properly: first a careful plan (a blueprint), then you place it block by block from the plan, check it and fix mistakes. ' +
                'Use this for every real build (a house, cottage, tower, lighthouse, shelter, bridge, farm hut...) instead of !newAction. ' +
                'Describe what you want in your own words, or give the name of one of your saved blueprints to build it again or finish one that was interrupted. ' +
                'It tells you what materials to gather if you are short. Takes a while; it stops if you are attacked and carries on when you ask again.',
            params: {
                'what': { type: 'string', description: 'What to build, like "a cozy oak cottage with a lantern by the door", or the name of a saved blueprint.' }
            },
            perform: async function (agent, what) {
                const builder = await getBuilder(agent, state, cfg, root, getKey, overrides);
                let report = null;
                const res = await agent.actions.runAction('action:buildBlueprint', async () => {
                    agent.juniperBuilding = true; agent.bot.juniperBuilding = true;
                    try { report = await builder.build(what); }
                    finally { agent.juniperBuilding = false; agent.bot.juniperBuilding = false; }
                }, { timeout: cfg.blueprints.maxMinutes });
                if (res.timedout) return 'Building took a long time, so you paused. Your progress is saved; use !buildBlueprint with the same name to carry on.';
                if (res.interrupted) return;
                if (report) return report;
                return res.message || 'The build stopped. Your progress is saved.';
            }
        };
        const listCmd = {
            name: '!blueprints',
            description: 'List the blueprints you have designed and saved, and which ones are built or half built.',
            perform: async function (agent) {
                const builder = await getBuilder(agent, state, cfg, root, getKey, overrides);
                return builder.listText();
            }
        };
        const a = commands.__juniperAddCommand(buildCmd);
        const b = commands.__juniperAddCommand(listCmd);
        if (a && Array.isArray(actionsList)) actionsList.push(buildCmd); // so Mindcraft treats it as an action
        state.blueprintCommands = a && b;
        if (cfg.schematics.enabled) {
            const schemCmds = schematicCommands(state, cfg, root, getKey, overrides);
            const ok = schemCmds.map(c => commands.__juniperAddCommand(c));
            if (ok[1] && Array.isArray(actionsList)) actionsList.push(schemCmds[1]);
            state.schematicCommands = ok.every(Boolean);
            if (cfg.schematicDownloads?.enabled !== false) {
                let dl = null;
                const getDownloader = async agent => {
                    if (dl) return dl;
                    const { SchematicDownloader } = await import('./schematic_download.js');
                    dl = new SchematicDownloader({
                        cfg: cfg.schematicDownloads, botDir: `./bots/${agent.name}`,
                        dir: cfg.schematics.folder || path.dirname(dataPath('schematics', 'x')), registry: agent.bot.registry,
                        client: overrides.researchClient || overrides.anthropicClient || trackedClient('schematic search'),
                        ...(overrides.schematicFetch ? { fetchImpl: overrides.schematicFetch, sites: overrides.schematicSites, allowHttp: true } : {}),
                    });
                    return dl;
                };
                state.getDownloader = getDownloader;
                const { downloadCommands } = await import('./schematic_download.js');
                for (const c of downloadCommands(getDownloader)) commands.__juniperAddCommand(c);
            }
        }
        // !planBuild: pick a spot first, then what to build on it.
        {
            const plan = planBuildCommand(state, {
                getBuilder: agent => getBuilder(agent, state, cfg, root, getKey, overrides),
                listSchematics: () => { try { return listSchematicsSync(cfg.schematics.folder || path.dirname(dataPath('schematics', 'x'))); } catch { return []; } },
                goTo: async (bot, x, y, z, d) => { const sk = overrides.skills || await imp(root, 'src/agent/library/skills.js'); return sk.goToPosition(bot, x, y, z, d); },
            });
            state.schematicDownloads = cfg.schematics.enabled && cfg.schematicDownloads?.enabled !== false;
            const perform = plan.perform;
            plan.perform = async function (agent) {
                let out = null;
                const res = await agent.actions.runAction('action:planBuild', async () => { out = await perform(agent); }, { timeout: 5 });
                if (res.interrupted && !res.timedout) return;
                return out || res.message;
            };
            if (commands.__juniperAddCommand(plan) && Array.isArray(actionsList)) actionsList.push(plan);
            state.planBuildCommand = true;
        }
        // He sees what is around him: !nearbyBlocks also says what is right in
        // front of him, and asked as a command it shows the wide look around.
        if (cfg.senses?.enabled !== false) {
            const nb = commands.getCommand?.('!nearbyBlocks');
            if (nb && !nb.perform.__juniper) {
                const orig = nb.perform;
                nb.perform = async function (agent, ...more) {
                    const base = await orig.call(this, agent, ...more);
                    const front = agent.bot?.entity ? frontText(agent.bot) : '';
                    if (agent.__juniperInPrompt) return front ? `${base}\n${front}` : base;
                    const senses = sensesOf(agent);
                    try { await senses.refresh(true); } catch { }
                    return [front, senses.text || base].filter(Boolean).join('\n');
                };
                nb.perform.__juniper = true;
            }
            const cb = commands.getCommand?.('!collectBlocks');
            if (cb && !cb.perform.__juniper) {
                cb.perform = collectWrapper(cb.perform, {
                    findNearest: (bot, names, dist) => {
                        const ids = names.map(n => bot.registry?.blocksByName?.[n]?.id).filter(i => i != null);
                        if (!ids.length) return null;
                        return bot.findBlock({ matching: ids, maxDistance: dist });
                    },
                    homeProtects: (agent, name) => {
                        const zone = agent.juniperHome, bot = agent.bot;
                        const bid = bot?.registry?.blocksByName?.[name]?.id;
                        if (!zone?.home || bid == null) return false;
                        try { return bot.findBlocks({ matching: [bid], maxDistance: 24, count: 40 }).some(p => zone.protects(bot.blockAt(p))); } catch { return false; }
                    },
                    senses: agent => sensesOf(agent),
                });
            }
        }
        // !placeHere: single useful blocks only, never loose building blocks.
        const placeCmd = commands.getCommand?.('!placeHere');
        if (placeCmd && !placeCmd.perform.__juniper) {
            const orig = placeCmd.perform;
            placeCmd.perform = async function (agent, type, ...more) {
                if (!placeHereAllowed(type) && !agent.juniperBuilding && !agent.juniperPracticing) return NO_LOOSE_BLOCKS;
                return orig.call(this, agent, type, ...more);
            };
            placeCmd.perform.__juniper = true;
        }
        // Point his freehand coding toward the blueprint builder for buildings.
        // !stay: capped (10 min, or 30 when Kai asked), and he still saves himself from lava, drowning or a fall.
        const stayCmd = commands.getCommand?.('!stay');
        if (stayCmd && !stayCmd.perform.__juniper) {
            // Our own action (Mindcraft's runAsAction finds its label by the original
            // perform function, so that one cannot be wrapped).
            const skillsP = overrides.skills ? Promise.resolve(overrides.skills) : imp(root, 'src/agent/library/skills.js');
            stayCmd.perform = async function (agent, seconds) {
                const heard = state.people?.lastHeard;
                const kai = heard && heard.person === 'Kai' && Date.now() - heard.at < 3 * 60_000;
                const cap = (kai ? cfg.stay.kaiMaxMinutes : cfg.stay.maxMinutes) * 60;
                const s = Number(seconds);
                const capped = !Number.isFinite(s) || s < 0 || s > cap ? cap : s;
                const sk = await skillsP;
                const r = await agent.actions.runAction('action:stay', async () => {
                    const t = setTimeout(() => { try { agent.bot.modes.unpause('self_preservation'); } catch { } }, 1500);
                    try { await sk.stay(agent.bot, capped); } finally { clearTimeout(t); }
                }, { timeout: -1, resume: false });
                if (r?.interrupted && !r?.timedout) return;
                const msg = typeof r === 'string' ? r : r?.message || '';
                return capped !== s ? `${msg} You stayed ${Math.round(capped / 60)} minutes and can go back to your own plans now.`.trim() : msg;
            };
            stayCmd.perform.__juniper = true;
            stayCmd.description = `Stay where you are for a while (at most ${cfg.stay.maxMinutes} minutes, or ${cfg.stay.kaiMaxMinutes} when Kai asks you to wait). Afterwards you go back to your own plans.`;
        }
        // !followPlayer: Mindcraft's follow is endless and comes back after every
        // interruption. When the player was out of sight it ended at once, went
        // idle and started again every second, forever (the "follow me loop").
        // Now it is capped like !stay, and it stops for good, with no comeback,
        // when the time is up or the player has been out of sight for a while.
        const followCmd = commands.getCommand?.('!followPlayer');
        if (followCmd && !followCmd.perform.__juniper) {
            const skillsP = overrides.skills ? Promise.resolve(overrides.skills) : imp(root, 'src/agent/library/skills.js');
            followCmd.perform = async function (agent, name, dist) {
                const bot = agent.bot;
                const fc = { ...DEFAULT_CONFIG.follow, ...(cfg.follow || {}) };
                const who = String(name || '').trim();
                const seen = () => bot.players?.[who]?.entity;
                if (!seen()) {
                    agent.actions.cancelResume?.();
                    return `You can't see ${who || 'them'} from here, so you aren't following. Use !goToPlayer to go find them, or carry on with your own plans.`;
                }
                const heard = state.people?.lastHeard;
                const kai = heard && heard.person === 'Kai' && Date.now() - heard.at < 3 * 60_000;
                const minutes = kai ? fc.kaiMaxMinutes : fc.maxMinutes;
                const until = Date.now() + minutes * 60_000;
                const d = Number.isFinite(Number(dist)) && Number(dist) > 0 ? Number(dist) : 3;
                const sk = await skillsP;
                let ended = null;
                const once = async () => {
                    if (ended) return;
                    if (Date.now() >= until) ended = 'time';
                    else if (!seen()) ended = 'lost';
                    if (ended) { agent.actions.cancelResume?.(); return; }
                    let lostAt = null;
                    const check = setInterval(() => {
                        if (Date.now() >= until) ended = 'time';
                        else if (!seen()) { lostAt ??= Date.now(); if (Date.now() - lostAt >= fc.lostSeconds * 1000) ended = 'lost'; }
                        else lostAt = null;
                        if (ended) { agent.actions.cancelResume?.(); agent.requestInterrupt?.() ?? (bot.interrupt_code = true); }
                    }, 1000);
                    try { await sk.followPlayer(bot, who, d); } finally { clearInterval(check); }
                    if (ended) { agent.actions.cancelResume?.(); console.log(`[juniper] stopped following ${who} (${ended === 'time' ? `${minutes} minutes are up` : 'out of sight'})`); }
                };
                const r = await agent.actions.runAction('action:followPlayer', once, { timeout: -1, resume: true });
                if (ended === 'time') return `You followed ${who} for ${minutes} minutes and stopped. Go back to your own plans, unless ${who} asks again.`;
                if (ended === 'lost') return `${who} went out of sight, so you stopped following. Use !goToPlayer if you want to find them.`;
                if (r?.interrupted && !r?.timedout) return;
                return r?.message;
            };
            followCmd.perform.__juniper = true;
            followCmd.description = `Follow a player for a while (at most ${cfg.follow?.maxMinutes ?? 10} minutes, or ${cfg.follow?.kaiMaxMinutes ?? 30} when Kai asks). You stop by yourself when the time is up or they go out of sight.`;
        }
        const newAction = commands.getCommand?.('!newAction');
        if (newAction && !newAction.perform.__juniper) {
            const origPerform = newAction.perform;
            newAction.perform = async function (agent, prompt, ...more) {
                if (codeIsABuilding(prompt) && !agent.juniperPracticing)
                    return 'You don\'t write code to make buildings. ' + NO_LOOSE_BLOCKS;
                agent.juniperCodeTask = String(prompt || '');
                return origPerform.call(this, agent, prompt, ...more);
            };
            newAction.perform.__juniper = true;
        }
        if (a && newAction && !/buildBlueprint/.test(newAction.description))
            newAction.description += ' For buildings and structures, use !buildBlueprint instead.';
    } else if (cfg.blueprints.enabled) {
        console.warn('[juniper] could not add !buildBlueprint (loader hook missing).');
    }

    // 5b. Human touches (!chat, !emote) and his home (!setHome, !home)
    if (typeof commands.__juniperAddCommand === 'function') {
        for (const cmd of [...humanCommands(), ...homeCommands(), ...stuffCommands()]) commands.__juniperAddCommand(cmd);
        if (cfg.map.enabled) for (const c of mapCommands(() => state.map, agent => {
            const h = agent.juniperHome?.home, p = agent.bot.entity?.position;
            return h && p ? [`- home at ${h.x}, ${h.y}, ${h.z} (${Math.round(Math.hypot(h.x - p.x, h.y - p.y, h.z - p.z))} blocks away)`] : [];
        })) commands.__juniperAddCommand(c);
        if (cfg.skills.enabled) commands.__juniperAddCommand({
            name: '!skills',
            description: 'See your skill library: things you wrote code for that worked, kept so you can do them again.',
            perform: async function () { return state.skillLib ? state.skillLib.listText() : 'Your skill library is empty.'; }
        });
        if (cfg.rules.enabled) for (const c of ruleCommands(() => state.rules, () => state.people, () => state.dayLog)) commands.__juniperAddCommand(c);
        if (cfg.discord.enabled && cfg.screenshots.enabled) commands.__juniperAddCommand(screenshotCommand({
            getBridge: () => state.bridge, getPeople: () => state.people, cfg: cfg.screenshots }));
        if (cfg.scaffold.enabled) commands.__juniperAddCommand(scaffoldCommand(() => state.scaffoldRun, () => state.scaffold));
        if (cfg.signs.enabled) {
            const skillsP = overrides.skills ? Promise.resolve(overrides.skills) : imp(root, 'src/agent/library/skills.js');
            let skillsMod = overrides.skills || null; skillsP.then(m => { skillsMod = m; }).catch(() => { });
            for (const c of signCommands({ getBook: () => state.signs, getSkills: () => skillsMod,
                isProtected: pos => placeGuards.some(g => g(pos)), dayLog: () => state.dayLog })) commands.__juniperAddCommand(c);
        }
        if (PLAY_ADDONS.some(k => cfg[k]?.enabled)) {
            const skillsP = overrides.skills ? Promise.resolve(overrides.skills) : imp(root, 'src/agent/library/skills.js');
            let skillsMod = overrides.skills || null; skillsP.then(m => { skillsMod = m; }).catch(() => { });
            const getHome = agent => agent.juniperHome?.home || null;
            if (cfg.trips.enabled) for (const c of tripCommands({ getLog: () => state.trips, getMap: () => state.map, getHome, getSkills: () => skillsMod,
                isProtected: block => breakGuards.some(g => g(block)), dayLog: () => state.dayLog, maxMinutes: cfg.trips.maxMinutes })) commands.__juniperAddCommand(c);
            if (cfg.farming.enabled) for (const c of farmCommands({ getBook: () => state.farm, getSkills: () => skillsMod, getHome,
                isProtectedPos: pos => placeGuards.some(g => g(pos)), isProtectedBlock: block => breakGuards.some(g => g(block)), maxMinutes: cfg.farming.maxMinutes })) commands.__juniperAddCommand(c);
            // a pen never goes over his farm or anything protected
            const onFarm = pos => !!state.farm?.plots.some(q => Math.abs(q.x - pos.x) <= 1 && Math.abs(q.z - pos.z) <= 1);
            if (cfg.animals.enabled) for (const c of animalCommands({ getPens: () => state.pens, getSkills: () => skillsMod, getHome, findSpot: findFarmSpot,
                isProtectedPos: pos => onFarm(pos) || placeGuards.some(g => g(pos)), cfg: cfg.animals })) commands.__juniperAddCommand(c);
            if (cfg.magic.enabled) for (const c of magicCommands({ getSkills: () => skillsMod, cfg: cfg.magic })) commands.__juniperAddCommand(c);
            if (cfg.nether.enabled) for (const c of netherCommands({ getLog: () => state.nether, getSkills: () => skillsMod, getMap: () => state.map,
                isProtectedPos: pos => onFarm(pos) || placeGuards.some(g => g(pos)), cfg: cfg.nether })) commands.__juniperAddCommand(c);
            if (cfg.mining.enabled) for (const c of miningCommands({ getBook: () => state.mines, getSkills: () => skillsMod,
                isProtectedPos: (pos, block) => onFarm(pos) || breakGuards.some(g => g(block || { position: pos, name: 'stone' })), cfg: cfg.mining })) commands.__juniperAddCommand(c);
            if (cfg.combat.enabled) for (const c of combatCommands({ cfg: cfg.combat })) commands.__juniperAddCommand(c);
            if (cfg.fortress.enabled) for (const c of fortressCommands({ getSkills: () => skillsMod, getMap: () => state.map,
                shoot: cfg.combat.enabled ? (agent, name, n) => shootAt(agent, name, n, { interrupted: () => !!agent.bot.interrupt_code }) : null, cfg: cfg.fortress })) commands.__juniperAddCommand(c);
            if (cfg.trials.enabled) for (const c of trialCommands({ getSkills: () => skillsMod, getMap: () => state.map, cfg: cfg.trials })) commands.__juniperAddCommand(c);
            const notOnBase = pos => onFarm(pos) || placeGuards.some(g => g(pos));
            if (cfg.villages.enabled) for (const c of villageCommands({ getSkills: () => skillsMod, isProtectedPos: notOnBase, cfg: cfg.villages })) commands.__juniperAddCommand(c);
            if (cfg.homeLife.enabled) for (const c of homeLifeCommands({ getSkills: () => skillsMod, isProtectedPos: notOnBase, cfg: cfg.homeLife })) commands.__juniperAddCommand(c);
            if (cfg.redstone.enabled) for (const c of redstoneCommands({ getSkills: () => skillsMod, getNetherLog: () => state.nether, getMap: () => state.map, getHome, isProtectedPos: notOnBase, cfg: cfg.redstone })) commands.__juniperAddCommand(c);
            const shootOne = cfg.combat.enabled ? (agent, target, n, o = {}) => shootEntity(agent, target, n, { interrupted: () => !!agent.bot.interrupt_code, ...o }) : null;
            if (cfg.end.enabled) for (const c of endCommands({ getSkills: () => skillsMod, getMap: () => state.map, isProtectedPos: notOnBase, cfg: cfg.end, shoot: shootOne })) commands.__juniperAddCommand(c);
            if (cfg.late.enabled) for (const c of lateCommands({ getSkills: () => skillsMod, getHome, isProtectedPos: notOnBase, shoot: shootOne, cfg: cfg.late,
                getPortals: () => (state.nether?.data?.links || []).map(l => l.nether) })) commands.__juniperAddCommand(c);
        }
        if (cfg.people.enabled) commands.__juniperAddCommand({
            name: '!people',
            description: 'See who you have chatted with and what you remember about each of them.',
            perform: async function (agent) {
                if (!state.people) return 'You have not chatted with anyone yet.';
                return state.people.listText();
            }
        });
    }

    // 6. Start everything once the bot has spawned.
    const origStart = Agent.prototype.startEvents;
    Agent.prototype.startEvents = function (...args) {
        try { installVelocityFix(this.bot); installMovementGuard(this.bot); installChatChecksumFix(this.bot); } catch { } // no-op if already on
        const result = origStart.apply(this, args);
        if (!state.agent) {
            state.agent = this;
            startAddons(this, state, cfg, root, getKey, addedCommand, overrides).catch(err =>
                console.error('[juniper] add-on start error:', err));
        }
        return result;
    };

    console.log('[juniper] add-ons installed');
    return state;
}

async function startAddons(agent, state, cfg, root, getKey, addedCommand, overrides) {
    const botDir = `./bots/${agent.name}`;
    try {
        applySmoothMotion(agent.bot);
        agent.juniperChatBudget = new ChatBudget();
        installSocialCues(agent);
        startLookingAround(agent);
        await installHomeZone(agent, botDir);
        installServerLink(agent, botDir);
        installStuff(agent, botDir);
    } catch (err) { console.warn('[juniper] human touches error:', err.message); }
    if (cfg.schematics.enabled) {
        try {
            const { listSchematics } = await import('./schematic.js');
            state.schematicsAvailable = listSchematics(cfg.schematics.folder || path.dirname(dataPath('schematics', 'x'))).length > 0;
        } catch { }
    }
    state.lessons = new Lessons(botDir, cfg.dreams.maxLessons);
    if (!state.dayLog) state.dayLog = new DayLog(botDir);
    try {
        if (cfg.skills.enabled) state.skillLib = new SkillLibrary(botDir, cfg.skills);
        if (cfg.failures.enabled) {
            state.failures = new Failures(botDir, { dayLog: state.dayLog });
            installFailureWatch(agent, state.failures, overrides.modes || juniperModesRef);
        }
        if (cfg.map.enabled) {
            state.map = new MapMemory(botDir, cfg.map);
            startMapMemory(agent, state.map, { dayLog: state.dayLog });
        }
        if (cfg.rules.enabled) state.rules = new KaiRules(botDir, cfg.rules);
        if (cfg.signs.enabled) state.signs = new SignBook(botDir, cfg.signs);
        if (cfg.farming.enabled) state.farm = new FarmBook(botDir, cfg.farming);
        if (cfg.animals.enabled) {
            state.pens = new PenBook(botDir);
            spareAnimals(overrides.modes || juniperModesRef, { getPens: () => state.pens, getHome: a => a.juniperHome?.home || null });
        }
        if (cfg.magic.enabled) state.magic = true;
        if (cfg.nether.enabled) state.nether = new NetherLog(botDir);
        if (cfg.mining.enabled) state.mines = new MineBook(botDir);
        if (cfg.combat.enabled) {
            const safe = fn => { try { return fn(); } catch (err) { console.warn('[juniper] combat setup:', err.message); return () => { }; } };
            state.combatStops = [
                safe(() => installGearCheck(agent, { everySeconds: cfg.combat.gearEverySeconds })),
                cfg.combat.shield ? safe(() => installShieldGuard(agent)) : () => { },
                cfg.combat.waterLanding && typeof agent.bot?.on === 'function' ? safe(() => installWaterLanding(agent)) : () => { },
            ];
        }
        if (cfg.trips.enabled) {
            state.trips = new TripLog(botDir, cfg.trips);
            installTrips(agent, state.trips, { getHome: () => agent.juniperHome?.home || null, dayLog: state.dayLog });
        }
        if (cfg.scaffold.enabled) {
            state.scaffold = new ScaffoldTracker(botDir, cfg.scaffold);
            const skillsLib = overrides.skills || await imp(root, 'src/agent/library/skills.js');
            state.scaffoldRun = installScaffoldCleanup(agent, state.scaffold, {
                isProtected: block => breakGuards.some(g => g(block)),
                // not while someone is talking to him
                quiet: () => !state.people?.lastHeard || Date.now() - state.people.lastHeard.at > 30_000,
                pickup: bot => skillsLib.pickupNearbyItems?.(bot),
                sweepCenter: () => agent.juniperHome?.home || null,
            });
        }
        if (cfg.practice.enabled) {
            const skillsLib = overrides.skills || await imp(root, 'src/agent/library/skills.js');
            // practice runs are not his real life: no lessons from them, nothing for his map
            if (state.failures) { const rec = state.failures.record.bind(state.failures); state.failures.record = (...a) => (agent.juniperPracticing ? null : rec(...a)); }
            if (state.map) { const scan = state.map.scan.bind(state.map); state.map.scan = (...a) => (agent.juniperPracticing ? [] : scan(...a)); }
            state.stopPractice = startPracticeWatch(() => agent, () => ({
                skills: skillsLib, tracker: state.scaffold,
                tidy: state.scaffoldRun ? opts => state.scaffoldRun(opts) : undefined,
            }));
        }
        if (cfg.ladder.enabled) {
            state.ladder = new GoalLadder(botDir);
            const check = () => {
                try {
                    const inv = {};
                    for (const it of agent.bot.inventory?.items?.() || []) inv[it.name] = (inv[it.name] || 0) + it.count;
                    const fresh = state.ladder.update({ inv, advancements: agent.juniperServer?.earned || [], dimension: agent.bot.game?.dimension });
                    for (const r of fresh) {
                        state.dayLog?.record('system', `Juniper reached a new step on his long road: ${r.title}.`);
                        console.log(`[juniper] long road: reached ${r.title}`);
                    }
                } catch (err) { console.warn('[juniper] goal ladder error:', err.message); }
            };
            check();
            const t = setInterval(check, cfg.ladder.checkSeconds * 1000); t.unref?.();
            agent.bot.once('end', () => clearInterval(t));
        }
    } catch (err) { console.warn('[juniper] learning add-ons error:', err.message); }

    let dreamer = null;
    if (cfg.dreams.enabled) {
        dreamer = new Dreamer({
            agent, cfg: cfg.dreams, dayLog: state.dayLog, lessons: state.lessons, botDir,
            getKey, client: overrides.anthropicClient || trackedClient('dream')
        });
        // After each dream, sort his chat notes about people too.
        const origDream = dreamer._dream.bind(dreamer);
        dreamer._dream = async (...a) => {
            const r = await origDream(...a);
            if (r) state.failures?.markSlept(); // the dream folded them into his lessons
            if (state.people) state.people.summarizeAll().catch(() => { });
            return r;
        };
    }

    if (cfg.bedtime.enabled) {
        const skills = overrides.skills || await imp(root, 'src/agent/library/skills.js');
        const world = overrides.world || await imp(root, 'src/agent/library/world.js');
        state.sleeper = new Sleeper({ agent, cfg: cfg.bedtime, dreamer, skills, world, botDir,
            canMessageKai: () => !!(state.bridge && state.bridge.ready) });
        state.sleeper.start();
    }

    // Keep him going: ideas when a step had no command, and a restart when he
    // has stood around with nothing going on.
    if (cfg.keepBusy?.enabled !== false) {
        const bot = agent.bot;
        agent.juniperIdleIdea = () => {
            let halfBuilt = false;
            try { halfBuilt = !!state.builder && Object.values(state.builder.store.builds()).some(r => r.status === 'building'); } catch { }
            return idleIdea({ bot, halfBuilt, hungry: (bot.food ?? 20) < 8, night: !!state.sleeper?.isNight?.() });
        };
        const keep = new KeepBusy(agent, {
            idleSeconds: cfg.keepBusy?.idleSeconds || 25,
            blocked: () => {
                if (agent.juniperPaused || agent.juniperPracticing || agent.shut_up) return true;
                const sl = state.sleeper;
                if (sl && (sl.busy || sl.night?.slept)) return true;
                const heard = state.people?.lastHeard;
                return !!heard && Date.now() - heard.at < 20_000;   // someone is talking with him
            },
        });
        state.keepBusy = keep;
        setInterval(() => { try { keep.tick(); } catch (err) { console.warn('[juniper] keep busy:', err.message); } }, 5000).unref?.();
    }
    // Get him unstuck while he walks somewhere.
    if (cfg.stuck?.enabled !== false) {
        const bot = agent.bot;
        const watch = new StuckWatch(bot, {
            canDig: () => !agent.juniperBuilding,
            paused: () => !!(agent.juniperPaused || agent.juniperPracticing),
            onGiveUp: ({ target, seconds }) => {
                try { bot.output = (bot.output || '') + GAVE_UP(target) + '\n'; } catch { }
                try {
                    const p = bot.entity.position;
                    state.failures?.record({ kind: 'stuck', what: `you got stuck for ${seconds} seconds on the way to ${Math.round(target.x)} ${Math.round(target.z)} and gave up on it`,
                        doing: agent.actions?.currentActionLabel?.replace(/^action:/, '') || '', where: { x: Math.round(p.x), y: Math.round(p.y), z: Math.round(p.z), dimension: String(bot.game?.dimension || 'overworld').replace(/^minecraft:/, '') } });
                } catch { }
            },
        });
        state.stuckWatch = watch;
        setInterval(() => { watch.tick().catch(() => { }); }, 1000).unref?.();
    }

    if (cfg.discord.enabled) {
        // Discord runs as its own service (juniper-discord); Juniper talks to it
        // over localhost. The bot token lives only with that service.
        if (!/^\d{15,22}$/.test(String(cfg.discord.kaiUserId || ''))) {
            console.warn('[juniper] discord.kaiUserId is missing in config.json, Discord is off.');
        } else {
            const { DiscordBridge } = await import('./discord_bridge.js');
            const { DiscordHttpLink } = await import('../discord_http.js');
            state.bridge = new DiscordBridge({ agent, cfg: cfg.discord, token: null,
                workerFactory: overrides.discordWorkerFactory || (() => new DiscordHttpLink()),
                onKaiMessage: (text, release, file) => handleKaiDM(agent, state, text, release, file) });
            state.bridge.start();
            state.discordCommand = addedCommand;
        }
    }
}

// The builder is made the first time he uses it (the bot and its block data exist by then).
async function getBuilder(agent, state, cfg, root, getKey, overrides) {
    if (state.builder && state.builder.agent === agent && state.builder.bot === agent.bot) return state.builder;
    const req = createRequire(path.join(root, 'package.json'));
    const [{ Builder }, { Designer }] = await Promise.all([import('./builder.js'), import('./designer.js')]);
    const skills = overrides.skills || await imp(root, 'src/agent/library/skills.js');
    const world = overrides.world || await imp(root, 'src/agent/library/world.js');
    let getRecipes = null;
    try { ({ getItemCraftingRecipes: getRecipes } = await imp(root, 'src/utils/mcdata.js')); } catch { }
    const bot = agent.bot;
    const pf = overrides.pathfinder || req('mineflayer-pathfinder');
    const Vec3 = req('vec3').Vec3 || req('vec3');
    let makeItem = null;
    try {
        const Item = req('prismarine-item')(bot.registry);
        makeItem = (name, count) => new Item(bot.registry.itemsByName[name].id, count);
    } catch { }
    const botDir = `./bots/${agent.name}`;
    if (!state.dayLog) state.dayLog = new DayLog(botDir);
    const designer = new Designer({ cfg: cfg.blueprints, getKey, client: overrides.anthropicClient || trackedClient('blueprint'), registry: bot.registry });
    state.builder = new Builder({
        agent, cfg: cfg.blueprints, designer, store: new BlueprintStore(botDir), dayLog: state.dayLog,
        lessons: state.lessons, skills, world, Vec3, pf, makeItem, getRecipes,
        researcher: cfg.research.enabled ? new Researcher({ cfg: cfg.research, botDir,
            client: overrides.researchClient || overrides.anthropicClient || trackedClient('research') }) : null
    });
    state.builder.spotHint = () => keptSpot(state, agent.bot);
    return state.builder;
}

// !schematics and !buildSchematic: build ready-made schematic files Kai puts in
// data/schematics/ (.schem or .litematic). The files are only read as data.
function schematicCommands(state, cfg, root, getKey, overrides) {
    const folder = () => cfg.schematics.folder || path.dirname(dataPath('schematics', 'x'));
    const lib = () => import('./schematic.js');
    return [{
        name: '!schematics',
        description: 'List the schematic files (ready-made builds) Kai put on the server for you, and which ones you have built.',
        perform: async function (agent) {
            const { listSchematics } = await lib();
            const files = listSchematics(folder());
            state.schematicsAvailable = files.length > 0;
            if (!files.length) return 'There are no schematic files yet. Kai can put .schem or .litematic files in the schematics folder on the server.';
            const builder = await getBuilder(agent, state, cfg, root, getKey, overrides);
            const bps = builder.store.list().filter(b => b.source?.type === 'schematic');
            const builds = builder.store.builds();
            return 'Schematic files:\n' + files.map(f => {
                const bp = bps.find(b => b.source.file === f.file);
                const r = bp && builds[bp.id];
                const st = r?.status === 'done' ? 'built' : r?.status === 'building' ? 'half built' : 'not built yet';
                return `- ${f.file} (${Math.ceil(f.bytes / 1024)} KB): ${st}`;
            }).join('\n');
        }
    }, {
        name: '!buildSchematic',
        description: 'Build one of the schematic files Kai put on the server, block for block, the same careful way as !buildBlueprint (it finds a flat spot, tells you what materials you need, and keeps your progress). Use !schematics to see the names.',
        params: { 'name': { type: 'string', description: 'The schematic file name, like "lighthouse" for lighthouse.schem.' } },
        perform: async function (agent, name) {
            const { importSchematic } = await lib();
            const builder = await getBuilder(agent, state, cfg, root, getKey, overrides);
            let imp;
            try { imp = await importSchematic(folder(), name, agent.bot.registry, builder.store, cfg.schematics); }
            catch (err) { return `You couldn't read that schematic: ${err.message}`; }
            if (imp.error) return imp.error;
            state.schematicsAvailable = true;
            let report = null;
            const res = await agent.actions.runAction('action:buildSchematic', async () => {
                agent.juniperBuilding = true; agent.bot.juniperBuilding = true;
                try { report = await builder.build(imp.blueprint.id); }
                finally { agent.juniperBuilding = false; agent.bot.juniperBuilding = false; }
            }, { timeout: cfg.blueprints.maxMinutes });
            const skipped = imp.problems?.length ? ` (left out: ${imp.problems.slice(0, 3).join('; ')})` : '';
            if (res.timedout) return 'Building took a long time, so you paused. Your progress is saved; use !buildSchematic with the same name to carry on.';
            if (res.interrupted) return;
            if (report) return report + skipped;
            return res.message || 'The build stopped. Your progress is saved.';
        }
    }];
}

// While Juniper answers one Discord message, only his first reply goes out
// (words or !messageKai), so Kai never gets two answers to one message.
export function claimDiscordReply(state) {
    const turn = state.discordTurn;
    if (!turn) return true;
    if (turn.replied) return false;
    turn.replied = true;
    turn.release();
    return true;
}

// One Discord message from Kai = one turn for Juniper. Mindcraft would
// otherwise keep looping with Kai as the listener (max_commands -1), sending
// every later update to Discord and blocking Kai's next message.
async function handleKaiDM(agent, state, text, release, file = null) {
    if (file) text = await takeSentSchematic(state, file, text, agent);
    const turn = { replied: false, release, actionsOnly: 0 };
    state.discordTurn = turn;
    try {
        await agent.handleMessage(DISCORD_SOURCE, text, 1);
    } finally {
        if (state.discordTurn === turn) state.discordTurn = null;
        if (!turn.replied) console.log('[juniper] answered Kai on Discord without words, so nothing was sent there');
        release();
    }
}

// A schematic Kai attached on Discord: read it as data and keep it if it is a
// build he can use. Juniper hears what happened in the same message.
export async function takeSentSchematic(state, file, text = '', agent = state.agent) {
    let line;
    try {
        const dl = state.getDownloader ? await state.getDownloader(agent) : null;
        if (!dl) line = `(Kai sent you a schematic file, ${file.name}, but schematics are turned off, so you couldn't keep it.)`;
        else {
            const r = await dl.keepFile(Buffer.from(String(file.data || ''), 'base64'), String(file.name || 'schematic'), { from: 'Discord' });
            if (r.error) line = `(Kai sent you a schematic file on Discord, but you couldn't use it: ${r.error})`;
            else {
                const sz = r.size?.w ? ` It is ${r.size.w} x ${r.size.l} and ${r.size.h} tall, ${r.blocks} blocks.` : '';
                line = `(Kai sent you a schematic file on Discord and you saved it as ${r.file}.${sz} You can build it with !buildSchematic("${path.basename(r.file, path.extname(r.file))}") or pick it in !planBuild.)`;
            }
        }
    } catch (err) { line = `(Kai sent you a schematic file on Discord, but you couldn't read it: ${err.message})`; }
    console.log('[juniper]', line);
    return /^\(Kai sent you a schematic file on Discord: /.test(text) || !text ? line : `${text}\n${line}`;
}

function buildPromptExtra(state, cfg) {
    const parts = [];
    const serverLines = state.agent?.juniperServer?.promptLines?.() || [];
    const chestLine = state.agent?.juniperChests?.promptLine?.(state.agent?.bot?.entity?.position);
    if (chestLine) serverLines.push(chestLine);
    const bot = state.agent?.bot;
    const mapLine = state.map?.promptLine(bot?.entity?.position, bot?.game?.dimension, { home: state.agent?.juniperHome?.home });
    if (mapLine) serverLines.push(mapLine);
    if (serverLines.length) parts.push(serverLines.join('\n'));
    const rules = state.rules?.promptLine();
    if (rules) parts.push(rules);
    if (state.rules) parts.push(TEACH_HINT);
    const scaf = state.scaffold?.promptLine(bot?.entity?.position, bot?.game?.dimension);
    if (scaf) parts.push(scaf);
    if (state.signs) parts.push(SIGN_HINT);
    if (state.trips) {
        parts.push(TRIP_HINT);
        const trip = state.trips.promptLine(bot?.entity?.position, state.agent?.juniperHome?.home);
        if (trip) parts.push(trip);
    }
    if (state.farm) {
        parts.push(FARM_HINT);
        try { const farm = state.farm.promptLine(bot); if (farm) parts.push(farm); } catch { }
    }
    if (state.pens) {
        parts.push(ANIMAL_HINT);
        try { const pen = state.pens.promptLine(bot); if (pen) parts.push(pen); } catch { }
    }
    // these two only when they could matter, to keep his prompt short
    const has = n => !!bot?.inventory?.items?.().some(i => i.name === n);
    if (state.magic && bot && ((bot.experience?.level ?? 0) >= 1 || ['lapis_lazuli', 'nether_wart', 'glass_bottle', 'enchanted_book'].some(has))) {
        parts.push(MAGIC_HINT);
        const xp = magicPromptLine(bot);
        if (xp) parts.push(xp);
    }
    if (state.mines && bot) {
        const deep = (bot.entity?.position?.y ?? 64) < 20;
        if (deep || (['iron_pickaxe', 'diamond_pickaxe', 'netherite_pickaxe'].some(has) && has('torch'))) parts.push(MINING_HINT);
        try { const m = state.mines.promptLine(bot.entity?.position, bot.game?.dimension); if (m) parts.push(m); } catch { }
    }
    if (state.combatStops && bot && ['bow', 'crossbow', 'shield', 'water_bucket'].some(has)) parts.push(COMBAT_HINT);
    const near = (names, r = 32) => !!bot?.entities && Object.values(bot.entities).some(e => e?.position && names.includes(e.name) && e.position.distanceTo(bot.entity.position) <= r);
    if (bot && cfg.villages?.enabled !== false && (near(['villager', 'zombie_villager', 'pillager', 'vindicator']) || has('iron_block') && has('carved_pumpkin'))) parts.push(VILLAGE_HINT);
    if (bot && cfg.homeLife?.enabled !== false && (bot.inventory.items().some(i => /^music_disc_|_dye$|^brush$|^writable_book$|^book$|^compass$|^glass_bottle$|^paper$/.test(i.name)) || near(['sheep'], 12))) parts.push(HOME_LIFE_HINT);
    if (bot && cfg.redstone?.enabled !== false && (bot.inventory.items().some(i => /redstone|^rail$|powered_rail|minecart|sugar_cane|pressure_plate|^lever$/.test(i.name)) || (state.nether?.data?.links?.length || 0) > 0)) parts.push(REDSTONE_HINT);
    if (bot && cfg.late?.enabled !== false && (['wither_skeleton_skull', 'nether_star', 'beacon', 'totem_of_undying', 'trident', 'armadillo_scute', 'heart_of_the_sea'].some(has) || near(['armadillo', 'axolotl', 'happy_ghast', 'drowned', 'wither'], 24))) parts.push(LATE_HINT);
    if (bot && cfg.end?.enabled !== false && (String(bot.game?.dimension || '').includes('end') || ['ender_eye', 'ender_pearl', 'blaze_rod', 'shulker_shell', 'elytra'].some(has) || state.map?.has?.('end portal', 'overworld'))) parts.push(END_HINT);
    if (bot && cfg.trials?.enabled !== false && (['trial_key', 'ominous_trial_key', 'heavy_core', 'breeze_rod'].some(has) || state.map?.has?.('trial chamber', 'overworld'))) parts.push(TRIAL_HINT);
    if (state.nether && bot) {
        const inNether = String(bot.game?.dimension || '').includes('nether');
        if (inNether || ['obsidian', 'flint_and_steel', 'fire_charge'].some(has) || state.nether.data.trips) parts.push(NETHER_HINT);
        if (cfg.fortress?.enabled !== false && (inNether || ['ancient_debris', 'netherite_scrap', 'netherite_ingot', 'netherite_upgrade_smithing_template'].some(has))) parts.push(FORTRESS_HINT);
        try { const n = state.nether.promptLine(bot.entity?.position, bot.game?.dimension); if (n) parts.push(n); } catch { }
    }
    const trouble = state.failures?.promptLine();
    if (trouble) parts.push(trouble);
    if (state.ladder) parts.push(state.ladder.promptLine());
    const lessons = state.lessons ? state.lessons.list() : [];
    if (lessons.length) {
        parts.push('Things you have figured out (you sort these out in your sleep, so trust them):\n' +
            lessons.map(l => '- ' + l).join('\n'));
    }
    if (state.bridge?.ready && state.discordCommand) {
        parts.push(`Kai can also talk to you on Discord. Messages from "${DISCORD_SOURCE}" come from there, and your plain replies to them go back to him on Discord. When Kai writes to you there, always answer him in words first, even if you also use a command. Your other thoughts and updates stay in the game. To reach Kai yourself, use !messageKai("..."). Do it whenever you want, when something matters to you. Keep Discord messages short.`);
        if (cfg.screenshots.enabled) parts.push(SCREENSHOT_HINT);
    }
    if (state.blueprintCommands) {
        parts.push('Building is what you love most, and you do it like a real builder, never by putting loose blocks down here and there. ' +
            (state.planBuildCommand ? 'When you feel like building: 1) use !planBuild, which finds a good flat, open spot near your home and shows what you could build there; 2) pick one thing: a schematic, one of your designs, or a new design in your style; 3) gather what it says you need; 4) build it with !buildSchematic or !buildBlueprint, using the same name again until it is finished. ' : 'For any real build, use !buildBlueprint("what you want"). ') +
            'Finish a half-built build before you start a new one. !buildBlueprint plans the build properly first, then places every block from the plan and fixes mistakes. Never build with !placeHere or !newAction: by hand you only place single useful blocks (a torch, chest, crafting table, furnace, bed) and pillars you take down after. Use !blueprints to see your saved designs.');
    }
    if (state.schematicCommands && state.schematicsAvailable) {
        parts.push('Kai can put schematic files (ready-made builds) on the server for you. !schematics lists them, and !buildSchematic("name") builds one block for block.');
    }
    if (state.schematicCommands && cfg.schematicDownloads?.enabled !== false) {
        parts.push('When you want a big ready-made build, you can find one with !findSchematicsOnline("what") and fetch it with !downloadSchematic("address"), a few a day. Designing your own is still your favourite.');
    }
    // What he remembers about the person he is talking with right now.
    const heard = state.people?.lastHeard;
    if (heard && Date.now() - heard.at < 10 * 60_000) {
        const mem = state.people.promptFor(heard.person);
        if (mem) parts.push(mem);
    }
    // Strip '$' so nothing here is mistaken for a prompt placeholder.
    return parts.join('\n\n').replaceAll('$', '');
}
