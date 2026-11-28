// Keeps Juniper from being kicked with "Chat message validation failure"
// ("Checksum mismatch on last seen update").
// On 1.21.5+ every chat message carries a one-byte checksum of the signed
// messages the client has seen, oldest first. minecraft-protocol 1.68 adds them
// up in storage order instead, which only matches the server until 20 signed
// messages have gone by and its ring buffer wraps. After that, the next thing
// Juniper says gets him kicked. It also crashes on a hidden (deleted) message.
// This recomputes the checksum the way the server does, just before sending.
const PACKETS = new Set(['chat_message', 'chat_command_signed']);

// Java's Arrays.hashCode over the signature bytes, then over the list.
function javaChecksum(signatures) {
    let list = 1;
    for (const sig of signatures) {
        let h = 1;
        for (let i = 0; i < sig.length; i++) h = (Math.imul(31, h) + ((sig[i] << 24) >> 24)) | 0;
        list = (Math.imul(31, list) + h) | 0;
    }
    const b = list & 0xff;
    return b === 0 ? 1 : b;
}

// The signatures in the order the server keeps them: oldest first, from the
// ring buffer's write position.
export function seenInServerOrder(seen) {
    const out = [];
    if (!seen) return out;
    const cap = Number(seen.capacity) || 20;
    const start = Number(seen.offset) || 0;
    for (let i = 0; i < cap; i++) {
        const e = seen[(start + i) % cap];
        const sig = e && e.signature;
        if (sig && sig.length) out.push(sig);
    }
    return out;
}

export function correctChecksum(seen) { return javaChecksum(seenInServerOrder(seen)); }

export function installChatChecksumFix(bot) {
    const client = bot?._client;
    if (!client || typeof client.write !== 'function' || bot.__juniperChatFix) return false;
    bot.__juniperChatFix = true;
    const write = client.write;
    let logged = false;
    client.write = function (name, params, ...rest) {
        if (PACKETS.has(name) && params && typeof params === 'object' && 'checksum' in params) {
            const seen = client._lastSeenMessages;
            // Only the 1.19.3+ ring buffer has an offset; leave anything else alone.
            if (seen && typeof seen.offset === 'number') {
                try {
                    const fixed = correctChecksum(seen);
                    if (fixed !== params.checksum && !logged) {
                        logged = true;
                        console.log(`[juniper] corrected a chat checksum (${params.checksum} -> ${fixed}), this used to get him kicked`);
                    }
                    params.checksum = fixed;
                } catch (err) { console.warn('[juniper] chat checksum fix error:', err.message); }
            }
        }
        return write.call(this, name, params, ...rest);
    };
    return true;
}
