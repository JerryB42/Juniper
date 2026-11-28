// Shared bits for the Discord add-on (kept separate so they load without discord.js).
export const DISCORD_SOURCE = 'Kai (Discord)';

// Same shape Mindcraft uses to spot a command like !collectBlocks("oak_log", 10)
const COMMAND_RE = /!(\w+)(?:\(((?:-?\d+(?:\.\d+)?|true|false|"[^"]*")(?:\s*,\s*(?:-?\d+(?:\.\d+)?|true|false|"[^"]*"))*)\))?/g;

// Kai doesn't need to see raw command syntax on Discord, only the words.
export function cleanForDiscord(message) {
    if (message == null) return '';
    let text = String(message);
    text = text.replace(/\*used \w+\*/g, '');
    text = text.replace(COMMAND_RE, '');
    text = text.replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
    return text;
}

export function splitForDiscord(text, limit = 1900) {
    const chunks = [];
    let rest = text;
    while (rest.length > limit) {
        let cut = rest.lastIndexOf('\n', limit);
        if (cut < limit / 2) cut = rest.lastIndexOf(' ', limit);
        if (cut < limit / 2) cut = limit;
        chunks.push(rest.slice(0, cut).trim());
        rest = rest.slice(cut).trim();
    }
    if (rest) chunks.push(rest);
    return chunks;
}
