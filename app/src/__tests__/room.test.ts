import { beforeEach, describe, expect, it, vi } from "vitest";

const { made, submitTx } = vi.hoisted(() => ({ made: [] as { gas: Record<string, bigint> }[], submitTx: vi.fn() }));
const GAS = { readTime: 10n, computeTime: 20n, bytesWritten: 100n, bytesDeleted: 50n };
vi.mock("@midnightntwrk/midnight-js-contracts", () => ({
  createUnprovenCallTx: async (_p: unknown, o: { circuitId: string }) => ({
    public: {},
    private: { unprovenTx: { deserialize: () => ({ intents: new Map([[1, { ttl: new Date(), guaranteedUnshieldedOffer: "pays" }]]) }) } },
    calls: [{ contractAddress: "c0", circuitId: o.circuitId, public: { partitionedTranscript: [{ gas: GAS, program: [] }, undefined] }, private: {} }],
  }),
  submitTx,
}));
vi.mock("@midnightntwrk/midnight-js-protocol/v9", () => ({
  ContractCallPrototype: class {
    constructor(_a: unknown, _c: unknown, _o: unknown, guaranteed: { gas: Record<string, bigint> }) {
      made.push(guaranteed);
    }
  },
  ContractState: class {},
  Intent: { new: () => ({ addCall: () => ({}) }) },
  Transaction: { fromPartsRandomized: (_n: unknown, _g: unknown, _f: unknown, intent: unknown) => intent },
  communicationCommitmentRandomness: () => "r",
}));
vi.mock("@midnightntwrk/midnight-js-types", () => ({
  LedgerTransaction: { seal: (_e: unknown, _s: unknown, tx: unknown) => tx },
  SucceedEntirely: "SucceedEntirely",
  encodeContractKeyLocation: () => "k",
  hashVerifierKey: () => "h",
}));
import { didNotLand, retryRefused, UNCHECKED } from "../../../contract/retry.js";
import { landedLate, RESEND_ROOM, ROOM, withRoom } from "../../../contract/room.js";

const ID = new Uint8Array(32).fill(1);
const OTHER = new Uint8Array(32).fill(2);
const OK = { status: "SucceedEntirely", txId: "tx" };
/** submitTx as midnight-js runs it: out through the provider, then the wait. */
const goesOut = (then: () => unknown) => async (p: { midnightProvider: { submitTx: (t: unknown) => Promise<string> } }, o: { unprovenTx: unknown }) => {
  await p.midnightProvider.submitTx(o.unprovenTx);
  return then();
};
const refused = () => {
  throw new Error("submitTx rejected the transaction");
};
const setup = (send = vi.fn(async () => "tx")) => {
  const watchForTxData = vi.fn(async (): Promise<unknown> => Promise.reject(new Error("watchForTxData found nothing")));
  const providers = {
    midnightProvider: { submitTx: send },
    publicDataProvider: { watchForTxData, queryContractState: async () => ({ contractState: { deserialize: () => ({ operation: () => ({ verifierKey: new Uint8Array(1) }) }) } }) },
    config: { networkId: "preview" },
  };
  const refund = vi.fn(async () => "plain");
  type Call = (...a: unknown[]) => Promise<{ public: { txId: string } }>;
  const found = { callTx: { submit: refund as unknown as Call, refund: refund as unknown as Call } };
  return { found, refund, watchForTxData, contract: withRoom(found, providers, { compiledContract: {}, contractAddress: "c0", privateStateId: "p" }, ["submit"]) };
};
beforeEach(() => {
  made.length = 0;
  submitTx.mockReset();
});

describe("a call with room in its limit", () => {
  it("raises the limit before proving, keeps the payout, and leaves other circuits alone", async () => {
    submitTx.mockImplementation(goesOut(() => OK));
    const { contract, refund } = setup();
    expect((await contract.callTx.submit(ID)).public.txId).toBe("tx");
    expect(made[0]!.gas).toEqual({ readTime: 10n * ROOM.time, computeTime: 20n * ROOM.time, bytesWritten: 100n + ROOM.bytes, bytesDeleted: 0n });
    expect((submitTx.mock.calls[0]![1] as { unprovenTx: { guaranteedUnshieldedOffer: string } }).unprovenTx.guaranteedUnshieldedOffer).toBe("pays");
    expect(await contract.callTx.refund(ID)).toBe("plain");
    expect(refund).toHaveBeenCalledOnce();
  });

  it("asks for more room only on a resend of the same thing", async () => {
    submitTx.mockImplementationOnce(refused).mockImplementation(goesOut(() => OK));
    const { contract } = setup();
    await retryRefused(() => contract.callTx.submit(ID), { waitMs: 0 });
    await contract.callTx.submit(OTHER);
    await contract.callTx.submit(ID);
    expect(made.map((t) => t.gas.bytesWritten! - 100n)).toEqual([ROOM.bytes, RESEND_ROOM.bytes, ROOM.bytes, ROOM.bytes]);
  });

  it("doesn't ask again after the user says no at the send step, whose code Midnight.js drops", async () => {
    const no = Object.assign(new Error("User rejected"), { code: "Rejected" });
    submitTx.mockImplementation(async (p: { midnightProvider: { submitTx: () => Promise<string> } }) => p.midnightProvider.submitTx().catch(() => refused()));
    const send = vi.fn(async (): Promise<string> => Promise.reject(no));
    const { contract } = setup(send);
    await expect(retryRefused(() => contract.callTx.submit(ID), { waitMs: 0 })).rejects.toThrow();
    expect(send).toHaveBeenCalledOnce();
  });

  it("counts an indexer error after sending as unknown, and a failed status as not landed", async () => {
    submitTx.mockImplementationOnce(goesOut(() => Promise.reject(new Error("503")))).mockImplementationOnce(goesOut(() => ({ status: "FailFallible" })));
    const { contract } = setup();
    const first = await contract.callTx.submit(ID).catch((e: unknown) => e);
    expect((first as Error).message).toBe(UNCHECKED);
    expect(didNotLand(await contract.callTx.submit(ID).catch((e: unknown) => e))).toBe(true);
  });

  it("remembers what it sent, so a payout that landed late isn't reported as a failure", async () => {
    submitTx.mockImplementationOnce(goesOut(() => Promise.reject(new Error("watchForTxData found nothing")))).mockImplementation(async () => Promise.reject(new Error("failed assert: Bounty is closed")));
    const { contract, watchForTxData } = setup();
    const run = retryRefused(() => contract.callTx.submit(ID), { waitMs: 0, landed: () => landedLate(contract, "submit", ID) });
    watchForTxData.mockRejectedValueOnce(new Error("nothing yet")).mockResolvedValue(OK);
    expect((await run).public.txId).toBe("tx");
    expect(await landedLate(contract, "submit", OTHER)).toBeNull();
  });
});
