const { DiscordBridge } = await import(process.argv[2] + '/discord_bridge.js');
const br = new DiscordBridge({ agent: {}, cfg: { kaiUserId: '123456789012345678' }, token: 'AAAAAAAAAAAAAAAAAAAAAAAA.BBBBBB.CCCCCCCCCCCCCCCCCCCCCCCCCCC' });
br.start();
await new Promise(r => setTimeout(r, 4000));
console.log('ready', br.ready, 'stopped', br.stopped, 'worker alive', !!br.worker);
br.stop(); process.exit(0);
