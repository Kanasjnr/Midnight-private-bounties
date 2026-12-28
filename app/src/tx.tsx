// Transactions in flight, for the progress tray.
//
// midnight-js runs every call and deploy as the same four steps:
// proofProvider.proveTx, walletProvider.balanceTx, midnightProvider.submitTx,
// then publicDataProvider.watchForTxData until the block is final
// (submitTxCore in @midnightntwrk/midnight-js-contracts 4.1.1). `instrument`
// wraps those providers so each step reports itself, which is how the tray
// knows a call is proving, waiting on the wallet or waiting for a block.
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";
import type { MidnightProvider, ProofProvider, PublicDataProvider, WalletProvider } from "@midnightntwrk/midnight-js-types";
import { errorMessage } from "@/lib/errors";
import { NOT_SEEN } from "../../contract/retry.js";

export const PHASES = ["preparing", "proving", "wallet", "sending", "confirming"] as const;
/**
 * "waiting" comes between the two transactions of a solve, while the commitment ages.
 * "settling" is a wait for the wallet to finish with the transaction before this one.
 */
export type TxPhase = (typeof PHASES)[number] | "waiting" | "settling";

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
  track: <T>(label: string, subject: string, fn: () => Promise<T>, opts?: { href?: (r: T) => string; retry?: () => void; /** Repeating it after it was sent could do it twice. */ once?: boolean }) => Promise<T>;
  /** Called by instrumented providers as the running call moves on. */
  report: (phase: TxPhase) => void;
  dismiss: (id: number) => void;
}

const TxContext = createContext<TxContextValue | null>(null);

export function TxProvider({ children }: { children: ReactNode }) {
  const [entries, setEntries] = useState<TxEntry[]>([]);
  const current = useRef<number | null>(null);
  const nextId = useRef(1);
  /** True once the running call has gone out to the network. */
  const sent = useRef(false);

  const patch = useCallback((id: number, change: Partial<TxEntry>) => {
    setEntries((prev) => prev.map((e) => (e.id === id ? { ...e, ...change } : e)));
  }, []);

  const report = useCallback(
    (phase: TxPhase) => {
      if (phase === "sending") sent.current = true;
      if (current.current !== null) patch(current.current, { phase });
    },
    [patch],
  );

  const track = useCallback<TxContextValue["track"]>(
    async (label, subject, fn, opts) => {
      const id = nextId.current++;
      current.current = id;
      providerFailure = null;
      sent.current = false;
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
        patch(id, { state: "failed", endedAt: Date.now(), error: errorMessage(err, `${label} failed`), retry: opts?.once && sent.current ? undefined : opts?.retry });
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
  publicDataProvider?: PublicDataProvider;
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

// 1AM takes one transaction at a time, and goes on counting one as pending for
// a while after the indexer has shown it in a block. A request in that gap is
// refused before the wallet does anything with it, so it's safe to ask again.
const SETTLE_EVERY_MS = 4_000;
const SETTLE_FOR_MS = 180_000;
const stillPending = (err: unknown) => /already pending/i.test(errorMessage(err, ""));

/** How long a sent transaction gets to show up. Midnight.js would wait forever for one the network dropped. */
const LAND_MS = 180_000;

/** The same provider, giving up on a transaction that never shows up. */
function boundedWait(p: PublicDataProvider): PublicDataProvider {
  // The provider is a class instance, so inherit from it: a spread would lose its methods.
  const bounded = Object.create(p) as PublicDataProvider;
  bounded.watchForTxData = (txId, options) =>
    p.watchForTxData(txId, { maxWaitMs: LAND_MS, ...options }).catch((err: unknown) => {
      if (/watchForTxData found nothing/.test(errorMessage(err, ""))) throw new Error(NOT_SEEN, { cause: err });
      throw err;
    });
  return bounded;
}

async function onceSettled<T>(ask: () => Promise<T>, onWait: () => void): Promise<T> {
  const until = Date.now() + SETTLE_FOR_MS;
  for (;;) {
    try {
      return await ask();
    } catch (err: unknown) {
      if (!stillPending(err) || Date.now() >= until) throw err;
      onWait();
      await new Promise((r) => setTimeout(r, SETTLE_EVERY_MS));
    }
  }
}

/** `err`, or a clearer one when a provider said why it failed. */
export function withReason(err: unknown): unknown {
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
    ...(p.publicDataProvider ? { publicDataProvider: boundedWait(p.publicDataProvider) } : {}),
    proofProvider: {
      ...p.proofProvider,
      proveTx: (...args: Parameters<ProofProvider["proveTx"]>) => {
        report("proving");
        providerFailure = null; // an earlier try's, if this is a resend
        return keepReason("The proof couldn't be made", p.proofProvider.proveTx(...args));
      },
    },
    walletProvider: {
      ...p.walletProvider,
      balanceTx: (...args: Parameters<WalletProvider["balanceTx"]>) => {
        let waited = false;
        const ask = () => {
          // After a wait, "approve it" is right only if the wallet doesn't refuse again at once.
          if (!waited) report("wallet");
          const asked = p.walletProvider.balanceTx(...args);
          const shown = waited ? setTimeout(() => report("wallet"), 1_500) : undefined;
          return asked.finally(() => clearTimeout(shown));
        };
        const settling = () => {
          waited = true;
          report("settling");
        };
        return keepReason("Your wallet didn't go ahead", onceSettled(ask, settling));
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
