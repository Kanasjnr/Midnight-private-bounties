// Board codes and invite links.
import { networkName } from "~/lib/format";
import { href } from "~/router";

/** The addresses in a board's code. */
export interface BoardCode {
  verified: string;
  work: string | null;
  factor: string | null;
  signed: string | null;
}

/** One string that joins all of a board's contracts (parseBoardCode reads it back). */
export function boardCode(verified: string, work: string | null, factor: string | null = null, signed: string | null = null): string {
  return [verified, work ?? "", factor ?? "", signed ?? ""].join(".").replace(/\.+$/, "");
}

/**
 * A board code: the contracts' addresses joined by dots, in a fixed order
 * (verified answers, reviewed work, factor, signed record), with empty places
 * for ones the board doesn't have. A single address joins just the first.
 */
export function parseBoardCode(text: string): BoardCode | null {
  const parts = text.trim().toLowerCase().split(".");
  if (parts.length > 4) return null;
  const [verified, work, factor, signed] = parts;
  const ok = (a: string | undefined) => a === undefined || a === "" || /^[0-9a-f]{64}$/.test(a);
  if (!verified || !/^[0-9a-f]{64}$/.test(verified) || ![work, factor, signed].every(ok)) return null;
  const or = (a: string | undefined) => (a ? a : null);
  return { verified, work: or(work), factor: or(factor), signed: or(signed) };
}

/** What someone pastes to join a board: an invite link or a bare code. Says what's wrong when it's neither. */
export function parseInvite(text: string, network: string): { code: BoardCode } | { error: string } {
  const link = /#\/board\/([a-z]+)\/([^/?#\s]+)\/?\s*$/i.exec(text);
  const code = parseBoardCode(link ? link[2]! : text);
  if (!code) return { error: "That isn't an invite link or a board code. Copy the whole thing and try again." };
  const on = link?.[1]!.toLowerCase();
  if (on && on !== network) return { error: `That invite is for ${networkName(on)}, and your wallet is on ${networkName(network)}.` };
  return { code };
}

/** A link anyone can open, even without a wallet. */
export function inviteLink(network: string, code: string): string {
  return `${window.location.origin}${window.location.pathname}${href({ name: "open-board", network, code })}`;
}
