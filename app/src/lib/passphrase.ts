import { validatePassword } from "@midnightntwrk/midnight-js-utils";
import { errorMessage } from "@/lib/errors";

/** Why the store would refuse this passphrase, or null if it's fine. */
export function passphraseProblem(p: string): string | null {
  try {
    validatePassword(p);
    return null;
  } catch (err: unknown) {
    return errorMessage(err, "That passphrase is too weak");
  }
}

/** The store's rules one by one, in plain words. `passphraseProblem` has the final say. */
export function passphraseRules(p: string): { ok: boolean; text: string }[] {
  const kinds = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((r) => r.test(p)).length;
  const codes = [...p].map((c) => c.charCodeAt(0));
  const run = codes.some((c, i) => [1, -1].some((d) => [1, 2, 3].every((k) => codes[i + k] === c + d * k)));
  return [
    { ok: p.length >= 16, text: "At least 16 characters" },
    { ok: kinds >= 3, text: "Three kinds of: lowercase, uppercase, numbers, symbols" },
    { ok: p.length > 0 && !/(.)\1{3}/.test(p) && !run, text: "No repeats like aaaa, or runs like 1234" },
  ];
}

// No characters that look alike, for anyone who has to type it.
const ALPHABET = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789";

/** A random passphrase of four groups of five: about 115 bits, and always one the store accepts. */
export function suggestPassphrase(): string {
  for (;;) {
    const chars: string[] = [];
    while (chars.length < 20) {
      const [b] = crypto.getRandomValues(new Uint8Array(1));
      // Dropping the bytes past the last full alphabet keeps every character equally likely.
      if (b! < 256 - (256 % ALPHABET.length)) chars.push(ALPHABET[b! % ALPHABET.length]!);
    }
    const p = [0, 5, 10, 15].map((i) => chars.slice(i, i + 5).join("")).join("-");
    if (passphraseProblem(p) === null) return p;
  }
}
