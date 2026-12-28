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
import { storage } from "@/lib/storage";
import { friendlyError } from "~/lib/friendly";
import { alertUser } from "~/lib/alerts";
import { boundedWait, NoLongerOpen } from "../../contract/retry.js";

export const PHASES = ["preparing", "proving", "wallet", "sending", "confirming"] as const;
/**
 * "waiting" comes between the two transactions of a solve, while the commitment ages.
 * "settling" is a wait for the wallet to finish with the transaction before this one.
 * "resending" is the start of another try, after one didn't land.
 */
export type TxPhase = (typeof PHASES)[number] | "waiting" | "settling" | "resending";

export interface TxEntry {
  id: number;
  /** What's happening, as a verb phrase: "Submitting answer". */
  label: string;
  /** What it's about: the bounty's title. */
  subject: string;
  phase: TxPhase;
  /** While "waiting": when the next transaction can go out, in ms. */
  until?: number;
  state: "running" | "done" | "failed";
  startedAt: number;
  endedAt?: number;
  error?: string;
  /** The error as it came, when `error` is a plainer version of it. */
  detail?: string;
  /** After it was sent and failed: whether the page is checking the chain, or found that it didn't land. */
  landing?: "checking" | "no";
  /** The network said no to it, so it can't land. */
  refused?: boolean;
  /** Where to look at the result. */
  href?: string;
  retry?: () => void;
}

interface TxContextValue {
  entries: TxEntry[];
  /** Runs `fn` as a tracked transaction; resolves to its result, or rethrows its error. */
  track: <T>(label: string, subject: string, fn: () => Promise<T>, opts?: { href?: (r: T) => string; retry?: () => void; /** Repeating it after it was sent could do it twice. */ once?: boolean; /** Reads the chain: the result if it landed after all, else null. */ landed?: () => Promise<T | null> }) => Promise<T>;
  /** Called by instrumented providers as the running call moves on. */
  report: (phase: TxPhase, until?: number) => void;
  dismiss: (id: number) => void;
}

const PROOF_MS = "private-bounties-app:proof-ms";
/** How long the last proof took in this browser, or null before the first. */
export const lastProofMs = (): number | null => Number(storage.get(PROOF_MS)) || null;

const askFirst = (e: BeforeUnloadEvent) => e.preventDefault();

const TxContext = createContext<TxContextValue | null>(null);

export function TxProvider({ children }: { children: ReactNode }) {
  const [entries, setEntries] = useState<TxEntry[]>([]);
  const current = useRef<number | null>(null);
  const nextId = useRef(1);
  const running = useRef(0);
  /** The entries whose transaction has gone out to the network. */
  const sent = useRef(new Set<number>());
  const provingSince = useRef<number | null>(null);
  /** The entry whose wait for a second approval is on. */
  const waited = useRef<number | null>(null);

  const patch = useCallback((id: number, change: Partial<TxEntry>) => {
    setEntries((prev) => prev.map((e) => (e.id === id ? { ...e, ...change } : e)));
  }, []);

  const report = useCallback(
    (phase: TxPhase, until?: number) => {
      // The second approval of a solve comes 15 minutes after the first.
      if (phase === "waiting") waited.current = current.current;
      if (phase === "wallet" && waited.current !== null && waited.current === current.current) {
        waited.current = null;
        alertUser("Your answer is ready to send", "Approve it in your wallet to finish.");
      }
      if (phase === "proving") provingSince.current = Date.now();
      if (phase === "wallet" && provingSince.current !== null) {
        storage.set(PROOF_MS, String(Date.now() - provingSince.current));
        provingSince.current = null;
      }
      if (phase === "sending" && current.current !== null) sent.current.add(current.current);
      if (current.current !== null) patch(current.current, { phase, until });
    },
    [patch],
  );

  const track = useCallback<TxContextValue["track"]>(
    async (label, subject, fn, opts) => {
      const id = nextId.current++;
      current.current = id;
      providerFailure = null;
      // A reload would stop it, so the browser asks first.
      window.addEventListener("beforeunload", askFirst);
      running.current++;
      // Newest first, and keep the tray short.
      setEntries((prev) => [
        { id, label, subject, phase: "preparing", state: "running", startedAt: Date.now() },
        ...prev.filter((e) => e.state === "running" || prev.indexOf(e) < 5),
      ]);
      try {
        const done = <R,>(result: R, link?: string): R => {
          // An older failure of the same thing is settled: its Retry would only fail.
          setEntries((prev) =>
            prev
              .filter((e) => e.id === id || e.state !== "failed" || e.label !== label || e.subject !== subject)
              .map((e) => (e.id === id ? { ...e, state: "done", landing: undefined, endedAt: Date.now(), href: link } : e)),
          );
          return result;
        };
        try {
          const result = await fn();
          return done(result, opts?.href?.(result));
        } catch (raw: unknown) {
          const err = withReason(raw);
          const wasSent = sent.current.has(id);
          if (wasSent && opts?.landed) {
            patch(id, { landing: "checking" });
            const found = await checkLanded(opts.landed);
            if (found.result !== null) return done(found.result, opts.href?.(found.result));
            if (found.sure) patch(id, { landing: "no" });
            else patch(id, { landing: undefined });
            if (found.sure) sent.current.delete(id);
          }
          const text = errorMessage(err, `${label} failed`);
          // A refused one can't land. An earlier try of the same call might have, so only without one to look for.
          const refused = !opts?.landed && /\b1010\b/.test(text);
          if (refused) sent.current.delete(id);
          setEntries((prev) =>
            prev.map((e) => {
              if (e.id !== id) return e;
              const error = friendlyError(text, e.phase);
              return { ...e, refused, state: "failed", endedAt: Date.now(), error, detail: error === text ? undefined : text, retry: opts?.once && sent.current.has(id) ? undefined : opts?.retry };
            }),
          );
          throw err;
        }
      } finally {
        if (current.current === id) current.current = null;
        if (--running.current === 0) window.removeEventListener("beforeunload", askFirst);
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

/** Looks for a transaction that was sent but reported as failed. Not `sure` when the chain couldn't be read. */
async function checkLanded<T>(landed: () => Promise<T | null>): Promise<{ result: T | null; sure: boolean }> {
  let sure = false;
  for (let i = 0; i < LANDED_TRIES; i++) {
    if (i > 0) await new Promise((r) => setTimeout(r, LANDED_EVERY_MS));
    try {
      const result = await landed();
      if (result !== null) return { result, sure: true };
      sure = true;
    } catch {
      sure = false;
    }
  }
  return { result: null, sure };
}
const LANDED_TRIES = 3;
const LANDED_EVERY_MS = 4_000;

/** Checked just before every wallet request: throws when the wallet isn't the one the page is for. */
let walletCheck: (() => Promise<void>) | null = null;
export function checkBeforeWallet(check: () => Promise<void>): void {
  walletCheck = check;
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
  if (!providerFailure || err instanceof NoLongerOpen) return err;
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
      balanceTx: async (...args: Parameters<WalletProvider["balanceTx"]>) => {
        if (walletCheck) await keepReason("Your wallet didn't go ahead", walletCheck());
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
