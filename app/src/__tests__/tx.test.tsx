import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { didNotLand, NoLongerOpen, NOT_SEEN, retryRefused, SETTLED, UNCHECKED } from "../../../contract/retry.js";
import { instrument, TxProvider, useTx, withReason, type TxPhase } from "~/tx";

describe("instrument", () => {
  it("reports each step in the order midnight-js runs them", async () => {
    const phases: TxPhase[] = [];
    const base = {
      proofProvider: { proveTx: vi.fn(async () => "proven") },
      walletProvider: { balanceTx: vi.fn(async () => "balanced"), getCoinPublicKey: () => "cpk", getEncryptionPublicKey: () => "epk" },
      midnightProvider: { submitTx: vi.fn(async () => "txid") },
      other: 1,
    };
    const p = instrument(base as never, (ph) => phases.push(ph)) as unknown as typeof base;
    await p.proofProvider.proveTx();
    await p.walletProvider.balanceTx();
    expect(await p.midnightProvider.submitTx()).toBe("txid");
    expect(phases).toEqual(["proving", "wallet", "sending", "confirming"]);
    expect(p.walletProvider.getCoinPublicKey()).toBe("cpk");
    expect(p.other).toBe(1);
  });

  it("keeps the ledger era each provider declares, which Midnight.js checks before proving", () => {
    const eras = { supportedEras: ["v9"] };
    const base = { proofProvider: { ...eras, proveTx: vi.fn() }, walletProvider: { ...eras, balanceTx: vi.fn() }, midnightProvider: { ...eras, submitTx: vi.fn() } };
    const p = instrument(base as never, () => {}) as unknown as typeof base;
    expect([p.proofProvider, p.walletProvider, p.midnightProvider].map((x) => x.supportedEras)).toEqual([["v9"], ["v9"], ["v9"]]);
  });
});

describe("a wallet still busy with the last transaction", () => {
  const PENDING = new Error("A transaction is already pending. Wait for it to confirm or expire before requesting another. (InternalError)");
  const setup = (balanceTx: () => Promise<string>) => {
    const phases: TxPhase[] = [];
    const base = { proofProvider: { proveTx: vi.fn() }, walletProvider: { balanceTx }, midnightProvider: { submitTx: vi.fn() } };
    return { phases, p: instrument(base as never, (ph) => phases.push(ph)) as unknown as typeof base };
  };
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("waits and asks again, without failing", async () => {
    const balanceTx = vi.fn<() => Promise<string>>().mockRejectedValueOnce(PENDING).mockRejectedValueOnce(PENDING).mockResolvedValue("balanced");
    const { p, phases } = setup(balanceTx);
    const done = p.walletProvider.balanceTx();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(await done).toBe("balanced");
    expect(balanceTx).toHaveBeenCalledTimes(3);
    expect(phases).toEqual(["wallet", "settling", "settling"]);
  });

  it("never asks again after any other refusal, such as the user saying no", async () => {
    const balanceTx = vi.fn(() => Promise.reject(new Error("User rejected the request")));
    await expect(setup(balanceTx).p.walletProvider.balanceTx()).rejects.toThrow("User rejected");
    expect(balanceTx).toHaveBeenCalledOnce();
  });

  it("gives up after three minutes, with the wallet's reason", async () => {
    const done = setup(() => Promise.reject(PENDING)).p.walletProvider.balanceTx();
    const failed = expect(done).rejects.toThrow("already pending");
    await vi.advanceTimersByTimeAsync(200_000);
    await failed;
  });
});

