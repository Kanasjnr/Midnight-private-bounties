// Sending again when a transaction doesn't land, for calls that are safe to
// repeat: landing twice must do no harm.
//
// A transaction carries a limit on what it may cost, set from the contract's
// state when it was made, plus 20% (ledger-v9's partitionTranscripts). When a
// set or map is still small, a few more entries can cost the next call more
// than that. So two solvers who commit at the same moment on a new board can
// get one commit refused, and it goes through once it's priced again. This is
// the likely cause of a refusal on Preview on 2026-12-27.
//
// A poster can also do it on purpose, to stop a pending answer they have just
// read (fourth audit, H1). So a submission is sent again too, and the commit
// delay leaves time for that before a copied answer can be used.

const TRIES = 3;
/** Long enough for the other transaction to land and reach the indexer. */
const WAIT_MS = 12_000;

/** The app's message when it stops waiting for a transaction, which the tests below recognize. */
export const NOT_SEEN = "It was sent, but hadn't landed after three minutes";

const DID_NOT_LAND = [
  /submitTx rejected the transaction/, // refused by the node
  /recorded on chain with status 'Fail/, // in a block, with its effects dropped
  /watchForTxData found nothing/, // no sign of it in the time allowed
  new RegExp(NOT_SEEN),
];

/**
 * True when a proved and approved transaction went out and had no effect, as
 * far as anyone can tell. False when the user said no in their wallet, so
 * nobody is asked again.
 */
export function didNotLand(err: unknown): boolean {
  let missed = false;
  for (let e = err, depth = 0; e && depth < 6; e = (e as { cause?: unknown }).cause, depth++) {
    const { code } = e as { code?: unknown };
    if (code === 'Rejected' || code === 'PermissionRejected') return false;
    const text = e instanceof Error ? e.message : String(e);
    if (DID_NOT_LAND.some((r) => r.test(text))) missed = true;
  }
  return missed;
}

/**
 * Runs `send`, and again if it didn't land, up to three times in all. `send`
 * must read the contract's state afresh each time, as a midnight-js call does.
 * `closed` says whether the thing it acts on was settled meanwhile, perhaps by
 * an earlier try that landed late: then it's not sent again.
 */
export async function retryRefused<T>(send: () => Promise<T>, waitMs = WAIT_MS, closed?: () => Promise<boolean>): Promise<T> {
  for (let left = TRIES - 1; ; left--) {
    try {
      return await send();
    } catch (err: unknown) {
      if (left === 0 || !didNotLand(err)) throw err;
      await new Promise((resolve) => setTimeout(resolve, waitMs));
      if (await closed?.()) throw new Error('This was settled while your transaction was on its way. If it landed late, the reward is in your wallet.', { cause: err });
    }
  }
}
