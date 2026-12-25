import {inviteCommand} from './auth/operator.ts';
import {loadConfig} from './config.ts';
import {startService} from './http/server.ts';

// `main.ts invite [hours]` asks the service that is already running for an invitation.
if (process.argv[2] === 'invite') {
  process.exit(await inviteCommand(process.env['PGS_OPERATOR_SOCKET'], process.argv[3]));
}

const config = loadConfig();
const service = startService(config);

console.log(`service listening on ${service.url} with ${config.workers} workers`);
if (config.signIn !== undefined && config.operatorSocket === undefined) {
  console.log('PGS_OPERATOR_SOCKET is not set, so no invitation can be created and nobody new can sign in');
}
if (config.planetData === undefined) {
  console.log('PGS_PLANET_DATA is not set, so there is no planet to generate anything of');
}
console.log(`  GET  ${service.url}/health`);
console.log(`  POST ${service.url}/worlds`);
console.log(`  GET  ${service.url}/products?key=…`);
console.log(`  POST ${service.url}/edits`);
console.log(`  GET  ${service.url}/events?worldId=…`);
console.log(`  POST ${service.url}/jobs`);

let stopping = false;
const shutdown = (): void => {
  if (stopping) return;
  stopping = true;
  void service.stop().then(() => process.exit(0));
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