describe("a transaction that never lands", () => {
  // As the indexer provider is: a class instance, whose methods a spread would drop.
  class Indexer {
    constructor(private answer: () => Promise<string>) {}
    seen: unknown[] = [];
    watchForTxData(id: string, options?: unknown) {
      this.seen.push([id, options]);
      return this.answer();
    }
    queryContractState() {
      return this.seen.length;
    }
  }
  const setup = (answer: () => Promise<string>) => {
    const base = { proofProvider: { proveTx: vi.fn() }, walletProvider: { balanceTx: vi.fn() }, midnightProvider: { submitTx: vi.fn() }, publicDataProvider: new Indexer(answer) };
    return { base, p: instrument(base as never, () => {}) as unknown as typeof base };
  };

  it("is waited for with a limit, and the provider keeps its other methods", async () => {
    const { base, p } = setup(async () => "landed");
    expect(await p.publicDataProvider.watchForTxData("ab")).toBe("landed");
    expect(base.publicDataProvider.seen).toEqual([["ab", { maxWaitMs: 180_000 }]]);
    expect(p.publicDataProvider.queryContractState()).toBe(1);
  });

  it("says so in plain words, as something worth sending again", async () => {
    const { p } = setup(() => Promise.reject(new Error("watchForTxData found nothing for ab within 180000 ms.")));
    const err = await p.publicDataProvider.watchForTxData("ab").catch((e: unknown) => e);
    expect((err as Error).message).toBe(NOT_SEEN);
    expect(didNotLand(err)).toBe(true);
  });
});

describe("sending again", () => {
  const refused = () => new Error("submitTx rejected the transaction");
  it("resends what the node refused, what failed in a block, and nothing else", async () => {
    const send = vi.fn<() => Promise<string>>().mockRejectedValueOnce(refused()).mockRejectedValueOnce(new Error("The call was recorded on chain with status 'FailFallible' rather than")).mockResolvedValue("ok");
    expect(await retryRefused(send, { waitMs: 0 })).toBe("ok");
    const no = vi.fn(() => Promise.reject(new Error("x", { cause: { code: "Rejected" } })));
    await expect(retryRefused(no, { waitMs: 0 })).rejects.toThrow("x");
    expect(no).toHaveBeenCalledOnce();
  });
  it("stops once the bounty was settled meanwhile", async () => {
    const send = vi.fn(() => Promise.reject(refused()));
    await expect(retryRefused(send, { waitMs: 0, closed: async () => SETTLED })).rejects.toThrow("settled while your transaction was on its way");
    expect(send).toHaveBeenCalledOnce();
  });
  it("sends again when the indexer can't say whether it was settled (fifth audit, M1)", async () => {
    const send = vi.fn<() => Promise<string>>().mockRejectedValueOnce(refused()).mockResolvedValue("ok");
    const onAgain = vi.fn();
    expect(await retryRefused(send, { waitMs: 0, onAgain, closed: () => Promise.reject(new Error("503")) })).toBe("ok");
    expect(onAgain).toHaveBeenCalledOnce();
  });
  it("finds the refusal Midnight.js keeps beside the cause, and trusts a no from the user over it", () => {
    const undiagnosed = Object.assign(new Error("undiagnosed", { cause: new Error("fetch failed") }), { errors: [refused(), new Error("fetch failed")] });
    expect(didNotLand(undiagnosed)).toBe(true);
    expect(didNotLand(new Error(UNCHECKED))).toBe(true);
    expect(didNotLand(new Error("submitTx rejected the transaction", { cause: { code: "Rejected" } }))).toBe(false);
  });
  it("returns an earlier try that landed after all, even when the next one fails", async () => {
    const send = vi.fn<() => Promise<string>>().mockRejectedValueOnce(new Error(NOT_SEEN)).mockRejectedValue(new Error("failed assert: Bounty is closed"));
    const landed = vi.fn<() => Promise<string | null>>().mockResolvedValueOnce(null).mockResolvedValue("paid");
    expect(await retryRefused(send, { waitMs: 0, landed })).toBe("paid");
    expect(send).toHaveBeenCalledTimes(2);
  });
  it("sends as often as asked, then gives the last error", async () => {
    const send = vi.fn(() => Promise.reject(refused()));
    await expect(retryRefused(send, { waitMs: 0, tries: 6 })).rejects.toThrow("rejected the transaction");
    expect(send).toHaveBeenCalledTimes(6);
  });
  it("shows why it stopped, not the last try's provider error", async () => {
    const p = instrument({ proofProvider: { proveTx: vi.fn() }, walletProvider: { balanceTx: vi.fn() }, midnightProvider: { submitTx: () => Promise.reject(new Error("1010")) } } as never, () => {}) as unknown as { midnightProvider: { submitTx: () => Promise<string> } };
    await p.midnightProvider.submitTx().catch(() => {});
    expect((withReason(new NoLongerOpen(SETTLED)) as Error).message).toBe(SETTLED);
    expect((withReason(new Error("x")) as Error).message).toContain("1010");
  });
});

