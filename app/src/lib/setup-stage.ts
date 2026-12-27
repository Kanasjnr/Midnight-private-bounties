// Which setup screen to show. One at a time, and only the ones this browser needs.

export type SetupStage =
  | "wallet"
  /** Waiting on something that takes a moment: the store, the proof server's first reply. */
  | "opening"
  | "new-passphrase"
  | "unlock"
  | "helper"
  | "dust"
  | "creating"
  | "joining"
  | "board"
  | "ready";

export interface SetupFacts {
  connected: boolean;
  locked: boolean;
  /** Whether this account has keys in this browser; null while finding out. */
  hasKeys: boolean | null;
  providersReady: boolean;
  /** "unneeded" when the wallet makes the proofs. */
  proofServer: "unneeded" | "checking" | "ready" | "unreachable";
  /** Null before the wallet has answered. */
  dust: bigint | null;
  /** Put off for now, by the user. */
  skipped: { helper: boolean; dust: boolean };
  /** A new board is being made, or is part made. */
  creating: boolean;
  /** A board was picked before, or by an invite link. */
  boardPicked: boolean;
  joined: boolean;
}

export function setupStage(f: SetupFacts): SetupStage {
  if (!f.connected) return "wallet";
  if (f.locked) return f.hasKeys === null ? "opening" : f.hasKeys ? "unlock" : "new-passphrase";
  if (!f.providersReady) return "opening";
  // Mid-way through a new board, a busy proof server must not hide its progress.
  if (f.creating) return "creating";
  if (!f.skipped.helper && f.proofServer === "checking") return "opening";
  if (!f.skipped.helper && f.proofServer === "unreachable") return "helper";
  if (!f.skipped.dust && f.dust === 0n) return "dust";
  if (f.joined) return "ready";
  return f.boardPicked ? "joining" : "board";
}
