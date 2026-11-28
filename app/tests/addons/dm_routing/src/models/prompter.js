export class Prompter {
    constructor(profile) { this.profile = profile; }
    async replaceStrings(prompt, messages) { return prompt.replace('$MEMORY', 'mem'); }
}
