import {loadConfig} from './config.ts';
import {startService} from './http/server.ts';

const config = loadConfig();
const service = startService(config);

console.log(`service listening on ${service.url} with ${config.workers} workers`);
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
