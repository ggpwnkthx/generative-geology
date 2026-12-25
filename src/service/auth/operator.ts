// How an operator creates an invitation: a Unix socket beside the service, and the command that
// uses it.
//
//   PGS_OPERATOR_SOCKET=/run/planet/operator.sock bun src/service/main.ts invite [hours]
//
// The invitations are in the running service's memory, so a separate process has to ask it. A socket
// in the file system is never reachable through the proxy or the network, and only the account the
// service runs as may open it. The code goes to the terminal of whoever ran the command; the service
// prints nothing, so no log has it.
import {chmodSync, lstatSync, rmSync} from 'node:fs';
import {DEFAULT_INVITATION_TTL_MS, type InvitationStore, type NewInvitation} from './invitations.ts';

const HOUR_MS = 60 * 60 * 1000;
const MAX_HOURS = 24 * 365;

export type OperatorSocket = {stop(): Promise<void>};

export function openOperatorSocket(path: string, invitations: InvitationStore): OperatorSocket {
  removeStaleSocket(path);
  // The socket is created under this mask, so there is no moment when another account can open it.
  const mask = process.umask(0o177);
  let server;
  try {
    server = Bun.serve({
      unix: path,
      fetch: async request => {
        if (request.method !== 'POST' || new URL(request.url).pathname !== '/invitations') {
          return new Response(null, {status: 404});
        }
        const {hours} = (await request.json()) as {hours?: unknown};
        const ttlMs = hours === undefined ? DEFAULT_INVITATION_TTL_MS : Number(hours) * HOUR_MS;
        if (!(ttlMs > 0 && ttlMs <= MAX_HOURS * HOUR_MS)) return new Response(null, {status: 400});
        return Response.json(invitations.create(ttlMs));
      },
      error: () => new Response(null, {status: 400}),
    });
  } finally {
    process.umask(mask);
  }
  chmodSync(path, 0o600);
  return {
    async stop() {
      await server.stop(true);
      rmSync(path, {force: true});
    },
  };
}

/** Removes what an earlier run left behind, and refuses to remove anything that is not a socket. */
function removeStaleSocket(path: string): void {
  const found = lstatSync(path, {throwIfNoEntry: false});
  if (found === undefined) return;
  if (!found.isSocket()) throw new Error(`PGS_OPERATOR_SOCKET names ${path}, which exists and is not a socket`);
  rmSync(path);
}

/** Asks the running service for an invitation. */
export async function requestInvitation(path: string, hours?: number): Promise<NewInvitation> {
  const response = await fetch('http://operator/invitations', {
    unix: path,
    method: 'POST',
    headers: {'content-type': 'application/json'},
    body: JSON.stringify(hours === undefined ? {} : {hours}),
  });
  if (!response.ok) throw new Error(`the service refused: hours must be above 0 and at most ${MAX_HOURS}`);
  return (await response.json()) as NewInvitation;
}

/** The `invite` command. Returns the exit code. */
export async function inviteCommand(socket: string | undefined, hoursText: string | undefined): Promise<number> {
  if (socket === undefined || socket === '') {
    console.error('set PGS_OPERATOR_SOCKET to the socket the running service was given');
    return 1;
  }
  try {
    const {code, expiresAt} = await requestInvitation(socket, hoursText === undefined ? undefined : Number(hoursText));
    console.error(`one invitation, usable once until ${new Date(expiresAt).toISOString()}:`);
    console.log(code);
    return 0;
  } catch (error) {
    console.error(`no invitation was created: ${(error as Error).message}`);
    return 1;
  }
}
