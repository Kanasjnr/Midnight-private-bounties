// Transactions in flight, for the progress tray.
//
// midnight-js runs every call and deploy as the same four steps:
// proofProvider.proveTx, walletProvider.balanceTx, midnightProvider.submitTx,
// then publicDataProvider.watchForTxData until the block is final
// (submitTxCore in @midnightntwrk/midnight-js-contracts 4.1.1). `instrument`
// wraps those providers so each step reports itself, which is how the tray
// knows a call is proving, waiting on the wallet or waiting for a block.
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";
import type { MidnightProvider, ProofProvider, WalletProvider } from "@midnightntwrk/midnight-js-types";
import { errorMessage } from "@/lib/errors";

export const PHASES = ["preparing", "proving", "wallet", "sending", "confirming"] as const;
/** "waiting" comes between the two transactions of a solve, while the commitment ages. */
export type TxPhase = (typeof PHASES)[number] | "waiting";

export interface TxEntry {
  id: number;
  /** What's happening, as a verb phrase: "Submitting answer". */
  label: string;
  /** What it's about: the bounty's title. */
  subject: string;
  phase: TxPhase;
  state: "running" | "done" | "failed";
  startedAt: number;
  endedAt?: number;
  error?: string;
  /** Where to look at the result. */
  href?: string;
  retry?: () => void;
}

interface TxContextValue {
  entries: TxEntry[];
  /** Runs `fn` as a tracked transaction; resolves to its result, or rethrows its error. */
  track: <T>(label: string, subject: string, fn: () => Promise<T>, opts?: { href?: (r: T) => string; retry?: () => void }) => Promise<T>;
  /** Called by instrumented providers as the running call moves on. */
  report: (phase: TxPhase) => void;
  dismiss: (id: number) => void;
}

const TxContext = createContext<TxContextValue | null>(null);

export function TxProvider({ children }: { children: ReactNode }) {
  const [entries, setEntries] = useState<TxEntry[]>([]);
  const current = useRef<number | null>(null);
  const nextId = useRef(1);

  const patch = useCallback((id: number, change: Partial<TxEntry>) => {
    setEntries((prev) => prev.map((e) => (e.id === id ? { ...e, ...change } : e)));
  }, []);

  const report = useCallback(
    (phase: TxPhase) => {
      if (current.current !== null) patch(current.current, { phase });
    },
    [patch],
  );

  const track = useCallback<TxContextValue["track"]>(
    async (label, subject, fn, opts) => {
      const id = nextId.current++;
      current.current = id;
      providerFailure = null;
      // Newest first, and keep the tray short.
      setEntries((prev) => [
        { id, label, subject, phase: "preparing", state: "running", startedAt: Date.now() },
        ...prev.filter((e) => e.state === "running" || prev.indexOf(e) < 5),
      ]);
      try {
        const result = await fn();
        patch(id, { state: "done", endedAt: Date.now(), href: opts?.href?.(result) });
        return result;
      } catch (raw: unknown) {
        const err = withReason(raw);
        patch(id, { state: "failed", endedAt: Date.now(), error: errorMessage(err, `${label} failed`), retry: opts?.retry });
        throw err;
      } finally {
        if (current.current === id) current.current = null;
      }
    },
    [patch],
  );

  const dismiss = useCallback((id: number) => setEntries((prev) => prev.filter((e) => e.id !== id)), []);

  const value = useMemo(() => ({ entries, track, report, dismiss }), [entries, track, report, dismiss]);
  return <TxContext.Provider value={value}>{children}</TxContext.Provider>;
}

export function useTx(): TxContextValue {
  const ctx = useContext(TxContext);
  if (!ctx) throw new Error("useTx must be used within a TxProvider");
  return ctx;
}

interface Steps {
  proofProvider: ProofProvider;
  walletProvider: WalletProvider;
  midnightProvider: MidnightProvider;
}

// Midnight.js replaces a provider's error with one that leaves out the reason,
// so the wrappers below keep the original for the message. One transaction
// runs at a time, so one slot is enough.
let providerFailure: { what: string; error: unknown } | null = null;

function keepReason<T>(what: string, call: Promise<T>): Promise<T> {
  return call.catch((error: unknown) => {
    providerFailure = { what, error };
    throw error;
  });
}

/** `err`, or a clearer one when a provider said why it failed. */
function withReason(err: unknown): unknown {
  if (!providerFailure) return err;
  const { what, error } = providerFailure;
  return new Error(`${what}: ${errorMessage(error, "no reason given")}`, { cause: err });
}

/**
 * The same providers, reporting each step of a call to `report`. Each keeps
 * everything else it has: Midnight.js refuses a provider that doesn't declare
 * which ledger it serves (`supportedEras`).
 */
export function instrument<P extends Steps>(p: P, report: (phase: TxPhase) => void): P {
  return {
    ...p,
    proofProvider: {
      ...p.proofProvider,
      proveTx: (...args: Parameters<ProofProvider["proveTx"]>) => {
        report("proving");
        return keepReason("The proof couldn't be made", p.proofProvider.proveTx(...args));
      },
    },
    walletProvider: {
      ...p.walletProvider,
      balanceTx: (...args: Parameters<WalletProvider["balanceTx"]>) => {
        report("wallet");
        return keepReason("Your wallet didn't go ahead", p.walletProvider.balanceTx(...args));
      },
    },
    midnightProvider: {
      ...p.midnightProvider,
      submitTx: async (...args: Parameters<MidnightProvider["submitTx"]>) => {
        report("sending");
        const txId = await keepReason("The network didn't take the transaction", p.midnightProvider.submitTx(...args));
        report("confirming");
        return txId;
      },
    },
  };
}
