// Juniper has no voice output on the server (no speakers there).
// Kept as a no-op so the rest of the agent code stays unchanged.
export function speak(text) {
    if (process.env.JUNIPER_DEBUG_SPEAK) console.log('[speak]', text);
}
