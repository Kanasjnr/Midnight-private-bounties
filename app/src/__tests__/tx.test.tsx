import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { instrument, TxProvider, useTx, type TxPhase } from "~/tx";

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

describe("TxProvider", () => {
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
