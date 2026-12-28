// What the network charges for each step, so nobody meets a fee for the first
// time in their wallet. Measured on Preprod on 2026-12-28 with 1AM
// (ARCHITECTURE.md §23), in tenths of a DUST and rounded up. The wallet shows
// the real one before anything is sent.
import { SPECK_PER_DUST } from "~/lib/format";

/** Steps with no measurement of their own are close to `assign` and `approve`, and get a little more. */
export const FEES = {
  post: 10n,
  assign: 3n,
  approve: 3n,
  small: 5n,
  deliver: 28n,
  collect: 28n,
  /** Both approvals of an answer: the commitment, then the answer. */
  solve: 50n,
  /** A signed record, which needs no commitment. */
  submit: 28n,
  board: 180n,
} as const;
export type Fee = keyof typeof FEES;

export const feeSpeck = (f: Fee): bigint => (FEES[f] * SPECK_PER_DUST) / 10n;

/** "about 2.8 DUST" */
export function feeText(f: Fee): string {
  const t = FEES[f];
  return `about ${t / 10n}${t % 10n ? `.${t % 10n}` : ""} DUST`;
}

/** Whether the wallet's DUST covers it. Null until the wallet has answered. */
export const covers = (dust: bigint | null, f: Fee): boolean | null => (dust === null ? null : dust >= feeSpeck(f));
