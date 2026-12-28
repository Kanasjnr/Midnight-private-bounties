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
// read (fourth audit, H1). Sending again isn't enough against that, because they
// can stop the next try too (fifth audit, H1), so those calls also leave more
// room in their limit (room.ts).

const TRIES = 3;
/** Long enough for the other transaction to land and reach the indexer. */
const WAIT_MS = 12_000;

/** The app's message when it stops waiting for a transaction, which the tests below recognize. */
export const NOT_SEEN = "It was sent, but hadn't landed after three minutes";
/** The message when it was sent and nothing could say what became of it. */
export const UNCHECKED = "It was sent, but the network couldn't be asked whether it landed";

const DID_NOT_LAND = [
  /submitTx rejected the transaction/, // refused by the node
  /recorded on chain with status 'Fail/, // in a block, with its effects dropped
  /watchForTxData found nothing/, // no sign of it in the time allowed
  new RegExp(NOT_SEEN),
  new RegExp(UNCHECKED),
];

/**
 * True when a proved and approved transaction went out and had no effect, as
 * far as anyone can tell. False when the user said no in their wallet, so
 * nobody is asked again.
 */
export function didNotLand(err: unknown): boolean {
  let missed = false;
  const queue = [err];
  // Midnight.js keeps some refusals in `errors`, with `cause` naming something else.
  for (let seen = 0; queue.length > 0 && seen < 12; seen++) {
    const e = queue.shift();
    if (!e) continue;
    const { code, cause, errors } = e as { code?: unknown; cause?: unknown; errors?: unknown };
    if (code === 'Rejected' || code === 'PermissionRejected') return false;
    const text = e instanceof Error ? e.message : String(e);
    if (DID_NOT_LAND.some((r) => r.test(text))) missed = true;
    queue.push(cause, ...(Array.isArray(errors) ? (errors as unknown[]) : []));
  }
  return missed;
}

/** Why there is no point in sending again. Its message is meant to be shown as it is. */
export class NoLongerOpen extends Error {}
export const SETTLED = 'This was settled while your transaction was on its way. If it landed late, the reward is in your wallet.';

export interface RetryOptions<T> {
  waitMs?: number;
  /** How many times to send, in all. */
  tries?: number;
  /** Why sending again can't work, such as an earlier try having landed late, or null. If it can't tell, it's sent again. */
  closed?: () => Promise<string | null>;
  /** The result of an earlier try that landed after all (room.ts). */
  landed?: () => Promise<T | null>;
  /** Called before each resend. */
  onAgain?: () => void;
}

/**
 * Runs `send`, and again if it didn't land, up to three times in all. `send`
 * must read the contract's state afresh each time, as a midnight-js call does.
 */
export async function retryRefused<T>(send: () => Promise<T>, { waitMs = WAIT_MS, tries = TRIES, closed, landed, onAgain }: RetryOptions<T> = {}): Promise<T> {
  for (let n = 1; ; n++) {
    try {
      return await send();
    } catch (err: unknown) {
      const missed = didNotLand(err);
      if (n === 1 && !missed) throw err;
      if (missed) await new Promise((resolve) => setTimeout(resolve, waitMs));
      // An earlier try may be what made this one fail.
      const late = (await landed?.().catch(() => null)) ?? null;
      if (late !== null) return late;
      if (!missed || n >= tries) throw err;
      const why = (await closed?.().catch(() => null)) ?? null;
      if (why !== null) throw new NoLongerOpen(why, { cause: err });
      onAgain?.();
    }
  }
}

/** How long a sent transaction gets to show up. Midnight.js would wait forever for one the network dropped. */
export const LAND_MS = 180_000;

// The provider is generic over era types this file doesn't need.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Watcher = { watchForTxData: (txId: any, options?: any) => Promise<any> };

/** The same provider, giving up on a transaction that never shows up. */
export function boundedWait<P extends Watcher>(p: P): P {
  // The provider is a class instance, so inherit from it: a spread would lose its methods.
  const bounded = Object.create(p) as P;
  bounded.watchForTxData = (txId, options) =>
    p.watchForTxData(txId, { maxWaitMs: LAND_MS, ...options }).catch((err: unknown) => {
      if (/watchForTxData found nothing/.test(err instanceof Error ? err.message : String(err))) throw new Error(NOT_SEEN, { cause: err });
      throw err;
    });
  return bounded;
}
