// @vitest-environment node
//
// Starting over after a forgotten passphrase, against midnight-js's real
// level store (classic-level on disk here, IndexedDB in the browser). These
// also catch a midnight-js release that changes where it keeps things.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { levelPrivateStateProvider } from "@midnightntwrk/midnight-js-level-private-state-provider";
import { newPrivateState } from "@/midnight/private-bounties-api";
import { clearKeys, hasKeys } from "~/midnight/key-store";

const dir = mkdtempSync(join(tmpdir(), "pb-keys-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const DB = join(dir, "db");
const [A, B] = ["a".repeat(64), "b".repeat(64)];
const BOARD = "11".repeat(32);
const [FORGOTTEN, OTHER, NEW] = ["Tq7#mPz!vL2@wNx4", "Hb5$kRw&yD8%cJf3", "Zk9!tQx@rM3#gVb6"];

const store = (accountId: string, passphrase: string) =>
  levelPrivateStateProvider({ midnightDbName: DB, accountId, privateStoragePasswordProvider: () => passphrase, cryptoBackend: "webcrypto" });

describe("starting over", { timeout: 240_000 }, () => {
  it("clears one account's keys, leaves the other's, and takes a new passphrase", async () => {
    expect(await hasKeys(A, DB)).toBe(false);
    const [lost, kept, fresh] = [newPrivateState(), newPrivateState(), newPrivateState()];
    await store(A, FORGOTTEN).forContract(BOARD).set("ps", lost);
    await store(A, FORGOTTEN).setSigningKey(BOARD, { tag: "schnorr", value: "22".repeat(32) } as never);
    await store(B, OTHER).forContract(BOARD).set("ps", kept);
    expect([await hasKeys(A, DB), await hasKeys(B, DB)]).toEqual([true, true]);
    await expect(store(A, NEW).forContract(BOARD).get("ps")).rejects.toThrow();

    await clearKeys(A, DB);
    expect([await hasKeys(A, DB), await hasKeys(B, DB)]).toEqual([false, true]);

    const again = store(A, NEW);
    expect(await again.forContract(BOARD).get("ps")).toBeNull();
    expect(await again.getSigningKey(BOARD)).toBeNull();
    await again.forContract(BOARD).set("ps", fresh);
    expect(await again.forContract(BOARD).get("ps")).toEqual(fresh);
    expect(await store(B, OTHER).forContract(BOARD).get("ps")).toEqual(kept);
  });
});
