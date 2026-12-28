// A failed transaction in words someone can act on. The original text is kept
// beside it for a bug report.
import type { TxPhase } from "~/tx";

export const SWITCHED = "Your wallet is on another account now. Switch it back, or reload the page to use the new one.";

export function friendlyError(raw: string, phase: TxPhase): string {
  if (raw.includes(SWITCHED)) return SWITCHED;
  if (/rejected|declined|denied|cancell?ed/i.test(raw) && /wallet didn't go ahead/i.test(raw)) return "You said no in your wallet.";
  if (/could not balance dust|not enough dust|insufficient.*dust/i.test(raw)) return "Your wallet doesn't have enough DUST for the network fee. It makes DUST from the NIGHT you hold, so wait a little, or add NIGHT.";
  if (/insufficient funds/i.test(raw)) return "Your wallet doesn't have enough for this.";
  if (phase === "proving" && /failed to fetch|networkerror|load failed|econnrefused|fetch failed/i.test(raw)) return "The privacy helper on this computer didn't answer. Check that it's running, then try again.";
  if (/\b1010\b|Custom error/i.test(raw)) return "The network refused the transaction.";
  return raw;
}
