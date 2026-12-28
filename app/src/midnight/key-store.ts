// The two things midnight-js's encrypted store can't do without the passphrase:
// say whether an account has keys in this browser, and clear them once their
// passphrase is lost. It reads and writes midnight-js's own layout (6.0.0):
// one database, with a private-state and a signing-key part per account.
import { parseCoinPublicKeyToHex } from "@midnightntwrk/midnight-js-utils";
import type { ConnectedAPI } from "@midnightntwrk/dapp-connector-api";
import { PERSISTENT_DB_NAME } from "@/midnight/private-state";

const PRIVATE_STATES = "private-states";
const SIGNING_KEYS = "signing-keys";
const METADATA_KEY = "__midnight_encryption_metadata__";

/** The id the providers scope this wallet account's store by. */
export async function accountIdOf(api: ConnectedAPI): Promise<string> {
  const [{ shieldedCoinPublicKey }, { networkId }] = await Promise.all([api.getShieldedAddresses(), api.getConfiguration()]);
  return parseCoinPublicKeyToHex(shieldedCoinPublicKey, networkId);
}

async function parts(accountId: string): Promise<string[]> {
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(accountId)));
  const id = [...hash].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 32);
  return [`${PRIVATE_STATES}:${id}`, `${SIGNING_KEYS}:${id}`];
}

async function withDb<T>(dbName: string, fn: (db: import("level").Level<string, string>) => Promise<T>): Promise<T> {
  const { Level } = await import("level");
  const db = new Level<string, string>(dbName, { createIfMissing: true });
  try {
    await db.open();
    return await fn(db);
  } finally {
    await db.close();
  }
}

/** True once this account has chosen a passphrase in this browser. */
export async function hasKeys(accountId: string, dbName = PERSISTENT_DB_NAME): Promise<boolean> {
  const [states] = await parts(accountId);
  return withDb(dbName, async (db) => (await db.sublevel(states!, { valueEncoding: "utf8" }).get(METADATA_KEY)) !== undefined);
}

/** Deletes this account's keys from this browser, for good. Other accounts' keys stay. */
export async function clearKeys(accountId: string, dbName = PERSISTENT_DB_NAME): Promise<void> {
  const names = await parts(accountId);
  await withDb(dbName, async (db) => {
    for (const name of names) await db.sublevel(name).clear();
  });
}
