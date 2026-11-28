import { readFileSync } from 'fs';
let keys = {};
try { keys = JSON.parse(readFileSync('./keys.json', 'utf8')); } catch {}
export function getKey(name) {
    let key = keys[name] || process.env[name];
    if (!key) throw new Error(`API key "${name}" not found`);
    return key;
}
