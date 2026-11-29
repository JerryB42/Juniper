// Keeps Juniper living his day instead of standing around.
//
// Kai: "he just stands there 60% of the time". The causes:
//  - his own thinking loop gave up for good after three replies without a
//    command (and his prompt even told him to answer with just a tab when he
//    had nothing to do), so he stood still until someone talked to him;
//  - after !endGoal, or a bedtime that didn't work out, nothing started him again;
//  - a 2 second pause after every step, on top of the thinking time.
// The thinking loop now nudges him with ideas instead of giving up, and steps
// follow each other after half a second. And this watch starts him again when
// he has been idle for a while with nothing going on: back to his goal, or,
// if that is done, on to picking his next thing.

export const NEXT_GOAL = 'Live your own day as Juniper. Pick the next thing you really want to do and set it as your goal with !goal("..."): ' +
    'finish or start a real build with !planBuild, gather wood or stone you need, mine for iron or diamonds, tend your farm and animals, explore a bit, or tidy up around your home. Then do it.';

/** One line of ideas for a step where he didn't use a command. */
export function idleIdea({ bot, halfBuilt = false, hungry = false, night = false } = {}) {
    if (hungry) return 'You are hungry: eat something with !consume, or get food first.';
    if (halfBuilt) return 'You have a half-built build: carry on with it (!planBuild tells you how).';
    if (night) return 'It is night: go to bed, or stay near light and do something safe, like crafting or sorting your chests.';
    const ideas = [
        'Start a real build with !planBuild.',
        'Gather what you will need next with !collectBlocks, like logs or stone.',
        'Go mining for iron, coal or diamonds.',
        'Look after your farm, your animals or your chests.',
        'Explore a little in a new direction with !moveAway(40) and see what is there.',
    ];
    return ideas[Math.floor(Date.now() / 60_000) % ideas.length] + ' Pick something and do it now.';
}

export class KeepBusy {
    /**
     * agent: has self_prompter, isIdle(), bot.
     * opts.blocked(): true while he must not be started (paused by Kai,
     *   practicing, asleep, talking with someone, told to be quiet).
     */
    constructor(agent, { idleSeconds = 25, blocked = () => false, nextGoal = NEXT_GOAL, log = console.log } = {}) {
        this.agent = agent;
        this.idleMs = idleSeconds * 1000;
        this.blocked = blocked;
        this.nextGoal = nextGoal;
        this.log = log;
        this.idleSince = null;
        this.lastKick = 0;
        this.kicks = 0;
    }

    tick(now = Date.now()) {
        const a = this.agent, sp = a?.self_prompter;
        if (!sp || !a.bot?.entity) return null;
        let busy = false;
        try { busy = !a.isIdle() || sp.loop_active || this.blocked(); } catch { busy = true; }
        if (busy || sp.isActive()) { this.idleSince = null; return null; }
        if (this.idleSince == null) { this.idleSince = now; return null; }
        if (now - this.idleSince < this.idleMs) return null;
        if (now - this.lastKick < 60_000) return null;
        // his loop stopped because his thinking kept failing: give it a while longer
        if (sp.stopReason === 'no-commands' && now - (sp.stoppedAt || 0) < 90_000) return null;
        this.lastKick = now;
        this.idleSince = null;
        this.kicks++;
        const secs = Math.round(this.idleMs / 1000);
        if (sp.prompt && sp.stopReason !== 'goal-done') {
            this.log(`[juniper] he stood still for ${secs}+ s, back to his goal: ${sp.prompt.slice(0, 80)}`);
            sp.start(sp.prompt);
            return 'resumed';
        }
        this.log(`[juniper] he stood still for ${secs}+ s with no goal, so he picks his next thing`);
        sp.start(this.nextGoal);
        return 'new-goal';
    }
}
