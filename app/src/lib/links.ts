import { cleanTitle } from "~/lib/sanitize";

/** The address in `text` when it's plainly an http(s) link, else null. */
export function webLink(text: string): string | null {
  try {
    const url = new URL(cleanTitle(text));
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
  } catch {
    return null;
  }
}