describe("TxProvider", () => {
  it("offers a retry of a post only when it wasn't sent, so a reward isn't locked twice", async () => {
    let api!: ReturnType<typeof useTx>;
    function Probe() {
      api = useTx();
      return null;
    }
    render(<TxProvider><Probe /></TxProvider>);
    const failAt = (phase: TxPhase) =>
      act(async () => {
        await api.track("Posting", "T", async () => { api.report(phase); throw new Error("no"); }, { retry: () => {}, once: true }).catch(() => {});
      });
    await failAt("wallet");
    expect(api.entries[0]!.retry).toBeDefined();
    await failAt("sending");
    expect(api.entries[0]!.retry).toBeUndefined();
  });

  it("shows the wallet's own reason, which Midnight.js leaves out of its error", async () => {
    let api!: ReturnType<typeof useTx>;
    function Probe() {
      api = useTx();
      return null;
    }
    render(<TxProvider><Probe /></TxProvider>);
    const base = { proofProvider: { proveTx: vi.fn() }, walletProvider: { balanceTx: () => Promise.reject(new Error("Not enough DUST")) }, midnightProvider: { submitTx: vi.fn() } };
    const p = instrument(base as never, () => {}) as unknown as typeof base;
    const call = () => p.walletProvider.balanceTx().catch(() => Promise.reject(new Error("balanceTx rejected the transaction. The provider's own failure is on `cause`")));
    let shown = "";
    await act(async () => {
      await api.track("Posting", "T", call).catch((e: Error) => (shown = e.message));
    });
    expect(shown).toBe("Your wallet didn't go ahead: Not enough DUST");
    // The next failure isn't blamed on the last one's reason.
    await act(async () => {
      await api.track("Posting", "T", () => Promise.reject(new Error("Wrong answer"))).catch((e: Error) => (shown = e.message));
    });
    expect(shown).toBe("Wrong answer");
  });


  it("tracks a call through its phases to an error", async () => {
    let fail!: (e: Error) => void;
    let api!: ReturnType<typeof useTx>;
    function Probe() {
      api = useTx();
      return <ul>{api.entries.map((e) => <li key={e.id}>{`${e.label}|${e.state}|${e.phase}|${e.error ?? ""}`}</li>)}</ul>;
    }
    render(<TxProvider><Probe /></TxProvider>);
    let done!: Promise<unknown>;
    act(() => {
      done = api.track("Posting bounty", "T", () => new Promise((_, rej) => (fail = rej))).catch(() => "caught");
    });
    expect(screen.getByText("Posting bounty|running|preparing|")).toBeInTheDocument();
    act(() => api.report("wallet"));
    expect(screen.getByText("Posting bounty|running|wallet|")).toBeInTheDocument();
    await act(async () => {
      fail(new Error("rejected"));
      await done;
    });
    expect(screen.getByText("Posting bounty|failed|wallet|rejected")).toBeInTheDocument();
  });
});

describe("a transaction that was sent but reported as failed", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());
  const run = async (landed: () => Promise<string | null>) => {
    let tx!: ReturnType<typeof useTx>;
    const Probe = () => ((tx = useTx()), null);
    render(
      <TxProvider>
        <Probe />
      </TxProvider>,
    );
    let out: string | null = null;
    await act(async () => {
      const p = tx
        .track("Posting", "T", async () => {
          tx.report("sending");
          throw new Error("socket closed");
        }, { once: true, retry: () => {}, landed })
        .then((r) => (out = r), () => {});
      await vi.advanceTimersByTimeAsync(10_000);
      await p;
    });
    return { out, entry: tx.entries[0]! };
  };
  it("is done when the chain has it", async () => {
    const { out, entry } = await run(async () => "found");
    expect(out).toBe("found");
    expect(entry.state).toBe("done");
  });
  it("can be tried again when the chain doesn't", async () => {
    const { entry } = await run(async () => null);
    expect(entry).toMatchObject({ state: "failed", landing: "no" });
    expect(entry.retry).toBeDefined();
  });
  it("offers no second try when nobody could look", async () => {
    const { entry } = await run(() => Promise.reject(new Error("offline")));
    expect(entry.state).toBe("failed");
    expect(entry.retry).toBeUndefined();
  });
});
