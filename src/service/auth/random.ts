// Secrets the service hands out, and the hashes it keeps instead of them.
//
// A session cookie and an invitation code are bearer secrets: whoever reads one can use it. The
// stores therefore keep only a hash, so that neither a copy of the store nor a stray log of what is
// in it gives anyone a session or an account. The secrets are 256 random bits, so a plain hash is
// enough: there is nothing to guess and no need for a slow one.
import {createHash, randomBytes} from 'node:crypto';

/** 256 random bits as 43 URL-safe characters. */
export function randomSecret(): string {
  return randomBytes(32).toString('base64url');
}

/** The hash a secret is stored and looked up by. */
export function hashSecret(secret: string): string {
  return createHash('sha256').update(secret, 'utf8').digest('hex');
}
