let suppressNoDomainWarning = true;

const commandList = [{ name: '!stop' }, { name: '!goal' }];
const commandMap = {};
for (let command of commandList) {
    commandMap[command.name] = command;
}

export function getCommand(name) {
    return commandMap[name];
}
export function listNames() { return commandList.map(c => c.name); }
