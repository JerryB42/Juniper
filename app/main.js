import * as Mindcraft from './src/mindcraft/mindcraft.js';
import settings from './settings.js';
import yargs from 'yargs';
import { hideBin } from 'yargs/helpers';
import { readFileSync, existsSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { DATA_DIR } from './src/juniper/paths.js';

const APP_ROOT = path.dirname(fileURLToPath(import.meta.url));
process.chdir(DATA_DIR); // bots/, keys.json and memory all live in the data folder

// <data>/settings.json overrides the defaults in settings.js (written by the installer)
const localSettings = path.join(DATA_DIR, 'settings.json');
if (existsSync(localSettings)) {
    try { Object.assign(settings, JSON.parse(readFileSync(localSettings, 'utf8'))); }
    catch (err) { console.error('settings.json in the data folder is not valid JSON, using defaults:', err.message); }
}

function parseArguments() {
    return yargs(hideBin(process.argv))
        .option('profiles', {
            type: 'array',
            describe: 'List of agent profile paths',
        })
        .option('task_path', {
            type: 'string',
            describe: 'Path to task file to execute'
        })
        .option('task_id', {
            type: 'string',
            describe: 'Task ID to execute'
        })
        .help()
        .alias('help', 'h')
        .parse();
}
const args = parseArguments();
if (args.profiles) {
    settings.profiles = args.profiles;
}
if (args.task_path) {
    let tasks = JSON.parse(readFileSync(args.task_path, 'utf8'));
    if (args.task_id) {
        settings.task = tasks[args.task_id];
        settings.task.task_id = args.task_id;
    }
    else {
        throw new Error('task_id is required when task_path is provided');
    }
}

// these environment variables override certain settings
if (process.env.MINECRAFT_PORT) {
    settings.port = process.env.MINECRAFT_PORT;
}
if (process.env.MINDSERVER_PORT) {
    settings.mindserver_port = process.env.MINDSERVER_PORT;
}
if (process.env.PROFILES && JSON.parse(process.env.PROFILES).length > 0) {
    settings.profiles = JSON.parse(process.env.PROFILES);
}
if (process.env.INSECURE_CODING) {
    settings.allow_insecure_coding = true;
}
if (process.env.BLOCKED_ACTIONS) {
    settings.blocked_actions = JSON.parse(process.env.BLOCKED_ACTIONS);
}
if (process.env.MAX_MESSAGES) {
    settings.max_messages = process.env.MAX_MESSAGES;
}
if (process.env.NUM_EXAMPLES) {
    settings.num_examples = process.env.NUM_EXAMPLES;
}
if (process.env.LOG_ALL) {
    settings.log_all_prompts = process.env.LOG_ALL;
}
if (process.env.SETTINGS_JSON) {
    try {
        Object.assign(settings, JSON.parse(process.env.SETTINGS_JSON));
    } catch (err) {
        console.error("Failed to parse environment variable for SETTINGS_JSON:", err);
    }
}


Mindcraft.init(false, settings.mindserver_port, settings.auto_open_ui);

// A profile path is looked up in the data folder first, then in the app's profiles/ folder.
function resolveProfile(p) {
    const inData = path.resolve(DATA_DIR, p);
    if (existsSync(inData)) return inData;
    return path.resolve(APP_ROOT, 'profiles', path.basename(p));
}

for (let profile of settings.profiles) {
    const profile_json = JSON.parse(readFileSync(resolveProfile(profile), 'utf8'));
    // <data>/profile.local.json can change any profile field without touching the app
    const localProfile = path.join(DATA_DIR, 'profile.local.json');
    if (existsSync(localProfile)) {
        try { Object.assign(profile_json, JSON.parse(readFileSync(localProfile, 'utf8'))); }
        catch (err) { console.error('profile.local.json is not valid JSON, ignoring it:', err.message); }
    }
    settings.profile = profile_json;
    Mindcraft.createAgent(settings);
}