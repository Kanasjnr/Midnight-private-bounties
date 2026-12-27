// Sending again after the node refuses a transaction, for calls that are safe
// to repeat.
//
// A transaction carries a limit on what it may cost, set from the contract's
// state when it was made, plus 20% (ledger-v9's partitionTranscripts). When a
// set or map is still small, one more entry can cost the next call more than
// that. So two solvers who commit at the same moment on a new board can get
// one commit refused, and it goes through once it's priced against the new
// state. This is the likely cause of a refusal on Preview on 2026-12-27, and
// bounty_preimage.sim.test.ts repeats it.

const TRIES = 3;
/** Long enough for the other transaction to land and reach the indexer. */
const WAIT_MS = 12_000;

/**
 * True when a proved and approved transaction was turned down on submission.
 * False when the user said no in their wallet, so nobody is asked again.
 */
export function refusedOnSubmit(err: unknown): boolean {
  let refused = false;
  for (let e = err, depth = 0; e && depth < 6; e = (e as { cause?: unknown }).cause, depth++) {
    const { code } = e as { code?: unknown };
    if (code === 'Rejected' || code === 'PermissionRejected') return false;
    if (/submitTx rejected the transaction/.test(e instanceof Error ? e.message : String(e))) refused = true;
  }
  return refused;
}

/**
 * Runs `send`, and again if the node refuses it, up to three times in all. `send`
 * must read the contract's state afresh each time, as a midnight-js call does,
 * and landing twice must do no harm.
 */
export async function retryRefused<T>(send: () => Promise<T>, waitMs = WAIT_MS): Promise<T> {
  for (let left = TRIES - 1; ; left--) {
    try {
      return await send();
    } catch (err: unknown) {
      if (left === 0 || !refusedOnSubmit(err)) throw err;
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
  }
}
